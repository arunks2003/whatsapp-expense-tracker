// Executed first via ESM import order so unit tests run isolated from .env
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';
process.env.META_APP_SECRET = process.env.META_APP_SECRET || 'test_meta_app_secret';
process.env.AUTHORIZED_PHONE_NUMBER = process.env.AUTHORIZED_PHONE_NUMBER || '919839800903';
process.env.API_AUTH_TOKEN = process.env.API_AUTH_TOKEN || 'test_private_api_token';
