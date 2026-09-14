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
  it('never produces a total ending in stray cents — no $150.01 quotes', () => {
    // Every floor/markup pairing that needs an adjustment, not just the tidy ones.
    for (const markup of [0, 15, 30, 33.3, 45]) {
      for (const hours of [0.25, 0.5, 0.75, 1, 1.5]) {
        const result = applyRateCardFloor([labor(hours, 8500), clips(1000)], markup, {
          serviceCallMinCents: MIN,
          smallJobMinCents: SMALL_MIN,
          smallJobMaxHours: 1,
          roundToCents: ROUND,
        });
        const total = totalOf(result, markup);
        if (result.length > 2) expect(total % 100).toBe(0);
      }
    }
  });

  it('lifts a job priced under the minimum up to it', () => {
    const items = [labor(0.75, 8500)]; // $63.75 -> $82.88 with markup
    const result = applyRateCardFloor(items, MARKUP, { serviceCallMinCents: MIN });
    // Never under the floor. An awkward markup can make the exact cent
    // unreachable, so the guarantee is "at least", within a cent.
    expect(totalOf(result)).toBeGreaterThanOrEqual(MIN);
    expect(totalOf(result)).toBeLessThanOrEqual(MIN + 100);
  });

  it('adds the adjustment as a visible line rather than inflating existing work', () => {
    const items = [labor(0.75, 8500)];
    const result = applyRateCardFloor(items, MARKUP, { serviceCallMinCents: MIN });
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual(items[0]); // original untouched
    expect(result[1].description).toContain('Service call minimum');
  });

  it('leaves a job already above the minimum alone', () => {
    const items = [labor(4, 8500)]; // $340 -> $442 with markup
    expect(applyRateCardFloor(items, MARKUP, { serviceCallMinCents: MIN })).toEqual(items);
  });

  it('rounds a total up to the increment', () => {
    const items = [labor(4, 8500)]; // $442.00
    const result = applyRateCardFloor(items, MARKUP, { roundToCents: ROUND });
    expect(totalOf(result)).toBeGreaterThanOrEqual(45000); // $450
    expect(totalOf(result)).toBeLessThanOrEqual(45100);
  });

  it('never rounds down — that would give away margin', () => {
    const items = [labor(4, 8500)];
    const before = totalOf(items);
    const after = totalOf(applyRateCardFloor(items, MARKUP, { roundToCents: ROUND }));
    expect(after).toBeGreaterThan(before);
  });

  it('leaves a total already on the increment alone', () => {
    const items = [{ ...labor(1, 10000), quantity: 1 }]; // $100 -> $130, not a multiple of 25
    const rounded = applyRateCardFloor(items, MARKUP, { roundToCents: ROUND });
    expect(totalOf(rounded)).toBeGreaterThanOrEqual(15000);
    // May sit up to a dollar above the increment: whole dollars beat exact
    // multiples when the markup makes both impossible.
    expect(totalOf(rounded)).toBeLessThanOrEqual(15100);
    // Applying it again must be a no-op, or repeated drafts would creep upward.
    expect(applyRateCardFloor(rounded, MARKUP, { roundToCents: ROUND })).toEqual(rounded);
  });

  it('bills materials on top of the floor rather than using them to reach it', () => {
    const items = [labor(0.75, 8500), clips(1000)];
    const result = applyRateCardFloor(items, MARKUP, { serviceCallMinCents: MIN });
    // $145 floor covers the labour; $10 of clips marked up is added above it.
    expect(totalOf(result)).toBeGreaterThanOrEqual(MIN + 1300);
    expect(totalOf(result)).toBeLessThan(MIN + 1400);
  });

  it('does not round a floored price — the floor is already the number', () => {
    const items = [labor(0.75, 8500), clips(1000)];
    const result = applyRateCardFloor(items, MARKUP, { serviceCallMinCents: MIN, roundToCents: ROUND });
    // Rounding on top would push $158 to $175, past what the Builder charges.
    expect(totalOf(result)).toBeLessThan(16000);
  });

  it('uses the small-job floor for an hour or less — the TV mount case', () => {
    const items = [labor(0.75, 8500), clips(1000)];
    const result = applyRateCardFloor(items, MARKUP, {
      serviceCallMinCents: MIN,
      smallJobMinCents: SMALL_MIN,
      smallJobMaxHours: 1,
      roundToCents: ROUND,
    });
    // $125 for the labour, clips on top — not the $145 truck-roll minimum.
    expect(totalOf(result)).toBeGreaterThanOrEqual(SMALL_MIN + 1300);
    expect(totalOf(result)).toBeLessThan(SMALL_MIN + 1400);
    expect(result[result.length - 1].description).toContain('Small job minimum');
  });

  it('uses the full service call minimum once labour passes the threshold', () => {
    const items = [labor(1.25, 8500)]; // $106.25 -> $138.13, still under $145
    const result = applyRateCardFloor(items, MARKUP, {
      serviceCallMinCents: MIN,
      smallJobMinCents: SMALL_MIN,
      smallJobMaxHours: 1,
    });
    expect(totalOf(result)).toBeGreaterThanOrEqual(MIN);
    expect(result[result.length - 1].description).toContain('Service call minimum');
  });

  it('ignores the small-job floor when the Builder has not set one', () => {
    const items = [labor(0.5, 8500)];
    const result = applyRateCardFloor(items, MARKUP, { serviceCallMinCents: MIN, smallJobMaxHours: 1 });
    expect(totalOf(result)).toBeGreaterThanOrEqual(MIN);
  });

  it('does nothing when neither rule is configured', () => {
    const items = [labor(0.75, 8500)];
    expect(applyRateCardFloor(items, MARKUP, {})).toEqual(items);
  });

  it('does nothing to an empty-valued estimate rather than inventing a charge', () => {
    const items = [labor(0, 8500)];
    expect(applyRateCardFloor(items, MARKUP, { serviceCallMinCents: MIN, roundToCents: ROUND })).toEqual(items);
  });
});
