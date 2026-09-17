import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getBuilderContext } from '@/lib/subscription';
import type { BuilderContext } from '@/lib/subscription';
import { listBookTasks } from '@/lib/pricing/book-admin';
import { MissingEnvError } from '@/lib/supabase/env';
import ConfigError from '../leads/ConfigError';
import AccountNotLinked from '../leads/AccountNotLinked';
import { BookEditor } from './BookEditor';

// The Builder's price book, as a screen.
//
// Until now these 24 rows were seeded by hand from paid invoices and could only
// be changed in the Supabase SQL editor. That was tolerable while the book was
// a one-off import and untenable the moment a price changes — which it does
// every year, and did in 2026.
//
// Next 16: `params`/`cookies()` are async.

export const dynamic = 'force-dynamic';

const C = {
  bg: '#080A0D', surf: '#111620', border: '#1E2530',
  blue: '#4A90D9', orange: '#C05621', text: '#EEF0F0', muted: '#8899AA', faint: '#3A4A58',
};

export default async function PriceBookPage() {
  let context: BuilderContext;
  try {
    context = await getBuilderContext();
  } catch (error) {
    if (error instanceof MissingEnvError) return <ConfigError variable={error.variable} />;
    throw error;
  }
  if (context.state === 'signed_out') redirect('/login');
  if (context.state === 'no_builder') return <AccountNotLinked email={context.email} />;

  const tasks = await listBookTasks();
  const needsReview = tasks.filter(t => t.active && t.confidence === 'needs_review').length;

  return (
    <main style={{ background: C.bg, color: C.text, minHeight: '100vh', fontFamily: "'Barlow', system-ui, sans-serif" }}>
      <header style={{ borderBottom: `1px solid ${C.border}`, padding: '14px 20px' }}>
        <div style={{ maxWidth: 760, margin: '0 auto' }}>
          <Link href="/leads" style={{ color: C.faint, fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', textDecoration: 'none' }}>
            ← All leads
          </Link>
        </div>
      </header>

      <div style={{ maxWidth: 760, margin: '0 auto', padding: 20 }}>
        <h1 style={{ fontSize: 22, margin: '0 0 4px' }}>Your prices</h1>
        <p style={{ fontSize: 13, color: C.muted, margin: '0 0 6px', lineHeight: 1.6 }}>
          What Sturdy quotes when a job matches one of these. A <strong>fixed</strong> price is
          copied exactly. A <strong>comparable</strong> is never copied — it is shown to the
          estimator as an anchor to judge a job against.
        </p>
        {needsReview > 0 && (
          <p style={{ fontSize: 12, color: '#D9A24A', margin: '0 0 16px', lineHeight: 1.6 }}>
            {needsReview} {needsReview === 1 ? 'price came' : 'prices came'} from older invoices and
            may predate a rate rise. Sturdy still quotes them — confirm or change them.
          </p>
        )}

        <BookEditor tasks={tasks} />
      </div>
    </main>
  );
}
