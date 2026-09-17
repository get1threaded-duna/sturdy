import { createClient } from '@/lib/supabase/server';
import type { BuilderTask } from '@/lib/pricing/price-book';

/**
 * Builder-side price book management.
 *
 * SESSION CLIENT, NOT THE SERVICE ROLE. `builder_tasks` carries all four RLS
 * policies keyed on current_builder_id() (0011), so the Builder's own session
 * is enough. The estimator reads the book elevated because it runs with no
 * session; this does not.
 *
 * A price book is the most commercially sensitive thing a contractor owns —
 * 0011 says so — which is exactly why this path holds no wider credential than
 * the person editing it.
 */

export type BookTaskRow = BuilderTask & {
  source: string;
  source_ref: string | null;
  times_used: number;
  last_used_at: string | null;
  active: boolean;
};

const COLUMNS =
  'id, name, description, kind, price_cents, unit, category, scope_note, confidence, source, source_ref, times_used, last_used_at, active';

/**
 * The whole book, retired entries included.
 *
 * Retired tasks are LISTED, not hidden. A Builder looking for a price they
 * remember setting needs to find it and see that it is switched off, rather
 * than conclude it was never there and add a duplicate.
 */
export async function listBookTasks(): Promise<BookTaskRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('builder_tasks')
    .select(COLUMNS)
    .order('active', { ascending: false })
    .order('category', { ascending: true, nullsFirst: false })
    .order('price_cents', { ascending: true })
    .limit(500);
  if (error) {
    console.error('listBookTasks failed:', error.message);
    return [];
  }
  return (data as BookTaskRow[] | null) ?? [];
}

export type BookResult = { ok: true; id: string } | { ok: false; status: number; error: string };

export type TaskInput = {
  name?: unknown;
  description?: unknown;
  kind?: unknown;
  price_cents?: unknown;
  unit?: unknown;
  category?: unknown;
  scope_note?: unknown;
  confidence?: unknown;
  active?: unknown;
};

/**
 * Validate and normalise a submitted task.
 *
 * Money arrives as integer CENTS and is rejected otherwise. A form that sends
 * 175 meaning dollars would silently create a $1.75 task, and the estimator
 * would quote it without complaint — the price book is code's source of truth
 * for what work costs, so a bad number there is worse than a bad draft.
 */
export function parseTaskInput(input: TaskInput): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) return { ok: false, error: 'A task needs a name.' };
  if (name.length > 200) return { ok: false, error: 'That name is too long.' };

  const price = input.price_cents;
  if (typeof price !== 'number' || !Number.isFinite(price) || !Number.isInteger(price) || price < 0) {
    return { ok: false, error: 'Price must be a whole number of cents.' };
  }

  const kind = input.kind === 'comparable' ? 'comparable' : 'fixed';
  const confidence = input.confidence === 'needs_review' ? 'needs_review' : 'confirmed';

  const text = (value: unknown, max: number): string | null => {
    const s = typeof value === 'string' ? value.trim() : '';
    return s ? s.slice(0, max) : null;
  };

  return {
    ok: true,
    value: {
      name: name.slice(0, 200),
      description: text(input.description, 1000),
      kind,
      price_cents: price,
      unit: text(input.unit, 40) ?? 'job',
      category: text(input.category, 80),
      scope_note: text(input.scope_note, 1000),
      confidence,
      active: input.active === false ? false : true,
    },
  };
}

export async function createBookTask(input: TaskInput): Promise<BookResult> {
  const parsed = parseTaskInput(input);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };

  const supabase = await createClient();
  const { data: profile } = await supabase.from('profiles').select('builder_id').maybeSingle();
  const builderId = (profile as { builder_id?: string } | null)?.builder_id;
  if (!builderId) return { ok: false, status: 403, error: 'No business linked to this account.' };

  const { data, error } = await supabase
    .from('builder_tasks')
    .insert({ ...parsed.value, builder_id: builderId, source: 'manual' })
    .select('id')
    .single();
  if (error) {
    // 23505 = the (builder_id, lower(name)) unique index from 0011. One entry
    // per task name is deliberate: two rows the estimator could pick either of
    // is a price book that gives different answers on different days.
    if (error.code === '23505') {
      return { ok: false, status: 409, error: 'You already have a task with that name.' };
    }
    console.error('createBookTask failed:', error.message);
    return { ok: false, status: 500, error: 'Could not save that task.' };
  }
  return { ok: true, id: (data as { id: string }).id };
}

export async function updateBookTask(id: string, input: TaskInput): Promise<BookResult> {
  const parsed = parseTaskInput(input);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };

  const supabase = await createClient();
  // No builder_id filter: RLS already scopes the update, and adding one here
  // would imply this function is what enforces it.
  const { data, error } = await supabase
    .from('builder_tasks')
    .update(parsed.value)
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error) {
    if (error.code === '23505') {
      return { ok: false, status: 409, error: 'You already have a task with that name.' };
    }
    console.error('updateBookTask failed:', error.message);
    return { ok: false, status: 500, error: 'Could not save that task.' };
  }
  if (!data) return { ok: false, status: 404, error: 'Task not found.' };
  return { ok: true, id };
}

/**
 * Retire or restore a task.
 *
 * NEVER A DELETE. An estimate drafted last month cites this task by name, and
 * the invoice raised from it is a document a customer holds. Removing the row
 * would leave those numbers with no provenance — "where did $175 come from" is
 * a question a contractor must be able to answer years later.
 *
 * `active = false` stops the estimator offering it. Nothing else changes.
 */
export async function setBookTaskActive(id: string, active: boolean): Promise<BookResult> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('builder_tasks')
    .update({ active })
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error) {
    console.error('setBookTaskActive failed:', error.message);
    return { ok: false, status: 500, error: 'Could not update that task.' };
  }
  if (!data) return { ok: false, status: 404, error: 'Task not found.' };
  return { ok: true, id };
}
