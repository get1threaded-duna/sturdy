import { after } from 'next/server';
import { notFound } from 'next/navigation';
import { formatMoney, getPublicQuote, quoteTotalCents, recordQuoteView } from '@/lib/quotes';
import { AcceptQuote } from './AcceptQuote';

// Stage 4 — the branded quote page.
//
// This is the first Sturdy surface a homeowner sees with a price on it, and it
// arrives by text message. So: no login, mobile-first, warm/light per the
// portal's build conventions — deliberately not the dark Builder chrome.
//
// Reading goes through a SECURITY DEFINER function (migration 0008), so this
// route holds no elevated credential. An unknown, unsent, or expired slug is a
// 404 with no hint about which — that URL is the only credential there is.
//
// Next 16: `params` is async.

export const dynamic = 'force-dynamic';

function formatQty(quantity: number, unit: string): string {
  const n = Number.isInteger(quantity) ? String(quantity) : quantity.toFixed(2);
  return `${n} ${unit}`;
}

export default async function PublicQuotePage({
  params,
}: {
  params: Promise<{ builderSlug: string; quoteSlug: string }>;
}) {
  const { builderSlug, quoteSlug } = await params;

  const data = await getPublicQuote(builderSlug, quoteSlug);
  if (!data) notFound();

  // Counted after the response. "Viewed 3 times, not accepted" is a follow-up
  // trigger for the Builder, but a homeowner should never wait on a tally.
  after(() => recordQuoteView(builderSlug, quoteSlug));

  const { builder, estimate, line_items: items, quote } = data;
  const markup = Number(estimate.markup_pct ?? 0);
  const total = quoteTotalCents(items, markup);
  const accent =
    typeof builder.brand_tokens?.accent === 'string' ? (builder.brand_tokens.accent as string) : null;

  const expires = quote.expires_at ? new Date(quote.expires_at) : null;
  const accepted = Boolean(quote.accepted_at);

  return (
    <main className="portal-shell" style={accent ? { ['--accent' as string]: accent } : undefined}>
      <header className="portal-header">
        {builder.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={builder.logo_url} alt="" className="logo" />
        ) : null}
        <span className="biz">{builder.business_name}</span>
      </header>

      <h1 className="h1">Your quote</h1>
      <p className="body">
        {estimate.customer_name ? `Prepared for ${estimate.customer_name}. ` : ''}
        Here&apos;s what the work involves and what it costs. Questions are welcome — just
        reply to the message that brought you here.
      </p>

      {estimate.project_summary ? (
        <section className="card">
          <h2 className="h2">The work</h2>
          <p className="quote-summary">{estimate.project_summary}</p>
        </section>
      ) : null}

      <section className="card">
        <h2 className="h2">What&apos;s included</h2>
        <ul className="quote-lines">
          {items.map((item, i) => (
            <li className="quote-line" key={i}>
              <div className="quote-line-main">
                <span className="quote-line-desc">{item.description}</span>
                <span className="quote-line-qty">{formatQty(item.quantity, item.unit)}</span>
              </div>
            </li>
          ))}
        </ul>
        <div className="quote-total">
          <span>Total</span>
          {/* Tabular numerals: money should line up, per the design system. */}
          <span className="quote-total-value">{formatMoney(total)}</span>
        </div>
        {Number(estimate.deposit_amount_cents ?? 0) > 0 ? (
          <div
            style={{
              marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)',
              display: 'flex', justifyContent: 'space-between', gap: 12,
              fontSize: 14, color: 'var(--muted)',
            }}
          >
            <span>{Number(estimate.deposit_percent)}% deposit required before scheduling</span>
            <strong style={{ color: 'var(--ink)', whiteSpace: 'nowrap' }}>
              {formatMoney(Number(estimate.deposit_amount_cents))}
            </strong>
          </div>
        ) : null}
      </section>

      {estimate.notes ? (
        <section className="card">
          <h2 className="h2">Good to know</h2>
          <p className="quote-notes">{estimate.notes}</p>
        </section>
      ) : null}

      {accepted ? (
        <p className="quote-status quote-accepted">You accepted this quote. We&apos;ll be in touch.</p>
      ) : (
        <>
          {/* Stage 5. The ask comes after the price and the details, never before:
              nobody signs above the number they're agreeing to. */}
          <AcceptQuote
            builderSlug={builderSlug}
            quoteSlug={quoteSlug}
            businessName={builder.business_name}
          />
          {expires ? (
            <p className="quote-status">
              This quote holds until{' '}
              {expires.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}.
            </p>
          ) : null}
        </>
      )}

      <p className="portal-foot">Powered by Sturdy</p>

      <style>{`
        :root {
          --bg: #FAF7F2;
          --surface: #FFFFFF;
          --ink: #1C1A17;
          --muted: #6B6459;
          --line: #E6DFD4;
          --accent: #C2410C;
          --accent-soft: #FDF0E7;
          --radius: 14px;
        }
        * { box-sizing: border-box; }
        .portal-shell {
          font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif;
          background: var(--bg); color: var(--ink);
          min-height: 100vh; max-width: 560px; margin: 0 auto;
          padding: 20px 18px calc(48px + env(safe-area-inset-bottom));
        }
        .portal-header { display: flex; align-items: center; gap: 10px; margin-bottom: 22px; }
        .logo { height: 34px; width: auto; border-radius: 6px; }
        .biz { font-weight: 600; font-size: 16px; letter-spacing: -0.01em; }
        .h1 { font-size: 26px; line-height: 1.2; letter-spacing: -0.02em; margin: 0 0 8px; }
        .h2 { font-size: 15px; font-weight: 600; margin: 0 0 12px; }
        .body { font-size: 15px; line-height: 1.55; color: var(--muted); margin: 0 0 20px; }
        .card {
          background: var(--surface); border: 1px solid var(--line);
          border-radius: var(--radius); padding: 16px; margin-bottom: 14px;
        }
        .quote-summary { font-size: 15px; line-height: 1.6; margin: 0; }
        .quote-lines { list-style: none; margin: 0; padding: 0; }
        .quote-line { padding: 12px 0; border-bottom: 1px solid var(--line); }
        .quote-line:first-child { padding-top: 0; }
        .quote-line:last-child { border-bottom: 0; padding-bottom: 0; }
        .quote-line-main { display: flex; flex-direction: column; gap: 3px; }
        .quote-line-desc { font-size: 15px; line-height: 1.5; }
        .quote-line-qty { font-size: 13px; color: var(--muted); }
        .quote-total {
          display: flex; align-items: baseline; justify-content: space-between;
          margin-top: 16px; padding-top: 14px; border-top: 2px solid var(--ink);
          font-size: 15px; font-weight: 600;
        }
        .quote-total-value {
          font-size: 26px; letter-spacing: -0.02em;
          font-variant-numeric: tabular-nums; color: var(--accent);
        }
        .quote-notes { font-size: 14px; line-height: 1.65; color: var(--muted); margin: 0; white-space: pre-wrap; }
        .quote-status { font-size: 14px; color: var(--muted); text-align: center; margin: 18px 0 0; }
        .quote-accepted { color: var(--accent); font-weight: 600; }
        .portal-foot { font-size: 12px; color: var(--muted); text-align: center; margin: 28px 0 0; opacity: 0.75; }
      `}</style>
    </main>
  );
}
