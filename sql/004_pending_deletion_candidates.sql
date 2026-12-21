-- Support multi-match selection for pending expense deletions
-- Review this migration and run it manually in your Supabase SQL Editor.

ALTER TABLE pending_deletions
  ALTER COLUMN expense_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS candidate_ids JSONB DEFAULT NULL;
