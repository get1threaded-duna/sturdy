import { NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { analyzeLead } from '@/lib/lead-analysis';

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
    const message = error instanceof Error ? error.message : 'Photo analysis failed.';
    const status = message === 'Lead not found.' ? 404 : message.includes('already running') ? 409 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
