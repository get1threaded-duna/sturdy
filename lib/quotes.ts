import { createHash, randomBytes } from 'crypto';
import { createClient } from '@/lib/supabase/server';
import { estimateTotalCents } from '@/lib/pricing/total';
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
    requires_multiple_visits: boolean;
    deposit_threshold_cents: number;
    deposit_percent: number;
    deposit_amount_cents: number;
  };
  line_items: {
    description: string;
    quantity: number;
    unit: string;
    /** Customer price per unit. Materials include their tiered markup (0010). */
    unit_cost_cents: number;
    cost_cents?: number | null;
    /** unit_cost_cents is final — no labour margin. Price book, or a floor/rounding line (0012). */
    at_customer_price?: boolean | null;
    category: string;
  }[];
};

/**
 * What the homeowner owes. Delegates to the shared total so the quote page, the
 * lead page and the PDF cannot drift apart — a customer and a contractor
 * reading different numbers for the same job is the worst bug in this product.
 */
export function quoteTotalCents(items: PublicQuote['line_items'], markupPct: number): number {
  return estimateTotalCents(items, markupPct);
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

/**
 * A fingerprint of exactly what the customer agreed to.
 *
 * Stored on acceptance so a later edit to the estimate cannot silently rewrite
 * history. If a dispute ever arises, the Builder can show that the accepted
 * version hashes to this and a changed one doesn't.
 *
 * Built from the numbers and the words that carry obligation — line items,
 * markup, summary, notes — in a fixed order, so the same quote always hashes
 * the same way.
 */
export function quoteHash(quote: {
  estimate: {
    project_summary: string | null;
    notes: string | null;
    markup_pct: number;
    requires_multiple_visits?: boolean | null;
    deposit_percent?: number | null;
    deposit_amount_cents?: number | null;
  };
  line_items: PublicQuote['line_items'];
}): string {
  const canonical: Record<string, unknown> = {
    summary: quote.estimate.project_summary ?? '',
    notes: quote.estimate.notes ?? '',
    markup: Number(quote.estimate.markup_pct),
    items: quote.line_items.map(i => [i.description, i.quantity, i.unit, i.unit_cost_cents, i.category]),
    total: quoteTotalCents(quote.line_items, Number(quote.estimate.markup_pct)),
  };

  // Preserve hashes for pre-deposit quotes. A zero/default migration should not
  // make an already accepted document look tampered with.
  if (
    Number(quote.estimate.deposit_amount_cents ?? 0) > 0 ||
    quote.estimate.requires_multiple_visits === true
  ) {
    canonical.deposit = [
      quote.estimate.requires_multiple_visits === true,
      Number(quote.estimate.deposit_percent ?? 0),
      Number(quote.estimate.deposit_amount_cents ?? 0),
    ];
  }

  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

type RpcResult = { ok: boolean; error?: string; already?: boolean; job_id?: string };

/** Accept a quote on behalf of an anonymous homeowner. */
export async function acceptQuote(input: {
  builderSlug: string;
  quoteSlug: string;
  signatureName: string;
  photoConsent: boolean;
  hash: string;
  ip: string;
}): Promise<RpcResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('accept_quote', {
    p_builder_slug: input.builderSlug,
    p_quote_slug: input.quoteSlug,
    p_sig_name: input.signatureName,
    p_photo_consent: input.photoConsent,
    p_hash: input.hash,
    p_ip: input.ip,
  });
  if (error) {
    console.error('accept_quote failed:', error.message);
    return { ok: false, error: 'We could not record that. Please try again.' };
  }
  return data as RpcResult;
}

/** Ask for changes instead of accepting — the quote stays open either way. */
export async function requestQuoteChanges(
  builderSlug: string,
  quoteSlug: string,
  note: string
): Promise<RpcResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('request_quote_changes', {
    p_builder_slug: builderSlug,
    p_quote_slug: quoteSlug,
    p_note: note,
  });
  if (error) {
    console.error('request_quote_changes failed:', error.message);
    return { ok: false, error: 'We could not send that. Please try again.' };
  }
  return data as RpcResult;
}
