import { describe, expect, it } from 'vitest';
import {
  applyPriceBook,
  formatPriceBook,
  leakedTaskNames,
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
    const [result] = applyPriceBook([line()], [task()]);
    expect(result.unit_cost_cents).toBe(15000);
  });

  it('matches the task name case- and whitespace-insensitively', () => {
    const [result] = applyPriceBook([line({ task_ref: '  exterior STORAGE door repair ' })], [task()]);
    expect(result.unit_cost_cents).toBe(15000);
  });

  it('takes the unit from the book too', () => {
    const [result] = applyPriceBook(
      [line({ task_ref: 'TV Mount', unit: 'job' })],
      [task({ name: 'TV Mount', price_cents: 12500, unit: 'each' })]
    );
    expect(result.unit).toBe('each');
    expect(result.unit_cost_cents).toBe(12500);
  });

  it('leaves the quantity alone — three fixtures at $75 is a real quantity', () => {
    const items = [line({ quantity: 3 })];
    const [result] = applyPriceBook(items, [task()]);
    expect(result.quantity).toBe(3);
  });

  it('never copies a comparable — those were sized to one job', () => {
    // "Paint a walk-in closet, $300" must not become the price of every closet.
    const comparable = task({ name: 'Indoor painting', kind: 'comparable', price_cents: 30000 });
    const items = [line({ task_ref: 'Indoor painting', unit_cost_cents: 45000 })];
    expect(applyPriceBook(items, [comparable])[0].unit_cost_cents).toBe(45000);
  });

  it('ignores a task_ref the book does not contain', () => {
    // A hallucinated task name is not a price.
    const items = [line({ task_ref: 'Invented Task', unit_cost_cents: 99900 })];
    expect(applyPriceBook(items, [task()])[0].unit_cost_cents).toBe(99900);
  });

  it('leaves unmatched lines untouched', () => {
    const items = [line({ task_ref: null, unit_cost_cents: 28500 })];
    expect(applyPriceBook(items, [task()])[0].unit_cost_cents).toBe(28500);
  });

  it('is a no-op with an empty book, so drafting still works on day one', () => {
    const items = [line()];
    expect(applyPriceBook(items, [])).toEqual(items);
  });

  it('is idempotent', () => {
    const once = applyPriceBook([line()], [task()]);
    expect(applyPriceBook(once, [task()])).toEqual(once);
  });
});

// Invoice #798 bills four tasks — $575, $125, $175, $175 — and totals their
// plain sum, $1,050. No rate on it, no hours, nothing for a duration estimate
// to beat. The book price is the price.
describe('applyPriceBook — the book price is final, not a cost basis', () => {
  it('flags the line so the labour margin is never applied on top', () => {
    // A $175 door marked up 30% and rounded became a $203.00 quote. The book
    // price came off an invoice a customer paid; the margin is already in it.
    const [result] = applyPriceBook([line()], [task()]);
    expect(result.at_customer_price).toBe(true);
  });

  it('keeps the book price even when the model wrote a bigger number', () => {
    const [result] = applyPriceBook([line({ unit_cost_cents: 16500 })], [task()]);
    expect(result.unit_cost_cents).toBe(15000); // not 16500, and not 21450
  });
});

describe('applyPriceBook — hours never beat the book', () => {
  const hourly = (hours: number) =>
    line({ quantity: hours, unit: 'hr', unit_cost_cents: 6500 });

  it('takes the book price however many hours the model guessed', () => {
    // An earlier version let the clock win above ~1.77 hr. It was wrong on the
    // evidence: hours are how the estimator reaches a number when it has
    // nothing better, and a paid price is something better.
    for (const hours of [0.5, 1, 4, 12]) {
      const [result] = applyPriceBook([hourly(hours)], [task()]);
      expect(result.unit_cost_cents).toBe(15000);
      expect(result.at_customer_price).toBe(true);
    }
  });

  it('collapses the hours into one job — hours are not a count of doors', () => {
    // 4 hr against a $150 job is four hours of ONE door. Multiplying would
    // bill $600, and the customer should read "1 job, $150" regardless.
    const [result] = applyPriceBook([hourly(4)], [task()]);
    expect(result.quantity).toBe(1);
    expect(result.unit).toBe('job');
  });

  it('DOES multiply a counted book price — three fixtures really are three', () => {
    const fixtures = task({ name: 'Light Fixture Install', price_cents: 7500, unit: 'each' });
    const items = [line({ task_ref: 'Light Fixture Install', quantity: 3, unit: 'each', unit_cost_cents: 9000 })];
    const [result] = applyPriceBook(items, [fixtures]);
    expect(result.unit_cost_cents).toBe(7500);
    expect(result.quantity).toBe(3); // $225 for the line
  });

  it('clears a task_ref the book does not contain, so nothing downstream trusts it', () => {
    const [result] = applyPriceBook([line({ task_ref: 'Invented Task' })], [task()]);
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

    const [final] = applyPriceBook(marked, book);
    expect(final.unit_cost_cents).toBe(5000); // the book wins
  });

  it('still records what the Builder paid, so margin stays visible', () => {
    const [final] = applyPriceBook(applyMaterialsMarkup([paint], DEFAULT_MATERIALS_BANDS), book);
    expect(final.cost_cents).toBe(4000);
  });

  it('marks up a material the book does not cover', () => {
    const unlisted = { ...paint, description: 'Caulk', task_ref: null };
    const [final] = applyPriceBook(applyMaterialsMarkup([unlisted], DEFAULT_MATERIALS_BANDS), book);
    expect(final.unit_cost_cents).toBe(4600);
  });
});

// A real draft's customer-facing notes contained three entries off the rate
// sheet — "Door Frame/Jamb Repair ($325)", "Exterior Door Prep & Paint ($175)"
// and "the $400 pre-hung door ceiling" — handed to a homeowner who could then
// negotiate against numbers that were never on offer. A prompt rule now
// forbids it; this is the check that notices when the rule is ignored, because
// a prompt rule is exactly what failed the last time scope was addressed that
// way.
describe('leakedTaskNames — the price book must not reach the customer', () => {
  const book = [
    task({ id: 'a', name: 'Exterior Storage Door Repair', price_cents: 17500 }),
    task({ id: 'b', name: 'Exterior Door Prep & Paint', price_cents: 17500 }),
    task({ id: 'c', name: 'Door Frame / Jamb Repair', price_cents: 32500 }),
  ];

  it('flags a task the customer is not being charged for', () => {
    const notes = 'If the jamb is rotted this becomes a Door Frame / Jamb Repair ($325) instead.';
    expect(leakedTaskNames(notes, book, ['Exterior Storage Door Repair'])).toEqual([
      'Door Frame / Jamb Repair',
    ]);
  });

  it('stays silent about a task that IS on the estimate', () => {
    // The line's own description is the task name. Flagging it would fire on
    // every draft and train the Builder to ignore the warning.
    const notes = 'Exterior Storage Door Repair assumes the existing frame is sound.';
    expect(leakedTaskNames(notes, book, ['Exterior Storage Door Repair'])).toEqual([]);
  });

  it('catches every leak in one pass', () => {
    const notes =
      'Could become a Door Frame / Jamb Repair. Exterior Door Prep & Paint is a plausible add-on.';
    expect(leakedTaskNames(notes, book, ['Exterior Storage Door Repair'])).toEqual([
      'Exterior Door Prep & Paint',
      'Door Frame / Jamb Repair',
    ]);
  });

  it('matches regardless of case', () => {
    expect(leakedTaskNames('see exterior DOOR prep & paint', book, [])).toContain(
      'Exterior Door Prep & Paint'
    );
  });

  it('passes clean notes that describe a contingency without naming a price line', () => {
    // This is the wording the prompt asks for: a warning about THIS job, not a
    // line lifted off a rate sheet.
    const notes =
      'If the frame behind the siding turns out to be rotted, repairing it would add around $325.';
    expect(leakedTaskNames(notes, book, ['Exterior Storage Door Repair'])).toEqual([]);
  });

  it('is quiet on empty notes and an empty book', () => {
    expect(leakedTaskNames('', book, [])).toEqual([]);
    expect(leakedTaskNames('anything at all', [], [])).toEqual([]);
  });
});
