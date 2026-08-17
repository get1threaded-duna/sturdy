import { NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { sendEstimateAsQuote } from '@/lib/quotes';

// Stage 4 — mint the public quote link for an estimate.
//
// This is THE send action, and the only place a number becomes visible to a
// client. Builder-authenticated, ownership from the session, POST only: a link
// prefetcher must never be able to publish a Builder's pricing by fetching a URL.

export async function POST(_request: Request, context: RouteContext<'/api/estimates/[id]/quote'>) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Sign in to send a quote.' }, { status: 401 });

  const { id } = await context.params;
  const result = await sendEstimateAsQuote(id, builder.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  return NextResponse.json({ ok: true, url: `/p/${builder.slug}/j/${result.slug}` });
}
