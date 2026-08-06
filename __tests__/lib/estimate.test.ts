import { describe, expect, it } from 'vitest';
import {
  applyMarkup,
  commitEditDraft,
  editDraftSubtotal,
  estimateSubtotal,
  toEditDraft,
  type EditDraft,
  type EstimateResult,
} from '@/lib/estimate';

const item = (over: Partial<EstimateResult['line_items'][number]> = {}) => ({
  category: 'labor' as const,
  description: 'Motor swap',
  quantity: 2,
  unit: 'hr',
  unit_cost: 95,
  ...over,
});

const editItem = (over: Partial<EditDraft['line_items'][number]> = {}) => ({
  category: 'labor' as const,
  description: 'Motor swap',
  quantity: '2',
  unit: 'hr',
  unit_cost: '95.00',
  ...over,
});

const draft = (over: Partial<EditDraft> = {}): EditDraft => ({
  project_summary: 'Replace blower motor',
  notes: 'Standard unit assumed.',
  line_items: [editItem()],
  ...over,
});

describe('applyMarkup', () => {
  it('applies a percentage markup', () => {
    expect(applyMarkup(100, 30)).toBe(130);
    expect(applyMarkup(80, 12.5)).toBe(90);
  });

  it('is identity at 0% and on zero cost', () => {
    expect(applyMarkup(100, 0)).toBe(100);
    expect(applyMarkup(0, 50)).toBe(0);
  });
});

describe('estimateSubtotal', () => {
  it('sums quantity times unit cost', () => {
    expect(estimateSubtotal([item(), item({ quantity: 0.5, unit_cost: 200 })])).toBe(290);
  });

  it('is 0 for an empty estimate', () => {
    expect(estimateSubtotal([])).toBe(0);
  });
});

describe('editDraftSubtotal', () => {
  it('parses string quantities and costs', () => {
    expect(editDraftSubtotal([editItem({ quantity: '2', unit_cost: '95' })])).toBe(190);
    expect(editDraftSubtotal([editItem({ quantity: '.5', unit_cost: '2' })])).toBe(1);
  });

  it('treats blank or unparseable fields as 0', () => {
    expect(editDraftSubtotal([editItem({ quantity: '', unit_cost: '95' })])).toBe(0);
    expect(editDraftSubtotal([editItem({ quantity: 'abc', unit_cost: '95' })])).toBe(0);
    expect(editDraftSubtotal([editItem({ quantity: '2', unit_cost: '' })])).toBe(0);
  });
});

describe('toEditDraft', () => {
  it('stringifies quantities and formats costs to two decimals', () => {
    const d = toEditDraft({
      project_summary: 'Job',
      notes: 'note',
      line_items: [item({ quantity: 0.5, unit_cost: 95 })],
    });
    expect(d.line_items[0].quantity).toBe('0.5');
    expect(d.line_items[0].unit_cost).toBe('95.00');
  });

  it('defaults missing notes to an empty string', () => {
    const d = toEditDraft({
      project_summary: 'Job',
      notes: undefined as unknown as string,
      line_items: [item()],
    });
    expect(d.notes).toBe('');
  });
});

describe('commitEditDraft', () => {
  it('round-trips a clean estimate through toEditDraft unchanged', () => {
    const original: EstimateResult = {
      project_summary: 'Replace blower motor',
      notes: 'Standard unit assumed.',
      line_items: [item(), item({ category: 'materials', description: 'Capacitor', quantity: 1, unit: 'ea', unit_cost: 45 })],
    };
    expect(commitEditDraft(toEditDraft(original), 'fallback')).toEqual(original);
  });

  it('drops lines with blank descriptions and trims the rest', () => {
    const result = commitEditDraft(
      draft({
        line_items: [
          editItem({ description: '  Motor swap  ' }),
          editItem({ description: '   ' }),
          editItem({ description: '' }),
        ],
      }),
      'fallback'
    );
    expect(result!.line_items).toHaveLength(1);
    expect(result!.line_items[0].description).toBe('Motor swap');
  });

  it('clamps negative and unparseable numbers to 0', () => {
    const result = commitEditDraft(
      draft({ line_items: [editItem({ quantity: '-2', unit_cost: 'abc' })] }),
      'fallback'
    );
    expect(result!.line_items[0].quantity).toBe(0);
    expect(result!.line_items[0].unit_cost).toBe(0);
  });

  it('keeps the leading number of a partly numeric field', () => {
    const result = commitEditDraft(
      draft({ line_items: [editItem({ quantity: '2abc' })] }),
      'fallback'
    );
    expect(result!.line_items[0].quantity).toBe(2);
  });

  it('defaults a blank unit to "ea" and trims units', () => {
    const result = commitEditDraft(
      draft({ line_items: [editItem({ unit: '  ' }), editItem({ unit: ' hr ' })] }),
      'fallback'
    );
    expect(result!.line_items[0].unit).toBe('ea');
    expect(result!.line_items[1].unit).toBe('hr');
  });

  it('returns null when every line is blank — never commit an empty estimate', () => {
    expect(
      commitEditDraft(draft({ line_items: [editItem({ description: ' ' })] }), 'fallback')
    ).toBeNull();
    expect(commitEditDraft(draft({ line_items: [] }), 'fallback')).toBeNull();
  });

  it('falls back to the original summary when the edited one is blank', () => {
    expect(commitEditDraft(draft({ project_summary: '  ' }), 'Original summary')!.project_summary)
      .toBe('Original summary');
  });

  it('trims the summary and notes', () => {
    const result = commitEditDraft(
      draft({ project_summary: '  New summary  ', notes: '  a note  ' }),
      'fallback'
    );
    expect(result!.project_summary).toBe('New summary');
    expect(result!.notes).toBe('a note');
  });
});
