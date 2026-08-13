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
 * Naming the variable turns that into a one-line diagnosis in the logs.
 */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} is not set in this environment. Supabase-backed pages cannot render without it — ` +
        `add it in Vercel → Settings → Environment Variables (check that it is enabled for this ` +
        `environment, not just Production) and redeploy, or add it to .env.local when running locally.`
    );
  }
  return value;
}
