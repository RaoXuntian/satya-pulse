ALTER TABLE cold_start_streams
  ADD COLUMN partial_errors jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(partial_errors) = 'array');

ALTER TABLE cold_start_author_queue
  ADD COLUMN last_error jsonb
    CHECK (last_error IS NULL OR jsonb_typeof(last_error) = 'object');
