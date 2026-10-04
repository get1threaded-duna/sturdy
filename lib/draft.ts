import type { EstimateResult } from './estimate';

export type Draft = {
  estimate: EstimateResult;
  markup: number;
  customerName: string;
  requiresMultipleVisits?: boolean;
};

export const serializeDraft = (draft: Draft) =>
  JSON.stringify({ ...draft, savedAt: Date.now() });

// Returns null for anything unusable: no saved draft, corrupted JSON, or an
// estimate without line items.
export const parseDraft = (raw: string | null): Draft | null => {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw);
    if (!d?.estimate?.line_items?.length) return null;
    return {
      estimate: d.estimate,
      markup: typeof d.markup === 'number' ? d.markup : 30,
      customerName: d.customerName || '',
      requiresMultipleVisits: d.requiresMultipleVisits === true,
    };
  } catch {
    return null;
  }
};
