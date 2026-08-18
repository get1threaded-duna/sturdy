import { NextResponse, type NextRequest } from 'next/server';
import { requestQuoteChanges } from '@/lib/quotes';

// Spec Stage 5 edge case: a customer who wants something different can say so
// rather than ghosting. The quote deliberately stays open — asking a question
// is not a rejection.

export async function POST(
  request: NextRequest,
  context: RouteContext<'/api/p/[builderSlug]/j/[quoteSlug]/changes'>
) {
  const { builderSlug, quoteSlug } = await context.params;

  let body: { note?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 2000) : '';
  if (!note) {
    return NextResponse.json({ error: 'Tell us what you would like changed.' }, { status: 400 });
  }

  const result = await requestQuoteChanges(builderSlug, quoteSlug, note);
  if (!result.ok) return NextResponse.json({ error: result.error ?? 'Could not send.' }, { status: 409 });

  return NextResponse.json({ ok: true });
}
