import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getBuilderContext } from '@/lib/subscription';
import { MissingEnvError } from '@/lib/supabase/env';
import type { BuilderContext } from '@/lib/subscription';
import ConfigError from '../ConfigError';
import AccountNotLinked from '../AccountNotLinked';
import NewLeadForm from './NewLeadForm';

// Builder-created lead. The intake form covers homeowners who use the link;
// this covers everything else, which is most of the work.

export const dynamic = 'force-dynamic';

const C = {
  bg: '#080A0D', border: '#1E2530', blue: '#4A90D9',
  text: '#EEF0F0', muted: '#8899AA', faint: '#3A4A58',
};

export default async function NewLeadPage() {
  let context: BuilderContext;
  try {
    context = await getBuilderContext();
  } catch (error) {
    if (error instanceof MissingEnvError) return <ConfigError variable={error.variable} />;
    throw error;
  }
  if (context.state === 'signed_out') redirect('/login');
  if (context.state === 'no_builder') return <AccountNotLinked email={context.email} />;

  return (
    <main style={{ background: C.bg, color: C.text, minHeight: '100vh', fontFamily: "'Barlow', system-ui, sans-serif" }}>
      <header style={{ borderBottom: `1px solid ${C.border}`, padding: '14px 20px' }}>
        <div style={{ maxWidth: 640, margin: '0 auto' }}>
          <Link href="/leads" style={{ color: C.faint, fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', textDecoration: 'none' }}>
            ← All leads
          </Link>
        </div>
      </header>

      <div style={{ maxWidth: 640, margin: '0 auto', padding: 20 }}>
        <h1 style={{ fontSize: 22, margin: '0 0 6px' }}>New lead</h1>
        <p style={{ fontSize: 13, color: C.muted, margin: '0 0 22px', lineHeight: 1.6 }}>
          For work that came in by phone, referral, or a walkthrough — anything that
          didn&apos;t arrive through your intake link. Sturdy reads the photos the same
          way either route.
        </p>
        <NewLeadForm />
      </div>
    </main>
  );
}
