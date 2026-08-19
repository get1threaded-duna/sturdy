/**
 * One place that decides what a job costs.
 *
 * Three surfaces show this number — the Builder's lead page, the customer's
 * quote page, and the PDF. A customer and a contractor reading different totals
 * for the same job is the worst possible bug in this product, so they all call
 * this and none of them do their own arithmetic.
 *
 * Two markups now exist. `markup_pct` on the estimate is the LABOUR margin.
 * Materials carry their own tiered markup (lib/pricing/materials.ts), applied
 * once at draft time and stored in `unit_cost_cents`, with the true cost kept
 * in `cost_cents` so the Builder can still see what they paid.
 *
 * Applying the labour margin over materials as well would double-charge the
 * tiered markup that is already baked in.
 */

export type PricedLine = {
  category: string;
  quantity: number;
  unit_cost_cents: number;
  /** True cost, set only on materials priced under the tiered scheme. */
  cost_cents?: number | null;
};

const lineValue = (item: PricedLine) => Math.round(item.quantity * item.unit_cost_cents);

/**
 * Estimates written before tiered materials markup stored materials at true
 * cost and expected the labour margin to cover everything. Their totals must
 * not move: one of them is hash-pinned to a signed acceptance, and silently
 * repricing a contract is exactly what that hash exists to prevent.
 *
 * `cost_cents` on a materials line is the marker that a draft was priced the
 * new way. An estimate with no materials at all reads as legacy and lands on
 * the same number either way, so the ambiguity is harmless.
 */
export function usesTieredMaterials(items: PricedLine[]): boolean {
  return items.some(item => item.category === 'materials' && item.cost_cents != null);
}

/** What the customer owes. */
export function estimateTotalCents(items: PricedLine[], markupPct: number): number {
  const multiplier = 1 + Number(markupPct || 0) / 100;

  if (!usesTieredMaterials(items)) {
    const subtotal = items.reduce((sum, item) => sum + lineValue(item), 0);
    return Math.round(subtotal * multiplier);
  }

  let labour = 0;
  let materials = 0;
  for (const item of items) {
    if (item.category === 'materials') materials += lineValue(item);
    else labour += lineValue(item);
  }
  return Math.round(labour * multiplier) + materials;
}

/**
 * What the Builder keeps, in cents. Labour margin plus the tiered materials
 * markup already baked into the lines.
 */
export function estimateMarginCents(items: PricedLine[], markupPct: number): number {
  const cost = items.reduce(
    (sum, item) => sum + Math.round(item.quantity * (item.cost_cents ?? item.unit_cost_cents)),
    0
  );
  return estimateTotalCents(items, markupPct) - cost;
}
