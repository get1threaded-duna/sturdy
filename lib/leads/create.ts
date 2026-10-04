import { createAdminClient } from '@/lib/supabase/admin';

// Shared lead creation. Two paths reach here and they must produce identical
// rows, or Stage 2 and Stage 3 would behave differently depending on how the
// work arrived:
//
//   1. A homeowner through /p/<slug> — anonymous, rate limited.
//   2. A Builder through /leads/new — authenticated, no limit. Most contractor
//      work arrives by phone, referral, or the Builder standing in the room
//      with their own camera; without this path none of it can be estimated.
//
// Writes use the service role (path 1 has no session at all), so ownership is
// passed in explicitly and never inferred from the request body.

const BUCKET = 'lead-photos';

export const MAX_PHOTOS = 8;
export const MAX_BYTES_PER_PHOTO = 3_000_000; // post-compression; generous headroom
export const CATEGORY_MAX = 80;
export const NOTE_MAX = 2000;
export const NAME_MAX = 120;

export const PHOTO_KINDS = new Set(['wide', 'close', 'context']);

export type IncomingPhoto = { kind?: string; dataUrl?: string };
export type DecodedPhoto = { kind: string; bytes: Buffer };

export type CreateLeadResult =
  | { ok: true; leadId: string; photoCount: number }
  | { ok: false; status: number; error: string };

export function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Decode a base64 image data URL into bytes. Returns null if it isn't one. */
export function decodeDataUrl(dataUrl: string): Buffer | null {
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i.exec(dataUrl);
  if (!match) return null;
  try {
    return Buffer.from(match[2], 'base64');
  } catch {
    return null;
  }
}

/**
 * Validate and decode every photo BEFORE anything is written. A half-created
 * lead with missing photos is worse than a rejected submission.
 */
export function decodePhotos(
  raw: unknown
): { ok: true; photos: DecodedPhoto[] } | { ok: false; status: number; error: string } {
  const list = Array.isArray(raw) ? (raw as IncomingPhoto[]) : [];
  if (list.length === 0) return { ok: false, status: 400, error: 'Add at least one photo.' };
  if (list.length > MAX_PHOTOS) {
    return { ok: false, status: 400, error: `Up to ${MAX_PHOTOS} photos, please.` };
  }

  const photos: DecodedPhoto[] = [];
  for (const entry of list) {
    const bytes = typeof entry?.dataUrl === 'string' ? decodeDataUrl(entry.dataUrl) : null;
    if (!bytes) return { ok: false, status: 400, error: 'One of those photos didn’t upload.' };
    if (bytes.byteLength > MAX_BYTES_PER_PHOTO) {
      return { ok: false, status: 400, error: 'One of those photos is too large.' };
    }
    photos.push({
      kind: PHOTO_KINDS.has(String(entry.kind)) ? String(entry.kind) : 'context',
      bytes,
    });
  }
  return { ok: true, photos };
}

/**
 * Create a lead with its client and photos.
 *
 * `rateLimitPerHour` guards anonymous intake against abuse. Pass null for the
 * Builder path — throttling someone entering their own jobs would be absurd.
 */
export async function createLead(input: {
  builderId: string;
  category: string;
  note: string;
  name: string;
  email: string;
  phone: string;
  photos: DecodedPhoto[];
  rateLimitPerHour: number | null;
  /**
   * Origin address of an anonymous submission, or null when it could not be
   * determined. Null for the Builder path. See lib/leads/client-ip.ts.
   */
  intakeIp?: string | null;
  /**
   * The homeowner's own pick of follow-up channel at intake, already validated
   * against the contact details they gave. Null when they didn't choose.
   */
  preferredChannel?: 'sms' | 'email' | null;
  /** Builder scheduling judgment. Anonymous intake leaves this at false. */
  requiresMultipleVisits?: boolean;
}): Promise<CreateLeadResult> {
  const { builderId, category, note, name, email, phone, photos } = input;
  const intakeIp = input.intakeIp ?? null;
  const preferredChannel = input.preferredChannel ?? null;
  const supabase = createAdminClient();

  // Cap by ORIGIN first, before anything is written.
  //
  // The per-client cap below only engages once an existing client matched on
  // email or phone — so a submitter who varies the email creates a new client
  // every time and never meets it. That is the whole bypass: `/p/<slug>` is
  // public by design, and each accepted lead costs the Builder photo storage
  // and an Anthropic vision call.
  //
  // Checked ahead of the client lookup so a throttled submission does not even
  // leave a `clients` row behind.
  if (intakeIp && input.rateLimitPerHour !== null) {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { count, error } = await supabase
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('builder_id', builderId)
      .eq('intake_ip', intakeIp)
      .gte('created_at', since);
    // A limiter that cannot read its own counter must not reject real work.
    // Fail OPEN and say so: a missed lead is a lost job, an extra lead is a
    // few cents.
    if (error) {
      console.error('createLead: IP rate-limit check failed, allowing:', error.message);
    } else if ((count ?? 0) >= input.rateLimitPerHour) {
      return {
        ok: false,
        status: 429,
        error: 'You’ve sent several requests already — we’ll be in touch shortly.',
      };
    }
  }

  // Reuse an existing client for this Builder when the contact matches, so a
  // repeat customer doesn't fragment into duplicate records.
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
    if (existing) clientId = existing.id as string;
  }

  if (clientId && input.rateLimitPerHour !== null) {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await supabase
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('builder_id', builderId)
      .eq('client_id', clientId)
      .gte('created_at', since);
    if ((count ?? 0) >= input.rateLimitPerHour) {
      return {
        ok: false,
        status: 429,
        error: 'You’ve sent several requests already — we’ll be in touch shortly.',
      };
    }
  }

  // A returning client who picks a channel is answering again — the newest
  // answer wins. Never clear a stored preference with a null: they simply
  // didn't restate it this time.
  if (clientId && preferredChannel) {
    await supabase.from('clients').update({ preferred_channel: preferredChannel }).eq('id', clientId);
  }

  if (!clientId) {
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
      return { ok: false, status: 500, error: 'We couldn’t save that. Please try again.' };
    }
    clientId = created.id as string;
  }

  const { data: lead, error: leadErr } = await supabase
    .from('leads')
    .insert({
      builder_id: builderId,
      client_id: clientId,
      category,
      note: note || null,
      status: 'new',
      intake_ip: intakeIp,
      requires_multiple_visits: input.requiresMultipleVisits === true,
    })
    .select('id')
    .single();
  if (leadErr || !lead) {
    return { ok: false, status: 500, error: 'We couldn’t save that. Please try again.' };
  }
  const leadId = lead.id as string;

  // Path is builder/lead scoped; the bucket is private, so the Builder app
  // reads these back through signed URLs.
  const rows: {
    builder_id: string;
    lead_id: string;
    url: string;
    kind: string;
    exif_stripped: boolean;
  }[] = [];
  for (let i = 0; i < photos.length; i++) {
    const { kind, bytes } = photos[i];
    const path = `${builderId}/${leadId}/${i}-${kind}.jpg`;
    const { error: upErr } = await supabase.storage
      .from(BUCKET)
      .upload(path, bytes, { contentType: 'image/jpeg', upsert: true });
    if (upErr) continue; // one bad photo shouldn't sink the whole lead
    rows.push({ builder_id: builderId, lead_id: leadId, url: path, kind, exif_stripped: true });
  }

  if (rows.length === 0) {
    // Nothing stored — roll the lead back rather than leave a blank card.
    await supabase.from('leads').delete().eq('id', leadId);
    return { ok: false, status: 502, error: 'Your photos didn’t upload. Please try again.' };
  }
  await supabase.from('lead_photos').insert(rows);

  return { ok: true, leadId, photoCount: rows.length };
}
