import { describe, expect, it } from 'vitest';
import { paymentState } from '@/lib/invoices/payment';
import { amountDueCents } from '@/lib/invoices/total';

const $ = (dollars: number) => Math.round(dollars * 100);
const NOW = '2026-09-17T12:00:00.000Z';

// Marking paid is bookkeeping, not money movement. The Builder was paid in
// cash, card, cheque or transfer and is telling the system so. Getting it wrong
// does not lose a payment — it makes their books disagree with their bank.

describe('paymentState — absolute, never incremental', () => {
  // recordPayment(id, 5000) means "50 dollars has been paid IN TOTAL", never
  // "add 50 dollars". A double tap, a retry, a flaky connection — none of them
  // may record the same payment twice, and an increment API makes that failure
  // silent and permanent.
  it('applying the same payment twice lands on the same state', () => {
    const once = paymentState($(1050), $(525), NOW);
    const twice = paymentState($(1050), $(525), NOW);
    expect(twice).toEqual(once);
    expect(once.amount_paid_cents).toBe($(525));
  });

  it('settles the invoice when the full amount is recorded', () => {
    const state = paymentState($(1050), $(1050), NOW);
    expect(state.status).toBe('paid');
    expect(state.paid_at).toBe(NOW);
  });

  it('leaves a part payment open', () => {
    // 5 of the Builder's 40 invoices carry a prior payment, and his own notes
    // say "50% deposit required before scheduling".
    const state = paymentState($(1050), $(525), NOW);
    expect(state.status).toBe('sent');
    expect(state.paid_at).toBeNull();
    expect(amountDueCents($(1050), state.amount_paid_cents)).toBe($(525));
  });
});

describe('paymentState — the bounds that protect the books', () => {
  it('never stores more than the bill', () => {
    // An overpayment is a refund the Builder owes — a conversation, not a
    // column. Storing it would make every "paid" total in their books wrong.
    const state = paymentState($(100), $(150), NOW);
    expect(state.amount_paid_cents).toBe($(100));
    expect(state.status).toBe('paid');
  });

  it('never stores a negative payment', () => {
    expect(paymentState($(100), -$(50), NOW).amount_paid_cents).toBe(0);
  });

  it('reopens an invoice when the amount is corrected downward', () => {
    // A mistyped payment corrected down must not leave the invoice reading
    // paid. That is how a contractor stops chasing money they are still owed.
    const state = paymentState($(1050), $(525), NOW);
    expect(state.status).toBe('sent');
    expect(state.paid_at).toBeNull();
  });

  it('does not settle a zero-value invoice', () => {
    // Nothing owed is not the same as paid, and "paid" on a $0 bill is a row
    // that will be counted in revenue.
    expect(paymentState(0, 0, NOW).status).toBe('sent');
  });

  it('rounds a fractional amount to whole cents', () => {
    expect(paymentState($(100), 5000.6, NOW).amount_paid_cents).toBe(5001);
  });
});

describe('paymentState — a payment is exactly one of three shapes', () => {
  it.each([
    ['nothing paid', 0, 'sent', 0],
    ['part paid', $(525), 'sent', $(525)],
    ['paid in full', $(1050), 'paid', $(1050)],
  ] as const)('%s', (_label, paid, status, stored) => {
    const state = paymentState($(1050), paid, NOW);
    expect(state.status).toBe(status);
    expect(state.amount_paid_cents).toBe(stored);
  });
});
