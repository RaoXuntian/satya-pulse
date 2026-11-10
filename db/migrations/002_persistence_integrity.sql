-- Normalized evidence is retained even when a sparse refresh supplies no references.
ALTER TABLE posts ADD COLUMN IF NOT EXISTS post_references jsonb NOT NULL DEFAULT '[]';

-- Older writers encoded a closed window as JSON null instead of SQL NULL.
UPDATE sync_checkpoints SET open_window = NULL WHERE open_window = 'null'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'posts'::regclass AND conname = 'posts_references_array') THEN
    ALTER TABLE posts ADD CONSTRAINT posts_references_array
      CHECK (jsonb_typeof(post_references) = 'array');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'sync_checkpoints'::regclass AND conname = 'checkpoint_window_tuple') THEN
    ALTER TABLE sync_checkpoints ADD CONSTRAINT checkpoint_window_tuple CHECK (
      (open_window IS NULL AND window_id IS NULL AND recovery_generation IS NULL)
      OR (
        open_window IS NOT NULL AND window_id IS NOT NULL AND recovery_generation IS NOT NULL
        AND jsonb_typeof(open_window) = 'object'
        AND open_window ?& ARRAY['windowId', 'recoveryGeneration', 'lowerBound', 'pageToken',
                                 'candidateHighWater', 'pagesCommitted', 'automaticRescanCount']
        AND (open_window->>'windowId' = window_id) IS TRUE
        AND (open_window->'recoveryGeneration' = to_jsonb(recovery_generation)) IS TRUE
        AND (jsonb_typeof(open_window->'lowerBound') = 'object') IS TRUE
        AND (open_window->'lowerBound'->>'kind' = cursor_kind) IS TRUE
        AND (open_window->'lowerBound' ? 'value') IS TRUE
        AND jsonb_typeof(open_window->'pageToken') IN ('string', 'null')
        AND jsonb_typeof(open_window->'candidateHighWater') IN ('object', 'null')
        AND (open_window->>'pagesCommitted' ~ '^(0|[1-9][0-9]*)$') IS TRUE
        AND (open_window->'automaticRescanCount' IN ('0'::jsonb, '1'::jsonb)) IS TRUE
      )
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'sync_checkpoints'::regclass AND conname = 'checkpoint_boundary') THEN
    ALTER TABLE sync_checkpoints ADD CONSTRAINT checkpoint_boundary CHECK (
      jsonb_typeof(completed_through) = 'object'
      AND (completed_through->>'kind' = cursor_kind) IS TRUE
      AND completed_through ? 'value'
    );
  END IF;
END $$;
