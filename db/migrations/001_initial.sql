CREATE TABLE watch_targets (
  id text PRIMARY KEY,
  platform text NOT NULL,
  handle text NOT NULL,
  external_user_id text,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, handle)
);

CREATE TABLE posts (
  id text PRIMARY KEY,
  platform text NOT NULL,
  external_id text NOT NULL,
  author_external_id text NOT NULL,
  author_handle text NOT NULL,
  author_name text,
  text text NOT NULL,
  lang text,
  url text,
  posted_at timestamptz NOT NULL,
  conversation_id text,
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  availability text NOT NULL DEFAULT 'unknown'
    CHECK (availability IN ('available', 'unavailable', 'deleted', 'unknown')),
  collected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, external_id)
);

CREATE TABLE post_target_links (
  post_id text NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  watch_target_id text NOT NULL REFERENCES watch_targets(id) ON DELETE CASCADE,
  relation text NOT NULL CHECK (relation IN ('authored', 'mention')),
  discovered_via text NOT NULL,
  PRIMARY KEY (post_id, watch_target_id, relation)
);

CREATE TABLE post_edges (
  id text PRIMARY KEY,
  from_post_id text NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  to_post_id text REFERENCES posts(id) ON DELETE SET NULL,
  to_external_id text NOT NULL,
  watch_target_id text NOT NULL REFERENCES watch_targets(id) ON DELETE CASCADE,
  edge_type text NOT NULL CHECK (edge_type IN ('replied_to', 'quoted')),
  UNIQUE (from_post_id, to_external_id, edge_type, watch_target_id)
);

CREATE TABLE analyses (
  post_id text NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  analyzer_version text NOT NULL,
  sentiment text NOT NULL CHECK (sentiment IN ('positive', 'neutral', 'negative', 'uncertain')),
  score double precision CHECK (score BETWEEN -1 AND 1),
  themes text[] NOT NULL DEFAULT '{}',
  lang text,
  validity text NOT NULL CHECK (validity IN ('ok', 'low_confidence', 'unsupported_lang', 'empty')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, analyzer_version)
);

CREATE TABLE sync_jobs (
  id text PRIMARY KEY,
  mode text NOT NULL CHECK (mode IN ('demo', 'live')),
  status text NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'partial', 'failed')),
  trigger text NOT NULL DEFAULT 'manual',
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  budget jsonb NOT NULL DEFAULT '{}'::jsonb,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  coverage jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX one_running_sync_per_mode ON sync_jobs(mode) WHERE status = 'running';

CREATE TABLE sync_checkpoints (
  watch_target_id text NOT NULL REFERENCES watch_targets(id) ON DELETE CASCADE,
  stream text NOT NULL,
  completed_high_water text,
  range_id text,
  range_lower_bound text,
  range_upper_bound text,
  candidate_high_water text,
  next_page_token text,
  status text NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'in_progress', 'complete_through')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (watch_target_id, stream)
);

CREATE TABLE revisit_roots (
  watch_target_id text NOT NULL REFERENCES watch_targets(id) ON DELETE CASCADE,
  root_external_id text NOT NULL,
  root_post_id text REFERENCES posts(id) ON DELETE SET NULL,
  priority integer NOT NULL DEFAULT 0,
  next_visit_at timestamptz NOT NULL,
  last_visited_at timestamptz,
  empty_streak integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  last_engagement_seen_at timestamptz,
  PRIMARY KEY (watch_target_id, root_external_id)
);
