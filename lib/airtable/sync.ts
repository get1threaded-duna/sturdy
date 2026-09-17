import { createAdminClient } from '@/lib/supabase/admin';
import {
  AIRTABLE_TABLES,
  createRecord,
  definedFields,
  isAirtableConfigured,
  updateRecord,
} from '@/lib/airtable/client';

/**
 * Push a lead or an invoice into the Builder's Airtable base.
 *
 * ONE WAY, Sturdy to Airtable. Supabase is the record; Airtable is the
 * dashboard he already works out of. Two-way would need conflict rules and a
 * webhook back, and the failure mode of getting that wrong is a lead list that
 * disagrees with itself.
 *
 * NEVER FAILS THE CALLER. Every function here returns void and swallows its
 * own errors after logging them. A homeowner submitting photos must not see an
 * error because a third-party base is down, and a Builder must not lose an
 * invoice because a PAT expired. The lead is saved either way; the sync is
 * bookkeeping on top of it.
 *
 * Service role, because the callers run in `after()` with no session.
 */

const dollars = (cents: number) => cents / 100;

/** Map a Sturdy lead status onto the Airtable Status option. */
function leadStatus(status: string): string {
  switch (status) {
    case 'new':
      return 'New';
    case 'needs_visit':
      return 'Needs site visit';
    case 'estimated':
      return 'Quoted';
    case 'accepted':
      return 'Won';
    default:
      return 'New';
  }
}

/**
 * Create or update the Lead Intake row for a lead.
 *
 * Called on intake and again whenever the lead moves — so the Builder's
 * GO/NO-GO view reflects reality without him retyping anything.
 *
 * Photos are deliberately not synced in v1: the bucket is private and its
 * signed URLs expire in ten minutes, so an attachment write is the one part of
 * this that can fail quietly and leave a half-populated row.
 */
export async function syncLeadToAirtable(leadId: string): Promise<void> {
  if (!isAirtableConfigured()) return;

  try {
    const supabase = createAdminClient();
    const { data: lead } = await supabase
      .from('leads')
      .select('id, category, note, status, airtable_record_id, clients(name, email, phone)')
      .eq('id', leadId)
      .maybeSingle();
    if (!lead) return;

    const client = (Array.isArray(lead.clients) ? lead.clients[0] : lead.clients) as
      | { name: string | null; email: string | null; phone: string | null }
      | null;

    // The estimate, if Stage 3 has run. Est. Job Value is what drives the
    // Builder's GO/NO-GO formula, so it is worth sending as soon as it exists.
    const { data: estimate } = await supabase
      .from('estimates')
      .select('id, markup_pct')
      .eq('lead_id', leadId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    let estValue: number | null = null;
    if (estimate) {
      const { data: items } = await supabase
        .from('line_items')
        .select('category, quantity, unit_cost_cents, cost_cents, at_customer_price')
        .eq('estimate_id', estimate.id);
      if (items?.length) {
        const { estimateTotalCents } = await import('@/lib/pricing/total');
        estValue = dollars(estimateTotalCents(items, Number(estimate.markup_pct)));
      }
    }

    const fields = definedFields({
      'First Name and Last Name': client?.name,
      Phone: client?.phone,
      Email: client?.email,
      'Job Type': lead.category,
      Notes: lead.note,
      Source: 'Sturdy',
      Status: leadStatus(lead.status as string),
      'Est. Job Value': estValue,
    });

    const existing = lead.airtable_record_id as string | null;
    if (existing) {
      await updateRecord(AIRTABLE_TABLES.leadIntake, existing, fields);
      return;
    }

    const recordId = await createRecord(AIRTABLE_TABLES.leadIntake, fields);
    if (recordId) {
      await supabase.from('leads').update({ airtable_record_id: recordId }).eq('id', leadId);
    }
  } catch (error) {
    // Logged, never thrown. See the contract at the top of this file.
    console.error('syncLeadToAirtable failed:', error instanceof Error ? error.message : error);
  }
}

/**
 * Sync the lead behind an accepted quote, given only the public slugs.
 *
 * The acceptance route runs for an anonymous customer and holds slugs, not
 * ids — accept_quote returns a job id and nothing else. Resolving the lead
 * here keeps that RPC's contract alone: widening it so one dashboard can be
 * updated would be the tail wagging the dog.
 */
export async function syncLeadForQuoteSlug(
  builderSlug: string,
  quoteSlug: string
): Promise<void> {
  if (!isAirtableConfigured()) return;
  try {
    const supabase = createAdminClient();
    const { data } = await supabase
      .from('quotes')
      .select('estimates!inner(lead_id), builders!inner(slug)')
      .eq('public_slug', quoteSlug)
      .eq('builders.slug', builderSlug)
      .maybeSingle();

    const estimate = (Array.isArray(data?.estimates) ? data?.estimates[0] : data?.estimates) as
      | { lead_id: string | null }
      | undefined;
    if (estimate?.lead_id) await syncLeadToAirtable(estimate.lead_id);
  } catch (error) {
    console.error('syncLeadForQuoteSlug failed:', error instanceof Error ? error.message : error);
  }
}

/** Map invoice state onto the Airtable Payment Status option. */
function paymentStatus(status: string, due: number): string {
  if (status === 'paid') return 'Paid';
  if (status === 'void') return 'Void';
  return due > 0 ? 'Unpaid' : 'Paid';
}

/**
 * Create or update the Invoices row for an invoice.
 *
 * Called when an invoice is sent and again when a payment is recorded, so what
 * the Builder sees in Airtable matches what the customer sees on their copy.
 */
export async function syncInvoiceToAirtable(invoiceId: string): Promise<void> {
  if (!isAirtableConfigured()) return;

  try {
    const supabase = createAdminClient();
    const { data: invoice } = await supabase
      .from('invoices')
      .select(
        'id, number, status, customer_name, issued_at, due_at, total_cents, amount_paid_cents, airtable_record_id'
      )
      .eq('id', invoiceId)
      .maybeSingle();
    if (!invoice) return;

    const { data: lines } = await supabase
      .from('invoice_line_items')
      .select('description, quantity, unit_cost_cents')
      .eq('invoice_id', invoiceId)
      .order('position', { ascending: true });

    // One line per billed item, the way his own invoices read. This is the
    // field he scans when a customer rings about a charge.
    const summary = (lines ?? [])
      .map(l => `${l.description} — $${dollars(Math.round(l.quantity * l.unit_cost_cents)).toFixed(2)}`)
      .join('\n');

    const total = Number(invoice.total_cents);
    const paid = Number(invoice.amount_paid_cents);

    const fields = definedFields({
      'Invoice Number': String(invoice.number),
      'Invoice Date': (invoice.issued_at as string | null)?.slice(0, 10),
      'Client Name': invoice.customer_name,
      'Amount Due': dollars(Math.max(0, total - paid)),
      'Amount Paid': dollars(paid),
      'Payment Status': paymentStatus(invoice.status as string, total - paid),
      'Due Date': (invoice.due_at as string | null)?.slice(0, 10),
      'Line Items Summary': summary,
      Source: 'Sturdy',
    });

    const existing = invoice.airtable_record_id as string | null;
    if (existing) {
      await updateRecord(AIRTABLE_TABLES.invoices, existing, fields);
      return;
    }

    const recordId = await createRecord(AIRTABLE_TABLES.invoices, fields);
    if (recordId) {
      await supabase.from('invoices').update({ airtable_record_id: recordId }).eq('id', invoiceId);
    }
  } catch (error) {
    console.error('syncInvoiceToAirtable failed:', error instanceof Error ? error.message : error);
  }
}
