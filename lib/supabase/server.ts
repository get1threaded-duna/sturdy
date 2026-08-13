import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { requireEnv } from './env';

/**
 * Supabase client for Server Components, Server Actions, and Route Handlers.
 *
 * Next.js 16: `cookies()` is async (synchronous access was removed), so this
 * factory is async and must be awaited.
 *
 * The `setAll` try/catch is intentional: cookies cannot be written while
 * rendering a Server Component. In that context session refresh is handled by
 * `proxy.ts` instead, so swallowing the write is correct.
 */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    requireEnv('NEXT_PUBLIC_SUPABASE_URL'),
    requireEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component render — proxy.ts refreshes the
            // session instead. Safe to ignore.
          }
        },
      },
    }
  );
}
