// Shown when a deployment is missing its Supabase configuration.
//
// Without this the failure renders as a bare "A server error occurred" plus a
// hashed ID — which reads as a broken lead inbox rather than an unset variable,
// and sends the Builder hunting through deployment logs. The usual cause is a
// variable scoped to Production only, so preview builds inherit nothing.
//
// Only the variable NAME is rendered here. Never a value.

const C = {
  bg: '#080A0D', text: '#EEF0F0', muted: '#8899AA', blue: '#4A90D9', orange: '#C05621',
};

export default function ConfigError({ variable }: { variable: string }) {
  return (
    <main style={{ background: C.bg, color: C.text, minHeight: '100vh', padding: '48px 20px', fontFamily: "'Barlow', system-ui, sans-serif" }}>
      <div style={{ maxWidth: 560, margin: '0 auto' }}>
        <p style={{ fontSize: 11, letterSpacing: 2, color: C.orange, textTransform: 'uppercase', margin: '0 0 10px' }}>
          Not a problem with your leads
        </p>
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: '0 0 14px' }}>
          This deployment is missing its database config.
        </h1>
        <p style={{ fontSize: 14, color: C.muted, lineHeight: 1.6, margin: '0 0 18px' }}>
          <code style={{ color: C.blue, fontSize: 13 }}>{variable}</code> is not set here, so the page
          cannot reach Supabase. Nothing has been lost — your leads are untouched.
        </p>
        <p style={{ fontSize: 13, color: C.muted, lineHeight: 1.6, margin: 0 }}>
          Set it in Vercel → Settings → Environment Variables and confirm it is enabled for{' '}
          <strong style={{ color: C.text }}>this</strong> environment — preview builds do not inherit
          Production-only variables — then redeploy.
        </p>
      </div>
    </main>
  );
}
