import { describe, expect, it } from 'vitest';
import { parseTaskInput } from '@/lib/pricing/book-admin';

// The price book is code's source of truth for what work costs. A bad number
// here is worse than a bad draft: the estimator copies it exactly, without
// complaint, on every job that matches — and the Builder finds out when a
// customer pays the wrong amount.

const valid = { name: 'Exterior Storage Door Repair', price_cents: 17500 };

describe('parseTaskInput — money is integer CENTS', () => {
  it('accepts whole cents', () => {
    const result = parseTaskInput(valid);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.price_cents).toBe(17500);
  });

  it.each([
    ['dollars with a fraction', 175.5],
    ['a string', '17500'],
    ['nothing', undefined],
    ['NaN', Number.NaN],
    ['infinity', Number.POSITIVE_INFINITY],
    ['a negative', -100],
  ])('rejects %s', (_label, price) => {
    const result = parseTaskInput({ ...valid, price_cents: price });
    expect(result.ok).toBe(false);
  });

  it('accepts zero — some tasks are genuinely included', () => {
    const result = parseTaskInput({ ...valid, price_cents: 0 });
    expect(result.ok).toBe(true);
  });
});

describe('parseTaskInput — a task without a name is not a task', () => {
  it.each([['empty', ''], ['whitespace', '   '], ['missing', undefined], ['a number', 5]])(
    'rejects %s',
    (_label, name) => {
      expect(parseTaskInput({ ...valid, name }).ok).toBe(false);
    }
  );

  it('trims the name, so " TV Mount " and "TV Mount" are one entry', () => {
    // 0011 has a unique index on (builder_id, lower(name)). Two rows the
    // estimator could pick either of is a book that answers differently on
    // different days.
    const result = parseTaskInput({ ...valid, name: '  TV Mount  ' });
    expect(result.ok && result.value.name).toBe('TV Mount');
  });
});

describe('parseTaskInput — enums fall back rather than fail', () => {
  it('defaults an unknown kind to fixed', () => {
    const result = parseTaskInput({ ...valid, kind: 'nonsense' });
    expect(result.ok && result.value.kind).toBe('fixed');
  });

  it('keeps comparable when asked', () => {
    const result = parseTaskInput({ ...valid, kind: 'comparable' });
    expect(result.ok && result.value.kind).toBe('comparable');
  });

  it('defaults an unknown confidence to confirmed', () => {
    const result = parseTaskInput({ ...valid, confidence: 'maybe' });
    expect(result.ok && result.value.confidence).toBe('confirmed');
  });

  it('defaults a blank unit to job', () => {
    expect(parseTaskInput({ ...valid, unit: '  ' }).ok && parseTaskInput({ ...valid, unit: '  ' })).toBeTruthy();
    const result = parseTaskInput({ ...valid, unit: '  ' });
    expect(result.ok && result.value.unit).toBe('job');
  });

  it('is active unless explicitly retired', () => {
    expect(parseTaskInput(valid).ok && parseTaskInput(valid)).toBeTruthy();
    const on = parseTaskInput(valid);
    const off = parseTaskInput({ ...valid, active: false });
    expect(on.ok && on.value.active).toBe(true);
    expect(off.ok && off.value.active).toBe(false);
  });
});

describe('parseTaskInput — optional text becomes null, never an empty string', () => {
  // A null reads as "not set" everywhere; an empty string renders as a blank
  // line on the quote the customer sees.
  it.each(['description', 'category', 'scope_note'] as const)('%s', field => {
    const result = parseTaskInput({ ...valid, [field]: '   ' });
    expect(result.ok && result.value[field]).toBeNull();
  });

  it('caps a long description rather than rejecting the save', () => {
    const result = parseTaskInput({ ...valid, description: 'x'.repeat(5000) });
    expect(result.ok && (result.value.description as string).length).toBe(1000);
  });

  it('rejects a name too long to be a name', () => {
    expect(parseTaskInput({ ...valid, name: 'x'.repeat(201) }).ok).toBe(false);
  });
});
