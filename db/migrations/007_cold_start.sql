CREATE TABLE IF NOT EXISTS cold_start_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  watch_target_id uuid NOT NULL REFERENCES watch_targets(id),
  window_days integer NOT NULL CHECK (window_days IN (3,5,7)),
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL CHECK (window_end > window_start),
  status text NOT NULL CHECK (status IN ('running','paused','completed')),
  stop_reason text,
  config_snapshot jsonb NOT NULL,
  http_attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS cold_start_one_running ON cold_start_jobs ((true)) WHERE status='running';
CREATE TABLE IF NOT EXISTS cold_start_streams (
  job_id uuid NOT NULL REFERENCES cold_start_jobs(id),
  stream_key text NOT NULL,
  priority integer NOT NULL,
  root_external_id text,
  conversation_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN
    ('pending','in_progress','exhausted','outside_7d_window','truncated_by_limit','stopped')),
  next_token text,
  pages integer NOT NULL DEFAULT 0 CHECK (pages >= 0),
  result_count integer NOT NULL DEFAULT 0 CHECK (result_count >= 0),
  stored_count integer NOT NULL DEFAULT 0 CHECK (stored_count >= 0),
  last_result_count integer NOT NULL DEFAULT 0,
  stop_reason text,
  token_resets integer NOT NULL DEFAULT 0,
  PRIMARY KEY (job_id,stream_key)
);
CREATE TABLE IF NOT EXISTS collection_job_lock (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  owner_id uuid,
  kind text CHECK (kind IN ('incremental','cold_start')),
  expires_at timestamptz
);
INSERT INTO collection_job_lock(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS cold_start_budget (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  spent_microusd bigint NOT NULL DEFAULT 0 CHECK (spent_microusd >= 0),
  reserved_microusd bigint NOT NULL DEFAULT 0 CHECK (reserved_microusd >= 0)
);
INSERT INTO cold_start_budget(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS cold_start_requests (
  id uuid PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES cold_start_jobs(id),
  usage_day date NOT NULL,
  reserved_microusd integer NOT NULL CHECK (reserved_microusd >= 0),
  settled boolean NOT NULL DEFAULT false,
  charged_microusd integer,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS cold_start_resources (
  usage_day date NOT NULL,
  resource_kind text NOT NULL CHECK (resource_kind IN ('post','author')),
  external_id text NOT NULL CHECK (external_id ~ '^(0|[1-9][0-9]*)$'),
  request_id uuid NOT NULL REFERENCES cold_start_requests(id),
  PRIMARY KEY (usage_day,resource_kind,external_id)
);
CREATE TABLE IF NOT EXISTS cold_start_authors (
  external_id text PRIMARY KEY CHECK (external_id ~ '^(0|[1-9][0-9]*)$'),
  handle text,
  name text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS cold_start_stream_posts (
  job_id uuid NOT NULL,
  stream_key text NOT NULL,
  external_id text NOT NULL,
  PRIMARY KEY (job_id,stream_key,external_id),
  FOREIGN KEY(job_id,stream_key) REFERENCES cold_start_streams(job_id,stream_key)
);
CREATE TABLE IF NOT EXISTS cold_start_author_queue (
  job_id uuid NOT NULL REFERENCES cold_start_jobs(id),
  external_id text NOT NULL CHECK (external_id ~ '^(0|[1-9][0-9]*)$'),
  done boolean NOT NULL DEFAULT false,
  PRIMARY KEY(job_id,external_id)
);
