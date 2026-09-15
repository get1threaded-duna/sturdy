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
      considered_tasks: [],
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

// An omission used to cost the model nothing: no field in the output had to
// acknowledge it, so the shed door came back as a rehang with no mention of
// the prep and paint that invoice #798 billed alongside it. considered_tasks
// makes leaving work out a sentence somebody has to write.
describe('parseDraft — accounting for work not priced', () => {
  const base = {
    project_summary: 'Rehang shed door',
    notes: '',
    line_items: [{ category: 'labor', description: 'Rehang', quantity: 1, unit: 'job', unit_cost: 175 }],
  };

  it('keeps an exclusion that names a task and gives a reason', () => {
    const result = parseDraft({
      ...base,
      considered_tasks: [
        { task_ref: 'Exterior Door Prep & Paint', reason: 'Door is already finished; no bare wood visible.' },
      ],
    });
    expect(result.considered_tasks).toEqual([
      { task_ref: 'Exterior Door Prep & Paint', reason: 'Door is already finished; no bare wood visible.' },
    ]);
  });

  it('drops a bare task name with no reason — that is the silence, not a fix for it', () => {
    const result = parseDraft({
      ...base,
      considered_tasks: [{ task_ref: 'Exterior Door Prep & Paint', reason: '  ' }],
    });
    expect(result.considered_tasks).toEqual([]);
  });

  it('drops a reason attached to no task', () => {
    const result = parseDraft({ ...base, considered_tasks: [{ task_ref: '', reason: 'not needed' }] });
    expect(result.considered_tasks).toEqual([]);
  });

  it('returns an empty list when the field is missing, rather than failing the draft', () => {
    // An older model response, or one that ignored the schema. The estimate is
    // the work; this field is bookkeeping and must never cost a Builder a draft.
    expect(parseDraft(base).considered_tasks).toEqual([]);
  });

  it('survives junk without throwing', () => {
    for (const junk of [null, 'nope', 42, [null, 'x', {}], [{ task_ref: 5, reason: 7 }]]) {
      expect(() => parseDraft({ ...base, considered_tasks: junk })).not.toThrow();
    }
  });

  it('caps the list, so a runaway response cannot flood the page', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ task_ref: `Task ${i}`, reason: 'no' }));
    expect(parseDraft({ ...base, considered_tasks: many }).considered_tasks).toHaveLength(12);
  });
});
