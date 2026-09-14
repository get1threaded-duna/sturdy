import { describe, expect, it } from 'vitest';
import {
  applyPriceBook,
  formatPriceBook,
  matchedTaskIds,
  type BuilderTask,
} from '@/lib/pricing/price-book';
import { applyMaterialsMarkup } from '@/lib/estimates/draft';
import { DEFAULT_MATERIALS_BANDS } from '@/lib/pricing/materials';

// The model picks which task applies; the code decides what it costs. Without
// that split the model "uses" a $150 task and writes $165 because the job looked
// a bit bigger — the exact drift the price book exists to stop.

const task = (over: Partial<BuilderTask> = {}): BuilderTask => ({
  id: 't1',
  name: 'Exterior Storage Door Repair',
  description: 'Rehang, adjust alignment, reinforce, replace hardware',
  kind: 'fixed',
  price_cents: 15000,
  unit: 'job',
  category: 'doors',
  scope_note: null,
  confidence: 'confirmed',
  ...over,
});

const MARKUP = 30;

const line = (
  over: Partial<{
    description: string;
    quantity: number;
    unit_cost_cents: number;
    unit: string;
    task_ref: string | null;
  }> = {}
): {
  description: string;
  quantity: number;
  unit_cost_cents: number;
  unit: string;
  task_ref: string | null;
  at_customer_price?: boolean;
} => ({
  description: 'Rehang shed door',
  quantity: 1,
  unit_cost_cents: 16500,
  unit: 'job',
  task_ref: 'Exterior Storage Door Repair',
  ...over,
});

describe('applyPriceBook', () => {
  it("overrides the model's number with the Builder's price", () => {
    const [result] = applyPriceBook([line()], [task()], MARKUP);
    expect(result.unit_cost_cents).toBe(15000);
  });

  it('matches the task name case- and whitespace-insensitively', () => {
    const [result] = applyPriceBook([line({ task_ref: '  exterior STORAGE door repair ' })], [task()], MARKUP);
    expect(result.unit_cost_cents).toBe(15000);
  });

  it('takes the unit from the book too', () => {
    const [result] = applyPriceBook(
      [line({ task_ref: 'TV Mount', unit: 'job' })],
      [task({ name: 'TV Mount', price_cents: 12500, unit: 'each' })],
      MARKUP
    );
    expect(result.unit).toBe('each');
    expect(result.unit_cost_cents).toBe(12500);
  });

  it('leaves the quantity alone — three fixtures at $75 is a real quantity', () => {
    const items = [line({ quantity: 3 })];
    const [result] = applyPriceBook(items, [task()], MARKUP);
    expect(result.quantity).toBe(3);
  });

  it('never copies a comparable — those were sized to one job', () => {
    // "Paint a walk-in closet, $300" must not become the price of every closet.
    const comparable = task({ name: 'Indoor painting', kind: 'comparable', price_cents: 30000 });
    const items = [line({ task_ref: 'Indoor painting', unit_cost_cents: 45000 })];
    expect(applyPriceBook(items, [comparable], MARKUP)[0].unit_cost_cents).toBe(45000);
  });

  it('ignores a task_ref the book does not contain', () => {
    // A hallucinated task name is not a price.
    const items = [line({ task_ref: 'Invented Task', unit_cost_cents: 99900 })];
    expect(applyPriceBook(items, [task()], MARKUP)[0].unit_cost_cents).toBe(99900);
  });

  it('leaves unmatched lines untouched', () => {
    const items = [line({ task_ref: null, unit_cost_cents: 28500 })];
    expect(applyPriceBook(items, [task()], MARKUP)[0].unit_cost_cents).toBe(28500);
  });

  it('is a no-op with an empty book, so drafting still works on day one', () => {
    const items = [line()];
    expect(applyPriceBook(items, [], MARKUP)).toEqual(items);
  });

  it('is idempotent', () => {
    const once = applyPriceBook([line()], [task()], MARKUP);
    expect(applyPriceBook(once, [task()], MARKUP)).toEqual(once);
  });
});

// The Builder's rule, in his words: price by type of work plus materials, and
// "only switch to hourly if the hourly cost would outweigh labor per job".
describe('applyPriceBook — the book price is final, not a cost basis', () => {
  it('flags the line so the labour margin is never applied on top', () => {
    // A $150 door marked up 30% and rounded became a $203.00 quote. The book
    // price came off an invoice a customer paid; the margin is already in it.
    const [result] = applyPriceBook([line()], [task()], MARKUP);
    expect(result.at_customer_price).toBe(true);
  });

  it('keeps the book price even when the labour margin would have beaten it', () => {
    const [result] = applyPriceBook([line({ unit_cost_cents: 16500 })], [task()], MARKUP);
    expect(result.unit_cost_cents).toBe(15000); // not 16500, and not 21450
  });
});

describe('applyPriceBook — when the clock outweighs the per-job price', () => {
  // $65/hr with a 30% margin bills $84.50/hr, so the $150 door is worth about
  // 1.77 hr. Beyond that the job is genuinely bigger than the task.
  const hourly = (hours: number) =>
    line({ quantity: hours, unit: 'hr', unit_cost_cents: 6500 });

  it('stays hourly when the hours out-bill the task price', () => {
    const [result] = applyPriceBook([hourly(4)], [task()], MARKUP);
    expect(result.unit_cost_cents).toBe(6500);
    expect(result.unit).toBe('hr');
    // Cleared, so the total applies the margin and nothing treats it as a book
    // price — 4 hr x $65 x 1.30 = $338.
    expect(result.task_ref).toBeNull();
    expect(result.at_customer_price).toBeUndefined();
  });

  it('takes the book price when the hours come in under it', () => {
    const [result] = applyPriceBook([hourly(1)], [task()], MARKUP);
    expect(result.unit_cost_cents).toBe(15000);
    expect(result.at_customer_price).toBe(true);
  });

  it('collapses the hours into one job at the book price', () => {
    // The hours were a route to a number. The book has a better one, and the
    // customer should read "1 job, $150", not "1.5 hr" of arithmetic.
    const [result] = applyPriceBook([hourly(1.5)], [task()], MARKUP);
    expect(result.quantity).toBe(1);
    expect(result.unit).toBe('job');
  });

  it('never multiplies a per-job book price by a number of HOURS', () => {
    // 4 hr against a $150 job is four hours of one door, not four doors. The
    // comparison is 4 x $65 x 1.3 = $338 against $150 — not against $600.
    const [result] = applyPriceBook([hourly(4)], [task()], MARKUP);
    expect(result.task_ref).toBeNull();
    expect(result.quantity).toBe(4);
  });

  it('DOES multiply a counted book price — three fixtures really are three', () => {
    const fixtures = task({ name: 'Light Fixture Install', price_cents: 7500, unit: 'each' });
    const items = [line({ task_ref: 'Light Fixture Install', quantity: 3, unit: 'each', unit_cost_cents: 9000 })];
    const [result] = applyPriceBook(items, [fixtures], MARKUP);
    expect(result.unit_cost_cents).toBe(7500);
    expect(result.quantity).toBe(3); // $225 for the line
  });

  it('NEVER lets a lump sum beat the book — that is the drift it exists to stop', () => {
    // The model writing "1 job, $650" is a guess at a number, not a duration.
    // A guess must not override a price a real customer has paid.
    const items = [line({ unit: 'job', unit_cost_cents: 65000 })];
    const [result] = applyPriceBook(items, [task()], MARKUP);
    expect(result.unit_cost_cents).toBe(15000);
    expect(result.at_customer_price).toBe(true);
  });

  it('clears a task_ref the book does not contain, so nothing downstream trusts it', () => {
    const [result] = applyPriceBook([line({ task_ref: 'Invented Task' })], [task()], MARKUP);
    expect(result.task_ref).toBeNull();
  });
});

describe('formatPriceBook', () => {
  const book = [
    task(),
    task({
      id: 't2',
      name: 'Indoor painting — walk-in closet',
      kind: 'comparable',
      price_cents: 30000,
      scope_note: 'Sized to that closet. Painting scales with area.',
      description: null,
    }),
    task({ id: 't3', name: 'Smoke Detector Install', price_cents: 5000, confidence: 'needs_review' }),
  ];

  it('tells the model to copy fixed prices and only reason from comparables', () => {
    const text = formatPriceBook(book);
    expect(text).toMatch(/USE THE TASK/);
    expect(text).toMatch(/do NOT copy these prices/i);
  });

  it('shows real dollars, not cents', () => {
    expect(formatPriceBook(book)).toContain('$150.00');
    expect(formatPriceBook(book)).not.toContain('15000');
  });

  it('carries the scope note, which is the whole value of a comparable', () => {
    expect(formatPriceBook(book)).toContain('Painting scales with area');
  });

  it('flags prices that may be out of date', () => {
    const line = formatPriceBook(book)
      .split('\n')
      .find(l => l.includes('Smoke Detector Install'));
    expect(line).toMatch(/out of date/);
  });

  it('is empty for an empty book, so the prompt gains no dangling heading', () => {
    expect(formatPriceBook([])).toBe('');
  });

  it('omits the comparables block entirely when there are none', () => {
    expect(formatPriceBook([task()])).not.toMatch(/PAST JOBS/);
  });
});

describe('matchedTaskIds', () => {
  it('reports which book entries a draft used, without duplicates', () => {
    const items = [
      { task_ref: 'Exterior Storage Door Repair' },
      { task_ref: 'exterior storage door repair' },
      { task_ref: null },
    ];
    expect(matchedTaskIds(items, [task()])).toEqual(['t1']);
  });

  it('reports nothing when no line used the book', () => {
    expect(matchedTaskIds([{ task_ref: null }], [task()])).toEqual([]);
  });
});

// The estimator runs applyMaterialsMarkup and then applyPriceBook. Order is the
// whole point: a book price is already what the customer pays, so it has to
// overwrite a marked-up materials line rather than be marked up again.
describe('price book vs materials markup', () => {
  const paint = {
    category: 'materials' as const,
    description: 'Paint - Walls',
    quantity: 1,
    unit: 'job',
    unit_cost_cents: 4000, // what the Builder paid
    task_ref: 'Paint - Walls',
  };
  const book = [task({ name: 'Paint - Walls', price_cents: 5000, kind: 'fixed' })];

  it("the Builder's own price is the final answer, not an input to more arithmetic", () => {
    const marked = applyMaterialsMarkup([paint], DEFAULT_MATERIALS_BANDS);
    expect(marked[0].unit_cost_cents).toBe(4600); // 40 + 15%

    const [final] = applyPriceBook(marked, book, MARKUP);
    expect(final.unit_cost_cents).toBe(5000); // the book wins
  });

  it('still records what the Builder paid, so margin stays visible', () => {
    const [final] = applyPriceBook(applyMaterialsMarkup([paint], DEFAULT_MATERIALS_BANDS), book, MARKUP);
    expect(final.cost_cents).toBe(4000);
  });

  it('marks up a material the book does not cover', () => {
    const unlisted = { ...paint, description: 'Caulk', task_ref: null };
    const [final] = applyPriceBook(applyMaterialsMarkup([unlisted], DEFAULT_MATERIALS_BANDS), book, MARKUP);
    expect(final.unit_cost_cents).toBe(4600);
  });
});
