/**
 * Delivery port for the follow-up ladder.
 *
 * CHANNEL POLICY — SMS FIRST. This reverses build-conventions ("email first for
 * follow-ups"), on the Builder's call: for home services the message is a
 * doorstep reminder, not correspondence, and homeowners read texts. A T-24h
 * reminder that lands in a Gmail promotions tab has failed at its only job.
 *
 * ONE GUARD MAKES THAT SAFE: the preference is CAPABILITY-AWARE. Preferring a
 * channel with no provider configured would send every message to the logging
 * adapter and quietly deliver nothing — the failure mode where the dashboard
 * says "sent" and the homeowner's phone stays dark. resolveChannel() only
 * prefers SMS when SMS can actually be sent, and falls back to email otherwise.
 * That also keeps the spec's real constraint intact: nothing REQUIRES SMS.
 *
 * TRADEOFF TAKEN: per-message cost goes up (Twilio ~$0.008/segment vs email at
 * effectively zero). At the pilot's volume that is single-digit dollars a month,
 * and it is capped by the 2-segment budget in ladder.ts. Revisit when Builder
 * count, not job count, is what's growing.
 * TRADEOFF REJECTED: a per-Builder channel setting. It's a knob nobody would
 * turn, and it doubles the paths every rung has to be tested against.
 */

import type { RenderedMessage } from './ladder';

export type Channel = 'email' | 'sms';

export interface Recipient {
  email?: string | null;
  phone?: string | null;
  /**
   * What the homeowner asked for at intake (clients.preferred_channel). Null for
   * clients who never chose, or who gave only one contact detail — omission is
   * its own answer.
   */
  preferredChannel?: Channel | null;
}

/** Which channels this deployment can actually deliver on. */
export interface ChannelCapabilities {
  email: boolean;
  sms: boolean;
}

export interface SendRequest {
  channel: Channel;
  to: string;
  from: string;
  message: RenderedMessage;
}

export type SendResult = { ok: true; providerId?: string } | { ok: false; error: string };

export interface ChannelAdapter {
  readonly name: string;
  send(req: SendRequest): Promise<SendResult>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Addressing
// ─────────────────────────────────────────────────────────────────────────────

export function hasUsableEmail(to: Recipient): boolean {
  return typeof to.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.email.trim());
}

/**
 * US/Canada normalisation to E.164, which is the only format Twilio accepts.
 * Anything already in +country form is passed through; anything else that isn't
 * a recognisable NANP number returns null rather than being guessed at — a
 * wrong number is a message to a stranger.
 */
export function toE164(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (/^\+[1-9]\d{7,14}$/.test(trimmed)) return trimmed;

  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

export function hasUsablePhone(to: Recipient): boolean {
  return toE164(to.phone) !== null;
}

export function capabilitiesFromEnv(): ChannelCapabilities {
  return {
    email: Boolean(process.env.RESEND_API_KEY),
    sms: Boolean(
      process.env.TWILIO_ACCOUNT_SID &&
        process.env.TWILIO_AUTH_TOKEN &&
        (process.env.TWILIO_MESSAGING_SERVICE_SID || process.env.FOLLOWUP_SMS_FROM),
    ),
  };
}

/**
 * Routing, in priority order:
 *
 *   1. What the homeowner ASKED FOR, when that channel is usable and can deliver.
 *      Their stated choice outranks our defaults — that is the whole point of
 *      asking, and a contractor who texts someone who asked for email has
 *      already made the wrong first impression.
 *   2. SMS, when a usable number exists and Twilio is configured.
 *   3. Email, when a usable address exists and Resend is configured.
 *   4. Whatever contact detail exists at all, deliverable or not, so the attempt
 *      is RECORDED rather than silently dropped on an unconfigured deployment.
 *
 * The capability checks in 1–3 are what stop a preference from becoming a black
 * hole: preferring a channel with no provider behind it would route every
 * message to the logging adapter, so the dashboard reads "sent" while the
 * homeowner hears nothing. A preference we cannot honour falls through to one we
 * can, which is a smaller broken promise than silence.
 *
 * Returns null only when there is no way to reach this client at all; the caller
 * records skip_reason 'no_contact'.
 */
export function resolveChannel(
  to: Recipient,
  caps: ChannelCapabilities = { email: false, sms: false },
): Channel | null {
  const phone = hasUsablePhone(to);
  const email = hasUsableEmail(to);

  if (to.preferredChannel === 'sms' && phone && caps.sms) return 'sms';
  if (to.preferredChannel === 'email' && email && caps.email) return 'email';

  if (phone && caps.sms) return 'sms';
  if (email && caps.email) return 'email';

  // Nothing deliverable — still honour the preference for the recorded attempt.
  if (to.preferredChannel === 'sms' && phone) return 'sms';
  if (to.preferredChannel === 'email' && email) return 'email';
  if (phone) return 'sms';
  if (email) return 'email';
  return null;
}

export function recipientAddress(to: Recipient, channel: Channel): string | null {
  if (channel === 'sms') return toE164(to.phone);
  const email = to.email?.trim();
  return email && hasUsableEmail(to) ? email : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Adapters
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Default adapter: records what WOULD have been sent. Used whenever no provider
 * is configured, which is what lets the dispatcher run end-to-end on a fresh
 * clone with no credentials. Reports ok:true — a missing provider is a
 * deployment state, not a per-message failure, and marking rows failed would
 * churn retries against a wall.
 */
export const logAdapter: ChannelAdapter = {
  name: 'log',
  async send(req) {
    console.info(
      `[followups] (not sent — no ${req.channel} provider configured) ` +
        `${req.channel} to ${req.to}: ${req.message.subject}`,
    );
    return { ok: true };
  },
};

/**
 * Resend email adapter. Request shape follows Resend's documented POST /emails.
 * Covered by tests against a mocked fetch (shape, auth header, error mapping) —
 * but never yet exercised against a live key or a verified sending domain.
 */
export const resendEmailAdapter: ChannelAdapter = {
  name: 'resend',
  async send(req) {
    const key = process.env.RESEND_API_KEY;
    if (!key) return { ok: false, error: 'RESEND_API_KEY is not set' };

    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: req.from,
          to: [req.to],
          subject: req.message.subject,
          text: req.message.body,
        }),
      });

      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        return { ok: false, error: `resend ${res.status}: ${detail.slice(0, 200)}` };
      }

      const json = (await res.json().catch(() => null)) as { id?: string } | null;
      return { ok: true, providerId: json?.id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'resend request failed' };
    }
  },
};

/**
 * Twilio SMS adapter. Form-encoded POST to the Messages resource with Basic auth
 * — Twilio's REST API is not JSON on the way in.
 *
 * Prefers a Messaging Service SID over a bare From number when both are set: a
 * messaging service is what carries the A2P 10DLC registration, and unregistered
 * application-to-person traffic to US numbers gets filtered by the carriers
 * rather than rejected by Twilio, which looks like "sent" on our side and
 * silence on the homeowner's.
 *
 * Covered by mocked-fetch tests; never yet exercised against live credentials.
 */
export const twilioSmsAdapter: ChannelAdapter = {
  name: 'twilio',
  async send(req) {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;
    if (!sid || !token) return { ok: false, error: 'Twilio credentials are not set' };
    if (!messagingServiceSid && !req.from) {
      return { ok: false, error: 'No TWILIO_MESSAGING_SERVICE_SID or FOLLOWUP_SMS_FROM' };
    }

    const form = new URLSearchParams({ To: req.to, Body: req.message.smsBody });
    if (messagingServiceSid) form.set('MessagingServiceSid', messagingServiceSid);
    else form.set('From', req.from);

    try {
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });

      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        return { ok: false, error: `twilio ${res.status}: ${detail.slice(0, 200)}` };
      }

      const json = (await res.json().catch(() => null)) as { sid?: string } | null;
      return { ok: true, providerId: json?.sid };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'twilio request failed' };
    }
  },
};

export function adapterFor(channel: Channel): ChannelAdapter {
  const caps = capabilitiesFromEnv();
  if (channel === 'sms' && caps.sms) return twilioSmsAdapter;
  if (channel === 'email' && caps.email) return resendEmailAdapter;
  return logAdapter;
}

/** The From identity for a channel. Ignored for SMS when a Messaging Service is set. */
export function senderFor(channel: Channel): string {
  if (channel === 'email') return process.env.FOLLOWUP_EMAIL_FROM ?? 'no-reply@sturdy.app';
  return process.env.FOLLOWUP_SMS_FROM ?? '';
}
