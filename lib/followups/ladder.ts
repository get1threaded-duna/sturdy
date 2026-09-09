/**
 * Stage 9 — the follow-up ladder.
 *
 * Everything in this file is PURE: no Supabase, no network, no Date.now(). The
 * dispatcher (app/api/followups/dispatch) supplies the clock and the rows, this
 * decides what to send, when it may be sent, and what it says. That split is
 * what makes the ladder testable without a database.
 *
 * The rungs, and why each exists:
 *   confirm_24h  T-24h   Stage 6's reminder — and the bundle ask. A homeowner
 *                        asked "anything else while I'm there?" in writing, the
 *                        day before, is how a one-service visit becomes a
 *                        multi-service visit. This is the revenue rung.
 *   enroute      manual  Builder taps "On my way". Never auto-scheduled — only
 *                        the Builder knows when they actually left.
 *   thanks       T+2h    Same-day close-out. Deliberately NOT bundled with the
 *                        review ask: asking for a review in the same breath as
 *                        "thanks" reads transactional, and the client hasn't
 *                        lived with the work yet.
 *   review       T+24h   Gated. See gateReview() — spec §9's guardrail.
 *   checkin      T+7d    "Everything holding up?"
 *   maintenance  T+90d   The repeat-work rung.
 */

import type { PlanId } from '@/lib/plans';

export type FollowupKind =
  | 'confirm_24h'
  | 'enroute'
  | 'thanks'
  | 'review'
  | 'checkin'
  | 'maintenance';

export const FOLLOWUP_KINDS: readonly FollowupKind[] = [
  'confirm_24h',
  'enroute',
  'thanks',
  'review',
  'checkin',
  'maintenance',
] as const;

/**
 * Spec §5: the follow-up ladder is a Business-tier feature. Pro and Free get
 * the portal and acceptance; they do not get automated messaging.
 */
export const LADDER_MIN_PLAN: PlanId = 'business';

export function planAllowsLadder(plan: PlanId): boolean {
  return plan === 'business';
}

// ─────────────────────────────────────────────────────────────────────────────
// Builder settings — spec §3: "Builder can edit/disable any rung."
// ─────────────────────────────────────────────────────────────────────────────

export interface RungSetting {
  enabled?: boolean;
}

/** Shape of builders.followup_settings. Unknown keys are ignored, not an error. */
export type FollowupSettings = Partial<Record<FollowupKind, RungSetting>>;

/** Rungs are on unless the Builder turned one off. Opt-out, not opt-in. */
export function isRungEnabled(settings: FollowupSettings | null | undefined, kind: FollowupKind): boolean {
  return settings?.[kind]?.enabled !== false;
}

export function parseFollowupSettings(raw: unknown): FollowupSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: FollowupSettings = {};
  for (const kind of FOLLOWUP_KINDS) {
    const entry = (raw as Record<string, unknown>)[kind];
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const enabled = (entry as Record<string, unknown>).enabled;
      if (typeof enabled === 'boolean') out[kind] = { enabled };
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// The review gate — spec §9 guardrail. NOT optional.
// ─────────────────────────────────────────────────────────────────────────────

export type ReviewRoute = 'public_review' | 'make_it_right';

/**
 * An unhappy client must never be handed a public review link. A rating of 3 or
 * below routes to the private make-it-right flow instead.
 *
 * No rating recorded yet is treated as UNKNOWN, and unknown sends the public
 * ask: withholding it from every client who simply hasn't been rated would
 * silence the rung entirely, since internal_rating is captured on the Builder's
 * close-out form and many jobs close without one.
 */
export function gateReview(internalRating: number | null | undefined): ReviewRoute {
  if (typeof internalRating === 'number' && internalRating <= 3) return 'make_it_right';
  return 'public_review';
}

// ─────────────────────────────────────────────────────────────────────────────
// Quiet hours
// ─────────────────────────────────────────────────────────────────────────────

export const QUIET_HOURS_START = 20; // 8pm — no sends at or after
export const QUIET_HOURS_END = 8; //    8am — no sends before

/**
 * TODO(schema): this belongs on builders as a `timezone` column once the
 * scheduling UI (Phase 2) collects working hours. Until then every Builder is
 * assumed to be in the pilot's market.
 */
export const DEFAULT_TIMEZONE = 'America/New_York';

/** Local wall-clock hour for an instant, in the given IANA zone. */
export function localHour(at: Date, timeZone: string = DEFAULT_TIMEZONE): number {
  const hour = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    hour12: false,
  }).format(at);
  // hourCycle h23 renders midnight as "24" in some ICU versions.
  return Number(hour) % 24;
}

export function isQuietHour(at: Date, timeZone: string = DEFAULT_TIMEZONE): boolean {
  const hour = localHour(at, timeZone);
  return hour >= QUIET_HOURS_START || hour < QUIET_HOURS_END;
}

/**
 * Push a send out of quiet hours to the next 8am local. A reminder that arrives
 * at 3am is worse than one that arrives late — it wakes the client and it makes
 * the Builder look like a robot.
 *
 * `enroute` is exempt: if the Builder is genuinely driving over at 7am, the
 * client needs to know now.
 */
export function nextSendableTime(
  at: Date,
  kind: FollowupKind,
  timeZone: string = DEFAULT_TIMEZONE,
): Date {
  if (kind === 'enroute') return at;
  if (!isQuietHour(at, timeZone)) return at;

  const out = new Date(at);
  // Step forward an hour at a time rather than doing zone arithmetic by hand;
  // at most 12 iterations, and it stays correct across DST transitions.
  for (let i = 0; i < 24; i++) {
    out.setTime(out.getTime() + 60 * 60 * 1000);
    if (!isQuietHour(out, timeZone)) {
      // Land on the top of the hour, not 3:47am + n. Guarded: in a zone with a
      // half-hour offset, truncating minutes can walk back across 8am, so keep
      // the unrounded time whenever rounding would re-enter quiet hours.
      const rounded = new Date(out);
      rounded.setMinutes(0, 0, 0);
      return isQuietHour(rounded, timeZone) ? out : rounded;
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Message rendering
// ─────────────────────────────────────────────────────────────────────────────

export interface MessageContext {
  clientName?: string | null;
  builderName: string;
  /** What the job is, in the homeowner's words. e.g. "the TV mount". */
  jobSummary?: string | null;
  scheduledAt?: Date | null;
  /** Minutes out, for the enroute rung. */
  etaMinutes?: number | null;
  reviewUrl?: string | null;
  makeItRightUrl?: string | null;
  timeZone?: string;
  /** Decided by gateReview(); only consulted for kind === 'review'. */
  reviewRoute?: ReviewRoute;
}

export interface RenderedMessage {
  /** Used by the email channel; SMS ignores it. */
  subject: string;
  body: string;
  /**
   * Compact, GSM-7-safe variant for SMS. Separate from `body` for two reasons
   * that both cost real money:
   *
   *  1. LENGTH. An SMS is billed per 160-character segment. Email copy that
   *     breathes across three short paragraphs silently becomes a 3-segment
   *     message, tripling the per-send cost across every Builder.
   *  2. ENCODING. One character outside GSM-7 - an em dash, a curly
   *     apostrophe, the kind of punctuation good prose is full of - forces the
   *     whole message to UCS-2, which drops the segment size from 160 to 70.
   *     A 150-character message with one em dash in it costs THREE segments
   *     instead of one.
   *
   * So smsBody is deliberately plainer than body, and toGsmSafe() scrubs
   * anything the Builder's own business name drags in.
   */
  smsBody: string;
}

/** Segment size for a message that stays inside the GSM-7 alphabet. */
export const SMS_GSM7_SEGMENT = 160;
/** Segment size once any character forces UCS-2. */
export const SMS_UCS2_SEGMENT = 70;
/** Budget: two segments. Past this, trim the copy rather than pay for a third. */
export const SMS_SEGMENT_BUDGET = 2;

const SMART_PUNCTUATION: Array<[RegExp, string]> = [
  [/[\u2018\u2019\u201B]/g, "'"],
  [/[\u201C\u201D]/g, '"'],
  [/[\u2013\u2014]/g, '-'],
  [/\u2026/g, '...'],
  [/\u00A0/g, ' '],
];

/**
 * Fold smart punctuation down to its ASCII equivalent so a message doesn't fall
 * out of GSM-7 over a typographic nicety no one will see on a phone.
 */
export function toGsmSafe(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SMART_PUNCTUATION) out = out.replace(pattern, replacement);
  return out;
}

/** True when every character survives the GSM-7 alphabet (approximated as printable ASCII). */
export function isGsm7(text: string): boolean {
  return /^[\x0A\x0D\x20-\x7E]*$/.test(text);
}

/** How many billable segments a message costs. */
export function smsSegments(text: string): number {
  const size = isGsm7(text) ? SMS_GSM7_SEGMENT : SMS_UCS2_SEGMENT;
  return Math.max(1, Math.ceil(text.length / size));
}

function firstName(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return 'there';
  return trimmed.split(/\s+/)[0];
}

function arrivalWindow(at: Date | null | undefined, timeZone: string): string {
  if (!at) return 'your appointment';
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    hour: 'numeric',
    minute: '2-digit',
  }).format(at);
}

/**
 * Client-facing copy. Per build-conventions: plain, warm, zero jargon, and it
 * never mentions AI or Sturdy — as far as the homeowner is concerned this is
 * their contractor texting them.
 */
export function renderMessage(kind: FollowupKind, ctx: MessageContext): RenderedMessage {
  const tz = ctx.timeZone ?? DEFAULT_TIMEZONE;
  const name = firstName(ctx.clientName);
  const work = (ctx.jobSummary ?? '').trim() || 'the work';
  const biz = ctx.builderName;
  const when = arrivalWindow(ctx.scheduledAt ?? null, tz);

  const build = (subject: string, body: string, smsBody: string): RenderedMessage => ({
    subject,
    body,
    smsBody: toGsmSafe(smsBody).trim(),
  });

  switch (kind) {
    case 'confirm_24h':
      return build(
        `Tomorrow — ${biz}`,
        `Hi ${name} — ${biz} here. Still good for ${when} for ${work}?\n\n` +
          `Anything else you want me to look at while I'm there? I'll have the whole truck with me.`,
        // The bundle ask survives the trim: it is the reason this rung exists.
        `Hi ${name} - ${biz}. Still good for ${when} for ${work}? ` +
          `Anything else you want me to look at while I'm there?`,
      );

    case 'enroute': {
      const eta = ctx.etaMinutes ? `, about ${ctx.etaMinutes} minutes out` : '';
      return build(`On my way — ${biz}`, `On my way${eta}. — ${biz}`, `On my way${eta}. - ${biz}`);
    }

    case 'thanks':
      return build(
        `Thanks for having us out — ${biz}`,
        `All set — thanks for having me out today, ${name}. ` +
          `If anything shifts or you don't like how it sits, just reply here and I'll come back out.`,
        `All set - thanks for having me out today, ${name}. ` +
          `If anything's off, just reply here and I'll come back out.`,
      );

    case 'review': {
      if (ctx.reviewRoute === 'make_it_right') {
        const link = ctx.makeItRightUrl ? `\n\n${ctx.makeItRightUrl}` : '';
        const smsLink = ctx.makeItRightUrl ? ` ${ctx.makeItRightUrl}` : '';
        return build(
          `Let's make it right — ${biz}`,
          `Hi ${name} — I saw ${work} didn't land the way it should have. ` +
            `Tell me what's off and I'll come back and fix it, no charge.${link}`,
          `Hi ${name} - I saw ${work} didn't land right. ` +
            `Tell me what's off and I'll come back and fix it, no charge.${smsLink}`,
        );
      }
      const link = ctx.reviewUrl ? `\n\n${ctx.reviewUrl}` : '';
      const smsLink = ctx.reviewUrl ? ` ${ctx.reviewUrl}` : '';
      return build(
        `Quick favor? — ${biz}`,
        `Hi ${name} — hope ${work} is working the way you wanted. ` +
          `If you've got 30 seconds, a review is the single biggest thing that helps a small shop like mine.${link}` +
          `\n\nAnd if anything's off, tell me first and I'll fix it before you write anything.`,
        // Both halves matter: the ask, and the private door for an unhappy client.
        `Hi ${name} - hope ${work} is working out. If you've got 30 seconds, ` +
          `a review really helps a small shop.${smsLink} If anything's off, tell me first and I'll fix it.`,
      );
    }

    case 'checkin':
      return build(
        `Everything holding up? — ${biz}`,
        `Hi ${name} — checking in a week on. Is ${work} holding up alright?`,
        `Hi ${name} - checking in a week on. Is ${work} holding up alright? - ${biz}`,
      );

    case 'maintenance':
      return build(
        `Time for a look? — ${biz}`,
        `Hi ${name} — it's been about three months since I was out for ${work}. ` +
          `Anything on the list I can knock out on one trip?`,
        `Hi ${name} - it's been about 3 months since I was out for ${work}. ` +
          `Anything on the list I can knock out on one trip? - ${biz}`,
      );
  }
}
