ALTER TABLE cold_start_jobs DROP CONSTRAINT IF EXISTS cold_start_jobs_status_check;
ALTER TABLE cold_start_jobs ADD CONSTRAINT cold_start_jobs_status_check
  CHECK (status IN ('running','paused','completed','incomplete'));

UPDATE cold_start_jobs j
SET status='incomplete',stop_reason='incomplete_coverage'
WHERE j.status='completed'
  AND EXISTS (
    SELECT 1 FROM cold_start_streams s
    WHERE s.job_id=j.id AND s.status IN ('outside_7d_window','truncated_by_limit')
  );
