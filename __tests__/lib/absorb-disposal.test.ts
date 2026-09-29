import { describe, expect, it } from 'vitest';
import { absorbDisposal, type DraftLineItem } from '@/lib/estimates/draft';

// A real draft billed "Haul Away & Disposal — $58.50" as its own line for a door
// replacement. The contractor's own invoice for the same property never charges
// disposal separately: carting the old part away is part of doing the work, and
// a separate line reads as a surcharge for something the customer assumed was
// included.

const RATE = 9500; // $95/hr
const total = (items: DraftLineItem[]) =>
  items.reduce((sum, item) => sum + Math.round(item.quantity * item.unit_cost_cents), 0);

const labor = (description: string, quantity: number, unit_cost_cents = RATE): DraftLineItem => ({
  category: 'labor',
  description,
  quantity,
  unit: 'hr',
  unit_cost_cents,
});

describe('absorbDisposal', () => {
  it('folds haul-away hours into the work they belong to', () => {
    const result = absorbDisposal([
      labor('Remove existing warped door and install new pre-hung unit', 3),
      labor('Haul away and disposal of old door', 0.5),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].quantity).toBe(3.5);
    expect(result[0].unit).toBe('hr');
  });

  it('gives nothing away — the money is the same, only the shape changes', () => {
    const items = [labor('Rehang and reinforce shed door', 2), labor('Debris removal', 0.5)];
    expect(total(absorbDisposal(items))).toBe(total(items));
  });

  it('keeps the rate on the rate card rather than inventing a blended one', () => {
    // A rate the Builder doesn't recognise makes their own quote unreadable to
    // them, which is worse than the line it removed.
    const result = absorbDisposal([labor('Replace gutter section', 2), labor('Dump fee run', 1)]);
    expect(result[0].unit_cost_cents).toBe(RATE);
  });

  it('says the disposal is included, so nobody thinks it was dropped', () => {
    const result = absorbDisposal([labor('Replace shed door', 3), labor('Haul away old door', 0.5)]);
    expect(result[0].description).toMatch(/haul away/i);
  });

  it('does not repeat itself when the work already mentions cleanup', () => {
    const result = absorbDisposal([
      labor('Replace door, haul away and dispose of old materials', 3),
      labor('Disposal', 0.5),
    ]);
    expect(result[0].description.match(/haul away/gi)).toHaveLength(1);
  });

  it('merges into the largest scope — the one a customer calls "the job"', () => {
    const result = absorbDisposal([
      labor('Touch-up paint', 0.5),
      labor('Full drywall repair across three walls', 6),
      labor('Debris cleanup', 1),
    ]);
    const biggest = result.find(i => i.description.startsWith('Full drywall'));
    expect(biggest?.quantity).toBe(7);
    expect(result.find(i => i.description.startsWith('Touch-up'))?.quantity).toBe(0.5);
  });

  it('leaves a genuine pass-through cost alone', () => {
    // A dump fee priced as a lump is a real cost, not padded labour. Rewriting
    // it into hours at a labour rate would overcharge for it.
    const items = [labor('Replace door', 3), {
      category: 'materials' as const,
      description: 'Landfill disposal fee',
      quantity: 1,
      unit: 'fee',
      unit_cost_cents: 4500,
    }];
    expect(absorbDisposal(items)).toEqual(items);
  });

  it('leaves a disposal line priced at a different rate alone', () => {
    const items = [labor('Replace door', 3), labor('Haul away', 1, 6500)];
    expect(absorbDisposal(items)).toEqual(items);
  });

  it('does nothing when there is no disposal line', () => {
    const items = [labor('Rehang shed door and replace hardware', 1.5)];
    expect(absorbDisposal(items)).toEqual(items);
  });

  it('leaves disposal standing when it is the only labour on the job', () => {
    // Nothing to fold it into, and dropping it would work for free.
    const items = [labor('Haul away construction debris', 2)];
    expect(absorbDisposal(items)).toEqual(items);
  });

  it('does not treat unrelated words as disposal', () => {
    // "Dumpster-adjacent" vocabulary shouldn't swallow real scope.
    const items = [labor('Clean and prime exposed wood before finish coats', 2)];
    expect(absorbDisposal(items)).toEqual(items);
  });

  it('is stable when run twice', () => {
    const once = absorbDisposal([labor('Replace door', 3), labor('Haul away old door', 0.5)]);
    expect(absorbDisposal(once)).toEqual(once);
  });
});
