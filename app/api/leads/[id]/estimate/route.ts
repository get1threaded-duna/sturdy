import { after } from 'next/server';
import { NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { draftEstimateForLead } from '@/lib/estimates/draft';
import { describeAiFailure } from '@/lib/ai-failure';

// Stage 3 — draft an estimate from a lead's analysis. Builder-only: drafting
// spends model tokens and writes to the Builder's estimate ledger, so there is
// no anonymous path here (unlike intake). The draft is never sent anywhere —
// see lib/estimates/draft.ts for the approval gate.

// Vision and estimate calls routinely run past a minute on real photo sets, and
// this platform allows 300s. At 60 the invocation was killed mid-flight: the
// browser got an empty body ("Unexpected end of JSON input") and any work in
// after() died without running its own error handling.
export const maxDuration = 300;

import { syncLeadToAirtable } from '@/lib/airtable/sync';

export async function POST(request: Request, context: RouteContext<'/api/leads/[id]/estimate'>) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Sign in to draft an estimate.' }, { status: 401 });

  // Overriding the site-visit gate is an explicit, per-request Builder decision,
  // so it must be asked for — never a default, and never inferred.
  let overrideVisitGate = false;
  let requiresMultipleVisits: boolean | undefined;
  try {
    const body = (await request.json()) as {
      overrideVisitGate?: unknown;
      requiresMultipleVisits?: unknown;
    };
    overrideVisitGate = body?.overrideVisitGate === true;
    if (typeof body?.requiresMultipleVisits === 'boolean') {
      requiresMultipleVisits = body.requiresMultipleVisits;
    }
  } catch {
    // No body is the ordinary case: draft normally.
  }

  const { id } = await context.params;
  try {
    const draft = await draftEstimateForLead(id, builder.id, {
      overrideVisitGate,
      requiresMultipleVisits,
    });
    // The lead is now 'estimated' and carries a value. Both drive the Builder's
    // Airtable GO/NO-GO view, so push them after the response rather than
    // leaving that view reading "New" until he retypes it.
    after(() => syncLeadToAirtable(id));
    return NextResponse.json(draft);
  } catch (error) {
    console.error('Draft estimate failed:', error);
    // See the analyze route: AI faults are classified, the gate messages
    // ("This job needs a site visit…") are deliberate and pass through.
    const ai = describeAiFailure(error);
    if (ai) return NextResponse.json({ error: ai.message, retryable: ai.retryable }, { status: 502 });

    const message = error instanceof Error ? error.message : 'Could not draft an estimate.';
    const status =
      message === 'Lead not found.' ? 404
      : message.includes('site visit') || message.includes('Analyze the photos') ? 409
      : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
