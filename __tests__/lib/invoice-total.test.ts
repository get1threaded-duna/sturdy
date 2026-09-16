import { describe, expect, it } from 'vitest';
import {
  amountDueCents,
  invoiceSubtotalCents,
  invoiceTaxCents,
  invoiceTotalCents,
  taxableBaseCents,
  type InvoiceLine,
} from '@/lib/invoices/total';

const $ = (dollars: number) => Math.round(dollars * 100);

const line = (dollars: number, taxable = false): InvoiceLine => ({
  quantity: 1,
  unit_cost_cents: $(dollars),
  taxable,
});

// Invoice #798, the document the customer paid — the shape this has to produce:
//
//   Interior Dry Wall & Wall Repairs   1   $575.00
//   Front Gutter Repair                1   $125.00
//   Exterior Storage Door              1   $175.00
//   Exterior Door Prep & Paint         1   $175.00
//                              Total       $1,050.00
//
// No tax. 38 of the Builder's 40 invoices are like this.
describe('invoice #798 — the sum of its lines, and nothing else', () => {
  const invoice798 = [line(575), line(125), line(175), line(175)];

  it('totals $1,050', () => {
    expect(invoiceSubtotalCents(invoice798)).toBe($(1050));
    expect(invoiceTotalCents(invoice798, 0)).toBe($(1050));
  });

  it('never applies a margin — the lines are already what was accepted', () => {
    // lib/pricing/total.ts marks labour up to reach a customer price. These
    // lines ARE the customer price, and the customer holds a signed copy of it.
    // The only safe multiplier on this path is 1.
    expect(invoiceTotalCents(invoice798, 0)).toBe(
      invoice798.reduce((s, l) => s + l.quantity * l.unit_cost_cents, 0)
    );
  });
});

describe('tax is carried in basis points', () => {
  // 6.3% is a rate this Builder has actually charged, and a percent-as-integer
  // cannot express it.
  it('handles 6.3% exactly', () => {
    const lines = [line(1000, true)];
    expect(invoiceTaxCents(lines, 630)).toBe($(63));
  });

  it('handles 6.0%', () => {
    expect(invoiceTaxCents([line(1000, true)], 600)).toBe($(60));
  });

  it('is zero at a zero rate, which is the common case', () => {
    expect(invoiceTaxCents([line(1000, true)], 0)).toBe(0);
  });

  it('is zero when nothing on the invoice is taxable', () => {
    // Maryland: a contractor improving real property is the CONSUMER of the
    // materials. A rate set on the invoice must still tax nothing if no line
    // is marked taxable.
    expect(invoiceTaxCents([line(1000), line(500)], 600)).toBe(0);
  });
});

describe('taxable is per LINE, because the jurisdictions differ on that axis', () => {
  const mixed = [line(400, false), line(100, true)]; // labour, then materials

  it('taxes only the taxable lines', () => {
    expect(taxableBaseCents(mixed)).toBe($(100));
    expect(invoiceTaxCents(mixed, 600)).toBe($(6));
  });

  it('adds tax on top of the whole subtotal', () => {
    expect(invoiceSubtotalCents(mixed)).toBe($(500));
    expect(invoiceTotalCents(mixed, 600)).toBe($(506));
  });

  it('treats a missing taxable flag as not taxable', () => {
    const untagged = [{ quantity: 1, unit_cost_cents: $(100) }];
    expect(invoiceTaxCents(untagged, 600)).toBe(0);
  });
});

describe('tax rounds once, over the base, not per line', () => {
  it('differs from per-line rounding, and takes the base-rounded answer', () => {
    // Three $8.75 consumables at 6%. Each line is 52.5 cents of tax, which
    // rounds UP to 53 — so per-line rounding totals $1.59. The honest figure is
    // 6% of $26.25 = $1.575, which rounds to $1.58.
    //
    // One cent, on an invoice. It matters because the customer can check it,
    // and a tax line that does not survive being checked is how a contractor
    // ends up in an argument he cannot win.
    const lines = [line(8.75, true), line(8.75, true), line(8.75, true)];
    const perLine = 3 * Math.round((875 * 600) / 10_000);

    expect(taxableBaseCents(lines)).toBe(2625);
    expect(perLine).toBe(159); // what rounding each line would give
    expect(invoiceTaxCents(lines, 600)).toBe(158); // what 6% of the base is
  });

  it('a half-cent rounds rather than truncating', () => {
    // $1.00 at 5% is 5 cents; $1.50 at 3.33% is 4.995 -> 5.
    expect(invoiceTaxCents([line(1.5, true)], 333)).toBe(5);
  });
});

describe('amountDueCents', () => {
  it('subtracts what has already been paid', () => {
    // 5 of the Builder's 40 invoices carry a prior payment, and his own notes
    // say "50% deposit required before scheduling".
    expect(amountDueCents($(1050), $(525))).toBe($(525));
  });

  it('is zero once paid in full', () => {
    expect(amountDueCents($(1050), $(1050))).toBe(0);
  });

  it('never goes negative on an overpayment', () => {
    // "-$50.00 due" on an invoice is how a customer decides to pay nothing and
    // ask what it means. A credit is a separate conversation from a balance.
    expect(amountDueCents($(100), $(150))).toBe(0);
  });

  it('ignores a nonsense negative payment', () => {
    expect(amountDueCents($(100), -$(50))).toBe($(100));
  });
});

describe('an empty invoice is zero, not a crash', () => {
  it.each([
    ['subtotal', () => invoiceSubtotalCents([])],
    ['tax', () => invoiceTaxCents([], 600)],
    ['total', () => invoiceTotalCents([], 600)],
  ])('%s', (_label, fn) => {
    expect(fn()).toBe(0);
  });
});
