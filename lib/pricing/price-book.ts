import { createAdminClient } from '@/lib/supabase/admin';

/**
 * The Builder's own prices, as the estimator's first source of truth.
 *
 * Every pricing miss this product has made came from the model inventing a
 * price for work the Builder already knows the price of. Grounding it in a
 * lookup is a different kind of fix from a better prompt: the model chooses
 * WHICH task applies, and the code decides what that task COSTS.
 *
 * That split is the same one used for floors, rounding and markup — judgement
 * to the model, arithmetic to the code — and for the same reason. A prompt can
 * be reasoned past; a lookup cannot.
 */

export type BuilderTask = {
  id: string;
  name: string;
  description: string | null;
  kind: 'fixed' | 'comparable';
  price_cents: number;
  unit: string;
  category: string | null;
  scope_note: string | null;
  confidence: 'confirmed' | 'needs_review';
};

const dollars = (cents: number) => (cents / 100).toFixed(2);

/**
 * Read a Builder's active price book.
 *
 * Service role, with builder_id filtered explicitly — the estimator already
 * runs elevated (it reads across tables to draft), so this follows the same
 * re-check-ownership-by-hand rule as the rest of that path.
 */
export async function getPriceBook(builderId: string): Promise<BuilderTask[]> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('builder_tasks')
    .select('id, name, description, kind, price_cents, unit, category, scope_note, confidence')
    .eq('builder_id', builderId)
    .eq('active', true)
    .order('category', { ascending: true })
    .order('price_cents', { ascending: true })
    .limit(300);

  // An unreachable price book must not block a draft — the estimator falls back
  // to hours x rate, which is exactly what it did before this existed.
  if (error) {
    console.error('getPriceBook failed:', error.message);
    return [];
  }
  return (data as BuilderTask[] | null) ?? [];
}

/**
 * Render the book for the prompt.
 *
 * Fixed prices and comparables are presented DIFFERENTLY on purpose. The model
 * is told to copy the first and reason from the second, because that is what
 * the Builder said they are: "install a light fixture, $75" travels between
 * customers; "paint a walk-in closet and ceiling, $300" was sized to that
 * closet, and painting scales with area.
 */
export function formatPriceBook(tasks: BuilderTask[]): string {
  if (tasks.length === 0) return '';

  const fixed = tasks.filter(t => t.kind === 'fixed');
  const comparable = tasks.filter(t => t.kind === 'comparable');
  const blocks: string[] = [];

  if (fixed.length > 0) {
    const lines = fixed.map(t => {
      const what = t.description ? ` — ${t.description}` : '';
      const flag = t.confidence === 'needs_review' ? ' [price may be out of date]' : '';
      return `- "${t.name}" $${dollars(t.price_cents)} per ${t.unit}${what}${flag}`;
    });
    blocks.push(
      `THIS CONTRACTOR'S OWN PRICES — these are what they actually charge, taken from invoices their customers have paid.

When the job includes one of these tasks, USE THE TASK. Put its exact name in task_ref and set unit_cost to its price. Do not re-derive the number from hours, do not adjust it up or down for this customer, and do not split one of these tasks into smaller pieces. A price here has already been tested on real customers; anything you calculate instead is a guess competing with evidence.

${lines.join('\n')}`
    );
  }

  if (comparable.length > 0) {
    const lines = comparable.map(t => {
      const why = t.scope_note ? ` — ${t.scope_note}` : '';
      return `- ${t.name}: $${dollars(t.price_cents)}${why}`;
    });
    blocks.push(
      `PAST JOBS FOR SCALE — do NOT copy these prices. Each was sized to that particular job. Use them to judge whether the work in front of you is bigger or smaller, and price accordingly. Leave task_ref empty for these.

${lines.join('\n')}`
    );
  }

  return blocks.join('\n\n');
}

/**
 * Force every matched line onto the Builder's price.
 *
 * The model picks the task; the code sets the price. Without this the model
 * "uses" a $150 task and writes $165 because the job looked slightly bigger —
 * which is precisely the drift the price book exists to stop. Matching is by
 * name, case-insensitively, and only against fixed-price entries.
 *
 * Quantity is left alone: three light fixtures at $75 is a real quantity, and
 * the Builder's invoices do bill that way.
 */
export function applyPriceBook<T extends { description: string; unit_cost_cents: number; unit: string; task_ref?: string | null }>(
  lineItems: T[],
  tasks: BuilderTask[]
): T[] {
  const fixed = new Map(
    tasks.filter(t => t.kind === 'fixed').map(t => [t.name.trim().toLowerCase(), t])
  );
  if (fixed.size === 0) return lineItems;

  return lineItems.map(item => {
    const ref = item.task_ref?.trim().toLowerCase();
    if (!ref) return item;
    const task = fixed.get(ref);
    if (!task) return item; // a task_ref the book doesn't have is not a price
    if (item.unit_cost_cents === task.price_cents) return item;
    return { ...item, unit_cost_cents: task.price_cents, unit: task.unit };
  });
}

/** Which book entries a draft actually used — for the usage counters. */
export function matchedTaskIds(
  lineItems: { task_ref?: string | null }[],
  tasks: BuilderTask[]
): string[] {
  const byName = new Map(tasks.map(t => [t.name.trim().toLowerCase(), t.id]));
  const ids = new Set<string>();
  for (const item of lineItems) {
    const id = item.task_ref ? byName.get(item.task_ref.trim().toLowerCase()) : undefined;
    if (id) ids.add(id);
  }
  return [...ids];
}
