import { NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { analyzeLead, LeadStateError } from '@/lib/lead-analysis';

export const maxDuration = 60;

export async function POST(_request: Request, context: RouteContext<'/api/leads/[id]/analyze'>) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Sign in to analyze this lead.' }, { status: 401 });

  const { id } = await context.params;
  try {
    const result = await analyzeLead(id, builder.id);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Photo analysis failed.';
    const status =
      error instanceof LeadStateError ? error.status
      : message === 'Lead not found.' ? 404
      : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
