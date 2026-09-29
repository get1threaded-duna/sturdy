import { after, NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { analyzeLead } from '@/lib/lead-analysis';
import { notifyBuilderOfLead } from '@/lib/notify';
import {
  CATEGORY_MAX,
  NAME_MAX,
  NOTE_MAX,
  clean,
  createLead,
  decodePhotos,
} from '@/lib/leads/create';
import { clientIpFrom } from '@/lib/leads/client-ip';
import { syncLeadToAirtable } from '@/lib/airtable/sync';

// Vision and estimate calls routinely run past a minute on real photo sets, and
// this platform allows 300s. At 60 the invocation was killed mid-flight: the
// browser got an empty body ("Unexpected end of JSON input") and any work in
// after() died without running its own error handling.
export const maxDuration = 300;

// Stage 1 — client intake. PUBLIC and ANONYMOUS: a homeowner submits photos with
// no account (login friction kills intake conversion). Because there is no session,
// RLS would reject these inserts, so writes go through the service-role client.
// That makes validation here load-bearing — never trust the body.
//
// Photos arrive already compressed + EXIF-stripped by the browser (canvas
// re-encode). Size and MIME are re-checked server-side in decodePhotos.
//
// The lead itself is written by lib/leads/create.ts, shared with the Builder
// path at /api/leads so both produce identical rows.

const RATE_LIMIT_PER_HOUR = 5;

export async function POST(req: NextRequest) {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: 'Intake is not available right now.' }, { status: 503 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const builderSlug = clean(body.builderSlug, 120);
  const category = clean(body.category, CATEGORY_MAX);
  const note = clean(body.note, NOTE_MAX);
  const name = clean(body.name, NAME_MAX);
  const email = clean(body.email, NAME_MAX).toLowerCase();
  const phone = clean(body.phone, 40);

  if (!builderSlug) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  if (!category) return NextResponse.json({ error: 'Pick what needs fixing.' }, { status: 400 });
  if (!email && !phone) {
    return NextResponse.json({ error: 'Add an email or a phone number.' }, { status: 400 });
  }

  // Never trust the body: a preference for a channel they gave no contact detail
  // for is dropped rather than stored, so routing can't be steered into silence.
  const rawPreferred = clean(body.preferredChannel, 10);
  const preferredChannel =
    rawPreferred === 'sms' && phone ? 'sms' : rawPreferred === 'email' && email ? 'email' : null;

  const decoded = decodePhotos(body.photos);
  if (!decoded.ok) return NextResponse.json({ error: decoded.error }, { status: decoded.status });

  // Resolve the Builder from the public slug.
  const supabase = createAdminClient();
  const { data: builder } = await supabase
    .from('builders')
    .select('id')
    .eq('slug', builderSlug)
    .maybeSingle();
  if (!builder) return NextResponse.json({ error: 'That link isn’t valid.' }, { status: 404 });
  const builderId = builder.id as string;

  const result = await createLead({
    builderId,
    category,
    note,
    name,
    email,
    phone,
    photos: decoded.photos,
    rateLimitPerHour: RATE_LIMIT_PER_HOUR,
    // Caps by origin as well as by contact details. Without it, varying the
    // email on each submission walks straight past the limit.
    intakeIp: clientIpFrom(req.headers),
    preferredChannel,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  // Post-response work. `after` keeps the serverless invocation alive without
  // making the homeowner wait on either step.
  //
  // Order matters: the Builder is told FIRST, then Claude reads the photos. The
  // notification is the time-critical half — a Builder who knows within a minute
  // can respond while the homeowner is still thinking about the job — and
  // analysis takes seconds to tens of seconds. Neither can fail the request;
  // the lead is already saved and the homeowner already has their confirmation.
  after(async () => {
    await notifyBuilderOfLead(result.leadId, builderId); // never throws by contract
    // Airtable last of the three: the Builder's own notification and the photo
    // read both matter more than a dashboard row, and this never throws either.
    await syncLeadToAirtable(result.leadId);
    if (process.env.ANTHROPIC_API_KEY) {
      try {
        await analyzeLead(result.leadId, builderId);
      } catch (error) {
        console.error('Lead photo analysis failed:', error);
      }
    }
  });

  return NextResponse.json({ ok: true, leadId: result.leadId, photos: result.photoCount });
}
