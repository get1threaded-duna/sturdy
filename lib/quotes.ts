import { randomBytes } from 'crypto';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

// Stage 4 — turning an approved estimate into a quote a homeowner can open.
//
// The Builder-approval gate lives here: a quote row only exists because someone
// pressed Send. Stage 3 writes estimates with status 'draft' and no quote, so
// there is still no path by which an AI number reaches a client on its own.

export const QUOTE_VALID_DAYS = 30;

/**
 * The slug IS the credential — there is no login on the quote page, so anyone
 * holding the URL can read the quote. 16 bytes of CSPRNG in base64url is 128
 * bits, which is not enumerable. Never derive this from an id, a timestamp, or
 * the customer's name.
 */
export function generateQuoteSlug(): string {
  return randomBytes(16).toString('base64url');
}

export type PublicQuote = {
  quote: { id: string; status: string; expires_at: string | null; accepted_at: string | null };
  builder: { business_name: string; logo_url: string | null; brand_tokens: Record<string, unknown> | null };
  estimate: {
    project_summary: string | null;
    notes: string | null;
    markup_pct: number;
    customer_name: string | null;
    issued_at: string | null;
  };
  line_items: {
    description: string;
    quantity: number;
    unit: string;
    unit_cost_cents: number;
    category: string;
  }[];
};

/** What the homeowner owes, with the Builder's markup applied. */
export function quoteTotalCents(items: PublicQuote['line_items'], markupPct: number): number {
  const subtotal = items.reduce(
    (sum, item) => sum + Math.round(item.quantity * item.unit_cost_cents),
    0
  );
  return Math.round(subtotal * (1 + markupPct / 100));
}

export function formatMoney(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Read a quote for an anonymous visitor.
 *
 * Goes through the SECURITY DEFINER function rather than the service role: the
 * database decides what a public quote page may see, so no future edit to this
 * file can widen it by accident. The anon client is deliberate — this path
 * should hold no elevated credential at all.
 */
export async function getPublicQuote(
  builderSlug: string,
  quoteSlug: string
): Promise<PublicQuote | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_public_quote', {
    p_builder_slug: builderSlug,
    p_quote_slug: quoteSlug,
  });
  if (error || !data) return null;
  return data as PublicQuote;
}

/** Count a view. Never allowed to fail a render — the quote matters, the tally doesn't. */
export async function recordQuoteView(builderSlug: string, quoteSlug: string): Promise<void> {
  try {
    const supabase = await createClient();
    await supabase.rpc('record_quote_view', {
      p_builder_slug: builderSlug,
      p_quote_slug: quoteSlug,
    });
  } catch (error) {
    console.error('record_quote_view failed:', error);
  }
}

/**
 * Send an estimate as a quote. Idempotent: pressing Send twice returns the same
 * link rather than minting a second one, because a Builder who re-sends expects
 * the customer's existing link to keep working.
 */
export async function sendEstimateAsQuote(
  estimateId: string,
  builderId: string
): Promise<{ ok: true; slug: string } | { ok: false; status: number; error: string }> {
  const supabase = createAdminClient();

  const { data: estimate } = await supabase
    .from('estimates')
    .select('id, builder_id, lead_id')
    .eq('id', estimateId)
    .eq('builder_id', builderId)
    .maybeSingle();
  if (!estimate) return { ok: false, status: 404, error: 'Estimate not found.' };

  const { data: existing } = await supabase
    .from('quotes')
    .select('public_slug')
    .eq('estimate_id', estimateId)
    .eq('builder_id', builderId)
    .maybeSingle();
  if (existing?.public_slug) return { ok: true, slug: existing.public_slug as string };

  const slug = generateQuoteSlug();
  const expiresAt = new Date(Date.now() + QUOTE_VALID_DAYS * 86_400_000).toISOString();

  const { error } = await supabase.from('quotes').insert({
    builder_id: builderId,
    estimate_id: estimateId,
    public_slug: slug,
    status: 'sent',
    expires_at: expiresAt,
  });
  if (error) return { ok: false, status: 500, error: 'Could not create the quote link.' };

  // The estimate is now in front of a customer; it is no longer a private draft.
  // 'final' rather than 'sent': estimates.status is constrained to draft|final
  // (migration 0002), and the quote row carries the send/view/accept lifecycle.
  await supabase
    .from('estimates')
    // issued_at is a DATE column (0004); send the day, not a timestamp.
    .update({ status: 'final', issued_at: new Date().toISOString().slice(0, 10) })
    .eq('id', estimateId)
    .eq('builder_id', builderId);

  if (estimate.lead_id) {
    await supabase
      .from('leads')
      .update({ status: 'quoted' })
      .eq('id', estimate.lead_id as string)
      .eq('builder_id', builderId);
  }

  return { ok: true, slug };
}
