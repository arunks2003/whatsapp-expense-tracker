const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Fail fast if required Supabase environment variables are missing
if (!supabaseUrl || !supabaseServiceRoleKey) {
  throw new Error(
    'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment variables.'
  );
}

// Create a single Supabase client using the Service Role key.
// Note: Service Role key bypasses Row Level Security (RLS), so keep it strictly on the backend.
const supabase = createClient(supabaseUrl, supabaseServiceRoleKey);

module.exports = supabase;
