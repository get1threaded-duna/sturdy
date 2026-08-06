// ── Estimate types ───────────────────────────────────────────────────────────
export type LineItem = {
  category: 'materials' | 'labor';
  description: string;
  quantity: number;
  unit: string;
  unit_cost: number;
};

export type EstimateResult = {
  project_summary: string;
  line_items: LineItem[];
  notes: string;
};

// ── Edit mode — string-based draft so decimals type naturally ─────────────────
export type EditItem = {
  category: 'materials' | 'labor';
  description: string;
  quantity: string;   // string while editing; parsed on commit
  unit: string;
  unit_cost: string;  // string while editing; parsed on commit
};
export type EditDraft = { project_summary: string; notes: string; line_items: EditItem[] };

// ── Money math ───────────────────────────────────────────────────────────────
export const applyMarkup = (cost: number, markupPct: number) => cost * (1 + markupPct / 100);

export const estimateSubtotal = (items: LineItem[]) =>
  items.reduce((s, i) => s + i.quantity * i.unit_cost, 0);

// Live subtotal while editing (from draft strings)
export const editDraftSubtotal = (items: EditItem[]) =>
  items.reduce((s, it) => s + (parseFloat(it.quantity) || 0) * (parseFloat(it.unit_cost) || 0), 0);

// ── Edit mode transitions ────────────────────────────────────────────────────
// Snapshot an estimate into editable strings
export const toEditDraft = (estimate: EstimateResult): EditDraft => ({
  project_summary: estimate.project_summary,
  notes: estimate.notes || '',
  line_items: estimate.line_items.map(it => ({
    category: it.category,
    description: it.description,
    quantity: String(it.quantity),
    unit: it.unit,
    unit_cost: it.unit_cost.toFixed(2),
  })),
});

// Commit — parse strings, drop empty lines, produce the real estimate.
// Returns null when nothing usable remains: never commit an empty estimate.
export const commitEditDraft = (
  draft: EditDraft,
  fallbackSummary: string
): EstimateResult | null => {
  const items = draft.line_items
    .filter(it => it.description.trim())
    .map(it => ({
      category: it.category,
      description: it.description.trim(),
      quantity: Math.max(0, parseFloat(it.quantity) || 0),
      unit: it.unit.trim() || 'ea',
      unit_cost: Math.max(0, parseFloat(it.unit_cost) || 0),
    }));
  if (items.length === 0) return null;
  return {
    project_summary: draft.project_summary.trim() || fallbackSummary,
    notes: draft.notes.trim(),
    line_items: items,
  };
};
