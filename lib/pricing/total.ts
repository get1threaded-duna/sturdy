/**
 * One place that decides what a job costs.
 *
 * Three surfaces show this number — the Builder's lead page, the customer's
 * quote page, and the PDF. A customer and a contractor reading different totals
 * for the same job is the worst possible bug in this product, so they all call
 * this and none of them do their own arithmetic.
 *
 * `markup_pct` on the estimate is the LABOUR margin: the step from what an hour
 * costs the Builder to what an hour is billed at. It applies to hourly labour
 * and to nothing else.
 *
 * Two kinds of line are ALREADY at the customer's price and must be added, not
 * multiplied:
 *
 *   * Materials, which carry their own tiered markup (lib/pricing/materials.ts)
 *     baked into unit_cost_cents, with true cost kept in `cost_cents`.
 *   * Anything flagged `at_customer_price` (0012) — a line priced from the
 *     Builder's price book, or a floor/rounding adjustment computed from the
 *     total. A price taken off a paid invoice has the Builder's margin inside
 *     it already; running the margin over it again charges it twice, which is
 *     how a $150 door became $203.
 */

export type PricedLine = {
  category: string;
  quantity: number;
  unit_cost_cents: number;
  /** True cost, set only on materials priced under the tiered scheme. */
  cost_cents?: number | null;
  /** unit_cost_cents is final: the labour margin does not apply. See 0012. */
  at_customer_price?: boolean | null;
};

/** A line the labour margin must not touch, whatever its category. */
const isFinalPrice = (item: PricedLine) =>
  item.at_customer_price === true || (item.category === 'materials' && item.cost_cents != null);

const lineValue = (item: PricedLine) => Math.round(item.quantity * item.unit_cost_cents);

/**
 * Estimates written before tiered materials markup stored materials at true
 * cost and expected the labour margin to cover everything. Their totals must
 * not move: one of them is hash-pinned to a signed acceptance, and silently
 * repricing a contract is exactly what that hash exists to prevent.
 *
 * `cost_cents` on a materials line, or an `at_customer_price` flag anywhere, is
 * the marker that a draft was priced the new way. An estimate with neither reads
 * as legacy and — having no pre-priced lines to mishandle — lands on the same
 * number either way, so the ambiguity is harmless.
 */
export function usesTieredMaterials(items: PricedLine[]): boolean {
  return items.some(isFinalPrice);
}

/**
 * Did the labour margin actually move this total?
 *
 * The lead page labelled every total "incl. 30% on labour" unconditionally,
 * which was true while all labour was hours x rate. On a quote built entirely
 * from the price book nothing is marked up — the Builder reads $175.00 beside a
 * claim that 30% is baked into it, and both cannot be right.
 *
 * Legacy estimates answer true: the markup did cover their whole subtotal.
 */
export function markupApplies(items: PricedLine[]): boolean {
  if (!usesTieredMaterials(items)) return true;
  return items.some(item => item.category !== 'materials' && !isFinalPrice(item));
}

/** What the customer owes. */
export function estimateTotalCents(items: PricedLine[], markupPct: number): number {
  const multiplier = 1 + Number(markupPct || 0) / 100;

  if (!usesTieredMaterials(items)) {
    const subtotal = items.reduce((sum, item) => sum + lineValue(item), 0);
    return Math.round(subtotal * multiplier);
  }

  let marked = 0;
  let final = 0;
  for (const item of items) {
    if (isFinalPrice(item)) final += lineValue(item);
    else marked += lineValue(item);
  }
  return Math.round(marked * multiplier) + final;
}

/**
 * What the Builder keeps, in cents. Labour margin plus the tiered materials
 * markup already baked into the lines.
 *
 * KNOWN GAP: a price-book line reports no margin. The book stores what the
 * customer paid, never what the work cost the Builder, so `cost_cents` is null
 * and the line's cost reads as its price. The number below is therefore a
 * FLOOR on real margin whenever a quote uses the book. Inventing a cost split
 * to make the figure look right would be worse than understating it; the fix
 * is a cost field on builder_tasks, not arithmetic here.
 */
export function estimateMarginCents(items: PricedLine[], markupPct: number): number {
  const cost = items.reduce(
    (sum, item) => sum + Math.round(item.quantity * (item.cost_cents ?? item.unit_cost_cents)),
    0
  );
  return estimateTotalCents(items, markupPct) - cost;
}
