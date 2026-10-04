import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

// Builder-side lead access (Stage 1, Builder half).
//
// Security shape: every SELECT here goes through the RLS-scoped session client,
// so a Builder can only ever read their own rows. The service role is used for
// ONE thing — minting signed URLs for photos we have already proven ownership of
// via that RLS read. The lead-photos bucket is private with no storage policies,
// so signing is the only way to display an image, and we never sign a path that
// didn't come back through RLS.

const BUCKET = 'lead-photos';
const SIGNED_URL_TTL = 60 * 10; // 10 minutes — long enough to view, short enough to not leak

export type LeadRow = {
  id: string;
  category: string | null;
  note: string | null;
  status: string;
  created_at: string;
  clients: { name: string | null; email: string | null; phone: string | null } | null;
  lead_photos: { id: string }[];
  /** First photo, signed for display. Null when there are none, or signing failed. */
  thumbUrl: string | null;
  /** Who signed the quote and when, for leads that have been accepted. */
  acceptance: { name: string | null; at: string } | null;
};

export type LeadPhoto = { id: string; kind: string | null; signedUrl: string | null };

export type LeadDetail = {
  id: string;
  category: string | null;
  note: string | null;
  status: string;
  created_at: string;
  requires_multiple_visits: boolean;
  client: { name: string | null; email: string | null; phone: string | null } | null;
  photos: LeadPhoto[];
  analysis: {
    summary: string | null;
    confidence: number | null;
    structured_json: {
      observed_conditions?: string[];
      likely_scope?: string[];
      unknowns?: string[];
      safety_concerns?: string[];
      recommended_next_step?: 'remote_estimate' | 'site_visit';
    } | null;
    created_at: string;
  } | null;
  estimate: LeadEstimate | null;
  quote: LeadQuote | null;
  invoice: LeadInvoice | null;
};

/**
 * The invoice raised for this job, if any. Stage 6.
 *
 * Read by estimate rather than by quote, because that is the id getLead already
 * has, and invoices.estimate_id is set at creation. Null before anyone has
 * pressed Invoice — which is most leads, most of the time.
 */
export type LeadInvoice = {
  id: string;
  number: number;
  status: string;
  public_slug: string | null;
  total_cents: number;
  amount_paid_cents: number;
  issued_at: string | null;
  paid_at: string | null;
};

/**
 * The sent quote, as the Builder needs to see it: has anyone looked at it, has
 * anyone signed it, and did they ask for something different.
 *
 * A change request that only lands in the database is worthless — the whole
 * point of offering the customer somewhere to speak is that the Builder hears it.
 */
export type LeadQuote = {
  id: string;
  status: string;
  public_slug: string;
  viewed_count: number;
  expires_at: string | null;
  accepted_at: string | null;
  acceptance_sig_name: string | null;
  photo_consent: boolean;
  change_request_note: string | null;
};

/** The Stage 3 draft attached to this lead, newest first. */
export type LeadEstimate = {
  id: string;
  project_summary: string | null;
  notes: string | null;
  /** Builder-only: tasks the estimator considered and excluded. Never on the quote. */
  scope_notes: string | null;
  markup_pct: number;
  status: string;
  created_at: string;
  requires_multiple_visits: boolean;
  deposit_threshold_cents: number;
  deposit_percent: number;
  deposit_amount_cents: number;
  line_items: {
    id: string;
    category: string;
    description: string;
    quantity: number;
    unit: string;
    /** Customer price per unit. Materials include their tiered markup (0010). */
    unit_cost_cents: number;
    /** True cost. Its presence marks an estimate priced the tiered way. */
    cost_cents: number | null;
    /** unit_cost_cents is final — no labour margin. Price book, or a floor/rounding line (0012). */
    at_customer_price: boolean | null;
  }[];
  subtotal_cents: number;
};

/** Newest-first leads for the signed-in Builder. RLS scopes the rows. */
export async function listLeads(): Promise<LeadRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('leads')
    .select(
      'id, category, note, status, created_at, clients(name, email, phone), lead_photos(id, url, created_at)'
    )
    .order('created_at', { ascending: false })
    .limit(100);
  // A failed read here renders as "No leads yet" — indistinguishable from a
  // genuinely empty inbox, and a missed lead is missed work. Say so in the logs.
  if (error) console.error('listLeads failed:', error.message);

  const rows = (data as (LeadRow & { lead_photos: ListPhoto[] })[] | null) ?? [];
  if (rows.length === 0) return [];

  const [thumbs, acceptances] = await Promise.all([signThumbs(rows), listAcceptances()]);

  return rows.map(row => ({
    ...row,
    thumbUrl: thumbs.get(row.id) ?? null,
    acceptance: acceptances.get(row.id) ?? null,
  }));
}

type ListPhoto = { id: string; url: string; created_at: string };

/**
 * One signed thumbnail per lead, in a single storage call.
 *
 * A wall of identical text rows is hard to scan; the photo is how a Builder
 * recognises the job they took the call about. Signing per-lead would be N
 * round trips on the inbox's critical path, so they are batched.
 *
 * The paths come from an RLS-scoped read above, which is what makes it safe to
 * sign them with the service role.
 */
async function signThumbs(
  rows: { id: string; lead_photos: ListPhoto[] }[]
): Promise<Map<string, string>> {
  const first = rows
    .map(row => {
      const photos = [...(row.lead_photos ?? [])].sort((a, b) =>
        a.created_at < b.created_at ? -1 : 1
      );
      return photos[0] ? { leadId: row.id, path: photos[0].url } : null;
    })
    .filter((entry): entry is { leadId: string; path: string } => entry !== null);

  const out = new Map<string, string>();
  if (first.length === 0) return out;

  const admin = createAdminClient();
  const { data } = await admin.storage
    .from(BUCKET)
    .createSignedUrls(first.map(f => f.path), SIGNED_URL_TTL);

  first.forEach((entry, i) => {
    const signed = data?.[i]?.signedUrl;
    // A thumbnail that won't sign is a missing image, not a missing lead.
    if (signed) out.set(entry.leadId, signed);
  });
  return out;
}

/**
 * Who signed, keyed by lead.
 *
 * "Accepted" alone is the least useful version of good news — the Builder's
 * next question is always who agreed and when. RLS scopes both tables, so this
 * only ever returns their own quotes.
 */
async function listAcceptances(): Promise<Map<string, { name: string | null; at: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('quotes')
    .select('accepted_at, acceptance_sig_name, estimates!inner(lead_id)')
    .eq('status', 'accepted')
    .not('accepted_at', 'is', null);

  const out = new Map<string, { name: string | null; at: string }>();
  if (error || !data) {
    if (error) console.error('listAcceptances failed:', error.message);
    return out;
  }

  for (const row of data as unknown as {
    accepted_at: string;
    acceptance_sig_name: string | null;
    estimates: { lead_id: string | null } | { lead_id: string | null }[] | null;
  }[]) {
    const estimate = Array.isArray(row.estimates) ? row.estimates[0] : row.estimates;
    if (estimate?.lead_id) {
      out.set(estimate.lead_id, { name: row.acceptance_sig_name, at: row.accepted_at });
    }
  }
  return out;
}

/** One lead with photos (signed) and its analysis, or null if not theirs / missing. */
export async function getLead(id: string): Promise<LeadDetail | null> {
  const supabase = await createClient();

  const { data: lead } = await supabase
    .from('leads')
    .select('id, category, note, status, created_at, requires_multiple_visits, clients(name, email, phone)')
    .eq('id', id)
    .maybeSingle();
  if (!lead) return null; // absent, or RLS says it isn't this Builder's

  const { data: photoRows } = await supabase
    .from('lead_photos')
    .select('id, url, kind')
    .eq('lead_id', id)
    .order('created_at', { ascending: true });

  const photos = await signPhotos(
    (photoRows as { id: string; url: string; kind: string | null }[] | null) ?? []
  );

  const { data: analysis } = await supabase
    .from('ai_analyses')
    .select('summary, confidence, structured_json, created_at')
    .eq('lead_id', id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const l = lead as unknown as {
    id: string; category: string | null; note: string | null; status: string; created_at: string;
    requires_multiple_visits: boolean;
    clients: { name: string | null; email: string | null; phone: string | null } | null;
  };

  const estimate = await getLeadEstimate(id);
  // Both hang off the estimate and neither depends on the other, so they go
  // together rather than one after the other on the page's critical path.
  const [quote, invoice] = estimate
    ? await Promise.all([getEstimateQuote(estimate.id), getLeadInvoice(estimate.id)])
    : [null, null];

  return {
    id: l.id,
    category: l.category,
    note: l.note,
    status: l.status,
    created_at: l.created_at,
    requires_multiple_visits: l.requires_multiple_visits === true,
    client: l.clients,
    photos,
    analysis: (analysis as LeadDetail['analysis']) ?? null,
    estimate,
    quote,
    invoice,
  };
}

/**
 * The quote sent for this estimate, if one has been. Tolerates the pre-0009
 * schema — `change_request_note` arrives in that migration, and a lead page
 * that 500s because a migration hasn't run yet is worse than one missing a note.
 */
async function getEstimateQuote(estimateId: string): Promise<LeadQuote | null> {
  const supabase = await createClient();
  const columns =
    'id, status, public_slug, viewed_count, expires_at, accepted_at, acceptance_sig_name, photo_consent';

  const { data, error } = await supabase
    .from('quotes')
    .select(`${columns}, change_request_note`)
    .eq('estimate_id', estimateId)
    .maybeSingle();
  if (!error) return (data as LeadQuote | null) ?? null;

  const { data: fallback } = await supabase
    .from('quotes')
    .select(columns)
    .eq('estimate_id', estimateId)
    .maybeSingle();
  if (!fallback) return null;
  return { ...(fallback as Omit<LeadQuote, 'change_request_note'>), change_request_note: null };
}

/**
 * The most recent draft estimate for a lead, with its line items. RLS scopes
 * both queries. Returns null before Stage 3 has run — or when the `lead_id`
 * column from migration 0006 hasn't been applied yet, so the page still renders.
 */
async function getLeadEstimate(leadId: string): Promise<LeadEstimate | null> {
  const supabase = await createClient();

  const { data: estimate, error } = await supabase
    .from('estimates')
    .select('id, project_summary, notes, scope_notes, markup_pct, status, created_at, requires_multiple_visits, deposit_threshold_cents, deposit_percent, deposit_amount_cents')
    .eq('lead_id', leadId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !estimate) return null;

  const { data: items } = await supabase
    .from('line_items')
    .select('id, category, description, quantity, unit, unit_cost_cents, cost_cents, at_customer_price')
    .eq('estimate_id', estimate.id)
    .order('position', { ascending: true });

  const line_items = (items as LeadEstimate['line_items'] | null) ?? [];

  return {
    ...(estimate as Omit<LeadEstimate, 'line_items' | 'subtotal_cents'>),
    line_items,
    subtotal_cents: line_items.reduce(
      (sum, item) => sum + Math.round(item.quantity * item.unit_cost_cents),
      0
    ),
  };
}

/**
 * The invoice for this estimate, if one has been raised. RLS scopes it.
 *
 * VOID INVOICES ARE NOT RETURNED. A voided invoice is a cancelled document,
 * not this lead's current one, and treating it as current is a dead end: the
 * page stops offering "Raise invoice" because an invoice exists, and stops
 * offering "Send" because that dead one already carries a slug. The Builder
 * can then never bill the job again. Found the first time invoice #1 was
 * voided.
 *
 * Never allowed to fail the page: an invoice that cannot be read is a missing
 * button, whereas a thrown error is a lead the Builder cannot open at all. The
 * table also post-dates most estimates, so "no row" is the normal answer.
 */
async function getLeadInvoice(estimateId: string): Promise<LeadInvoice | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('invoices')
    .select('id, number, status, public_slug, total_cents, amount_paid_cents, issued_at, paid_at')
    .eq('estimate_id', estimateId)
    .neq('status', 'void')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error('getLeadInvoice failed:', error.message);
    return null;
  }
  return (data as LeadInvoice | null) ?? null;
}

/** Mint short-lived signed URLs. Only ever called with RLS-verified paths. */
async function signPhotos(
  rows: { id: string; url: string; kind: string | null }[]
): Promise<LeadPhoto[]> {
  if (rows.length === 0) return [];
  const admin = createAdminClient();
  const { data } = await admin.storage
    .from(BUCKET)
    .createSignedUrls(rows.map(r => r.url), SIGNED_URL_TTL);

  return rows.map((r, i) => ({
    id: r.id,
    kind: r.kind,
    signedUrl: data?.[i]?.signedUrl ?? null,
  }));
}
