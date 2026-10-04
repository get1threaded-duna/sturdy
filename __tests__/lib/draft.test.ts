import { describe, expect, it } from 'vitest';
import { parseDraft, serializeDraft, type Draft } from '@/lib/draft';

const draft: Draft = {
  estimate: {
    project_summary: 'Replace blower motor',
    notes: '',
    line_items: [
      { category: 'labor', description: 'Motor swap', quantity: 2, unit: 'hr', unit_cost: 95 },
    ],
  },
  markup: 25,
  customerName: 'Dana',
  requiresMultipleVisits: true,
};

describe('parseDraft', () => {
  it('round-trips through serializeDraft', () => {
    expect(parseDraft(serializeDraft(draft))).toEqual(draft);
  });

  it('returns null when nothing is saved', () => {
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft('')).toBeNull();
  });

  it('returns null for corrupted JSON', () => {
    expect(parseDraft('{not json')).toBeNull();
    expect(parseDraft('"just a string"')).toBeNull();
  });

  it('returns null for a draft without usable line items', () => {
    expect(parseDraft(JSON.stringify({ markup: 25 }))).toBeNull();
    expect(parseDraft(JSON.stringify({ estimate: { line_items: [] } }))).toBeNull();
  });

  it('defaults a missing or non-numeric markup to 30', () => {
    const raw = JSON.stringify({ estimate: draft.estimate, markup: '25' });
    expect(parseDraft(raw)!.markup).toBe(30);
    expect(parseDraft(JSON.stringify({ estimate: draft.estimate }))!.markup).toBe(30);
  });

  it('defaults a missing customer name to an empty string', () => {
    expect(parseDraft(JSON.stringify({ estimate: draft.estimate }))!.customerName).toBe('');
  });

  it('defaults the multi-visit trigger to false for older drafts', () => {
    expect(parseDraft(JSON.stringify({ estimate: draft.estimate }))!.requiresMultipleVisits).toBe(false);
  });
});
