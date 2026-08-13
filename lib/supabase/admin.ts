import { createClient } from '@supabase/supabase-js';
import { requireEnv } from './env';

/**
 * Service-role Supabase client. BYPASSES Row Level Security.
 *
 * Server-only: used by the Stripe webhook (which has no user session) to resolve
 * a Stripe customer to a builder and update billing state. Never import this
 * into a Client Component.
 *
 * The runtime guard is a defense-in-depth backstop: SUPABASE_SERVICE_ROLE_KEY is
 * not NEXT_PUBLIC_, so it should never reach the browser — but if a bad import
 * ever pulls this module client-side, we fail loudly instead of leaking the key.
 */
export function createAdminClient() {
  if (typeof window !== 'undefined') {
    throw new Error('createAdminClient() must never be called in the browser.');
  }

  return createClient(
    requireEnv('NEXT_PUBLIC_SUPABASE_URL'),
    requireEnv('SUPABASE_SERVICE_ROLE_KEY'),
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}
