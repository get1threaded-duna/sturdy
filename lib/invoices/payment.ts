import { createClient } from '@/lib/supabase/server';
import { amountDueCents } from '@/lib/invoices/total';

/**
 * Record what has been paid against an invoice.
 *
 * ABSOLUTE, NOT INCREMENTAL. `recordPayment(id, 5000)` means "50 dollars has
 * been paid in total", never "add 50 dollars". A press that lands twice — a
 * double tap, a retried request, a flaky connection — must not bill the
 * customer's payment twice, and an increment API makes that failure silent and
 * permanent. Setting the total is idempotent by construction.
 *
 * Marking paid is BOOKKEEPING, not money movement. Sturdy takes no payment
 * here; the Builder was paid by cash, card, cheque or transfer and is telling
 * the system so. Stripe deposits (Stage 5b) will write the same columns.
 */

/** The row state a given payment implies. Pure, so the rules are testable. */
export function paymentState(
  totalCents: number,
  amountPaidCents: number,
  now: string
): { amount_paid_cents: number; status: 'sent' | 'paid'; paid_at: string | null } {
  // Never negative, and never more than the bill. An overpayment is a refund
  // the Builder owes — a conversation, not a column — and storing it would make
  // every "paid" total in their books wrong by the excess.
  const paid = Math.max(0, Math.min(Math.round(amountPaidCents), Math.max(0, totalCents)));
  const settled = paid >= totalCents && totalCents > 0;
  return {
    amount_paid_cents: paid,
    // Back to 'sent' if the amount is reduced — a mistyped payment corrected
    // downward must reopen the invoice, not leave it reading paid.
    status: settled ? 'paid' : 'sent',
    paid_at: settled ? now : null,
  };
}

export type RecordPaymentResult =
  | { ok: true; amountPaidCents: number; dueCents: number; status: string }
  | { ok: false; status: number; error: string };

export async function recordPayment(
  invoiceId: string,
  amountPaidCents: number
): Promise<RecordPaymentResult> {
  const supabase = await createClient();

  const { data: invoice } = await supabase
    .from('invoices')
    .select('id, status, total_cents, paid_at')
    .eq('id', invoiceId)
    .maybeSingle();
  // Absent, or RLS says it is not theirs.
  if (!invoice) return { ok: false, status: 404, error: 'Invoice not found.' };

  if (invoice.status === 'draft') {
    return {
      ok: false,
      status: 409,
      error: 'Send this invoice before recording a payment against it.',
    };
  }
  if (invoice.status === 'void') {
    return { ok: false, status: 409, error: 'This invoice was voided.' };
  }

  const total = Number(invoice.total_cents);
  const next = paymentState(total, amountPaidCents, new Date().toISOString());
  // Keep the original settlement date when an invoice is already paid and the
  // amount has not changed it. Re-stamping would rewrite the date in the
  // Builder's books every time someone opened the page and pressed again.
  const paid_at =
    next.status === 'paid' ? ((invoice.paid_at as string | null) ?? next.paid_at) : null;

  const { error } = await supabase
    .from('invoices')
    .update({ ...next, paid_at })
    .eq('id', invoiceId);
  if (error) {
    console.error('recordPayment failed:', error.message);
    return { ok: false, status: 500, error: 'Could not record that payment. Please try again.' };
  }

  return {
    ok: true,
    amountPaidCents: next.amount_paid_cents,
    dueCents: amountDueCents(total, next.amount_paid_cents),
    status: next.status,
  };
}
