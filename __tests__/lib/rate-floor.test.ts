import { describe, expect, it } from 'vitest';
import { applyRateCardFloor, type DraftLineItem } from '@/lib/estimates/draft';

// The minimum used to live only in the prompt, and a real draft came back at
// $97 against a $145 floor. A contractor's minimum charge is arithmetic, not a
// matter of the model's judgement.

const MARKUP = 30;
const MIN = 14500; // $145
const ROUND = 2500; // $25

function labor(hours: number, rateCents: number): DraftLineItem {
  return { category: 'labor', description: 'Work', quantity: hours, unit: 'hr', unit_cost_cents: rateCents };
}

function totalOf(items: DraftLineItem[], markup = MARKUP): number {
  const subtotal = items.reduce((sum, i) => sum + Math.round(i.quantity * i.unit_cost_cents), 0);
  return Math.round(subtotal * (1 + markup / 100));
}

describe('applyRateCardFloor', () => {
  it('lifts a job priced under the minimum up to it', () => {
    const items = [labor(0.75, 8500)]; // $63.75 -> $82.88 with markup
    const result = applyRateCardFloor(items, MARKUP, MIN, null);
    // Never under the floor. An awkward markup can make the exact cent
    // unreachable, so the guarantee is "at least", within a cent.
    expect(totalOf(result)).toBeGreaterThanOrEqual(MIN);
    expect(totalOf(result)).toBeLessThan(MIN + 100);
  });

  it('adds the adjustment as a visible line rather than inflating existing work', () => {
    const items = [labor(0.75, 8500)];
    const result = applyRateCardFloor(items, MARKUP, MIN, null);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual(items[0]); // original untouched
    expect(result[1].description).toContain('Service call minimum');
  });

  it('leaves a job already above the minimum alone', () => {
    const items = [labor(4, 8500)]; // $340 -> $442 with markup
    expect(applyRateCardFloor(items, MARKUP, MIN, null)).toEqual(items);
  });

  it('rounds a total up to the increment', () => {
    const items = [labor(4, 8500)]; // $442.00
    const result = applyRateCardFloor(items, MARKUP, null, ROUND);
    expect(totalOf(result)).toBeGreaterThanOrEqual(45000); // $450
    expect(totalOf(result)).toBeLessThan(45100);
  });

  it('never rounds down — that would give away margin', () => {
    const items = [labor(4, 8500)];
    const before = totalOf(items);
    const after = totalOf(applyRateCardFloor(items, MARKUP, null, ROUND));
    expect(after).toBeGreaterThan(before);
  });

  it('leaves a total already on the increment alone', () => {
    const items = [{ ...labor(1, 10000), quantity: 1 }]; // $100 -> $130, not a multiple of 25
    const rounded = applyRateCardFloor(items, MARKUP, null, ROUND);
    expect(totalOf(rounded)).toBeGreaterThanOrEqual(15000);
    expect(totalOf(rounded)).toBeLessThan(15100);
    // Applying it again must be a no-op, or repeated drafts would creep upward.
    expect(applyRateCardFloor(rounded, MARKUP, null, ROUND)).toEqual(rounded);
  });

  it('applies the minimum first, then rounds — the TV mount case', () => {
    const items = [labor(0.75, 8500), { category: 'materials' as const, description: 'Clips', quantity: 1, unit: 'kit', unit_cost_cents: 1000 }];
    const result = applyRateCardFloor(items, MARKUP, MIN, ROUND);
    expect(totalOf(result)).toBeGreaterThanOrEqual(15000); // $145 floor, rounded up to $150
    expect(totalOf(result)).toBeLessThan(15100);
  });

  it('does nothing when neither rule is configured', () => {
    const items = [labor(0.75, 8500)];
    expect(applyRateCardFloor(items, MARKUP, null, null)).toEqual(items);
  });

  it('does nothing to an empty-valued estimate rather than inventing a charge', () => {
    const items = [labor(0, 8500)];
    expect(applyRateCardFloor(items, MARKUP, MIN, ROUND)).toEqual(items);
  });
});
