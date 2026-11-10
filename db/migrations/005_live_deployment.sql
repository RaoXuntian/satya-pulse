CREATE TABLE IF NOT EXISTS deployment_identity (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  id uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO deployment_identity(singleton) VALUES(true) ON CONFLICT(singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS http_authorization_ledger (
  scope_key text PRIMARY KEY,
  attempts bigint NOT NULL CHECK(attempts > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE sync_jobs ADD COLUMN IF NOT EXISTS orchestration jsonb;
ALTER TABLE sync_jobs ADD COLUMN IF NOT EXISTS collection_streams jsonb NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS sync_rate_limit (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  not_before timestamptz NOT NULL
);
