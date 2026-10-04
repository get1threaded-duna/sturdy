import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getBuilderContext } from '@/lib/subscription';
import { getLead } from '@/lib/leads';
import type { BuilderContext } from '@/lib/subscription';
import type { LeadDetail, LeadInvoice, LeadQuote } from '@/lib/leads';
import { MissingEnvError } from '@/lib/supabase/env';
import ConfigError from '../ConfigError';
import AccountNotLinked from '../AccountNotLinked';
import { AnalyzeLeadButton } from './AnalyzeLeadButton';
import { DraftEstimateButton } from './DraftEstimateButton';
import { AnalysisPoller } from './AnalysisPoller';
import { SendQuoteButton } from './SendQuoteButton';
import { estimateTotalCents, markupApplies } from '@/lib/pricing/total';
import { QuoteLink } from './QuoteLink';
import { InvoiceJob } from './InvoiceJob';

// Lead detail — the full intake in one card: photos, category, note, contact.
// This is also the surface Stage 2's analysis and Stage 3's draft estimate will
// render into, which is why the analysis block already has a home below.
//
// Next 16: dynamic-route `params` is async.

export const dynamic = 'force-dynamic';

const C = {
  bg: '#080A0D', surf: '#111620', border: '#1E2530',
  blue: '#4A90D9', orange: '#C05621', text: '#EEF0F0', muted: '#8899AA', faint: '#3A4A58',
};

export default async function LeadDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  let context: BuilderContext;
  let lead: LeadDetail | null;
  try {
    context = await getBuilderContext();
    lead = context.state === 'ready' ? await getLead(id) : null;
  } catch (error) {
    // Config problems get a page that names the variable; everything else is a
    // real bug and must keep failing loudly. redirect()/notFound() throw too,
    // which is why both stay outside this block.
    if (error instanceof MissingEnvError) return <ConfigError variable={error.variable} />;
    throw error;
  }
  if (context.state === 'signed_out') redirect('/login');
  if (context.state === 'no_builder') return <AccountNotLinked email={context.email} />;
  if (!lead) notFound(); // missing, or RLS says it isn't this Builder's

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
        <h1 style={{ fontSize: 22, margin: '0 0 4px' }}>{lead.category || 'Uncategorized'}</h1>
        <p style={{ fontSize: 12, color: C.faint, margin: '0 0 20px' }}>
          {new Date(lead.created_at).toLocaleString()} · {lead.status.replace('_', ' ')}
        </p>

        {/* Photos */}
        {lead.photos.length > 0 && (
          <section style={{ marginBottom: 20 }}>
            <h2 style={{ fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', color: C.blue, margin: '0 0 10px' }}>
              Photos
            </h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
              {lead.photos.map(p => (
                <figure key={p.id} style={{ margin: 0 }}>
                  {p.signedUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={p.signedUrl}
                      alt={p.kind || 'Job photo'}
                      style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 10, border: `1px solid ${C.border}`, display: 'block' }}
                    />
                  ) : (
                    <div style={{ width: '100%', aspectRatio: '1', borderRadius: 10, border: `1px solid ${C.border}`, background: C.surf, display: 'grid', placeItems: 'center', fontSize: 11, color: C.faint }}>
                      unavailable
                    </div>
                  )}
                  <figcaption style={{ fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', color: C.faint, marginTop: 4 }}>
                    {p.kind || 'photo'}
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>
        )}

        {/* Customer note */}
        {lead.note && (
          <section style={{ marginBottom: 20 }}>
            <h2 style={{ fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', color: C.blue, margin: '0 0 10px' }}>
              What they said
            </h2>
            <div style={{ background: C.surf, borderLeft: `2px solid ${C.orange}`, borderRadius: '0 10px 10px 0', padding: '12px 14px' }}>
              <p style={{ fontSize: 14, color: C.muted, margin: 0, lineHeight: 1.6 }}>{lead.note}</p>
            </div>
          </section>
        )}

        {/* Contact */}
        <section style={{ marginBottom: 20 }}>
          <h2 style={{ fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', color: C.blue, margin: '0 0 10px' }}>
            Contact
          </h2>
          <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, padding: 14, fontSize: 14, lineHeight: 1.8 }}>
            <div>{lead.client?.name || <span style={{ color: C.faint }}>No name given</span>}</div>
            {lead.client?.email && (
              <a href={`mailto:${lead.client.email}`} style={{ color: C.blue, textDecoration: 'none', display: 'block' }}>
                {lead.client.email}
              </a>
            )}
            {lead.client?.phone && (
              <a href={`tel:${lead.client.phone}`} style={{ color: C.blue, textDecoration: 'none', display: 'block' }}>
                {lead.client.phone}
              </a>
            )}
          </div>
        </section>

        {/* Analysis — populated by Stage 2 */}
        <section>
          <h2 style={{ fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', color: C.blue, margin: '0 0 10px' }}>
            Sturdy&apos;s read
          </h2>
          <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, padding: 14 }}>
            {lead.analysis ? (
              <>
                <p style={{ fontSize: 14, color: C.text, margin: '0 0 8px', lineHeight: 1.6 }}>{lead.analysis.summary}</p>
                {lead.analysis.structured_json?.observed_conditions?.length ? (
                  <AnalysisList title="Visible" items={lead.analysis.structured_json.observed_conditions} />
                ) : null}
                {lead.analysis.structured_json?.likely_scope?.length ? (
                  <AnalysisList title="Likely scope" items={lead.analysis.structured_json.likely_scope} />
                ) : null}
                {lead.analysis.structured_json?.unknowns?.length ? (
                  <AnalysisList title="Confirm on site" items={lead.analysis.structured_json.unknowns} warning />
                ) : null}
                {lead.analysis.structured_json?.safety_concerns?.length ? (
                  <AnalysisList title="Safety flags" items={lead.analysis.structured_json.safety_concerns} warning />
                ) : null}
                {lead.analysis.confidence !== null && (
                  <div style={{ fontSize: 11, color: C.faint, marginTop: 12 }}>
                    Confidence {Math.round(lead.analysis.confidence * 100)}%
                    {lead.analysis.structured_json?.recommended_next_step === 'site_visit' && (
                      <span style={{ color: '#D9A24A' }}> · Site visit recommended</span>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p style={{ fontSize: 13, color: C.faint, margin: 0, lineHeight: 1.6 }}>
                No read yet. New intake is analyzed automatically, or start it here.
              </p>
            )}
            {lead.status !== 'analyzing' && (
              <AnalyzeLeadButton leadId={lead.id} hasAnalysis={Boolean(lead.analysis)} />
            )}
            {lead.status === 'analyzing' && (
              <AnalysisPoller />
            )}
          </div>
        </section>

        {/* Draft estimate — Stage 3. Always a draft: nothing here sends. */}
        <section style={{ marginTop: 20 }}>
          <h2 style={{ fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', color: C.blue, margin: '0 0 10px' }}>
            Draft estimate
          </h2>
          <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, padding: 14 }}>
            {lead.estimate ? (
              <>
                {lead.estimate.project_summary && (
                  <p style={{ fontSize: 14, color: C.text, margin: '0 0 12px', lineHeight: 1.6 }}>
                    {lead.estimate.project_summary}
                  </p>
                )}
                {lead.estimate.line_items.map(item => (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
                      gap: 12, padding: '8px 0', borderBottom: `1px solid ${C.border}`,
                    }}
                  >
                    <div>
                      <p style={{ fontSize: 13, color: '#C8D0D8', margin: '0 0 2px', lineHeight: 1.5 }}>
                        {item.description}
                      </p>
                      <span style={{ fontSize: 10, color: C.faint, letterSpacing: 1, textTransform: 'uppercase' }}>
                        {item.quantity} {item.unit} · {item.category}
                      </span>
                    </div>
                    <span style={{ fontSize: 13, color: C.text, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                      {money(item.quantity * item.unit_cost_cents)}
                    </span>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', paddingTop: 12 }}>
                  <span style={{ fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', color: C.faint }}>
                    {markupApplies(lead.estimate.line_items)
                      ? `Total · incl. ${Number(lead.estimate.markup_pct)}% on labour`
                      : 'Total'}
                  </span>
                  <span style={{ fontSize: 22, color: C.orange, fontVariantNumeric: 'tabular-nums' }}>
                    {money(estimateTotalCents(lead.estimate.line_items, Number(lead.estimate.markup_pct)))}
                  </span>
                </div>
                {lead.estimate.deposit_amount_cents > 0 && (
                  <div
                    style={{
                      marginTop: 10, padding: '9px 11px', borderRadius: 8,
                      border: '1px solid rgba(217,162,74,.35)',
                      background: 'rgba(217,162,74,.08)',
                      display: 'flex', justifyContent: 'space-between', gap: 12,
                    }}
                  >
                    <span style={{ fontSize: 11, color: '#D9A24A' }}>
                      {Number(lead.estimate.deposit_percent)}% deposit required before scheduling
                    </span>
                    <strong style={{ fontSize: 12, color: '#D9A24A' }}>
                      {money(lead.estimate.deposit_amount_cents)}
                    </strong>
                  </div>
                )}
                {lead.estimate.notes && (
                  <p style={{ fontSize: 12, color: C.faint, margin: '10px 0 0', lineHeight: 1.5 }}>
                    {lead.estimate.notes}
                  </p>
                )}
                {lead.estimate.scope_notes && (
                  // Work the estimator decided against, and why. Builder-only —
                  // this is deliberately not in `notes`, which the homeowner
                  // reads on the quote.
                  <div
                    style={{
                      marginTop: 14, paddingTop: 12, borderTop: `1px solid ${C.border}`,
                    }}
                  >
                    <div style={{ fontSize: 10, letterSpacing: 2, textTransform: 'uppercase', color: C.blue, marginBottom: 6 }}>
                      Not priced · only you see this
                    </div>
                    {lead.estimate.scope_notes.split('\n').filter(Boolean).map((row, i) => (
                      <p key={i} style={{ fontSize: 12, color: C.muted, margin: '0 0 5px', lineHeight: 1.5 }}>
                        {row}
                      </p>
                    ))}
                  </div>
                )}
                {lead.quote ? (
                  <QuoteStatus
                    quote={lead.quote}
                    invoice={lead.invoice}
                    builderSlug={context.builder.slug}
                  />
                ) : (
                  <>
                    <p style={{ fontSize: 11, color: C.faint, margin: '12px 0 0' }}>
                      Draft — nothing is sent until you approve it.
                    </p>
                    {/* Stage 4: the approval gate. Everything above this line is
                        private; pressing it is what puts a price in front of a
                        customer. */}
                    <SendQuoteButton estimateId={lead.estimate.id} />
                  </>
                )}
              </>
            ) : (
              <p style={{ fontSize: 13, color: C.faint, margin: 0, lineHeight: 1.6 }}>
                {lead.status === 'needs_visit'
                  ? 'The read wasn’t confident enough to price this on its own.'
                  : 'No draft yet. Sturdy prices the job from the read above; you review every line.'}
              </p>
            )}
            <DraftEstimateButton
              leadId={lead.id}
              hasEstimate={Boolean(lead.estimate)}
              needsVisit={lead.status === 'needs_visit' && Boolean(lead.analysis)}
              initialRequiresMultipleVisits={
                lead.estimate?.requires_multiple_visits ?? lead.requires_multiple_visits
              }
              disabled={!lead.analysis}
              disabledReason={!lead.analysis ? 'Analyze the photos first.' : undefined}
            />
          </div>
        </section>
      </div>
    </main>
  );
}

/**
 * Stage 5, from the Builder's side: what has happened to the quote since they
 * sent it.
 *
 * "Sent, opened four times, not accepted" is a follow-up trigger — the single
 * most valuable thing this page can tell a contractor. And a change request has
 * to appear here, loudly: a customer who asked for something different and got
 * silence is a lost job.
 */
function QuoteStatus({
  quote,
  invoice,
  builderSlug,
}: {
  quote: LeadQuote;
  invoice: LeadInvoice | null;
  builderSlug: string;
}) {
  const accepted = Boolean(quote.accepted_at);
  const expired = !accepted && quote.expires_at ? new Date(quote.expires_at) <= new Date() : false;

  const label = accepted
    ? 'Accepted'
    : expired
      ? 'Expired'
      : quote.viewed_count > 0
        ? `Opened ${quote.viewed_count} time${quote.viewed_count === 1 ? '' : 's'}`
        : 'Sent — not opened yet';
  const tone = accepted ? '#3DAE6B' : expired ? '#D9A24A' : C.blue;

  return (
    <div style={{ marginTop: 14, borderTop: `1px solid ${C.border}`, paddingTop: 12 }}>
      <p style={{ fontSize: 11, letterSpacing: 1.4, textTransform: 'uppercase', color: tone, margin: '0 0 8px' }}>
        {label}
      </p>

      {accepted && (
        <p style={{ fontSize: 13, color: C.text, margin: '0 0 8px', lineHeight: 1.6 }}>
          Signed by {quote.acceptance_sig_name || 'the customer'} on{' '}
          {new Date(quote.accepted_at as string).toLocaleString()}.
          {quote.photo_consent
            ? ' They agreed you can use photos of this work.'
            : ' They did not agree to photo use — don’t post this one.'}
        </p>
      )}

      {quote.change_request_note && (
        <div
          style={{
            background: C.surf, borderLeft: `2px solid #D9A24A`, borderRadius: '0 10px 10px 0',
            padding: '10px 12px', margin: '0 0 10px',
          }}
        >
          <p style={{ fontSize: 10, letterSpacing: 1.2, textTransform: 'uppercase', color: '#D9A24A', margin: '0 0 4px' }}>
            They asked for a change
          </p>
          <p style={{ fontSize: 13, color: C.muted, margin: 0, lineHeight: 1.6 }}>
            {quote.change_request_note}
          </p>
        </div>
      )}

      <QuoteLink builderSlug={builderSlug} quoteSlug={quote.public_slug} />

      {!accepted && !expired && quote.expires_at && (
        <p style={{ fontSize: 11, color: C.faint, margin: '8px 0 0' }}>
          Holds until {new Date(quote.expires_at).toLocaleDateString()}.
        </p>
      )}

      {/* Only once the customer has agreed. Billing for work nobody accepted is
          the one thing this feature must not put a button on. */}
      {accepted && (
        <InvoiceJob quoteId={quote.id} invoice={invoice} builderSlug={builderSlug} />
      )}
    </div>
  );
}

/** Integer cents → display dollars. */
function money(cents: number): string {
  return `$${(Math.round(cents) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function AnalysisList({ title, items, warning = false }: { title: string; items: string[]; warning?: boolean }) {
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: 'uppercase', color: warning ? '#D9A24A' : C.faint }}>
        {title}
      </div>
      <ul style={{ color: C.muted, fontSize: 12, lineHeight: 1.55, margin: '5px 0 0', paddingLeft: 18 }}>
        {items.map((item, index) => <li key={`${title}-${index}`}>{item}</li>)}
      </ul>
    </div>
  );
}
