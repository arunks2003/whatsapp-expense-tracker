-- Soft Deletion for Expenses
-- Review this migration and run it manually in your Supabase SQL Editor.

ALTER TABLE expenses
ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_user_active
  ON expenses (user_id, deleted_at, expense_date);
