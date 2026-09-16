import { estimateTotalCents, usesTieredMaterials, type PricedLine } from '@/lib/pricing/total';

/**
 * Turn the lines of an accepted estimate into the lines of an invoice.
 *
 * THE INVOICE MUST EQUAL THE ACCEPTED QUOTE, TO THE CENT. The customer signed a
 * number. Anything else is a conversation the Builder should never have to have,
 * and on a signed acceptance it is arguably not a bill they owe.
 *
 * That is harder than multiplying each line, because the quote's own total is
 * rounded ONCE over the marked-up subtotal (lib/pricing/total.ts), not per line.
 * Marking up line by line and summing drifts by up to half a cent per line in
 * the other direction. So the authoritative number is computed first, and the
 * lines are made to sum to it.
 *
 * EVERY LINE BECOMES QUANTITY 1. Not a simplification — it is what this
 * Builder's invoices actually look like. #798:
 *
 *   Interior Dry Wall & Wall Repairs   1   $575.00
 *   Front Gutter Repair                1   $125.00
 *
 * Nothing on it says "3 hr". Hours are how the estimator reached a number when
 * it had no book price; they are not something a customer is billed for, and
 * carrying them onto the invoice would put the arithmetic back in front of the
 * person it was removed from. Collapsing also makes the cent-exact reconciliation
 * below possible at all: with a quantity of 3, no integer unit cost can express
 * an arbitrary line value.
 */

export type EstimateLine = PricedLine & {
  description: string;
  unit: string;
};

export type InvoiceLineDraft = {
  description: string;
  quantity: number;
  unit: string;
  unit_cost_cents: number;
  category: string | null;
  /** Defaults false. Tax treatment is the Builder's, per line — see 0017. */
  taxable: boolean;
  position: number;
};

/**
 * @param markupPct The estimate's labour margin. Applies only to lines that are
 *                  not already at a customer price — see lib/pricing/total.ts.
 */
export function invoiceLinesFromEstimate(
  items: EstimateLine[],
  markupPct: number
): InvoiceLineDraft[] {
  if (items.length === 0) return [];

  const tiered = usesTieredMaterials(items);
  const multiplier = 1 + Number(markupPct || 0) / 100;

  const isFinal = (item: EstimateLine) =>
    tiered &&
    (item.at_customer_price === true ||
      (item.category === 'materials' && item.cost_cents != null));

  const drafts = items.map((item, position) => {
    const raw = Math.round(item.quantity * item.unit_cost_cents);
    return {
      description: item.description,
      quantity: 1,
      unit: 'job',
      unit_cost_cents: isFinal(item) ? raw : Math.round(raw * multiplier),
      category: item.category ?? null,
      taxable: false,
      position,
    };
  });

  // Reconcile against the one number the customer actually agreed to. The gap
  // is a cent or two at most — and zero whenever every line is already at a
  // customer price, which is every task-priced job — but "a cent or two" on a
  // document someone can add up is exactly the kind of thing that costs a
  // contractor an afternoon.
  const target = estimateTotalCents(items, markupPct);
  const sum = drafts.reduce((total, d) => total + d.unit_cost_cents, 0);
  const residual = target - sum;

  if (residual !== 0) {
    // Onto the largest line, where a cent is least visible as a proportion of
    // the number beside it. Never onto a separate "adjustment" line: the
    // customer already accepted this total and does not need it itemised.
    let largest = 0;
    for (let i = 1; i < drafts.length; i++) {
      if (drafts[i].unit_cost_cents > drafts[largest].unit_cost_cents) largest = i;
    }
    drafts[largest].unit_cost_cents = Math.max(0, drafts[largest].unit_cost_cents + residual);
  }

  return drafts;
}
