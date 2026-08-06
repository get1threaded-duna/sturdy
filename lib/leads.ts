import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

// Builder-side lead access (Stage 1, Builder half).
//
// Security shape: every SELECT here goes through the RLS-scoped session client,
// so a Builder can only ever read their own rows. The service role is used for
// ONE thing — minting signed URLs for photos we have already proven ownership of
// via that RLS read. The lead-photos bucket is private with no storage policies,
// so signing is the only way to display an image, and we never sign a path that
// didn't come back through RLS.

const BUCKET = 'lead-photos';
const SIGNED_URL_TTL = 60 * 10; // 10 minutes — long enough to view, short enough to not leak

export type LeadRow = {
  id: string;
  category: string | null;
  note: string | null;
  status: string;
  created_at: string;
  clients: { name: string | null; email: string | null; phone: string | null } | null;
  lead_photos: { id: string }[];
};

export type LeadPhoto = { id: string; kind: string | null; signedUrl: string | null };

export type LeadDetail = {
  id: string;
  category: string | null;
  note: string | null;
  status: string;
  created_at: string;
  client: { name: string | null; email: string | null; phone: string | null } | null;
  photos: LeadPhoto[];
  analysis: {
    summary: string | null;
    confidence: number | null;
    structured_json: {
      observed_conditions?: string[];
      likely_scope?: string[];
      unknowns?: string[];
      safety_concerns?: string[];
      recommended_next_step?: 'remote_estimate' | 'site_visit';
    } | null;
    created_at: string;
  } | null;
};

/** Newest-first leads for the signed-in Builder. RLS scopes the rows. */
export async function listLeads(): Promise<LeadRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('leads')
    .select('id, category, note, status, created_at, clients(name, email, phone), lead_photos(id)')
    .order('created_at', { ascending: false })
    .limit(100);
  return (data as LeadRow[] | null) ?? [];
}

/** One lead with photos (signed) and its analysis, or null if not theirs / missing. */
export async function getLead(id: string): Promise<LeadDetail | null> {
  const supabase = await createClient();

  const { data: lead } = await supabase
    .from('leads')
    .select('id, category, note, status, created_at, clients(name, email, phone)')
    .eq('id', id)
    .maybeSingle();
  if (!lead) return null; // absent, or RLS says it isn't this Builder's

  const { data: photoRows } = await supabase
    .from('lead_photos')
    .select('id, url, kind')
    .eq('lead_id', id)
    .order('created_at', { ascending: true });

  const photos = await signPhotos(
    (photoRows as { id: string; url: string; kind: string | null }[] | null) ?? []
  );

  const { data: analysis } = await supabase
    .from('ai_analyses')
    .select('summary, confidence, structured_json, created_at')
    .eq('lead_id', id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const l = lead as unknown as {
    id: string; category: string | null; note: string | null; status: string; created_at: string;
    clients: { name: string | null; email: string | null; phone: string | null } | null;
  };

  return {
    id: l.id,
    category: l.category,
    note: l.note,
    status: l.status,
    created_at: l.created_at,
    client: l.clients,
    photos,
    analysis: (analysis as LeadDetail['analysis']) ?? null,
  };
}

/** Mint short-lived signed URLs. Only ever called with RLS-verified paths. */
async function signPhotos(
  rows: { id: string; url: string; kind: string | null }[]
): Promise<LeadPhoto[]> {
  if (rows.length === 0) return [];
  const admin = createAdminClient();
  const { data } = await admin.storage
    .from(BUCKET)
    .createSignedUrls(rows.map(r => r.url), SIGNED_URL_TTL);

  return rows.map((r, i) => ({
    id: r.id,
    kind: r.kind,
    signedUrl: data?.[i]?.signedUrl ?? null,
  }));
}
