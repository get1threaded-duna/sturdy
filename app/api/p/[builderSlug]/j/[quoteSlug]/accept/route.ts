import { after } from 'next/server';
import { syncLeadForQuoteSlug } from '@/lib/airtable/sync';
import { NextResponse, type NextRequest } from 'next/server';
import { acceptQuote, getPublicQuote, quoteHash } from '@/lib/quotes';

// Stage 5 — acceptance, from an anonymous homeowner holding a quote link.
//
// The hash is computed HERE, server-side, from the quote as the database
// currently returns it. Accepting a hash sent by the browser would let anyone
// pin the record to a version that was never quoted, which defeats the entire
// point of recording one.

function clientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  // First entry is the original client; the rest are proxies.
  return forwarded?.split(',')[0]?.trim() ?? '';
}

export async function POST(
  request: NextRequest,
  context: RouteContext<'/api/p/[builderSlug]/j/[quoteSlug]/accept'>
) {
  const { builderSlug, quoteSlug } = await context.params;

  let body: { signatureName?: unknown; photoConsent?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const signatureName = typeof body.signatureName === 'string' ? body.signatureName.trim().slice(0, 120) : '';
  if (!signatureName) {
    return NextResponse.json({ error: 'Please type your name to accept.' }, { status: 400 });
  }

  const quote = await getPublicQuote(builderSlug, quoteSlug);
  if (!quote) return NextResponse.json({ error: 'This quote could not be found.' }, { status: 404 });

  const result = await acceptQuote({
    builderSlug,
    quoteSlug,
    signatureName,
    photoConsent: body.photoConsent === true,
    hash: quoteHash(quote),
    ip: clientIp(request),
  });
  if (!result.ok) return NextResponse.json({ error: result.error ?? 'Could not accept.' }, { status: 409 });

  // Won. After the response — the customer has just signed and is waiting on a
  // confirmation, not on a third-party dashboard. Never throws; see sync.ts.
  after(() => syncLeadForQuoteSlug(builderSlug, quoteSlug));

  return NextResponse.json({ ok: true });
}
