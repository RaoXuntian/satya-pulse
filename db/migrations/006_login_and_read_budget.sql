CREATE TABLE IF NOT EXISTS read_credit_balances (
  budget_id text PRIMARY KEY,
  total_limit integer NOT NULL CHECK(total_limit BETWEEN 1 AND 2000),
  used_units integer NOT NULL DEFAULT 0 CHECK(used_units >= 0),
  daily_limit integer NOT NULL CHECK(daily_limit > 0),
  usage_day date NOT NULL,
  daily_used integer NOT NULL DEFAULT 0 CHECK(daily_used >= 0)
);

CREATE TABLE IF NOT EXISTS x_oauth_states (
  state_hash text PRIMARY KEY,
  verifier text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS x_login_sessions (
  token_hash text PRIMARY KEY,
  subject_hash text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS x_login_session_expiry_idx ON x_login_sessions(expires_at);
CREATE TABLE IF NOT EXISTS x_refresh_limits (
  subject_hash text PRIMARY KEY,
  usage_day date NOT NULL,
  daily_runs integer NOT NULL,
  not_before timestamptz NOT NULL
);
