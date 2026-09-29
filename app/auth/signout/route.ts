import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

/**
 * Sign out and return to /login.
 *
 * POST only, deliberately. A GET sign-out can be triggered by anything that
 * fetches a URL — a link prefetcher, an email scanner, an image tag on another
 * site — which would log Builders out at random.
 *
 * signOut() clears the auth cookies through the same cookie adapter that set
 * them, so the session is gone server-side, not just hidden in the UI.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  // 303 so the browser follows with GET rather than re-POSTing to /login.
  return NextResponse.redirect(new URL('/login', request.url), { status: 303 });
}
