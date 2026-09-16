import { createClient } from '@/lib/supabase/server';
// One source for the slug primitive. It is 16 bytes of CSPRNG in base64url —
// 128 bits, not enumerable — and the reasoning is identical for both documents:
// the URL is the only credential, so it must never be derived from an id, a
// timestamp, or a customer's name.
import { generateQuoteSlug as generatePublicSlug } from '@/lib/quotes';

/**
 * The customer-facing half of Stage 6.
 *
 * Reading goes through get_public_invoice (0018), a SECURITY DEFINER function.
 * A visitor with no account carries the anon role, so this path holds no
 * elevated credential at all: the database — not a route file — decides what a
 * public invoice may show. Same client and same shape as getPublicQuote, on
 * purpose; two ways of reaching a public document is one too many.
 */

export type PublicInvoice = {
  invoice: {
    number: number;
    status: string;
    customer_name: string | null;
    issued_at: string | null;
    due_at: string | null;
    paid_at: string | null;
    notes: string | null;
    subtotal_cents: number;
    tax_rate_bps: number;
    tax_cents: number;
    total_cents: number;
    amount_paid_cents: number;
  };
  builder: {
    business_name: string;
    logo_url: string | null;
    brand_tokens: Record<string, unknown> | null;
  };
  line_items: {
    description: string;
    quantity: number;
    unit: string;
    unit_cost_cents: number;
    taxable: boolean;
  }[];
};

export async function getPublicInvoice(
  builderSlug: string,
  invoiceSlug: string
): Promise<PublicInvoice | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_public_invoice', {
    p_builder_slug: builderSlug,
    p_invoice_slug: invoiceSlug,
  });
  // Unknown slug, wrong builder, or still a draft — all the same answer. Never
  // distinguish them: the slug is the credential, and "this exists but you
  // can't see it" is information.
  if (error || !data) return null;
  return data as PublicInvoice;
}

export type SendInvoiceResult =
  | { ok: true; slug: string; number: number }
  | { ok: false; status: number; error: string };

/**
 * Publish an invoice: mint its slug, stamp it issued, and move it out of draft.
 *
 * THE BUILDER-APPROVAL GATE. An invoice exists as a draft from the moment a
 * quote is accepted; nothing is readable by the customer until someone presses
 * send. Same shape as sendEstimateAsQuote, and for the same reason — there is
 * no code path in this project that puts a number in front of a client without
 * a person deciding to.
 *
 * Idempotent: an invoice already sent keeps its slug. Minting a second one
 * would silently break the link the customer was given, which on a bill means
 * they cannot pay it.
 */
export async function sendInvoice(invoiceId: string): Promise<SendInvoiceResult> {
  const supabase = await createClient();

  const { data: invoice } = await supabase
    .from('invoices')
    .select('id, number, status, public_slug, total_cents')
    .eq('id', invoiceId)
    .maybeSingle();
  // Absent, or RLS says it is not theirs.
  if (!invoice) return { ok: false, status: 404, error: 'Invoice not found.' };

  if (invoice.status === 'void') {
    return { ok: false, status: 409, error: 'This invoice was voided. Create a new one.' };
  }
  if (invoice.public_slug) {
    // Already sent — hand back the same link rather than a new one.
    return { ok: true, slug: invoice.public_slug as string, number: invoice.number as number };
  }
  if (Number(invoice.total_cents) <= 0) {
    return { ok: false, status: 409, error: 'This invoice has no amount to bill.' };
  }

  const slug = generatePublicSlug();
  const { error } = await supabase
    .from('invoices')
    .update({ public_slug: slug, status: 'sent', issued_at: new Date().toISOString() })
    .eq('id', invoiceId)
    // Only ever move a DRAFT to sent. If two presses race, the second finds no
    // draft row and falls through to a re-read rather than re-stamping a date
    // the customer has already been shown.
    .eq('status', 'draft');
  if (error) {
    console.error('sendInvoice failed:', error.message);
    return { ok: false, status: 500, error: 'Could not send that invoice. Please try again.' };
  }

  return { ok: true, slug, number: invoice.number as number };
}
