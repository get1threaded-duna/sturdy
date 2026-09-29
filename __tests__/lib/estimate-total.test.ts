import { describe, expect, it } from 'vitest';
import { estimateMarginCents, estimateTotalCents, markupApplies, usesTieredMaterials } from '@/lib/pricing/total';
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

// Invoice #798, the document the customer actually paid. Four task lines,
// quantity 1 each, and the total is their plain sum:
//
//   Interior Dry Wall & Wall Repairs   1   $575.00
//   Front Gutter Repair                1   $125.00
//   Exterior Storage Door              1   $175.00
//   Exterior Door Prep & Paint         1   $175.00
//                              Total       $1,050.00
//
// No hours. No rate. No materials line. No markup line. No rounding. No tax.
// This is the shape the estimator has to be able to produce, and for a long
// time it could not: the same shed door came back as $942.50, then $514, then
// $203.00 with a $6.15 rounding line stapled to it.
describe('invoice #798 — a quote is the sum of its task prices', () => {
  const taskLine = (description: string, cents: number) => ({
    category: 'labor' as const,
    description,
    quantity: 1,
    unit: 'job',
    unit_cost_cents: cents,
    at_customer_price: true,
  });

  const invoice798 = [
    taskLine('Interior Dry Wall & Wall Repairs', $(575)),
    taskLine('Front Gutter Repair', $(125)),
    taskLine('Exterior Storage Door', $(175)),
    taskLine('Exterior Door Prep & Paint', $(175)),
  ];

  it('totals $1,050 — the plain sum, at any markup', () => {
    for (const markup of [0, 15, 30, 45, 100]) {
      expect(estimateTotalCents(invoice798, markup)).toBe($(1050));
    }
  });

  it('prices the shed door at $350, because it was two tasks', () => {
    // Every bad draft on this job priced one task and stopped. The rehang
    // alone is $175; the job the customer paid for was rehang plus prep and
    // paint.
    const door = invoice798.slice(2);
    expect(estimateTotalCents(door, MARKUP)).toBe($(350));
  });

  it('shows the customer and the Builder the same number', () => {
    expect(quoteTotalCents(invoice798 as never, MARKUP)).toBe(
      estimateTotalCents(invoice798, MARKUP)
    );
  });
});

// The shed door, end to end. This is the regression test for the draft the
// Builder was actually shown, and the numbers below are his, not invented:
//
//   Exterior Storage Door Repair   1 JOB · LABOR          $150.00
//   Rounded to the nearest booking increment   1 JOB      $  6.15
//   TOTAL · INCL. 30% ON LABOUR                           $203.00
//
// The $150 was itself wrong — #798 bills this task at $175, and the seed had
// mis-transcribed it — but the mechanism is what this tests. The estimator took
// a paid price, applied the 30% labour margin on top, rounded toward the next
// $25 increment, then walked past $200 hunting a whole-dollar total and stopped
// at $203.00, labelling the line "Rounded to the nearest booking increment" on
// a total that is not on any increment. The lines below use the correct $175.
describe('a price-book line is never marked up — the shed door', () => {
  const bookLine = {
    category: 'labor' as const,
    description: 'Exterior Storage Door Repair',
    quantity: 1,
    unit: 'job',
    unit_cost_cents: $(175),
    at_customer_price: true,
  };

  it('bills the price the customer actually paid', () => {
    expect(estimateTotalCents([bookLine], MARKUP)).toBe($(175));
  });

  it('does not reach $227.50, which is the margin charged twice', () => {
    expect(estimateTotalCents([bookLine], MARKUP)).toBeLessThan($(227.5));
  });

  it('holds at every markup — the flag beats the percentage', () => {
    for (const markup of [0, 15, 30, 45, 100]) {
      expect(estimateTotalCents([bookLine], markup)).toBe($(175));
    }
  });

  it('adds materials on top without marking the book price up with them', () => {
    // $40 of hardware at the 15% band = $46. The door stays $150.
    const withParts = applyMaterialsMarkup(
      [bookLine, { category: 'materials', description: 'Hinges', quantity: 1, unit: 'ea', unit_cost_cents: $(40) }],
      DEFAULT_MATERIALS_BANDS
    );
    expect(estimateTotalCents(withParts, MARKUP)).toBe($(221));
  });

  it('still marks up hourly labour sitting beside a book line', () => {
    // The flag is per line, not per estimate. 2 hr x $65 x 1.30 = $169.
    const mixed = [bookLine, { category: 'labor', quantity: 2, unit: 'hr', unit_cost_cents: $(65) }];
    expect(estimateTotalCents(mixed, MARKUP)).toBe($(175) + $(169));
  });

  it('shows the customer and the Builder the same number', () => {
    expect(quoteTotalCents([{ ...bookLine, description: 'Exterior Storage Door Repair' }] as never, MARKUP)).toBe(
      estimateTotalCents([bookLine], MARKUP)
    );
  });
});

describe('legacy estimates do not move', () => {
  // One of these is hash-pinned to a signed acceptance. Silently repricing a
  // contract is exactly what that hash exists to prevent.
  it('an estimate with no flags and no cost_cents prices the old way', () => {
    const items = [labour(3, 95), { category: 'materials', quantity: 1, unit_cost_cents: $(395), cost_cents: null }];
    expect(usesTieredMaterials(items)).toBe(false);
    expect(estimateTotalCents(items, MARKUP)).toBe(Math.round(($(285) + $(395)) * 1.3));
  });
});

// The lead page labelled every total "incl. 30% on labour". On a quote built
// from the price book nothing is marked up, so the Builder read $175.00 beside
// a claim that 30% was inside it. Both cannot be true.
describe('markupApplies — does the label tell the truth', () => {
  const bookLine = {
    category: 'labor' as const,
    quantity: 1,
    unit_cost_cents: $(175),
    at_customer_price: true,
  };

  it('is false for a quote built entirely from the book', () => {
    expect(markupApplies([bookLine])).toBe(false);
  });

  it('is true the moment one line is priced by the hour', () => {
    expect(markupApplies([bookLine, labour(2, 65)])).toBe(true);
  });

  it('is false when book tasks sit beside pre-marked materials', () => {
    // Materials carry their own tiered markup, not the labour margin.
    const parts = { category: 'materials' as const, quantity: 1, unit_cost_cents: $(46), cost_cents: $(40) };
    expect(markupApplies([bookLine, parts])).toBe(false);
  });

  it('is true for a legacy estimate, where the markup covered everything', () => {
    expect(markupApplies([labour(2, 85), { category: 'materials', quantity: 1, unit_cost_cents: $(10) }])).toBe(true);
  });
});
