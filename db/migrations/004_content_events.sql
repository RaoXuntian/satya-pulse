CREATE TABLE IF NOT EXISTS content_events (
  post_external_id text NOT NULL CHECK (post_external_id ~ '^(0|[1-9][0-9]*)$'),
  availability text NOT NULL CHECK (availability IN ('unavailable', 'deleted')),
  observed_at timestamptz NOT NULL,
  job_id uuid NOT NULL REFERENCES sync_jobs(id),
  lease_epoch bigint NOT NULL CHECK (lease_epoch >= 0),
  PRIMARY KEY (post_external_id, availability)
);
