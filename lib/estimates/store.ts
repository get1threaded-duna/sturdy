import { createClient } from '@/lib/supabase/client';

/**
 * Estimate persistence — the Supabase read/write path that replaces the old
 * in-memory-only estimate. Supabase is the database of record; the app keeps
 * working (offline draft in component state) when signed out, but nothing is
 * persisted until the Builder has a session.
 *
 * The app models money as float dollars (LineItem.unit_cost); the database
 * stores integer cents. Conversion is confined to this module.
 */

export type StoreLineItem = {
  category: 'materials' | 'labor';
  description: string;
  quantity: number;
  unit: string;
  unit_cost: number; // dollars, as the app uses it
};

export type StoreEstimate = {
  project_summary: string;
  line_items: StoreLineItem[];
  notes: string;
};

const toCents = (dollars: number) => Math.round((Number(dollars) || 0) * 100);
const toDollars = (cents: number) => (Number(cents) || 0) / 100;

// NEXT_PUBLIC_ vars are inlined into the client bundle. When Supabase isn't
// configured (e.g. before the env is filled), every entry point below no-ops so
// the app behaves exactly as it did with no persistence at all.
const supabaseConfigured = () =>
  !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

type SupabaseClient = ReturnType<typeof createClient>;

async function currentBuilderId(supabase: SupabaseClient): Promise<string | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data } = await supabase
    .from('profiles')
    .select('builder_id')
    .eq('id', user.id)
    .single();

  return (data as { builder_id: string } | null)?.builder_id ?? null;
}

export async function isSignedIn(): Promise<boolean> {
  if (!supabaseConfigured()) return false;
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return !!user;
}

/**
 * Persist an estimate + its line items. Returns the new estimate id, or null
 * when signed out (offline draft only) or on failure — callers treat null as
 * "not saved" and keep the in-memory copy.
 */
export async function saveEstimate(
  est: StoreEstimate,
  markupPct: number,
  customerName?: string
): Promise<string | null> {
  if (!supabaseConfigured()) return null;
  const supabase = createClient();
  const builderId = await currentBuilderId(supabase);
  if (!builderId) return null;

  const { data: row, error } = await supabase
    .from('estimates')
    .insert({
      builder_id: builderId,
      project_summary: est.project_summary ?? '',
      notes: est.notes ?? '',
      markup_pct: markupPct,
      customer_name: customerName?.trim() ? customerName.trim() : null,
    })
    .select('id')
    .single();

  if (error || !row) return null;
  const estimateId = (row as { id: string }).id;

  const items = (est.line_items ?? []).map((li, i) => ({
    estimate_id: estimateId,
    builder_id: builderId,
    category: li.category,
    description: li.description ?? '',
    quantity: Number(li.quantity) || 0,
    unit: li.unit ?? '',
    unit_cost_cents: toCents(li.unit_cost),
    position: i,
  }));

  if (items.length) {
    const { error: itemsError } = await supabase.from('line_items').insert(items);
    if (itemsError) {
      // Two sequential inserts, no wrapping transaction: on failure, roll the
      // header back by hand so we never leave an estimate with no line items.
      // (A single-RPC atomic insert is a fair Phase-1 hardening.)
      await supabase.from('estimates').delete().eq('id', estimateId);
      return null;
    }
  }

  return estimateId;
}

/**
 * Update just the customer name on an already-saved estimate. Used because the
 * Builder types the customer on the review screen, after the estimate is first
 * persisted at generation time. No-op-safe: RLS confines it to the owner's row.
 */
export async function updateEstimateCustomerName(
  estimateId: string,
  customerName: string
): Promise<void> {
  if (!supabaseConfigured()) return;
  const supabase = createClient();
  await supabase
    .from('estimates')
    .update({ customer_name: customerName.trim() ? customerName.trim() : null })
    .eq('id', estimateId);
}

/**
 * Load the signed-in Builder's most recent estimate for cross-device continuity.
 * Returns null when signed out or when there's nothing stored.
 */
export async function loadLatestEstimate(): Promise<{
  id: string;
  estimate: StoreEstimate;
  markup: number;
  customerName: string;
} | null> {
  if (!supabaseConfigured()) return null;
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: est } = await supabase
    .from('estimates')
    .select('id, project_summary, notes, markup_pct, customer_name')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!est) return null;
  const header = est as {
    id: string;
    project_summary: string;
    notes: string;
    markup_pct: number;
    customer_name: string | null;
  };

  const { data: items } = await supabase
    .from('line_items')
    .select('category, description, quantity, unit, unit_cost_cents, position')
    .eq('estimate_id', header.id)
    .order('position', { ascending: true });

  const lineItems = ((items as Array<{
    category: 'materials' | 'labor';
    description: string;
    quantity: number;
    unit: string;
    unit_cost_cents: number;
  }> | null) ?? []).map((li) => ({
    category: li.category,
    description: li.description,
    quantity: Number(li.quantity),
    unit: li.unit,
    unit_cost: toDollars(li.unit_cost_cents),
  }));

  return {
    id: header.id,
    estimate: {
      project_summary: header.project_summary ?? '',
      notes: header.notes ?? '',
      line_items: lineItems,
    },
    markup: Number(header.markup_pct) || 0,
    customerName: header.customer_name ?? '',
  };
}
