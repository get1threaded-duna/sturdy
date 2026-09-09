import { after, NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { analyzeLead } from '@/lib/lead-analysis';

export const maxDuration = 60;

// Stage 1 — client intake. PUBLIC and ANONYMOUS: a homeowner submits photos with
// no account (login friction kills intake conversion). Because there is no session,
// RLS would reject these inserts, so writes go through the service-role client.
// That makes validation here load-bearing — never trust the body.
//
// Photos arrive already compressed + EXIF-stripped by the browser (canvas
// re-encode). We re-check size and MIME prefix server-side anyway.

const BUCKET = 'lead-photos';
const MAX_PHOTOS = 8;
const MAX_BYTES_PER_PHOTO = 3_000_000; // post-compression; generous headroom
const RATE_LIMIT_PER_HOUR = 5;          // per returning contact
const IP_LEAD_LIMIT_PER_HOUR = 5;       // per caller IP, per builder — defeats the unique-email bypass
const BUILDER_LEAD_LIMIT_PER_HOUR = 30; // per builder, all contacts — hard ceiling on Claude spend

const CATEGORY_MAX = 80;
const NOTE_MAX = 2000;
const NAME_MAX = 120;

type IncomingPhoto = { kind?: string; dataUrl?: string };

const PHOTO_KINDS = new Set(['wide', 'close', 'context']);

function clean(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

/** Caller IP from the proxy chain. First x-forwarded-for hop is the client on Vercel. */
function clientIp(req: NextRequest): string | null {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim() || null;
  return req.headers.get('x-real-ip');
}

/** Decode a base64 image data URL into bytes. Returns null if it isn't one. */
function decodeDataUrl(dataUrl: string): Buffer | null {
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i.exec(dataUrl);
  if (!match) return null;
  try {
    return Buffer.from(match[2], 'base64');
  } catch {
    return null;
  }
}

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

  // Never trust the body: a preference for a channel they gave no contact detail
  // for is dropped rather than stored, so routing can't be steered into silence.
  const rawPreferred = clean(body.preferredChannel, 10);
  const preferredChannel =
    (rawPreferred === 'sms' && phone) || (rawPreferred === 'email' && email) ? rawPreferred : null;
  const rawPhotos = Array.isArray(body.photos) ? (body.photos as IncomingPhoto[]) : [];

  if (!builderSlug) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  if (!category) return NextResponse.json({ error: 'Pick what needs fixing.' }, { status: 400 });
  if (!email && !phone) {
    return NextResponse.json({ error: 'Add an email or a phone number.' }, { status: 400 });
  }
  if (rawPhotos.length === 0) {
    return NextResponse.json({ error: 'Add at least one photo.' }, { status: 400 });
  }
  if (rawPhotos.length > MAX_PHOTOS) {
    return NextResponse.json({ error: `Up to ${MAX_PHOTOS} photos, please.` }, { status: 400 });
  }

  // Decode + validate every photo before writing anything.
  const photos: { kind: string; bytes: Buffer }[] = [];
  for (const p of rawPhotos) {
    const bytes = typeof p?.dataUrl === 'string' ? decodeDataUrl(p.dataUrl) : null;
    if (!bytes) return NextResponse.json({ error: 'One of those photos didn’t upload.' }, { status: 400 });
    if (bytes.byteLength > MAX_BYTES_PER_PHOTO) {
      return NextResponse.json({ error: 'One of those photos is too large.' }, { status: 400 });
    }
    photos.push({ kind: PHOTO_KINDS.has(String(p.kind)) ? String(p.kind) : 'context', bytes });
  }

  const supabase = createAdminClient();

  // Resolve the Builder from the public slug.
  const { data: builder } = await supabase
    .from('builders')
    .select('id')
    .eq('slug', builderSlug)
    .maybeSingle();
  if (!builder) return NextResponse.json({ error: 'That link isn’t valid.' }, { status: 404 });
  const builderId = builder.id as string;
  const since = new Date(Date.now() - 3600_000).toISOString();
  const ip = clientIp(req);

  // Abuse guards that run for EVERY request, before the client is resolved — so a
  // unique email each time (which skips the per-contact cap below) can't create
  // unbounded leads + Claude analyses. Both counts hit the service-role client.
  if (ip) {
    const { count: ipCount } = await supabase
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('builder_id', builderId)
      .eq('intake_ip', ip)
      .gte('created_at', since);
    if ((ipCount ?? 0) >= IP_LEAD_LIMIT_PER_HOUR) {
      return NextResponse.json(
        { error: 'You’ve sent several requests already — we’ll be in touch shortly.' },
        { status: 429 }
      );
    }
  }

  const { count: builderCount } = await supabase
    .from('leads')
    .select('id', { count: 'exact', head: true })
    .eq('builder_id', builderId)
    .gte('created_at', since);
  if ((builderCount ?? 0) >= BUILDER_LEAD_LIMIT_PER_HOUR) {
    return NextResponse.json(
      { error: 'We’re catching up on a lot of requests right now — please try again shortly.' },
      { status: 429 }
    );
  }

  // Find an existing client for this Builder by whichever contact we were given.
  let clientId: string | null = null;
  const contactFilters = [email && `email.eq.${email}`, phone && `phone.eq.${phone}`]
    .filter(Boolean)
    .join(',');
  if (contactFilters) {
    const { data: existing } = await supabase
      .from('clients')
      .select('id')
      .eq('builder_id', builderId)
      .or(contactFilters)
      .limit(1)
      .maybeSingle();
    if (existing) {
      clientId = existing.id as string;
      // A returning client who picks a channel is answering again — the newest
      // answer wins. Never clear a stored preference with a null: they simply
      // didn't restate it this time.
      if (preferredChannel) {
        await supabase
          .from('clients')
          .update({ preferred_channel: preferredChannel })
          .eq('id', clientId);
      }
    }
  }

  // Abuse guard: cap leads per contact per hour (spec Stage 1 edge case).
  if (clientId) {
    const { count } = await supabase
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('builder_id', builderId)
      .eq('client_id', clientId)
      .gte('created_at', since);
    if ((count ?? 0) >= RATE_LIMIT_PER_HOUR) {
      return NextResponse.json(
        { error: 'You’ve sent several requests already — we’ll be in touch shortly.' },
        { status: 429 }
      );
    }
  } else {
    const { data: created, error: clientErr } = await supabase
      .from('clients')
      .insert({
        builder_id: builderId,
        name: name || null,
        email: email || null,
        phone: phone || null,
        preferred_channel: preferredChannel,
      })
      .select('id')
      .single();
    if (clientErr || !created) {
      return NextResponse.json({ error: 'We couldn’t save that. Please try again.' }, { status: 500 });
    }
    clientId = created.id as string;
  }

  // Create the lead.
  const { data: lead, error: leadErr } = await supabase
    .from('leads')
    .insert({ builder_id: builderId, client_id: clientId, category, note: note || null, status: 'new', intake_ip: ip })
    .select('id')
    .single();
  if (leadErr || !lead) {
    return NextResponse.json({ error: 'We couldn’t save that. Please try again.' }, { status: 500 });
  }
  const leadId = lead.id as string;

  // Upload photos, then record them. Path is builder/lead scoped; the bucket is
  // private, so the Builder app reads these through signed URLs.
  const rows: { builder_id: string; lead_id: string; url: string; kind: string; exif_stripped: boolean }[] = [];
  for (let i = 0; i < photos.length; i++) {
    const { kind, bytes } = photos[i];
    const path = `${builderId}/${leadId}/${i}-${kind}.jpg`;
    const { error: upErr } = await supabase.storage
      .from(BUCKET)
      .upload(path, bytes, { contentType: 'image/jpeg', upsert: true });
    if (upErr) continue; // one bad photo shouldn't sink the whole lead
    rows.push({ builder_id: builderId, lead_id: leadId, url: path, kind, exif_stripped: true });
  }

  if (rows.length > 0) {
    await supabase.from('lead_photos').insert(rows);
  } else {
    // Nothing stored — roll the lead back rather than leave the Builder a blank card.
    await supabase.from('leads').delete().eq('id', leadId);
    return NextResponse.json({ error: 'Your photos didn’t upload. Please try again.' }, { status: 502 });
  }

  // Run Stage 2 after the homeowner has their response. `after` keeps the
  // serverless invocation alive without making intake wait on Claude.
  if (process.env.ANTHROPIC_API_KEY) {
    after(async () => {
      try {
        await analyzeLead(leadId, builderId);
      } catch (error) {
        console.error('Lead photo analysis failed:', error);
      }
    });
  }

  return NextResponse.json({ ok: true, leadId, photos: rows.length });
}
