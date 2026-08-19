import { describe, expect, it } from 'vitest';
import { estimateMarginCents, estimateTotalCents, usesTieredMaterials } from '@/lib/pricing/total';
import { quoteTotalCents } from '@/lib/quotes';
import { applyMaterialsMarkup } from '@/lib/estimates/draft';
import { DEFAULT_MATERIALS_BANDS } from '@/lib/pricing/materials';

// Three surfaces show this number: the Builder's lead page, the customer's
// quote page, and the PDF. A customer and a contractor reading different totals
// for the same job is the worst possible bug in this product.

const $ = (dollars: number) => Math.round(dollars * 100);
const MARKUP = 30;

const labour = (hours: number, rate: number) => ({
  category: 'labor',
  quantity: hours,
  unit_cost_cents: $(rate),
  cost_cents: null,
});

describe('estimateTotalCents — tiered materials', () => {
  // A door priced at $395 cost: markup = $15 + $48 + ($395-$500 is negative, so
  // the third band never opens) => $100@15% + $295@12% = $15 + $35.40 = $50.40
  const priced = applyMaterialsMarkup(
    [
      { category: 'labor', description: 'Install', quantity: 3, unit: 'hr', unit_cost_cents: $(95) },
      { category: 'materials', description: 'Door', quantity: 1, unit: 'ea', unit_cost_cents: $(395) },
    ],
    DEFAULT_MATERIALS_BANDS
  );

  it('marks materials once, at draft time, and keeps the true cost', () => {
    const material = priced.find(i => i.category === 'materials')!;
    expect(material.cost_cents).toBe($(395));
    expect(material.unit_cost_cents).toBe($(395) + $(50.4));
  });

  it('applies the labour margin to labour only', () => {
    // labour 3 x $95 = $285, +30% = $370.50. Materials pass through at $445.40.
    expect(estimateTotalCents(priced, MARKUP)).toBe($(370.5) + $(445.4));
  });

  it('does not charge the materials markup twice', () => {
    const material = priced.find(i => i.category === 'materials')!;
    const naive = Math.round(($(285) + material.unit_cost_cents) * 1.3);
    expect(estimateTotalCents(priced, MARKUP)).toBeLessThan(naive);
  });

  it('is idempotent — re-pricing an already-priced draft changes nothing', () => {
    expect(applyMaterialsMarkup(priced, DEFAULT_MATERIALS_BANDS)).toEqual(priced);
  });

  it('reports the margin the Builder actually keeps', () => {
    // $85.50 of labour margin + $50.40 of materials markup.
    expect(estimateMarginCents(priced, MARKUP)).toBe($(85.5) + $(50.4));
  });
});

describe('estimateTotalCents — legacy estimates must not move', () => {
  // One of these is hash-pinned to a signed acceptance. Silently repricing a
  // signed contract is precisely what that hash exists to prevent.
  const legacy = [
    { category: 'labor', quantity: 2, unit_cost_cents: $(85) },
    { category: 'materials', quantity: 1, unit_cost_cents: $(10) },
  ];

  it('keeps the old whole-subtotal markup when no line carries a cost', () => {
    expect(estimateTotalCents(legacy, MARKUP)).toBe(Math.round($(180) * 1.3));
  });

  it('recognises which scheme an estimate was priced under', () => {
    expect(usesTieredMaterials(legacy)).toBe(false);
    expect(
      usesTieredMaterials([{ category: 'materials', quantity: 1, unit_cost_cents: 100, cost_cents: 90 }])
    ).toBe(true);
  });

  it('reads a labour-only job the same way under either scheme', () => {
    // No materials means no ambiguity — both rules land on the same number.
    const labourOnly = [labour(2, 85)];
    expect(estimateTotalCents(labourOnly, MARKUP)).toBe(Math.round($(170) * 1.3));
  });
});

describe('every surface agrees', () => {
  const items = applyMaterialsMarkup(
    [
      { category: 'labor', description: 'Work', quantity: 4, unit: 'hr', unit_cost_cents: $(95) },
      { category: 'materials', description: 'Parts', quantity: 2, unit: 'ea', unit_cost_cents: $(60) },
    ],
    DEFAULT_MATERIALS_BANDS
  );

  it('the quote page total is the estimate total', () => {
    // quoteTotalCents is what the customer sees; estimateTotalCents is what the
    // Builder sees. They must be the same function underneath.
    expect(quoteTotalCents(items as never, MARKUP)).toBe(estimateTotalCents(items, MARKUP));
  });

  it('holds for legacy estimates too', () => {
    const legacy = [{ category: 'materials', description: 'P', quantity: 1, unit: 'ea', unit_cost_cents: $(50) }];
    expect(quoteTotalCents(legacy as never, MARKUP)).toBe(estimateTotalCents(legacy, MARKUP));
  });

  it('holds at zero markup', () => {
    expect(quoteTotalCents(items as never, 0)).toBe(estimateTotalCents(items, 0));
  });
});
