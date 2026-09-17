'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { readError } from '@/lib/api-response';

/**
 * Stage 6, as a button: raise the invoice, then send it.
 *
 * TWO PRESSES, NOT ONE. Creating and sending are deliberately separate, the
 * same way drafting and quoting are. An invoice is created from the accepted
 * quote and the Builder looks at it before a customer can; collapsing that into
 * one tap would make "bill my customer" a single accidental press on a phone in
 * a van.
 *
 * As everywhere else in this project, sending produces a LINK TO COPY. Sturdy
 * does not message a contractor's customer on their behalf.
 */
export function InvoiceJob({
  quoteId,
  invoice,
  builderSlug,
}: {
  quoteId: string;
  /** The invoice already raised for this job, if any. */
  invoice: {
    id: string;
    number: number;
    status: string;
    public_slug: string | null;
    total_cents: number;
    amount_paid_cents: number;
  } | null;
  builderSlug: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  async function post(path: string, body?: unknown) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(path, {
        method: 'POST',
        ...(body === undefined
          ? {}
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      if (!response.ok) throw new Error(await readError(response, 'That didn’t work. Try again.'));
      // Re-read from the server rather than trusting a local guess at the new
      // state: the endpoints are idempotent and may hand back an invoice that
      // already existed, so the page should show what IS, not what we assumed.
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const url = invoice?.public_slug
    ? `${typeof window === 'undefined' ? '' : window.location.origin}/p/${builderSlug}/i/${invoice.public_slug}`
    : '';

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Copy failed — select the link and copy it manually.');
    }
  }

  const button = (label: string, onClick: () => void, outlined = false) => (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      style={{
        background: outlined ? 'none' : busy ? '#1E2530' : '#C05621',
        color: outlined ? (busy ? '#8899AA' : '#D9A24A') : busy ? '#8899AA' : '#F5EEE8',
        border: outlined ? `1px solid ${busy ? '#1E2530' : '#D9A24A'}` : 0,
        borderRadius: 7, padding: '8px 12px', fontSize: 11, fontWeight: 700,
        letterSpacing: 1, textTransform: 'uppercase', cursor: busy ? 'wait' : 'pointer',
      }}
    >
      {busy ? 'Working…' : label}
    </button>
  );

  return (
    <div style={{ marginTop: 14, borderTop: '1px solid #1E2530', paddingTop: 12 }}>
      <p style={{ fontSize: 11, letterSpacing: 1.4, textTransform: 'uppercase', color: '#4A90D9', margin: '0 0 8px' }}>
        {invoice ? `Invoice #${invoice.number}` : 'Invoice'}
        {invoice?.status === 'paid' ? ' \u00b7 paid' : ''}
      </p>

      {!invoice && (
        <>
          <p style={{ fontSize: 12, color: '#8899AA', margin: '0 0 8px', lineHeight: 1.6 }}>
            Bills this job at the price your customer accepted. You&apos;ll see it before
            they do.
          </p>
          {button('Raise invoice', () => post(`/api/quotes/${encodeURIComponent(quoteId)}/invoice`))}
        </>
      )}

      {invoice && !invoice.public_slug && (
        <>
          <p style={{ fontSize: 12, color: '#8899AA', margin: '0 0 8px', lineHeight: 1.6 }}>
            Draft — only you can see it. Sending makes it readable at a private link.
          </p>
          {button('Send invoice', () => post(`/api/invoices/${encodeURIComponent(invoice.id)}/send`))}
        </>
      )}

      {invoice?.public_slug && (
        <>
          <p style={{ fontSize: 12, color: '#8899AA', margin: '0 0 8px', wordBreak: 'break-all', lineHeight: 1.5 }}>
            {url}
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {button(copied ? 'Copied' : 'Copy link', copy)}
            {/* Only a SENT invoice can take a payment. recordPayment refuses a
                draft or a void one, so offering the button anywhere else gives
                a control whose only outcome is an error message. */}
            {invoice.status === 'sent' &&
              button(
                'Mark paid',
                // The TOTAL paid, not an amount to add — a retried request must
                // never record the same payment twice. See recordPayment.
                () =>
                  post(`/api/invoices/${encodeURIComponent(invoice.id)}/payment`, {
                    amountPaidCents: invoice.total_cents,
                  }),
                true
              )}
          </div>
          <p style={{ fontSize: 11, color: '#8899AA', margin: '8px 0 0', lineHeight: 1.6 }}>
            {invoice.status === 'paid'
              ? 'Paid in full. The customer\u2019s copy says so too.'
              : 'Text or email this to your customer. It does not expire \u2014 a bill they can still open is a bill they can still pay.'}
          </p>
        </>
      )}

      {error && <p role="alert" style={{ color: '#D9A24A', fontSize: 11, margin: '8px 0 0' }}>{error}</p>}
    </div>
  );
}
