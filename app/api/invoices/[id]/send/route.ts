import { NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { after } from 'next/server';
import { sendInvoice } from '@/lib/invoices/public';
import { syncInvoiceToAirtable } from '@/lib/airtable/sync';

// Stage 6 — publish an invoice and hand back its link.
//
// THIS IS THE SEND ACTION, and the only place an invoice becomes readable by a
// customer. Builder-authenticated, POST only: a link prefetcher must never be
// able to publish a bill by fetching a URL.
//
// It returns a link to copy rather than messaging anyone. Sturdy does not send
// on a contractor's behalf — the same rule the quote path follows, and the same
// reason: the relationship is theirs.

export async function POST(_request: Request, context: RouteContext<'/api/invoices/[id]/send'>) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Sign in to send an invoice.' }, { status: 401 });

  const { id } = await context.params;
  const result = await sendInvoice(id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  // After the response: the Builder is waiting on a link, not on Airtable.
  after(() => syncInvoiceToAirtable(id));

  return NextResponse.json({
    ok: true,
    number: result.number,
    url: `/p/${builder.slug}/i/${result.slug}`,
  });
}
