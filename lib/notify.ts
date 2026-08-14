import { createAdminClient } from '@/lib/supabase/admin';

// Lead notification. A homeowner submits photos and, until now, nothing told the
// Builder — they had to think to open /leads. That makes the pilot's "photo →
// quote in under 4 hours" a matter of luck rather than design.
//
// Two rules shape this file:
//
//  1. IT NEVER THROWS. Notification runs after the lead is already saved and the
//     homeowner already has their confirmation. An email provider outage must
//     cost a notification, never a lead. Every failure path logs and returns.
//  2. It reads the Builder's address from profiles, so there is nothing new to
//     configure per Builder — the login they already have is where it goes.
//
// Uses Resend's REST API directly rather than the SDK: one POST, no dependency.

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

/** Sender must be on a domain verified in Resend, or the send 403s. */
export const NOTIFY_FROM = process.env.RESEND_FROM || 'Sturdy <noreply@getsturdy.app>';

export type LeadEmailInput = {
  category: string | null;
  note: string | null;
  clientName: string | null;
  clientContact: string | null;
  photoCount: number;
  leadUrl: string;
};

/**
 * Build the notification. Pure and exported so the wording is testable without
 * sending anything — the copy is the product here, not an implementation detail.
 */
export function buildLeadEmail(input: LeadEmailInput): { subject: string; text: string; html: string } {
  const job = input.category?.trim() || 'New job request';
  const who = input.clientName?.trim() || input.clientContact?.trim() || 'A homeowner';
  const photos = `${input.photoCount} photo${input.photoCount === 1 ? '' : 's'}`;

  const subject = `New lead: ${job} — ${who}`;

  const lines = [
    `${who} sent you ${photos}.`,
    '',
    `Job: ${job}`,
    input.clientContact ? `Contact: ${input.clientContact}` : '',
    input.note?.trim() ? `\nWhat they said:\n${input.note.trim()}` : '',
    '',
    `Open the lead: ${input.leadUrl}`,
  ].filter(line => line !== '');

  const text = lines.join('\n');

  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.6;color:#1A2030">
  <p style="margin:0 0 14px"><strong>${escapeHtml(who)}</strong> sent you ${photos}.</p>
  <p style="margin:0 0 6px"><strong>Job:</strong> ${escapeHtml(job)}</p>
  ${input.clientContact ? `<p style="margin:0 0 6px"><strong>Contact:</strong> ${escapeHtml(input.clientContact)}</p>` : ''}
  ${input.note?.trim() ? `<p style="margin:14px 0 6px"><strong>What they said:</strong></p><p style="margin:0 0 14px;white-space:pre-wrap">${escapeHtml(input.note.trim())}</p>` : ''}
  <p style="margin:20px 0 0"><a href="${escapeHtml(input.leadUrl)}" style="background:#C05621;color:#fff;text-decoration:none;padding:11px 18px;border-radius:8px;display:inline-block">Open the lead</a></p>
</div>`;

  return { subject, text, html };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Absolute base URL for links in email. Relative URLs are useless in an inbox. */
export function appBaseUrl(): string | null {
  const explicit = process.env.NEXT_PUBLIC_APP_URL;
  if (explicit) return explicit.replace(/\/$/, '');
  // Vercel supplies the deployment host but no scheme.
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  return null;
}

/**
 * Email the Builder that a lead arrived. Fire-and-forget: resolves regardless of
 * outcome, logging anything that went wrong. Callers must not depend on it.
 */
export async function notifyBuilderOfLead(leadId: string, builderId: string): Promise<void> {
  try {
    if (!process.env.RESEND_API_KEY) return; // notifications simply off

    const base = appBaseUrl();
    if (!base) {
      console.error('Lead notification skipped: no NEXT_PUBLIC_APP_URL to build a link from.');
      return;
    }

    const supabase = createAdminClient();

    // Owners first — a member shouldn't be the only one told about new work.
    const { data: profiles } = await supabase
      .from('profiles')
      .select('email, role')
      .eq('builder_id', builderId);

    const recipients = (profiles ?? [])
      .filter(p => typeof p.email === 'string' && p.email.includes('@'))
      .sort((a, b) => (a.role === 'owner' ? -1 : 0) - (b.role === 'owner' ? -1 : 0))
      .map(p => p.email as string);
    if (recipients.length === 0) {
      console.error(`Lead notification skipped: no email on file for builder ${builderId}.`);
      return;
    }

    const { data: lead } = await supabase
      .from('leads')
      .select('category, note, clients(name, email, phone), lead_photos(id)')
      .eq('id', leadId)
      .eq('builder_id', builderId)
      .maybeSingle();
    if (!lead) return;

    const client = lead.clients as { name?: string; email?: string; phone?: string } | null;
    const { subject, text, html } = buildLeadEmail({
      category: (lead.category as string) ?? null,
      note: (lead.note as string) ?? null,
      clientName: client?.name ?? null,
      clientContact: client?.email ?? client?.phone ?? null,
      photoCount: Array.isArray(lead.lead_photos) ? lead.lead_photos.length : 0,
      leadUrl: `${base}/leads/${leadId}`,
    });

    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: NOTIFY_FROM, to: recipients, subject, text, html }),
    });

    if (!response.ok) {
      console.error(`Lead notification failed (${response.status}): ${await response.text()}`);
    }
  } catch (error) {
    // Swallow deliberately — see rule 1 at the top of this file.
    console.error('Lead notification failed:', error);
  }
}
