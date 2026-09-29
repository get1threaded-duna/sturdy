import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';

/**
 * Magic-link landing.
 *
 * Supabase can arrive here three ways, and this handles all of them:
 *
 *  1. `?code=` — PKCE. Exchanged for a session. The code verifier lives in a
 *     cookie set when the link was REQUESTED, so this only succeeds in the same
 *     browser. Opening the link in a mail app's in-app browser fails here, and
 *     that failure is indistinguishable from a bad link unless we say so.
 *  2. `?token_hash=&type=` — the newer email-template format, verified directly.
 *  3. `?error=` — Supabase rejected the link before it ever reached us
 *     (expired, already used, redirect not allow-listed).
 *
 * Every failure carries its real reason to /login rather than a generic flag.
 * An opaque "auth failed" costs a Builder their morning; naming the cause is
 * the difference between "click the link in the same browser" and guesswork.
 */

function fail(request: NextRequest, reason: string) {
  const url = new URL('/login', request.nextUrl.origin);
  url.searchParams.set('error', reason.slice(0, 300));
  return NextResponse.redirect(url);
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const next = searchParams.get('next') ?? '/';

  // (3) Supabase said no before we were involved.
  const providerError = searchParams.get('error_description') ?? searchParams.get('error');
  if (providerError) return fail(request, providerError);

  const supabase = await createClient();

  // (1) PKCE
  const code = searchParams.get('code');
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${origin}${next}`);
    return fail(
      request,
      `${error.message}. If you opened this link in a different browser than the one you requested it from, request a new link and open it in that same browser.`
    );
  }

  // (2) token_hash flow
  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type');
  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      type: type as 'magiclink' | 'email' | 'recovery' | 'invite' | 'signup',
      token_hash: tokenHash,
    });
    if (!error) return NextResponse.redirect(`${origin}${next}`);
    return fail(request, error.message);
  }

  return fail(request, 'That sign-in link was missing its code. Request a new one.');
}
