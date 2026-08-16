// Shown when the visitor IS signed in but their login has no builder row.
//
// The old behaviour redirected to /login, which is an infinite bounce: the user
// signs in, gets sent back to the sign-in page, signs in again. Nothing they do
// from a sign-in page can fix a missing profiles row, so sending them there is
// the one thing guaranteed not to help. Say what's actually wrong instead.
//
// Normally the signup trigger in 0001_identity creates builders + profiles on
// first sign-in, so reaching this page means that trigger didn't fire for this
// user — worth knowing rather than papering over.

const C = {
  bg: '#080A0D', text: '#EEF0F0', muted: '#8899AA', blue: '#4A90D9', orange: '#C05621',
};

export default function AccountNotLinked({ email }: { email: string | null }) {
  return (
    <main style={{ background: C.bg, color: C.text, minHeight: '100vh', padding: '48px 20px', fontFamily: "'Barlow', system-ui, sans-serif" }}>
      <div style={{ maxWidth: 560, margin: '0 auto' }}>
        <p style={{ fontSize: 11, letterSpacing: 2, color: C.orange, textTransform: 'uppercase', margin: '0 0 10px' }}>
          You are signed in
        </p>
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: '0 0 14px' }}>
          This login isn&apos;t linked to a business yet.
        </h1>
        <p style={{ fontSize: 14, color: C.muted, lineHeight: 1.6, margin: '0 0 18px' }}>
          {email ? <><code style={{ color: C.blue, fontSize: 13 }}>{email}</code> is authenticated, but</> : 'Your login is authenticated, but'}{' '}
          it has no builder record, so there are no leads to show. Signing in again
          won&apos;t change this — the account exists, the link to a business doesn&apos;t.
        </p>
        <p style={{ fontSize: 13, color: C.muted, lineHeight: 1.6, margin: '0 0 20px' }}>
          If your business is tied to a different email, sign out and use that one.
          Otherwise the signup trigger didn&apos;t run for this account and the{' '}
          <code style={{ fontSize: 12 }}>profiles</code> row needs creating.
        </p>
        {/* Sign out, not a link to /login: the session is still valid, so /login
            would just bounce back here. Switching accounts requires dropping it. */}
        <form action="/auth/signout" method="post" style={{ margin: 0 }}>
          <button
            type="submit"
            style={{ background: 'none', border: `1px solid ${C.blue}`, borderRadius: 8, color: C.blue,
              fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', padding: '9px 16px', cursor: 'pointer' }}
          >
            Sign out
          </button>
        </form>
      </div>
    </main>
  );
}
