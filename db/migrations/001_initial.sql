CREATE TABLE IF NOT EXISTS watch_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform = 'x'),
  handle text NOT NULL CHECK (
    length(btrim(handle, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')) > 0
  ),
  external_user_id text CHECK (external_user_id IS NULL OR external_user_id ~ '^(0|[1-9][0-9]*)$'),
  display_name text,
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS watch_targets_platform_handle_unique
  ON watch_targets (
    platform,
    lower(btrim(handle, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))
  );
CREATE UNIQUE INDEX IF NOT EXISTS watch_targets_platform_external_id_unique
  ON watch_targets (platform, external_user_id)
  WHERE external_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform = 'x'),
  external_id text NOT NULL CHECK (external_id ~ '^(0|[1-9][0-9]*)$'),
  author_external_id text CHECK (author_external_id IS NULL OR author_external_id ~ '^(0|[1-9][0-9]*)$'),
  author_handle text,
  author_name text,
  text_body text,
  text_hash char(64),
  lang text,
  url text,
  posted_at timestamptz,
  conversation_id text CHECK (conversation_id IS NULL OR conversation_id ~ '^(0|[1-9][0-9]*)$'),
  availability text NOT NULL CHECK (availability IN ('available', 'unavailable', 'deleted', 'unknown')),
  like_count bigint CHECK (like_count IS NULL OR like_count >= 0),
  repost_count bigint CHECK (repost_count IS NULL OR repost_count >= 0),
  reply_count bigint CHECK (reply_count IS NULL OR reply_count >= 0),
  quote_count bigint CHECK (quote_count IS NULL OR quote_count >= 0),
  collected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, external_id),
  CHECK (text_hash IS NULL OR text_hash ~ '^[0-9a-f]{64}$'),
  CHECK (
    (text_body IS NULL AND text_hash IS NULL)
    OR (availability = 'available' AND text_body IS NOT NULL AND text_hash IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS posts_traversal_idx
  ON posts (posted_at, external_id);
CREATE INDEX IF NOT EXISTS posts_author_external_id_idx
  ON posts (author_external_id) WHERE author_external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS post_target_links (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  watch_target_id uuid NOT NULL REFERENCES watch_targets(id) ON DELETE CASCADE,
  relations text[] NOT NULL CHECK (
    cardinality(relations) > 0
    AND relations <@ ARRAY['authored', 'mention']::text[]
  ),
  discovered_via text NOT NULL CHECK (
    discovered_via IN ('timeline', 'mentions', 'search', 'quote_endpoint', 'lookup')
  ),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, watch_target_id)
);
CREATE INDEX IF NOT EXISTS post_target_links_target_post_idx
  ON post_target_links (watch_target_id, post_id);

CREATE TABLE IF NOT EXISTS post_edges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform = 'x'),
  from_external_id text NOT NULL CHECK (from_external_id ~ '^(0|[1-9][0-9]*)$'),
  to_external_id text NOT NULL CHECK (to_external_id ~ '^(0|[1-9][0-9]*)$'),
  edge_type text NOT NULL CHECK (edge_type IN ('replied_to', 'quoted')),
  from_post_id uuid REFERENCES posts(id) ON DELETE SET NULL,
  to_post_id uuid REFERENCES posts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, from_external_id, to_external_id, edge_type)
);
CREATE INDEX IF NOT EXISTS post_edges_from_external_idx
  ON post_edges (platform, from_external_id, edge_type);
CREATE INDEX IF NOT EXISTS post_edges_to_external_idx
  ON post_edges (platform, to_external_id, edge_type);
CREATE INDEX IF NOT EXISTS post_edges_from_post_idx ON post_edges (from_post_id);
CREATE INDEX IF NOT EXISTS post_edges_to_post_idx ON post_edges (to_post_id);

CREATE TABLE IF NOT EXISTS edge_target_scopes (
  edge_id uuid NOT NULL REFERENCES post_edges(id) ON DELETE CASCADE,
  watch_target_id uuid NOT NULL REFERENCES watch_targets(id) ON DELETE CASCADE,
  root_external_id text NOT NULL CHECK (root_external_id ~ '^(0|[1-9][0-9]*)$'),
  attribution text NOT NULL CHECK (
    attribution IN ('in_focal', 'pending_ancestor', 'beyond_depth')
  ),
  depth integer CHECK (depth IS NULL OR depth >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (edge_id, watch_target_id, root_external_id)
);
CREATE INDEX IF NOT EXISTS edge_target_scopes_target_root_idx
  ON edge_target_scopes (watch_target_id, attribution, root_external_id, edge_id);
CREATE INDEX IF NOT EXISTS edge_target_scopes_edge_idx
  ON edge_target_scopes (edge_id, watch_target_id);

CREATE TABLE IF NOT EXISTS analyses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  analyzer_version text NOT NULL,
  text_hash char(64) NOT NULL,
  sentiment text NOT NULL CHECK (sentiment IN ('positive', 'neutral', 'negative', 'uncertain')),
  score double precision CHECK (score IS NULL OR (score >= -1 AND score <= 1)),
  themes text[] NOT NULL DEFAULT '{}',
  language text,
  validity text NOT NULL CHECK (validity IN ('ok', 'low_confidence', 'unsupported_lang', 'empty')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, analyzer_version),
  CHECK (validity <> 'ok' OR sentiment IN ('positive', 'neutral', 'negative'))
);
CREATE INDEX IF NOT EXISTS analyses_current_lookup_idx
  ON analyses (post_id, analyzer_version, text_hash);

CREATE TABLE IF NOT EXISTS sync_checkpoints (
  watch_target_id uuid NOT NULL REFERENCES watch_targets(id) ON DELETE CASCADE,
  stream_key text NOT NULL,
  cursor_kind text NOT NULL CHECK (cursor_kind IN ('snowflake', 'time')),
  completed_through jsonb NOT NULL,
  open_window jsonb,
  window_id text,
  recovery_generation integer CHECK (recovery_generation IS NULL OR recovery_generation >= 0),
  stream_status text NOT NULL CHECK (
    stream_status IN ('not_run', 'in_progress', 'complete', 'truncated', 'failed', 'recovery_required')
  ),
  reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (watch_target_id, stream_key)
);
CREATE INDEX IF NOT EXISTS sync_checkpoints_target_status_idx
  ON sync_checkpoints (watch_target_id, stream_status);

CREATE TABLE IF NOT EXISTS revisit_roots (
  watch_target_id uuid NOT NULL REFERENCES watch_targets(id) ON DELETE CASCADE,
  root_external_id text NOT NULL CHECK (root_external_id ~ '^(0|[1-9][0-9]*)$'),
  root_post_id uuid REFERENCES posts(id) ON DELETE SET NULL,
  enrolled_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL,
  last_visit_at timestamptz,
  empty_streak integer NOT NULL DEFAULT 0 CHECK (empty_streak >= 0),
  last_engagement_at timestamptz,
  status text NOT NULL CHECK (status IN ('active', 'expired')),
  gap_warning boolean NOT NULL DEFAULT false,
  last_attempt_at timestamptz,
  last_attempt_seq bigint NOT NULL DEFAULT 0 CHECK (last_attempt_seq >= 0),
  PRIMARY KEY (watch_target_id, root_external_id)
);
CREATE INDEX IF NOT EXISTS revisit_roots_due_idx
  ON revisit_roots (watch_target_id, status, due_at, last_attempt_seq);

CREATE TABLE IF NOT EXISTS sync_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mode text NOT NULL CHECK (mode IN ('demo', 'live')),
  status text NOT NULL CHECK (status IN ('running', 'succeeded', 'partial', 'failed', 'interrupted')),
  manual_trigger boolean NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  config_snapshot jsonb NOT NULL,
  counts jsonb NOT NULL DEFAULT '{}',
  sanitized_errors jsonb NOT NULL DEFAULT '[]',
  coverage jsonb NOT NULL DEFAULT '{}',
  CHECK ((status = 'running' AND finished_at IS NULL) OR status <> 'running')
);
CREATE INDEX IF NOT EXISTS sync_jobs_started_idx ON sync_jobs (started_at DESC);

CREATE TABLE IF NOT EXISTS sync_lease (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  owner_job_id uuid REFERENCES sync_jobs(id) ON DELETE SET NULL,
  epoch bigint NOT NULL DEFAULT 0 CHECK (epoch >= 0),
  expires_at timestamptz,
  revisit_attempt_sequence bigint NOT NULL DEFAULT 0 CHECK (revisit_attempt_sequence >= 0)
);
INSERT INTO sync_lease (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS ancestor_lookups (
  watch_target_id uuid NOT NULL REFERENCES watch_targets(id) ON DELETE CASCADE,
  root_external_id text NOT NULL CHECK (root_external_id ~ '^(0|[1-9][0-9]*)$'),
  missing_external_id text NOT NULL CHECK (missing_external_id ~ '^(0|[1-9][0-9]*)$'),
  state text NOT NULL CHECK (state IN ('open', 'resolved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_attempt_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error_code text,
  PRIMARY KEY (watch_target_id, root_external_id, missing_external_id)
);
CREATE INDEX IF NOT EXISTS ancestor_lookups_open_idx
  ON ancestor_lookups (watch_target_id, root_external_id, last_attempt_at, created_at, missing_external_id)
  WHERE state = 'open';

CREATE TABLE IF NOT EXISTS analysis_cursor (
  watch_target_id uuid PRIMARY KEY REFERENCES watch_targets(id) ON DELETE CASCADE,
  last_posted_at timestamptz,
  last_external_id text
);

CREATE TABLE IF NOT EXISTS analysis_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  input_hash char(64) NOT NULL,
  analyzer_version text NOT NULL,
  job_id uuid NOT NULL REFERENCES sync_jobs(id) ON DELETE CASCADE,
  attempted_at timestamptz NOT NULL DEFAULT now(),
  error_code text
);
CREATE INDEX IF NOT EXISTS analysis_attempts_post_version_idx
  ON analysis_attempts (post_id, analyzer_version, attempted_at DESC);
