import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getBuilderContext } from '@/lib/subscription';
import { listLeads } from '@/lib/leads';
import { MissingEnvError } from '@/lib/supabase/env';
import ConfigError from './ConfigError';
import AccountNotLinked from './AccountNotLinked';
import type { LeadRow } from '@/lib/leads';
import type { BuilderContext } from '@/lib/subscription';

// Builder-side lead inbox (Stage 1, Builder half): "New lead card in Sturdy with
// photos, category, note, timestamp." Builder-facing, so trade shorthand is fine
// and the dark Sturdy chrome matches the rest of the app.

export const dynamic = 'force-dynamic';

const C = {
  bg: '#080A0D', surf: '#111620', elev: '#1A2030', border: '#1E2530',
  blue: '#4A90D9', orange: '#C05621', text: '#EEF0F0', muted: '#8899AA', faint: '#3A4A58',
};

const STATUS_COLOR: Record<string, string> = {
  new: '#C05621', analyzing: '#4A90D9', estimated: '#4A90D9',
  quoted: '#4A90D9', accepted: '#3DAE6B', declined: '#8899AA', needs_visit: '#D9A24A',
};

function photoCount(lead: LeadRow): number {
  return lead.lead_photos?.length ?? 0;
}

function ago(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export default async function LeadsPage() {
  let context: BuilderContext;
  let leads: LeadRow[];
  try {
    context = await getBuilderContext();
    leads = context.state === 'ready' ? await listLeads() : [];
  } catch (error) {
    // Only config errors get a friendly page — anything else is a real bug and
    // must keep failing loudly. redirect() also throws, hence it stays below.
    if (error instanceof MissingEnvError) return <ConfigError variable={error.variable} />;
    throw error;
  }
  if (context.state === 'signed_out') redirect('/login');
  // Signed in but unlinked: /login cannot fix this, so sending them there loops.
  if (context.state === 'no_builder') return <AccountNotLinked email={context.email} />;
  const builder = context.builder;

  const fresh = leads.filter(l => l.status === 'new').length;

  return (
    <main style={{ background: C.bg, color: C.text, minHeight: '100vh', fontFamily: "'Barlow', system-ui, sans-serif" }}>
      <header style={{ borderBottom: `1px solid ${C.border}`, padding: '14px 20px' }}>
        <div style={{ maxWidth: 640, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 14 }}>
            <span style={{ fontSize: 20, fontWeight: 700, letterSpacing: 1 }}>LEADS</span>
            <Link href="/" style={{ fontSize: 10, letterSpacing: 2, color: C.blue, textDecoration: 'none' }}>
              ← NEW ESTIMATE
            </Link>
            <Link href="/price-book" style={{ fontSize: 10, letterSpacing: 2, color: C.blue, textDecoration: 'none' }}>
              MY PRICES
            </Link>
          </div>
          <span style={{ fontSize: 11, letterSpacing: 2, color: fresh ? C.orange : C.faint, textTransform: 'uppercase' }}>
            {fresh > 0 ? `${fresh} need review` : 'all reviewed'}
          </span>
        </div>
      </header>

      <div style={{ maxWidth: 640, margin: '0 auto', padding: '20px' }}>
        {/* Which business you're looking at, and how to leave. Several logins can
            each own a different builder, so an empty inbox is ambiguous without
            this — is there no work, or am I in the wrong account? */}
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 12, color: C.faint, lineHeight: 1.7 }}>
            <div>
              <span style={{ color: C.muted }}>{builder.business_name}</span>
              {context.email && <> · {context.email}</>}
            </div>
            <div>
              Your intake link: <span style={{ color: C.blue }}>/p/{builder.slug}</span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Link
              href="/leads/new"
              style={{ border: `1px solid ${C.orange}`, borderRadius: 6, color: C.orange, textDecoration: 'none',
                fontSize: 10, letterSpacing: 2, textTransform: 'uppercase', padding: '5px 10px' }}
            >
              + New lead
            </Link>
            <form action="/auth/signout" method="post" style={{ margin: 0 }}>
              <button
                type="submit"
                style={{ background: 'none', border: `1px solid ${C.border}`, borderRadius: 6, color: C.faint,
                  fontSize: 10, letterSpacing: 2, textTransform: 'uppercase', padding: '5px 10px', cursor: 'pointer' }}
              >
                Sign out
              </button>
            </form>
          </div>
        </div>

        {leads.length === 0 ? (
          <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 12, padding: '32px 20px', textAlign: 'center' }}>
            <p style={{ fontSize: 15, margin: '0 0 6px' }}>No leads yet.</p>
            <p style={{ fontSize: 13, color: C.muted, margin: '0 0 14px', lineHeight: 1.6 }}>
              Send a customer to <span style={{ color: C.blue }}>/p/{builder.slug}</span> and their
              photos will land here — or add a job you took the call for yourself.
            </p>
            <Link
              href="/leads/new"
              style={{ display: 'inline-block', border: `1px solid ${C.orange}`, borderRadius: 8, color: C.orange,
                textDecoration: 'none', fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', padding: '9px 16px' }}
            >
              + New lead
            </Link>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {leads.map(lead => (
              <Link key={lead.id} href={`/leads/${lead.id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
                <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 12, padding: 14,
                  display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                  {/* The photo is how a Builder recognises the job they took the
                      call about — faster than reading any of the text. */}
                  {photoCount(lead) > 0 && (
                    <div style={{ position: 'relative', flex: 'none' }}>
                      {lead.thumbUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={lead.thumbUrl}
                          alt=""
                          style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 8,
                            border: `1px solid ${C.border}`, display: 'block', background: C.elev }}
                        />
                      ) : (
                        <div style={{ width: 64, height: 64, borderRadius: 8, border: `1px solid ${C.border}`,
                          background: C.elev, display: 'grid', placeItems: 'center', fontSize: 9, color: C.faint }}>
                          photo
                        </div>
                      )}
                      {photoCount(lead) > 1 && (
                        <span style={{ position: 'absolute', right: -5, bottom: -5, background: C.elev,
                          border: `1px solid ${C.border}`, borderRadius: 9, fontSize: 9, lineHeight: 1,
                          padding: '3px 5px', color: C.muted }}>
                          +{photoCount(lead) - 1}
                        </span>
                      )}
                    </div>
                  )}

                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6, gap: 8 }}>
                      <span style={{ fontSize: 15, fontWeight: 600 }}>{lead.category || 'Uncategorized'}</span>
                      <span style={{ fontSize: 11, color: C.faint, whiteSpace: 'nowrap' }}>{ago(lead.created_at)}</span>
                    </div>
                    <div style={{ fontSize: 13, color: C.muted, marginBottom: 8 }}>
                      {lead.clients?.name || lead.clients?.email || lead.clients?.phone || 'No contact'}
                    </div>
                    {lead.note && (
                      <p style={{ fontSize: 12, color: C.muted, margin: '0 0 8px', lineHeight: 1.5,
                        overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                        {lead.note}
                      </p>
                    )}
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 9, letterSpacing: 1, textTransform: 'uppercase', padding: '2px 7px',
                        borderRadius: 3, border: `1px solid ${STATUS_COLOR[lead.status] || C.faint}`,
                        color: STATUS_COLOR[lead.status] || C.faint }}>
                        {lead.status.replace('_', ' ')}
                      </span>
                      <span style={{ fontSize: 11, color: C.faint }}>
                        {photoCount(lead)} photo{photoCount(lead) === 1 ? '' : 's'}
                      </span>
                    </div>
                    {/* "Accepted" on its own is the least useful version of good
                        news — who agreed, and when, is the next question. */}
                    {lead.acceptance && (
                      <div style={{ fontSize: 11, color: '#3DAE6B', marginTop: 7, lineHeight: 1.5 }}>
                        Signed by {lead.acceptance.name || 'the customer'} ·{' '}
                        {new Date(lead.acceptance.at).toLocaleString([], {
                          month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
