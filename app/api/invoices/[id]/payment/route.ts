import { NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { after } from 'next/server';
import { recordPayment } from '@/lib/invoices/payment';
import { syncInvoiceToAirtable } from '@/lib/airtable/sync';

// Stage 6 — record what has been paid against an invoice.
//
// Builder-authenticated. The body carries the TOTAL paid so far, not an amount
// to add: a retried request must never bill a payment twice. See recordPayment.
//
// Sturdy takes no money here. The Builder was paid by cash, card, cheque or
// transfer and is telling the system so.

export async function POST(request: Request, context: RouteContext<'/api/invoices/[id]/payment'>) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Sign in to record a payment.' }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as { amountPaidCents?: unknown };
  const amount = body.amountPaidCents;
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return NextResponse.json({ error: 'A payment amount is required.' }, { status: 400 });
  }

  const { id } = await context.params;
  const result = await recordPayment(id, amount);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  after(() => syncInvoiceToAirtable(id));

  return NextResponse.json({
    ok: true,
    amountPaidCents: result.amountPaidCents,
    dueCents: result.dueCents,
    status: result.status,
  });
}
