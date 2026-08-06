import { createBrowserClient } from '@supabase/ssr';

// Anon-key client for browser/Client Components. RLS applies; only ever uses the
// public anon key. Never reference the service-role key from here.
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}
