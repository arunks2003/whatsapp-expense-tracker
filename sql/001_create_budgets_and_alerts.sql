-- Milestone 8: Monthly Budgets and Smart Spending Alerts
-- Review this migration and run it manually in your Supabase SQL Editor.

-- 1. Budgets table (overall monthly budget when category IS NULL, or category-specific when set)
CREATE TABLE IF NOT EXISTS budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category VARCHAR(100),
  month VARCHAR(7) NOT NULL, -- Format: YYYY-MM (e.g. '2026-12')
  amount NUMERIC NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate budgets for the same user, category (case-insensitive, treating NULL as overall), and month
CREATE UNIQUE INDEX IF NOT EXISTS budgets_user_category_month_unique
  ON budgets (user_id, COALESCE(LOWER(category), ''), month);

-- 2. Budget alerts history table to prevent duplicate threshold notifications
CREATE TABLE IF NOT EXISTS budget_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month VARCHAR(7) NOT NULL,
  threshold INTEGER NOT NULL CHECK (threshold IN (50, 80, 100)),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (budget_id, month, threshold)
);
