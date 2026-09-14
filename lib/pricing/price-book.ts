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
 * WHEN THE CLOCK WINS. A flat task price assumes a typical job. Some jobs are
 * not typical, and the Builder does not eat the difference: if the hours on the
 * line — billed at the hourly rate WITH the labour margin, so both sides of the
 * comparison are customer prices — come out above the task price, the line
 * stays hourly and task_ref is cleared. The book is a floor on what this work
 * is worth, never a ceiling on a job that is genuinely bigger.
 *
 * ONLY AN HOURLY LINE MAY WIN THAT COMPARISON. This is the load-bearing
 * restriction. A line priced by the hour carries a real duration estimate. A
 * line the model priced as a lump — "Rehang shed door, 1 job, $165" — is a
 * guess at a number, and letting a guess beat a price a customer has already
 * paid would reinstate the exact drift the book exists to stop. Lump sums lose
 * to the book every time, however large they are.
 *
 * The comparison runs on the WHOLE line, not the unit: three fixtures at $75 is
 * $225 of book price against however long three fixtures actually take.
 *
 * One consequence worth being clear-eyed about: on hourly lines this gives the
 * model's duration estimate a veto over the Builder's own price whenever it
 * guesses high. That is the intended trade — a long job should bill long — but
 * it makes hour estimates load-bearing on jobs the book already covers.
 */
export function applyPriceBook<T extends PricedLine>(
  lineItems: T[],
  tasks: BuilderTask[],
  markupPct: number
): T[] {
  const fixed = new Map(
    tasks.filter(t => t.kind === 'fixed').map(t => [t.name.trim().toLowerCase(), t])
  );
  if (fixed.size === 0) return lineItems;

  const multiplier = 1 + Number(markupPct || 0) / 100;

  return lineItems.map(item => {
    const ref = item.task_ref?.trim().toLowerCase();
    if (!ref) return item;
    const task = fixed.get(ref);
    if (!task) return { ...item, task_ref: null }; // not in the book, so not a price

    const quantity = item.quantity > 0 ? item.quantity : 1;

    // QUANTITY MEANS TWO DIFFERENT THINGS and the comparison has to respect
    // that. On an hourly line it is a duration: "4" is four hours of one job,
    // and multiplying the book's per-job price by it would price one door at
    // 4 x $150. On a count-based line it is a count: three fixtures really are
    // three times the book price.
    if (isHourlyUnit(item.unit)) {
      const hourlyValue = Math.round(quantity * item.unit_cost_cents * multiplier);
      // The margin is included because the book price already includes one;
      // comparing a marked-up number against a raw one would hand the clock the
      // win on arithmetic alone.
      if (hourlyValue > task.price_cents) {
        // Genuinely longer than the task the book describes. Leave it hourly
        // and drop the reference so nothing downstream reads it as a book price.
        return { ...item, task_ref: null };
      }
      // Collapses to one job at the Builder's price — the hours were only ever
      // a way of arriving at a number, and the book has a better one.
      return {
        ...item,
        quantity: 1,
        unit_cost_cents: task.price_cents,
        unit: task.unit,
        at_customer_price: true,
      };
    }

    return {
      ...item,
      quantity,
      unit_cost_cents: task.price_cents,
      unit: task.unit,
      at_customer_price: true,
    };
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
