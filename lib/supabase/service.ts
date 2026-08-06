import { createClient } from '@supabase/supabase-js';

// Service-role client — BYPASSES RLS. Server-only: AI analysis (Stage 2) and
// draft-estimate (Stage 3) writes run through this, never a client session.
// SUPABASE_SERVICE_ROLE_KEY must never reach the browser. Do not import this file
// into a Client Component.
export function createServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}
