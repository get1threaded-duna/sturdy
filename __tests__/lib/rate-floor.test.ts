import { describe, expect, it } from 'vitest';
import { applyRateCardFloor, type DraftLineItem } from '@/lib/estimates/draft';
import { estimateTotalCents } from '@/lib/pricing/total';

// The minimum used to live only in the prompt, and a real draft came back at
// $97 against a $145 floor. A contractor's minimum charge is arithmetic, not a
// matter of the model's judgement.

const MARKUP = 30;
const MIN = 14500; // $145
const ROUND = 2500; // $25
const SMALL_MIN = 12500; // $125 — an hour or less

function clips(cents: number): DraftLineItem {
  return { category: 'materials', description: 'Cable clips', quantity: 1, unit: 'kit', unit_cost_cents: cents };
}

function labor(hours: number, rateCents: number): DraftLineItem {
  return { category: 'labor', description: 'Work', quantity: hours, unit: 'hr', unit_cost_cents: rateCents };
}

// The real shared total, not a local re-implementation of it. These used to
// diverge: the helper multiplied every line by the markup, which quietly
// re-marked the floor adjustment once that line became a final price. A test
// that does its own arithmetic can only ever prove the arithmetic it does.
const totalOf = (items: DraftLineItem[], markup = MARKUP): number =>
  estimateTotalCents(items, markup);

describe('applyRateCardFloor', () => {
  it('lifts hourly work priced under the minimum up to it', () => {
    const items = [labor(0.75, 8500)]; // $63.75 -> $82.88 with markup
    const result = applyRateCardFloor(items, MARKUP, { jobMinCents: MIN });
    expect(totalOf(result)).toBe(MIN);
  });

  it('adds the adjustment as a visible line rather than inflating existing work', () => {
    const items = [labor(0.75, 8500)];
    const result = applyRateCardFloor(items, MARKUP, { jobMinCents: MIN });
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual(items[0]); // original untouched
    expect(result[1].description).toContain('Job minimum');
  });

  it('leaves a job already above the minimum alone', () => {
    const items = [labor(4, 8500)]; // $340 -> $442 with markup
    expect(applyRateCardFloor(items, MARKUP, { jobMinCents: MIN })).toEqual(items);
  });

  it('bills materials on top of the minimum rather than using them to reach it', () => {
    // A minimum covers a tradesperson's time. Using cable clips to help reach
    // it charges twice for the same trip.
    const items = [labor(0.75, 8500), clips(1000)];
    const result = applyRateCardFloor(items, MARKUP, { jobMinCents: MIN });
    expect(totalOf(result)).toBe(MIN + 1300); // clips marked up, on top
  });

  it('does nothing when no minimum is configured', () => {
    const items = [labor(0.75, 8500)];
    expect(applyRateCardFloor(items, MARKUP, {})).toEqual(items);
  });

  it('does nothing to an empty-valued estimate rather than inventing a charge', () => {
    const items = [labor(0, 8500)];
    expect(applyRateCardFloor(items, MARKUP, { jobMinCents: MIN })).toEqual(items);
  });

  it('is idempotent — repeated drafts must not climb', () => {
    const once = applyRateCardFloor([labor(0.75, 8500)], MARKUP, { jobMinCents: MIN });
    expect(applyRateCardFloor(once, MARKUP, { jobMinCents: MIN })).toEqual(once);
  });
});

// The minimum protects against the model guessing low on work it had to price
// from scratch. A book price is what the Builder charges for that task, and
// lifting an $85 handle install to a $145 minimum would be this code overruling
// him — which is the failure the whole price book exists to prevent.
describe('applyRateCardFloor — the minimum does not touch book prices', () => {
  const bookTask = (cents: number): DraftLineItem => ({
    category: 'labor',
    description: 'Door Handle Installation',
    quantity: 1,
    unit: 'job',
    unit_cost_cents: cents,
    at_customer_price: true,
  });

  it('quotes an $85 task at $85, not at the $145 minimum', () => {
    const items = [bookTask(8500)];
    expect(applyRateCardFloor(items, MARKUP, { jobMinCents: MIN })).toEqual(items);
    expect(totalOf(items)).toBe(8500);
  });

  it('leaves #798 exactly as the Builder billed it', () => {
    // Four task lines, plain sum, $1,050. Nothing in this function may move it.
    const invoice: DraftLineItem[] = [
      bookTask(57500), // Interior Dry Wall & Wall Repairs
      bookTask(12500), // Front Gutter Repair
      bookTask(17500), // Exterior Storage Door
      bookTask(17500), // Exterior Door Prep & Paint
    ];
    expect(applyRateCardFloor(invoice, MARKUP, { jobMinCents: MIN })).toEqual(invoice);
    expect(totalOf(invoice)).toBe(105000);
  });

  it('floors the JOB, not the hourly slice, on a mixed quote', () => {
    // $85 book task plus 0.25 hr = $112.63 all in, under the $145 minimum, so
    // the job is lifted to $145. Flooring only the hourly part would bill
    // $145 + $85 = $230 for a job the Builder would send out at $145.
    const items = [bookTask(8500), labor(0.25, 8500)];
    const result = applyRateCardFloor(items, MARKUP, { jobMinCents: MIN });
    expect(totalOf(result)).toBe(MIN);
  });

  it('leaves a mixed quote alone once it clears the minimum on its own', () => {
    const items = [bookTask(17500), labor(0.25, 8500)];
    expect(applyRateCardFloor(items, MARKUP, { jobMinCents: MIN })).toEqual(items);
  });
});
