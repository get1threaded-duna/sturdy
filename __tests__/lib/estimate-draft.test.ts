import { describe, expect, it } from 'vitest';
import { parseDraft } from '@/lib/estimates/draft';

describe('parseDraft', () => {
  it('normalizes a complete draft and converts dollars to integer cents', () => {
    expect(parseDraft({
      project_summary: '  Clear main drain line and reseal cleanout. ',
      notes: ' Assumes accessible cleanout. ',
      line_items: [
        { category: 'labor', description: ' Drain clearing ', quantity: 2, unit: 'hr', unit_cost: 95 },
        { category: 'materials', description: 'Wax ring', quantity: 1, unit: 'ea', unit_cost: 12.99 },
      ],
    })).toEqual({
      project_summary: 'Clear main drain line and reseal cleanout.',
      notes: 'Assumes accessible cleanout.',
      line_items: [
        { category: 'labor', description: 'Drain clearing', quantity: 2, unit: 'hr', unit_cost_cents: 9500, task_ref: null },
        { category: 'materials', description: 'Wax ring', quantity: 1, unit: 'ea', unit_cost_cents: 1299, task_ref: null },
      ],
    });
  });

  it('drops unusable lines and clamps negatives rather than persisting them', () => {
    const result = parseDraft({
      project_summary: 'Job',
      notes: '',
      line_items: [
        { category: 'labor', description: '   ', quantity: 1, unit: 'hr', unit_cost: 50 }, // no description
        { category: 'labor', description: 'Negative qty', quantity: -3, unit: 'hr', unit_cost: -20 },
        { category: 'weird', description: 'Unknown category', quantity: 1, unit: '', unit_cost: 10 },
      ],
    });

    expect(result.line_items).toEqual([
      { category: 'labor', description: 'Negative qty', quantity: 0, unit: 'hr', unit_cost_cents: 0, task_ref: null },
      // unknown category falls back to labor; empty unit falls back to 'job'
      { category: 'labor', description: 'Unknown category', quantity: 1, unit: 'job', unit_cost_cents: 1000, task_ref: null },
    ]);
  });

  it('rejects a draft with no usable line items', () => {
    expect(() => parseDraft({ project_summary: 'x', notes: '', line_items: [] }))
      .toThrow(/no usable line items/);
    expect(() => parseDraft(null)).toThrow(/invalid draft/);
  });

  it('rounds fractional cents rather than truncating', () => {
    const { line_items } = parseDraft({
      project_summary: 'x',
      notes: '',
      line_items: [{ category: 'materials', description: 'Odd price', quantity: 1, unit: 'ea', unit_cost: 10.005 }],
    });
    expect(line_items[0].unit_cost_cents).toBe(1001);
  });
});
