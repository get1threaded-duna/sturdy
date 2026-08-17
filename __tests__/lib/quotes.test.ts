import { describe, expect, it } from 'vitest';
import { formatMoney, generateQuoteSlug, quoteTotalCents } from '@/lib/quotes';

// The slug is the only credential on the quote page — no login stands between a
// URL and a customer's pricing. Everything about it has to be unguessable.

describe('generateQuoteSlug', () => {
  it('is URL-safe, so it survives being texted', () => {
    for (let i = 0; i < 50; i++) {
      expect(generateQuoteSlug()).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });

  it('carries enough entropy that slugs cannot be enumerated', () => {
    // 16 random bytes -> 22 base64url chars. Guard the length: shortening this
    // silently would make quotes brute-forceable without failing anything else.
    expect(generateQuoteSlug().length).toBeGreaterThanOrEqual(22);
  });

  it('never repeats', () => {
    const seen = new Set(Array.from({ length: 1000 }, () => generateQuoteSlug()));
    expect(seen.size).toBe(1000);
  });
});

describe('quoteTotalCents', () => {
  const items = [
    { description: 'Labour', quantity: 2, unit: 'hr', unit_cost_cents: 8500, category: 'labor' },
    { description: 'Parts', quantity: 1, unit: 'kit', unit_cost_cents: 1000, category: 'materials' },
  ];

  it('applies the markup the estimate was saved with', () => {
    expect(quoteTotalCents(items, 30)).toBe(23400); // (17000 + 1000) * 1.3
  });

  it('handles a zero markup', () => {
    expect(quoteTotalCents(items, 0)).toBe(18000);
  });

  it('is zero for an empty quote rather than NaN', () => {
    expect(quoteTotalCents([], 30)).toBe(0);
  });

  it('matches what the Builder sees on the lead page — same arithmetic, both sides', () => {
    // A customer and a contractor reading different totals for the same job is
    // the worst possible bug in this product.
    const subtotal = items.reduce((s, i) => s + Math.round(i.quantity * i.unit_cost_cents), 0);
    expect(quoteTotalCents(items, 30)).toBe(Math.round(subtotal * 1.3));
  });
});

describe('formatMoney', () => {
  it('always shows cents', () => {
    expect(formatMoney(12500)).toBe('$125.00');
    expect(formatMoney(0)).toBe('$0.00');
  });

  it('groups thousands, so a big number stays readable', () => {
    expect(formatMoney(1234567)).toBe('$12,345.67');
  });
});
