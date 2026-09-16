/**
 * What an invoice comes to.
 *
 * Deliberately NOT lib/pricing/total.ts. That module answers "what should this
 * job cost", and applies a labour margin to work out the customer price from a
 * cost. An invoice line has already been through that: it is a SNAPSHOT of a
 * price the customer was quoted and accepted. Running a margin over it again
 * would be the $175-becomes-$203 bug in a place where the customer already
 * holds a signed copy of the other number.
 *
 * So there is exactly one rule here: add the lines up, then tax.
 */

export type InvoiceLine = {
  quantity: number;
  unit_cost_cents: number;
  /** Whether this line is subject to sales tax. Per line — see 0017. */
  taxable?: boolean | null;
};

const lineValue = (line: InvoiceLine) =>
  Math.round(line.quantity * line.unit_cost_cents);

/** Everything billed, before tax. */
export function invoiceSubtotalCents(lines: InvoiceLine[]): number {
  return lines.reduce((sum, line) => sum + lineValue(line), 0);
}

/** The part of the invoice sales tax applies to. */
export function taxableBaseCents(lines: InvoiceLine[]): number {
  return lines.filter(l => l.taxable === true).reduce((sum, l) => sum + lineValue(l), 0);
}

/**
 * Tax, in cents.
 *
 * Rate is BASIS POINTS — 6.3% is 630. Percent-as-integer cannot express that
 * rate, and it is one this Builder has actually charged.
 *
 * Rounded ONCE, over the whole taxable base, rather than per line. Rounding
 * each line and summing drifts by a cent per line against what the customer
 * gets if they check the arithmetic themselves, and being a few cents off on a
 * tax figure is the kind of thing that costs a contractor an argument.
 */
export function invoiceTaxCents(lines: InvoiceLine[], rateBps: number): number {
  const rate = Number(rateBps || 0);
  if (rate <= 0) return 0;
  return Math.round((taxableBaseCents(lines) * rate) / 10_000);
}

/** Subtotal plus tax. What the job cost, before anything already paid. */
export function invoiceTotalCents(lines: InvoiceLine[], rateBps: number): number {
  return invoiceSubtotalCents(lines) + invoiceTaxCents(lines, rateBps);
}

/**
 * What the customer still owes.
 *
 * Never negative. An overpayment is a refund the Builder owes, not a bill for a
 * negative amount, and showing "-$50.00 due" on an invoice is how a customer
 * decides to pay nothing and ask what it means. Surfacing the credit is a
 * separate job from stating the balance.
 */
export function amountDueCents(totalCents: number, amountPaidCents: number): number {
  return Math.max(0, totalCents - Math.max(0, amountPaidCents || 0));
}
