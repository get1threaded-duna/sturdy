import { NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { analyzeLead, LeadStateError } from '@/lib/lead-analysis';
import { describeAiFailure } from '@/lib/ai-failure';

// Vision and estimate calls routinely run past a minute on real photo sets, and
// this platform allows 300s. At 60 the invocation was killed mid-flight: the
// browser got an empty body ("Unexpected end of JSON input") and any work in
// after() died without running its own error handling.
export const maxDuration = 300;

export async function POST(_request: Request, context: RouteContext<'/api/leads/[id]/analyze'>) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Sign in to analyze this lead.' }, { status: 401 });

  const { id } = await context.params;
  try {
    const result = await analyzeLead(id, builder.id);
    return NextResponse.json(result);
  } catch (error) {
    console.error('Analyze lead failed:', error);
    // An AI-service fault gets a sentence a Builder can act on; our own
    // deliberate messages ("Lead not found.") are already written for them and
    // pass through untouched.
    const ai = describeAiFailure(error);
    if (ai) return NextResponse.json({ error: ai.message, retryable: ai.retryable }, { status: 502 });

    const message = error instanceof Error ? error.message : 'Photo analysis failed.';
    const status =
      error instanceof LeadStateError ? error.status
      : message === 'Lead not found.' ? 404
      : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
