/**
 * Tiered materials markup.
 *
 * A contractor does not mark up a $12 box of anchors the way they mark up a
 * $2,400 furnace. 15% on the anchors is $1.80 nobody will ever question; 15% on
 * the furnace is $360 the customer can price-check on their phone in the
 * driveway. Same percentage, completely different conversation. So the rate
 * falls as the item gets dearer.
 *
 * BRACKETS, NOT TIERS. The obvious implementation — pick one rate by which band
 * the price falls in — inverts at every boundary:
 *
 *     $99 at 15%  = $113.85
 *     $101 at 12% = $113.12   <- the dearer item costs the customer LESS
 *
 * Instead each slice of the item's cost is marked at its own rate, the way tax
 * brackets work, running downhill. Every slice keeps a positive slope, so the
 * customer price rises monotonically with cost and there is nothing to explain
 * away. The effective rate glides from the top band toward the bottom one:
 *
 *     $40    -> 15.0%        $500   -> 12.6%
 *     $250   -> 13.2%        $2,000 -> 10.7%
 *
 * KEYED ON UNIT COST, not the line total. Ten sheets of drywall at $18 is a
 * $180 line, but each sheet is cheap and should be marked at the top rate — a
 * customer's suspicion attaches to the item, not to the row it sits in.
 */

export type MarkupBand = {
  /** Upper bound of this slice, in cents. Null means "everything above". */
  upToCents: number | null;
  pct: number;
};

/** The Builder's ladder: 15% under $100, 12% to $500, 10% beyond. */
/**
 * COST HERE MEANS THE TILL PRICE, SALES TAX INCLUDED.
 *
 * In MD and VA a contractor improving real property is the CONSUMER of the
 * materials: they pay sales tax at the register and charge the homeowner none,
 * so no invoice line ever recovers it. That tax is simply part of what the
 * materials cost, and the markup below has to be applied to a number that
 * includes it.
 *
 * Enter $100 for trim that rang up at $106 and the Builder eats the $6 AND the
 * margin on it — about 6% off every materials line, invisibly. The estimator's
 * prompt says the same thing in the same words, because the number arrives from
 * there.
 *
 * (DC is less settled and taxes a wider set of services. An invoice that does
 * need to charge tax carries it per line — see migration 0017 — rather than
 * being handled here.)
 */
export const DEFAULT_MATERIALS_BANDS: MarkupBand[] = [
  { upToCents: 10_000, pct: 15 },
  { upToCents: 50_000, pct: 12 },
  { upToCents: null, pct: 10 },
];

/**
 * Read bands off the rate card. Anything malformed falls back to the default
 * ladder rather than throwing: a bad row in the rate card should not stop a
 * Builder from quoting a job.
 */
export function parseBands(value: unknown): MarkupBand[] {
  if (!Array.isArray(value) || value.length === 0) return DEFAULT_MATERIALS_BANDS;

  const bands: MarkupBand[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return DEFAULT_MATERIALS_BANDS;
    const band = entry as Record<string, unknown>;
    const pct = typeof band.pct === 'number' && Number.isFinite(band.pct) ? band.pct : null;
    if (pct === null || pct < 0) return DEFAULT_MATERIALS_BANDS;

    const raw = band.upToCents;
    const upToCents =
      raw === null || raw === undefined
        ? null
        : typeof raw === 'number' && Number.isFinite(raw) && raw > 0
          ? Math.round(raw)
          : NaN;
    if (Number.isNaN(upToCents)) return DEFAULT_MATERIALS_BANDS;

    bands.push({ upToCents, pct });
  }

  // Ascending, open-ended band last. An unsorted ladder would silently price
  // the wrong slice at the wrong rate.
  const sorted = [...bands].sort((a, b) => {
    if (a.upToCents === null) return 1;
    if (b.upToCents === null) return -1;
    return a.upToCents - b.upToCents;
  });
  // Exactly one open-ended band, and it has to be the top one, or the ladder
  // stops covering costs above the highest bound.
  if (sorted.filter(b => b.upToCents === null).length !== 1) return DEFAULT_MATERIALS_BANDS;

  return sorted;
}

/**
 * The markup owed on one unit, in cents. Add it to the unit cost to get what
 * the customer pays for that unit.
 */
export function materialsMarkupCents(unitCostCents: number, bands: MarkupBand[]): number {
  if (!Number.isFinite(unitCostCents) || unitCostCents <= 0) return 0;

  let markup = 0;
  let covered = 0;
  for (const band of bands) {
    if (covered >= unitCostCents) break;
    const ceiling = band.upToCents === null ? unitCostCents : Math.min(band.upToCents, unitCostCents);
    const slice = ceiling - covered;
    if (slice > 0) {
      markup += (slice * band.pct) / 100;
      covered = ceiling;
    }
  }
  return Math.round(markup);
}

/** What the customer pays for one unit of a material. */
export function markedUpUnitCostCents(unitCostCents: number, bands: MarkupBand[]): number {
  return unitCostCents + materialsMarkupCents(unitCostCents, bands);
}

/** The blended rate an item actually carried — for showing a Builder their margin. */
export function effectiveMarkupPct(unitCostCents: number, bands: MarkupBand[]): number {
  if (unitCostCents <= 0) return 0;
  return (materialsMarkupCents(unitCostCents, bands) / unitCostCents) * 100;
}
