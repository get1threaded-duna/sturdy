import { createBrowserClient } from '@supabase/ssr';

/**
 * Supabase client for Client Components / the browser.
 * Only the anon key and public URL are exposed — never the service role.
 */
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}
