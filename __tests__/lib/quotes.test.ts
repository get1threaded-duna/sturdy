import { describe, expect, it } from 'vitest';
import { formatMoney, generateQuoteSlug, quoteHash, quoteTotalCents } from '@/lib/quotes';
import { readdirSync, readFileSync } from 'fs';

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

// The hash is the record of WHAT was agreed to. If it doesn't move when the
// price moves, an estimate edited after acceptance rewrites history silently.

describe('quoteHash', () => {
  const quote = {
    estimate: { project_summary: 'Mount one 40in TV', notes: null, markup_pct: 30 },
    line_items: [
      { description: 'Labour', quantity: 1, unit: 'hr', unit_cost_cents: 9600, category: 'labor' },
    ],
  };

  it('is stable for the same quote', () => {
    expect(quoteHash(quote)).toBe(quoteHash(structuredClone(quote)));
  });

  it('looks like a sha256 digest', () => {
    expect(quoteHash(quote)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when the price changes', () => {
    const dearer = structuredClone(quote);
    dearer.line_items[0].unit_cost_cents = 9700;
    expect(quoteHash(dearer)).not.toBe(quoteHash(quote));
  });

  it('changes when the markup changes, even at the same unit cost', () => {
    const marked = { ...quote, estimate: { ...quote.estimate, markup_pct: 40 } };
    expect(quoteHash(marked)).not.toBe(quoteHash(quote));
  });

  it('changes when the scope wording changes — words carry obligation too', () => {
    const reworded = structuredClone(quote);
    reworded.line_items[0].description = 'Labour and haul-away';
    expect(quoteHash(reworded)).not.toBe(quoteHash(quote));

    const resummarised = { ...quote, estimate: { ...quote.estimate, project_summary: 'Mount two TVs' } };
    expect(quoteHash(resummarised)).not.toBe(quoteHash(quote));

    const noted = { ...quote, estimate: { ...quote.estimate, notes: 'Customer supplies the bracket.' } };
    expect(quoteHash(noted)).not.toBe(quoteHash(quote));
  });

  it('pins a required deposit, but keeps legacy zero-deposit hashes stable', () => {
    const legacy = quoteHash(quote);
    const zeroDeposit = {
      ...quote,
      estimate: {
        ...quote.estimate,
        requires_multiple_visits: false,
        deposit_percent: 50,
        deposit_amount_cents: 0,
      },
    };
    expect(quoteHash(zeroDeposit)).toBe(legacy);

    const withDeposit = {
      ...quote,
      estimate: {
        ...quote.estimate,
        requires_multiple_visits: true,
        deposit_percent: 50,
        deposit_amount_cents: 6240,
      },
    };
    expect(quoteHash(withDeposit)).not.toBe(legacy);

    const changedDeposit = {
      ...withDeposit,
      estimate: { ...withDeposit.estimate, deposit_amount_cents: 7000 },
    };
    expect(quoteHash(changedDeposit)).not.toBe(quoteHash(withDeposit));
  });

  it('changes when a line is added', () => {
    const extra = structuredClone(quote);
    extra.line_items.push({
      description: 'Bracket',
      quantity: 1,
      unit: 'ea',
      unit_cost_cents: 2900,
      category: 'materials',
    });
    expect(quoteHash(extra)).not.toBe(quoteHash(quote));
  });

  it('distinguishes reordered lines from identical ones', () => {
    // Two lines that swap places describe the same job, but the hash pins the
    // document as presented — a reorder is a different document, and treating
    // it as the same one would need proof the presentation never matters.
    const a = structuredClone(quote);
    a.line_items.push({ description: 'Bracket', quantity: 1, unit: 'ea', unit_cost_cents: 2900, category: 'materials' });
    const b = structuredClone(a);
    b.line_items.reverse();
    expect(quoteHash(b)).not.toBe(quoteHash(a));
  });

  it('treats a null summary and an empty one as the same document', () => {
    const empty = { ...quote, estimate: { ...quote.estimate, project_summary: '' } };
    const missing = { ...quote, estimate: { ...quote.estimate, project_summary: null } };
    expect(quoteHash(empty)).toBe(quoteHash(missing));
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

// scope_notes is the contractor's reasoning about work they chose NOT to quote
// — "Door Frame / Jamb Repair ($325) — no rot visible". A homeowner reading
// that sees a price for something they are not being charged for. It is
// Builder-only, and the guard is that get_public_quote names its fields
// explicitly. This test fails the moment someone widens that list.
describe('the public quote never exposes builder-only scope reasoning', () => {
  const migrations = readdirSync('supabase/migrations').sort();

  it('no migration adds scope_notes to get_public_quote', () => {
    for (const file of migrations) {
      const sql = readFileSync(`supabase/migrations/${file}`, 'utf8');
      const fn = sql.slice(sql.indexOf('function public.get_public_quote'));
      if (!sql.includes('function public.get_public_quote')) continue;
      expect(fn, `${file} leaks scope_notes through get_public_quote`).not.toMatch(
        /'scope_notes'|e\.scope_notes/
      );
    }
  });

  it('the latest definition still selects an explicit field list', () => {
    // A `select e.*` or `to_jsonb(e)` would leak every future column too.
    const withFn = migrations.filter(f =>
      readFileSync(`supabase/migrations/${f}`, 'utf8').includes('function public.get_public_quote')
    );
    expect(withFn.length).toBeGreaterThan(0);
    const latest = readFileSync(`supabase/migrations/${withFn[withFn.length - 1]}`, 'utf8');
    expect(latest).toMatch(/'estimate', jsonb_build_object/);
    expect(latest).not.toMatch(/to_jsonb\(\s*e\s*\)|select\s+e\.\*/);
  });
});

// An invoice is created as a DRAFT the Builder reviews. A draft becoming
// readable because somebody guessed a URL would put a number in front of a
// customer the Builder never agreed to send — the same liability the quote path
// exists to prevent, on a document that says "pay this".
describe('the public invoice page can only ever see a sent invoice', () => {
  const migrations = readdirSync('supabase/migrations').sort();
  const withFn = migrations.filter(f =>
    readFileSync(`supabase/migrations/${f}`, 'utf8').includes('function public.get_public_invoice')
  );
  const latest = () => readFileSync(`supabase/migrations/${withFn[withFn.length - 1]}`, 'utf8');

  it('the function exists', () => {
    expect(withFn.length).toBeGreaterThan(0);
  });

  it('filters on status, and to sent or paid only', () => {
    const sql = latest();
    expect(sql).toMatch(/i\.status\s+in\s*\(\s*'sent'\s*,\s*'paid'\s*\)/i);
    expect(sql).not.toMatch(/'draft'/);
    expect(sql).not.toMatch(/'void'/);
  });

  it('names its returned fields explicitly', () => {
    // `to_jsonb(i)` would leak every column this table ever gains.
    const sql = latest();
    expect(sql).toMatch(/'invoice', jsonb_build_object/);
    expect(sql).not.toMatch(/to_jsonb\(\s*i\s*\)|select\s+i\.\*/);
  });

  it('never returns the slug or internal ids to the page', () => {
    // The slug is the credential; echoing it into the body is how it ends up in
    // a screenshot or a shared DOM. The page already knows it — it is the URL.
    const fn = latest().slice(latest().indexOf('function public.get_public_invoice'));
    expect(fn).not.toMatch(/'public_slug'/);
    expect(fn).not.toMatch(/'builder_id'/);
  });
});
