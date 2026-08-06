import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';

// Anon-key client bound to the request's cookies — for Server Components, Route
// Handlers, and Server Actions that act AS the signed-in Builder (RLS applies).
//
// NOTE (Next 16.2.7): `cookies()` is async here — see the AGENTS.md warning and
// verify against node_modules/next/dist/docs once dependencies are installed.
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component — session refresh happens in middleware instead.
          }
        },
      },
    }
  );
}
