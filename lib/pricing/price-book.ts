import { createAdminClient } from '@/lib/supabase/admin';
import { isHourlyUnit } from '@/lib/pricing/units';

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

type PricedLine = {
  description: string;
  quantity: number;
  unit_cost_cents: number;
  unit: string;
  task_ref?: string | null;
  at_customer_price?: boolean;
};

/**
 * Put every matched line on the Builder's own price — or on the clock, if the
 * clock comes out higher.
 *
 * The model picks the task; the code decides what it costs. Without that split
 * the model "uses" a $150 task and writes $165 because the job looked slightly
 * bigger, which is exactly the drift the price book exists to stop.
 *
 * THE PER-JOB PRICE IS FINAL, NOT A COST BASIS. It came off an invoice a
 * customer paid, so the Builder's margin is already inside it. Applying the
 * labour margin on top charges that margin twice — a $150 door billed at $195,
 * then rounded to $203. The line is flagged `at_customer_price` so the shared
 * total (lib/pricing/total.ts) adds it rather than multiplying it.
 *
 * THE BOOK ALWAYS WINS. There is no comparison against what the hours would
 * have billed. An earlier version ran one — keep the task price unless the
 * clock came out higher — and it was wrong on the evidence. Invoice #798 bills
 * four tasks at $575, $125, $175 and $175 and totals their plain sum; there is
 * no rate on it, no hours, and nothing for a duration estimate to beat. Hours
 * are how this estimator arrives at a number when it has nothing better. A
 * price the Builder has already been paid is something better.
 *
 * QUANTITY MEANS TWO DIFFERENT THINGS and that distinction survives. On an
 * hourly line it is a duration: "4" is four hours of one job, and multiplying
 * a per-job price by it would bill one door at 4 x $175. Those lines collapse
 * to a single job at the book price. On a count-based line it is a count, and
 * three fixtures really are three times the book price.
 */
export function applyPriceBook<T extends PricedLine>(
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
    if (!task) return { ...item, task_ref: null }; // not in the book, so not a price

    return {
      ...item,
      // Hours were only ever a route to a number; the book has a better one.
      quantity: isHourlyUnit(item.unit) ? 1 : item.quantity > 0 ? item.quantity : 1,
      unit_cost_cents: task.price_cents,
      unit: task.unit,
      at_customer_price: true,
    };
  });
}

/**
 * Price-book tasks named in customer-facing text that the customer is NOT
 * being charged for.
 *
 * `notes` is printed on the quote the homeowner opens. A draft came back with
 * "Door Frame / Jamb Repair ($325)", "Exterior Door Prep & Paint ($175)" and a
 * reference to a "$400 pre-hung door ceiling" in it — three entries off the
 * contractor's rate sheet, handed to a customer who could then negotiate
 * against numbers that were never on offer.
 *
 * A prompt rule now forbids it. This exists because a prompt rule is exactly
 * what failed the last time scope was addressed that way: it can be reasoned
 * past, and nothing downstream would notice.
 *
 * ONLY UNPRICED TASKS COUNT. A task that IS on the estimate will appear in the
 * notes as a matter of course — it is the line's own description — and flagging
 * that would be noise on every single draft. What matters is a price named for
 * work nobody is buying.
 *
 * This reports; it does not rewrite. Silently editing what a contractor is
 * about to send their customer is worse than telling them about it.
 */
export function leakedTaskNames(
  notes: string,
  tasks: BuilderTask[],
  pricedRefs: (string | null | undefined)[]
): string[] {
  if (!notes.trim()) return [];
  const priced = new Set(
    pricedRefs.filter(Boolean).map(r => (r as string).trim().toLowerCase())
  );
  const haystack = notes.toLowerCase();
  return tasks
    .filter(t => !priced.has(t.name.trim().toLowerCase()))
    .filter(t => haystack.includes(t.name.trim().toLowerCase()))
    .map(t => t.name);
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
