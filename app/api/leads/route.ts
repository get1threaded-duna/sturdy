import { after, NextRequest, NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { analyzeLead } from '@/lib/lead-analysis';
import {
  CATEGORY_MAX,
  NAME_MAX,
  NOTE_MAX,
  clean,
  createLead,
  decodePhotos,
} from '@/lib/leads/create';

// Vision and estimate calls routinely run past a minute on real photo sets, and
// this platform allows 300s. At 60 the invocation was killed mid-flight: the
// browser got an empty body ("Unexpected end of JSON input") and any work in
// after() died without running its own error handling.
export const maxDuration = 300;

// Builder-created lead. The counterpart to /api/intake: same rows, different
// door. Most contractor work never touches a form — it's a phone call, a
// referral, a repeat customer, or the Builder standing in the room with their
// own camera. Without this, none of that work can reach Stage 2 or Stage 3.
//
// Differences from anonymous intake, both deliberate:
//   - Ownership comes from the SESSION, never the request body. A Builder can
//     only ever file a lead against their own business.
//   - No rate limit, and no notification email — throttling or emailing someone
//     about work they just entered themselves would be nonsense.

export async function POST(req: NextRequest) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const category = clean(body.category, CATEGORY_MAX);
  const note = clean(body.note, NOTE_MAX);
  const name = clean(body.name, NAME_MAX);
  const email = clean(body.email, NAME_MAX).toLowerCase();
  const phone = clean(body.phone, 40);

  if (!category) return NextResponse.json({ error: 'Pick a category.' }, { status: 400 });

  const decoded = decodePhotos(body.photos);
  if (!decoded.ok) return NextResponse.json({ error: decoded.error }, { status: decoded.status });

  const result = await createLead({
    builderId: builder.id,
    category,
    note,
    name,
    email,
    phone,
    photos: decoded.photos,
    requiresMultipleVisits: body.requiresMultipleVisits === true,
    rateLimitPerHour: null, // the Builder's own jobs — nothing to throttle
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  // Analysis after responding, so the Builder isn't left watching a spinner.
  if (process.env.ANTHROPIC_API_KEY) {
    after(async () => {
      try {
        await analyzeLead(result.leadId, builder.id);
      } catch (error) {
        console.error('Lead photo analysis failed:', error);
      }
    });
  }

  return NextResponse.json({ ok: true, leadId: result.leadId, photos: result.photoCount });
}
