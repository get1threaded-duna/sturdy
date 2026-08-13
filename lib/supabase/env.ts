/**
 * Env resolution for the Supabase clients.
 *
 * Both factories used to assert with `!`. When a variable was missing the
 * failure surfaced from inside supabase-js as an opaque throw, which Vercel
 * renders as "A server error occurred" plus an error ID — no cause, nothing in
 * the page to act on. Since /leads is the first route that needs a server-side
 * client, a missing variable in a given environment shows up there first and
 * looks like a bug in the lead inbox.
 *
 * The typed error lets a page distinguish "this deployment is misconfigured"
 * from a genuine bug and say so on screen, instead of sending the Builder to
 * hunt through deployment logs for a hashed error ID.
 */
export class MissingEnvError extends Error {
  readonly variable: string;

  constructor(variable: string) {
    super(
      `${variable} is not set in this environment. Supabase-backed pages cannot render ` +
        `without it — set it in Vercel → Settings → Environment Variables (confirm it is ` +
        `enabled for THIS environment, not just Production) and redeploy, or add it to ` +
        `.env.local when running locally.`
    );
    this.name = 'MissingEnvError';
    this.variable = variable;
  }
}

/** The Supabase variables a server-rendered page needs, in the order they're read. */
export const SUPABASE_ENV_VARS = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
] as const;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new MissingEnvError(name);
  return value;
}
