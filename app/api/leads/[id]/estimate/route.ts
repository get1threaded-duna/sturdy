import { NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { draftEstimateForLead } from '@/lib/estimates/draft';

// Stage 3 — draft an estimate from a lead's analysis. Builder-only: drafting
// spends model tokens and writes to the Builder's estimate ledger, so there is
// no anonymous path here (unlike intake). The draft is never sent anywhere —
// see lib/estimates/draft.ts for the approval gate.

export const maxDuration = 60;

export async function POST(_request: Request, context: RouteContext<'/api/leads/[id]/estimate'>) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Sign in to draft an estimate.' }, { status: 401 });

  const { id } = await context.params;
  try {
    const draft = await draftEstimateForLead(id, builder.id);
    return NextResponse.json(draft);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not draft an estimate.';
    const status =
      message === 'Lead not found.' ? 404
      : message.includes('site visit') || message.includes('Analyze the photos') ? 409
      : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
