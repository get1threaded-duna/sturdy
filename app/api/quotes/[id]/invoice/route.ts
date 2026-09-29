import { NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { createInvoiceFromQuote } from '@/lib/invoices/create';

// Stage 6 — turn an accepted quote into an invoice.
//
// Builder-authenticated and POST only, for the same reason the quote route is:
// a link prefetcher fetching a URL must never be able to allocate an invoice
// number, and a number allocated by accident leaves a hole in a sequence the
// Builder's accountant reads.
//
// The invoice is created as a DRAFT. Nothing here sends it — that stays a
// separate, deliberate action, exactly as it does for quotes.

export async function POST(_request: Request, context: RouteContext<'/api/quotes/[id]/invoice'>) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Sign in to invoice a job.' }, { status: 401 });

  const { id } = await context.params;
  const result = await createInvoiceFromQuote(id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  // `existing: true` means this quote was already invoiced and the caller is
  // being handed that invoice rather than a new one. Reported so the UI can say
  // "opening invoice #799" instead of implying it just made one.
  return NextResponse.json({
    ok: true,
    invoiceId: result.invoiceId,
    number: result.number,
    existing: result.existing,
  });
}
