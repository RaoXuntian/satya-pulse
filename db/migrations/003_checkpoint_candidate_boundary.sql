-- Additive so databases that already applied 002 receive the stronger check.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'sync_checkpoints'::regclass
                   AND conname = 'checkpoint_candidate_boundary') THEN
    ALTER TABLE sync_checkpoints ADD CONSTRAINT checkpoint_candidate_boundary CHECK (
      open_window IS NULL OR (
        open_window->'candidateHighWater' = 'null'::jsonb
        OR (
          jsonb_typeof(open_window->'candidateHighWater') = 'object'
          AND (open_window->'candidateHighWater'->>'kind' = cursor_kind) IS TRUE
          AND open_window->'candidateHighWater' ? 'value'
          AND jsonb_typeof(open_window->'candidateHighWater'->'value') IN ('string', 'null')
          AND (
            cursor_kind <> 'snowflake'
            OR open_window->'candidateHighWater'->'value' = 'null'::jsonb
            OR open_window->'candidateHighWater'->>'value' ~ '^(0|[1-9][0-9]*)$'
          )
        )
      ) IS TRUE
    );
  END IF;
END $$;
