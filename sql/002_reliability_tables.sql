-- Milestone 9: Persistent Reliability Tables
-- Review this migration and run it manually in your Supabase SQL Editor.

-- 1. Persistent WhatsApp message idempotency table
-- Prevents duplicate expense creation across server restarts and concurrent webhook deliveries.
CREATE TABLE IF NOT EXISTS processed_messages (
  message_id VARCHAR(255) PRIMARY KEY,
  sender_phone VARCHAR(30) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'processing',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Persistent pending deletion confirmations
-- Binds a delete confirmation to a specific expense and authorized phone number with an expiry time.
CREATE TABLE IF NOT EXISTS pending_deletions (
  phone_number VARCHAR(30) PRIMARY KEY,
  expense_id UUID NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row Level Security (backend uses service_role key; anon/public keys have no access)
ALTER TABLE processed_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE pending_deletions ENABLE ROW LEVEL SECURITY;
