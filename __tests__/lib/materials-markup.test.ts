import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MATERIALS_BANDS,
  effectiveMarkupPct,
  markedUpUnitCostCents,
  materialsMarkupCents,
  parseBands,
} from '@/lib/pricing/materials';

// 15% on a $12 box of anchors is $1.80 nobody questions. 15% on a $2,400
// furnace is $360 the customer price-checks from the driveway. The rate falls
// as the item rises — but it has to fall SMOOTHLY.

const B = DEFAULT_MATERIALS_BANDS;
const $ = (dollars: number) => Math.round(dollars * 100);

describe('materialsMarkupCents', () => {
  it('charges the top rate on a cheap item', () => {
    expect(materialsMarkupCents($(40), B)).toBe($(6)); // 15% of $40
  });

  it('charges each slice at its own rate', () => {
    // $2,000 = $100@15% + $400@12% + $1,500@10% = $15 + $48 + $150
    expect(materialsMarkupCents($(2000), B)).toBe($(213));
  });

  it('lands exactly on a band boundary without spilling into the next', () => {
    expect(materialsMarkupCents($(100), B)).toBe($(15));
    expect(materialsMarkupCents($(500), B)).toBe($(15) + $(48));
  });

  it('never charges markup on nothing', () => {
    expect(materialsMarkupCents(0, B)).toBe(0);
    expect(materialsMarkupCents(-500, B)).toBe(0);
    expect(materialsMarkupCents(NaN, B)).toBe(0);
  });
});

describe('the customer price never inverts', () => {
  // The whole reason for brackets. With flat tiers a $99 item at 15% costs
  // $113.85 and a $101 item at 12% costs $113.12 — the dearer item is cheaper,
  // which is indefensible the moment a customer notices.
  it('rises monotonically across every boundary', () => {
    let previous = -1;
    for (let cents = 0; cents <= $(3000); cents += 17) {
      const price = markedUpUnitCostCents(cents, B);
      expect(price).toBeGreaterThanOrEqual(previous);
      previous = price;
    }
  });

  it('specifically does not invert at $100 or $500', () => {
    expect(markedUpUnitCostCents($(101), B)).toBeGreaterThan(markedUpUnitCostCents($(99), B));
    expect(markedUpUnitCostCents($(501), B)).toBeGreaterThan(markedUpUnitCostCents($(499), B));
  });
});

describe('effectiveMarkupPct', () => {
  it('glides from the top band toward the bottom one', () => {
    expect(effectiveMarkupPct($(40), B)).toBeCloseTo(15, 1);
    expect(effectiveMarkupPct($(250), B)).toBeCloseTo(13.2, 1); // $15 + $18 on $250
    expect(effectiveMarkupPct($(500), B)).toBeCloseTo(12.6, 1);
    expect(effectiveMarkupPct($(2000), B)).toBeCloseTo(10.65, 1);
  });

  it('never exceeds the top rate or drops below the bottom one', () => {
    for (const dollars of [1, 50, 99, 100, 101, 499, 500, 501, 5000, 50000]) {
      const pct = effectiveMarkupPct($(dollars), B);
      expect(pct).toBeLessThanOrEqual(15);
      expect(pct).toBeGreaterThan(10);
    }
  });
});

describe('parseBands', () => {
  it('accepts a well-formed ladder', () => {
    const bands = parseBands([
      { upToCents: 5000, pct: 20 },
      { upToCents: null, pct: 8 },
    ]);
    expect(bands).toHaveLength(2);
    expect(bands[1].pct).toBe(8);
  });

  it('sorts an out-of-order ladder rather than pricing the wrong slice', () => {
    const bands = parseBands([
      { upToCents: null, pct: 10 },
      { upToCents: 10000, pct: 15 },
    ]);
    expect(bands[0].upToCents).toBe(10000);
    expect(bands[bands.length - 1].upToCents).toBeNull();
  });

  it('falls back to the default rather than stopping a Builder from quoting', () => {
    // A bad rate-card row must never be the reason a contractor can't send a price.
    expect(parseBands(null)).toEqual(DEFAULT_MATERIALS_BANDS);
    expect(parseBands([])).toEqual(DEFAULT_MATERIALS_BANDS);
    expect(parseBands('nonsense')).toEqual(DEFAULT_MATERIALS_BANDS);
    expect(parseBands([{ pct: 'ten' }])).toEqual(DEFAULT_MATERIALS_BANDS);
    expect(parseBands([{ upToCents: 100, pct: -5 }])).toEqual(DEFAULT_MATERIALS_BANDS);
  });

  it('rejects a ladder with no open-ended top band', () => {
    // Otherwise costs above the highest bound would carry no markup at all.
    expect(parseBands([{ upToCents: 10000, pct: 15 }])).toEqual(DEFAULT_MATERIALS_BANDS);
  });

  it('rejects a ladder with two open-ended bands', () => {
    expect(
      parseBands([
        { upToCents: null, pct: 15 },
        { upToCents: null, pct: 10 },
      ])
    ).toEqual(DEFAULT_MATERIALS_BANDS);
  });
});
