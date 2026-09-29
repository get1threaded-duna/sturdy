import { notFound } from 'next/navigation';
import { formatMoney } from '@/lib/quotes';
import { getPublicInvoice } from '@/lib/invoices/public';
import { amountDueCents } from '@/lib/invoices/total';

// Stage 6 — the customer's invoice.
//
// Same warm/light portal shell as the quote page, deliberately: a customer who
// accepted a quote on their phone should recognise the bill that follows it.
//
// TWO THINGS DIFFER FROM THE QUOTE, both on purpose.
//
//  1. PER-LINE AMOUNTS. A quote sells a job and shows one number. An invoice is
//     checked, filed, and sometimes handed to an accountant, and #798 itemises
//     every line. Hiding the breakdown on a bill reads as something to hide.
//  2. NO EXPIRY AND NO ASK. There is nothing to accept — the work is done. A
//     quote goes stale because a price stops being offered; a bill does not
//     stop being owed, and a customer must be able to open it months later.
//
// Reading goes through get_public_invoice (0018, SECURITY DEFINER), so this
// route holds no elevated credential. Unknown, wrong-builder, and still-a-draft
// are all a bare 404 — that URL is the only credential there is.
//
// Next 16: `params` is async.

export const dynamic = 'force-dynamic';

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

export default async function PublicInvoicePage({
  params,
}: {
  params: Promise<{ builderSlug: string; invoiceSlug: string }>;
}) {
  const { builderSlug, invoiceSlug } = await params;

  const data = await getPublicInvoice(builderSlug, invoiceSlug);
  if (!data) notFound();

  const { builder, invoice, line_items: items } = data;
  const accent =
    typeof builder.brand_tokens?.accent === 'string' ? (builder.brand_tokens.accent as string) : null;

  const paid = invoice.status === 'paid';
  // Totals come from the row, not recomputed here. They were fixed when the
  // invoice was issued, and a page that does its own arithmetic is a page that
  // can disagree with the document the customer was sent.
  const due = amountDueCents(invoice.total_cents, invoice.amount_paid_cents);
  const partPaid = invoice.amount_paid_cents > 0;

  return (
    <main className="portal-shell" style={accent ? { ['--accent' as string]: accent } : undefined}>
      <header className="portal-header">
        {builder.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={builder.logo_url} alt="" className="logo" />
        ) : null}
        <span className="biz">{builder.business_name}</span>
      </header>

      <div className="inv-head">
        <h1 className="h1">Invoice #{invoice.number}</h1>
        {invoice.issued_at ? <p className="inv-date">{formatDate(invoice.issued_at)}</p> : null}
      </div>

      {invoice.customer_name ? <p className="body">Billed to {invoice.customer_name}.</p> : null}

      <section className="card">
        <h2 className="h2">Work completed</h2>
        <ul className="inv-lines">
          {items.map((item, i) => (
            <li className="inv-line" key={i}>
              <span className="inv-line-desc">{item.description}</span>
              <span className="inv-line-amt">
                {formatMoney(Math.round(item.quantity * item.unit_cost_cents))}
              </span>
            </li>
          ))}
        </ul>

        {/* Subtotal and tax appear only when tax applies. On a bill with no tax
            — which is most of this business's work — a "$0.00 tax" row is a
            question the customer did not need to have raised. */}
        {invoice.tax_cents > 0 ? (
          <>
            <div className="inv-sub">
              <span>Subtotal</span>
              <span>{formatMoney(invoice.subtotal_cents)}</span>
            </div>
            <div className="inv-sub">
              <span>Sales tax ({(invoice.tax_rate_bps / 100).toFixed(2)}%)</span>
              <span>{formatMoney(invoice.tax_cents)}</span>
            </div>
          </>
        ) : null}

        <div className="inv-total">
          <span>Total</span>
          <span className="inv-total-value">{formatMoney(invoice.total_cents)}</span>
        </div>

        {partPaid ? (
          <>
            <div className="inv-sub">
              <span>Already paid</span>
              <span>−{formatMoney(invoice.amount_paid_cents)}</span>
            </div>
            <div className="inv-total">
              <span>{paid ? 'Paid in full' : 'Balance due'}</span>
              <span className="inv-total-value">{formatMoney(due)}</span>
            </div>
          </>
        ) : null}
      </section>

      {invoice.notes ? (
        <section className="card">
          <h2 className="h2">Notes</h2>
          <p className="inv-notes">{invoice.notes}</p>
        </section>
      ) : null}

      {paid ? (
        <p className="inv-status inv-paid">
          Paid{invoice.paid_at ? ` on ${formatDate(invoice.paid_at)}` : ''}. Thank you.
        </p>
      ) : (
        <p className="inv-status">
          {invoice.due_at ? `Payment due by ${formatDate(invoice.due_at)}. ` : ''}
          Questions about this invoice? Reply to the message that brought you here.
        </p>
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
        .inv-head {
          display: flex; align-items: baseline; justify-content: space-between;
          gap: 12px; flex-wrap: wrap; margin-bottom: 8px;
        }
        .h1 { font-size: 26px; line-height: 1.2; letter-spacing: -0.02em; margin: 0; }
        .inv-date { font-size: 14px; color: var(--muted); margin: 0; }
        .h2 { font-size: 15px; font-weight: 600; margin: 0 0 12px; }
        .body { font-size: 15px; line-height: 1.55; color: var(--muted); margin: 0 0 20px; }
        .card {
          background: var(--surface); border: 1px solid var(--line);
          border-radius: var(--radius); padding: 16px; margin-bottom: 14px;
        }
        .inv-lines { list-style: none; margin: 0; padding: 0; }
        .inv-line {
          display: flex; align-items: baseline; justify-content: space-between;
          gap: 16px; padding: 12px 0; border-bottom: 1px solid var(--line);
        }
        .inv-line:first-child { padding-top: 0; }
        .inv-line:last-child { border-bottom: 0; padding-bottom: 0; }
        .inv-line-desc { font-size: 15px; line-height: 1.5; }
        .inv-line-amt {
          font-size: 15px; white-space: nowrap;
          font-variant-numeric: tabular-nums;
        }
        .inv-sub {
          display: flex; align-items: baseline; justify-content: space-between;
          margin-top: 10px; font-size: 14px; color: var(--muted);
          font-variant-numeric: tabular-nums;
        }
        .inv-total {
          display: flex; align-items: baseline; justify-content: space-between;
          margin-top: 14px; padding-top: 14px; border-top: 2px solid var(--ink);
          font-size: 15px; font-weight: 600;
        }
        .inv-total-value {
          font-size: 26px; letter-spacing: -0.02em;
          font-variant-numeric: tabular-nums; color: var(--accent);
        }
        .inv-notes { font-size: 14px; line-height: 1.65; color: var(--muted); margin: 0; white-space: pre-wrap; }
        .inv-status { font-size: 14px; color: var(--muted); text-align: center; margin: 18px 0 0; line-height: 1.55; }
        .inv-paid { color: var(--accent); font-weight: 600; }
        .portal-foot { font-size: 12px; color: var(--muted); text-align: center; margin: 28px 0 0; opacity: 0.75; }
      `}</style>
    </main>
  );
}
