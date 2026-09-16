import { describe, expect, it } from 'vitest';
import { invoiceLinesFromEstimate, type EstimateLine } from '@/lib/invoices/lines';
import { estimateTotalCents } from '@/lib/pricing/total';
import { invoiceSubtotalCents } from '@/lib/invoices/total';

const $ = (dollars: number) => Math.round(dollars * 100);
const MARKUP = 30;

const book = (description: string, dollars: number): EstimateLine => ({
  category: 'labor',
  description,
  quantity: 1,
  unit: 'job',
  unit_cost_cents: $(dollars),
  at_customer_price: true,
});

const hourly = (description: string, hours: number, rate: number): EstimateLine => ({
  category: 'labor',
  description,
  quantity: hours,
  unit: 'hr',
  unit_cost_cents: $(rate),
});

const materials = (description: string, cost: number, price: number): EstimateLine => ({
  category: 'materials',
  description,
  quantity: 1,
  unit: 'ea',
  unit_cost_cents: $(price),
  cost_cents: $(cost),
});

// The customer signed a number. An invoice that disagrees with it — by any
// amount — is a conversation the Builder should never have to have, and on a
// signed acceptance it is arguably not a bill the customer owes.
describe('the invoice equals the accepted quote, to the cent', () => {
  const cases: [string, EstimateLine[]][] = [
    ['all book prices (#798 shape)', [book('Drywall', 575), book('Gutter', 125), book('Door', 175)]],
    ['all hourly', [hourly('Repair', 3, 65), hourly('Finish', 1.5, 95)]],
    ['book + hourly + materials', [book('Door', 175), hourly('Extra', 2.25, 65), materials('Hinges', 40, 46)]],
    ['awkward hours', [hourly('A', 0.75, 85), hourly('B', 1.25, 85), hourly('C', 2.5, 85)]],
    ['one line', [hourly('Solo', 1.33, 95)]],
  ];

  it.each(cases)('%s', (_label, items) => {
    const lines = invoiceLinesFromEstimate(items, MARKUP);
    expect(invoiceSubtotalCents(lines)).toBe(estimateTotalCents(items, MARKUP));
  });

  it('holds at every markup, including the awkward ones', () => {
    const items = [hourly('A', 0.75, 85), hourly('B', 1.25, 85), materials('Parts', 40, 46)];
    for (const markup of [0, 15, 30, 33.3, 45, 100]) {
      const lines = invoiceLinesFromEstimate(items, markup);
      expect(invoiceSubtotalCents(lines), `markup ${markup}`).toBe(
        estimateTotalCents(items, markup)
      );
    }
  });

  it('holds for a legacy estimate, where the markup covered everything', () => {
    // No at_customer_price, no cost_cents. One of these is hash-pinned to a
    // signed acceptance, and an invoice off by a cent is the one thing that
    // hash exists to make impossible.
    const legacy: EstimateLine[] = [
      { category: 'labor', description: 'Work', quantity: 2, unit: 'hr', unit_cost_cents: $(85) },
      { category: 'materials', description: 'Parts', quantity: 1, unit: 'ea', unit_cost_cents: $(10) },
    ];
    const lines = invoiceLinesFromEstimate(legacy, MARKUP);
    expect(invoiceSubtotalCents(lines)).toBe(estimateTotalCents(legacy, MARKUP));
  });
});

describe('a book price is never marked up on the way to the invoice', () => {
  it('bills $175 as $175', () => {
    const [line] = invoiceLinesFromEstimate([book('Exterior Storage Door Repair', 175)], MARKUP);
    expect(line.unit_cost_cents).toBe($(175));
  });

  it('#798 comes out at $1,050', () => {
    const items = [book('Drywall', 575), book('Gutter', 125), book('Door', 175), book('Paint', 175)];
    expect(invoiceSubtotalCents(invoiceLinesFromEstimate(items, MARKUP))).toBe($(1050));
  });

  // Asserting only the TOTAL is not enough, and this is not hypothetical:
  // marking up every line and letting the reconciliation absorb the error
  // produces a correct total over wrong lines. #798 would print the door at
  // $227.50 with the drywall cut to $432.50 to compensate — a bill the
  // customer can add up to the right number and still dispute every line of.
  it('prints each #798 line at the price the Builder charges for it', () => {
    const items = [book('Drywall', 575), book('Gutter', 125), book('Door', 175), book('Paint', 175)];
    expect(invoiceLinesFromEstimate(items, MARKUP).map(l => l.unit_cost_cents)).toEqual([
      $(575), $(125), $(175), $(175),
    ]);
  });

  it('marks up only the hourly line in a mixed invoice', () => {
    // book $175 stays; 2 hr x $65 x 1.30 = $169; materials already at price.
    const items = [book('Door', 175), hourly('Extra', 2, 65), materials('Hinges', 40, 46)];
    expect(invoiceLinesFromEstimate(items, MARKUP).map(l => l.unit_cost_cents)).toEqual([
      $(175), $(169), $(46),
    ]);
  });
});

describe('hourly labour is billed as work done, not as hours', () => {
  // #798 says "Interior Dry Wall & Wall Repairs  1  $575.00". Nothing on it
  // says "3 hr". Hours are how the estimator reached a number without a book
  // price; they are not what the customer is buying.
  const items = [hourly('Repair drywall and paint', 3, 65)];

  it('collapses to quantity 1', () => {
    const [line] = invoiceLinesFromEstimate(items, MARKUP);
    expect(line.quantity).toBe(1);
    expect(line.unit).toBe('job');
  });

  it('carries the marked-up value, not the rate', () => {
    // 3 x $65 x 1.30 = $253.50
    const [line] = invoiceLinesFromEstimate(items, MARKUP);
    expect(line.unit_cost_cents).toBe($(253.5));
  });

  it('keeps the description the customer already read', () => {
    expect(invoiceLinesFromEstimate(items, MARKUP)[0].description).toBe(
      'Repair drywall and paint'
    );
  });
});

describe('what the invoice does NOT decide', () => {
  it('marks nothing taxable — that is the Builder"s call, per line', () => {
    const lines = invoiceLinesFromEstimate([book('Door', 175), materials('Parts', 40, 46)], MARKUP);
    expect(lines.every(l => l.taxable === false)).toBe(true);
  });

  it('never adds a line the customer did not accept', () => {
    const items = [book('A', 100), hourly('B', 1, 65)];
    expect(invoiceLinesFromEstimate(items, MARKUP)).toHaveLength(2);
  });

  it('preserves order', () => {
    const lines = invoiceLinesFromEstimate([book('A', 100), book('B', 200)], MARKUP);
    expect(lines.map(l => l.description)).toEqual(['A', 'B']);
    expect(lines.map(l => l.position)).toEqual([0, 1]);
  });

  it('returns nothing for an empty estimate rather than an empty invoice line', () => {
    expect(invoiceLinesFromEstimate([], MARKUP)).toEqual([]);
  });
});

// The first real invoice this app ever produced, #1, read:
//
//   Attach and secure 40 inch TV to existing wall mount …      $97.24
//   Small job minimum ($125.00) — under 1 hr of labour         $27.76
//   Total                                                     $125.00
//
// Correct to the cent, and it tells the homeowner in writing that $97.24 of
// work was padded by $27.76 to reach a number the contractor wanted. The
// minimum is legitimate — it covers rolling a truck. Showing the customer the
// mechanism is what is wrong.
describe('a floor or rounding line never reaches the customer', () => {
  const adjustment = (description: string, dollars: number): EstimateLine => ({
    category: 'labor',
    description,
    quantity: 1,
    unit: 'job',
    unit_cost_cents: $(dollars),
    at_customer_price: true,
  });

  it('folds the minimum into the work, exactly as invoice #1 should have read', () => {
    const items = [hourly('Attach and secure 40 inch TV to existing wall mount', 0.88, 85),
      adjustment('Small job minimum ($125.00) — under 1 hr of labour', 27.76)];
    const lines = invoiceLinesFromEstimate(items, MARKUP);

    expect(lines).toHaveLength(1);
    expect(lines[0].description).toMatch(/^Attach and secure 40 inch TV/);
    expect(lines[0].unit_cost_cents).toBe($(125));
  });

  it('moves no money — the total is identical either way', () => {
    const items = [hourly('Work', 0.88, 85),
      adjustment('Small job minimum ($125.00) — under 1 hr of labour', 27.76)];
    expect(invoiceSubtotalCents(invoiceLinesFromEstimate(items, MARKUP))).toBe(
      estimateTotalCents(items, MARKUP)
    );
  });

  it.each([
    'Job minimum ($145.00)',
    'Small job minimum ($125.00) — under 1 hr of labour',
    'Service call minimum ($145.00)',
    'Minimum charge adjustment',
    'Rounded to the nearest booking increment',
  ])('recognises %s, including the wordings #49 retired', description => {
    // Those two still exist in estimates already written. A flag would be
    // cleaner for new rows and would silently miss every historical one.
    const items = [hourly('Work', 2, 85), adjustment(description, 10)];
    const lines = invoiceLinesFromEstimate(items, MARKUP);
    expect(lines).toHaveLength(1);
    expect(lines[0].description).toBe('Work');
  });

  it('adds it to the largest piece of work, not the first', () => {
    const items = [book('Small job', 50), book('Main job', 300), adjustment('Job minimum ($400.00)', 50)];
    const lines = invoiceLinesFromEstimate(items, MARKUP);
    expect(lines.map(l => l.description)).toEqual(['Small job', 'Main job']);
    expect(lines.map(l => l.unit_cost_cents)).toEqual([$(50), $(350)]);
  });

  it('renumbers positions after folding, leaving no gap', () => {
    const items = [hourly('Work', 2, 85), adjustment('Job minimum ($145.00)', 10), book('Extra', 40)];
    expect(invoiceLinesFromEstimate(items, MARKUP).map(l => l.position)).toEqual([0, 1]);
  });

  it('leaves a normal invoice untouched', () => {
    const items = [book('Drywall', 575), book('Gutter', 125)];
    expect(invoiceLinesFromEstimate(items, MARKUP)).toHaveLength(2);
  });

  it('keeps an adjustment-only estimate rather than billing nothing', () => {
    // Should not happen — a floor is only added alongside work — but an empty
    // invoice is worse than an awkward label.
    const items = [adjustment('Job minimum ($145.00)', 145)];
    expect(invoiceLinesFromEstimate(items, MARKUP)).toHaveLength(1);
  });
});
