import { createClient } from '@/lib/supabase/server';
import { invoiceLinesFromEstimate, type EstimateLine } from '@/lib/invoices/lines';
import { invoiceSubtotalCents, invoiceTaxCents } from '@/lib/invoices/total';

/**
 * Stage 6 — turn an accepted quote into an invoice.
 *
 * SESSION CLIENT, NOT THE SERVICE ROLE. Everything here is the Builder's own
 * data, and RLS on invoices / invoice_line_items / quotes / line_items already
 * scopes it to them. Reaching for the admin client would be a wider credential
 * doing work that needs none of it.
 *
 * Two gates, in this order:
 *
 *  1. THE QUOTE MUST BE ACCEPTED. Billing for work nobody agreed to is the one
 *     thing an invoicing feature must not make easy.
 *  2. ONE INVOICE PER QUOTE. A double-tap must not mint a second invoice, and
 *     must not burn a second number — an invoice sequence with a hole in it is
 *     a question from an accountant. So an existing invoice is RETURNED, not
 *     re-created, and the number is allocated only once past that check.
 */

export type CreateInvoiceResult =
  | { ok: true; invoiceId: string; number: number; existing: boolean }
  | { ok: false; status: number; error: string };

export async function createInvoiceFromQuote(quoteId: string): Promise<CreateInvoiceResult> {
  const supabase = await createClient();

  const { data: quote } = await supabase
    .from('quotes')
    .select('id, builder_id, estimate_id, status')
    .eq('id', quoteId)
    .maybeSingle();
  // Absent, or RLS says it is not theirs. Same answer either way — never
  // confirm the existence of another Builder's quote.
  if (!quote) return { ok: false, status: 404, error: 'Quote not found.' };

  if (quote.status !== 'accepted') {
    return {
      ok: false,
      status: 409,
      error: 'This quote has not been accepted yet. Only accepted work can be invoiced.',
    };
  }

  // Already invoiced? Hand back the one that exists.
  const { data: existing } = await supabase
    .from('invoices')
    .select('id, number')
    .eq('quote_id', quoteId)
    .maybeSingle();
  if (existing) {
    return {
      ok: true,
      invoiceId: existing.id as string,
      number: existing.number as number,
      existing: true,
    };
  }

  const { data: estimate } = await supabase
    .from('estimates')
    .select('id, markup_pct, customer_name, lead_id')
    .eq('id', quote.estimate_id)
    .maybeSingle();
  if (!estimate) return { ok: false, status: 404, error: 'The estimate behind this quote is missing.' };

  const { data: items } = await supabase
    .from('line_items')
    .select('category, description, quantity, unit, unit_cost_cents, cost_cents, at_customer_price')
    .eq('estimate_id', estimate.id)
    .order('position', { ascending: true });

  const lines = invoiceLinesFromEstimate((items ?? []) as EstimateLine[], Number(estimate.markup_pct));
  if (lines.length === 0) {
    return { ok: false, status: 409, error: 'That estimate has no lines to invoice.' };
  }

  // Tax is carried, not calculated (0017). Nothing is marked taxable at this
  // point, so this is zero — and stays zero until the Builder sets a rate on a
  // job that genuinely needs one.
  const subtotal = invoiceSubtotalCents(lines);
  const taxRateBps = 0;
  const tax = invoiceTaxCents(lines, taxRateBps);

  // Allocate the number LAST among the checks, and through the definer
  // function: UPDATE ... RETURNING takes a row lock, so two presses in the same
  // second get different numbers instead of colliding on the unique constraint.
  const { data: number, error: numberErr } = await supabase.rpc('next_invoice_number', {
    p_builder_id: quote.builder_id,
  });
  if (numberErr || typeof number !== 'number') {
    console.error('createInvoiceFromQuote: number allocation failed:', numberErr?.message);
    return { ok: false, status: 500, error: 'Could not start an invoice. Please try again.' };
  }

  const { data: invoice, error: invoiceErr } = await supabase
    .from('invoices')
    .insert({
      builder_id: quote.builder_id,
      quote_id: quoteId,
      estimate_id: estimate.id,
      number,
      status: 'draft', // never 'sent' from here — sending stays a Builder action
      customer_name: estimate.customer_name,
      subtotal_cents: subtotal,
      tax_rate_bps: taxRateBps,
      tax_cents: tax,
      total_cents: subtotal + tax,
    })
    .select('id')
    .single();
  if (invoiceErr || !invoice) {
    console.error('createInvoiceFromQuote: header insert failed:', invoiceErr?.message);
    return { ok: false, status: 500, error: 'Could not save the invoice. Please try again.' };
  }
  const invoiceId = invoice.id as string;

  const { error: linesErr } = await supabase.from('invoice_line_items').insert(
    lines.map(line => ({ ...line, invoice_id: invoiceId, builder_id: quote.builder_id }))
  );
  if (linesErr) {
    // Roll the header back by hand — there is no wrapping transaction over
    // PostgREST. An invoice with no lines is worse than no invoice: it has a
    // number, so the sequence looks intact while the document is empty.
    await supabase.from('invoices').delete().eq('id', invoiceId);
    console.error('createInvoiceFromQuote: line insert failed:', linesErr.message);
    return { ok: false, status: 500, error: 'Could not save the invoice. Please try again.' };
  }

  return { ok: true, invoiceId, number, existing: false };
}
