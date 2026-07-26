import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Next.js 16 renamed the `middleware` convention to `proxy` (same behaviour).
 *
 * This keeps the Supabase auth session fresh on every navigation by rotating the
 * auth cookies. It deliberately does NOT redirect unauthenticated users — the
 * Sturdy app still renders for anonymous visitors; persistence simply switches
 * on once they sign in. (Route protection, if ever needed, belongs in the
 * routes themselves — proxy is not a full authorization layer.)
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // Supabase not configured yet (empty/missing env) — skip session refresh and
  // serve the page. The app must still render with no Supabase, exactly as it
  // did before this migration; a missing key must never take the whole site down.
  if (!url || !anonKey) return response;

  try {
    const supabase = createServerClient(url, anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    });

    // Touch the session so expired access tokens get refreshed via the cookie jar.
    await supabase.auth.getUser();
  } catch {
    // Never let a Supabase/auth hiccup fail a page render.
    return NextResponse.next({ request });
  }

  return response;
}

export const config = {
  // Run on everything except static assets, image optimization, and favicon —
  // otherwise auth cookie rotation would needlessly wrap CSS/JS/image requests.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
