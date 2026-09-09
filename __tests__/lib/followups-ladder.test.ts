import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TIMEZONE,
  FOLLOWUP_KINDS,
  gateReview,
  isQuietHour,
  isRungEnabled,
  localHour,
  nextSendableTime,
  parseFollowupSettings,
  planAllowsLadder,
  renderMessage,
} from '@/lib/followups/ladder';
import {
  capabilitiesFromEnv,
  recipientAddress,
  resendEmailAdapter,
  resolveChannel,
  toE164,
  twilioSmsAdapter,
} from '@/lib/followups/deliver';
import { isGsm7, smsSegments, SMS_SEGMENT_BUDGET, toGsmSafe } from '@/lib/followups/ladder';

// Instants written as UTC and asserted in America/New_York (EDT in July, UTC-4).
const at = (iso: string) => new Date(iso);

describe('planAllowsLadder', () => {
  it('is a Business-tier feature (spec §5)', () => {
    expect(planAllowsLadder('business')).toBe(true);
    expect(planAllowsLadder('pro')).toBe(false);
    expect(planAllowsLadder('free')).toBe(false);
  });
});

describe('gateReview — spec §9 guardrail', () => {
  it('routes an unhappy client to make-it-right, never to a public review', () => {
    expect(gateReview(1)).toBe('make_it_right');
    expect(gateReview(3)).toBe('make_it_right');
  });

  it('sends the public ask for a happy client', () => {
    expect(gateReview(4)).toBe('public_review');
    expect(gateReview(5)).toBe('public_review');
  });

  it('treats an unrated job as sendable — most jobs close without a rating', () => {
    expect(gateReview(null)).toBe('public_review');
    expect(gateReview(undefined)).toBe('public_review');
  });
});

describe('rung settings', () => {
  it('defaults every rung to on (opt-out, not opt-in)', () => {
    for (const kind of FOLLOWUP_KINDS) {
      expect(isRungEnabled({}, kind)).toBe(true);
      expect(isRungEnabled(null, kind)).toBe(true);
    }
  });

  it('honours a rung the Builder switched off', () => {
    expect(isRungEnabled({ maintenance: { enabled: false } }, 'maintenance')).toBe(false);
    expect(isRungEnabled({ maintenance: { enabled: false } }, 'review')).toBe(true);
  });

  it('ignores junk in the jsonb column rather than throwing', () => {
    expect(parseFollowupSettings(null)).toEqual({});
    expect(parseFollowupSettings('nope')).toEqual({});
    expect(parseFollowupSettings([1, 2])).toEqual({});
    expect(parseFollowupSettings({ review: { enabled: 'no' } })).toEqual({});
    expect(parseFollowupSettings({ notARung: { enabled: false } })).toEqual({});
    expect(parseFollowupSettings({ review: { enabled: false } })).toEqual({ review: { enabled: false } });
  });
});

describe('quiet hours', () => {
  it('reads the local hour in the builder market, not UTC', () => {
    // 02:00 UTC = 22:00 previous day in New York.
    expect(localHour(at('2026-07-15T02:00:00Z'), DEFAULT_TIMEZONE)).toBe(22);
  });

  it('treats 8pm–8am local as quiet', () => {
    expect(isQuietHour(at('2026-07-15T02:00:00Z'))).toBe(true); // 10pm ET
    expect(isQuietHour(at('2026-07-15T07:00:00Z'))).toBe(true); // 3am ET
    expect(isQuietHour(at('2026-07-15T11:30:00Z'))).toBe(true); // 7:30am ET
    expect(isQuietHour(at('2026-07-15T13:00:00Z'))).toBe(false); // 9am ET
    expect(isQuietHour(at('2026-07-15T23:00:00Z'))).toBe(false); // 7pm ET
  });

  it('pushes a quiet-hours send to the next 8am local', () => {
    const out = nextSendableTime(at('2026-07-15T07:47:00Z'), 'review'); // 3:47am ET
    expect(localHour(out)).toBe(8);
    expect(out.getTime()).toBeGreaterThan(at('2026-07-15T07:47:00Z').getTime());
    expect(isQuietHour(out)).toBe(false);
  });

  it('leaves a daytime send exactly where it is', () => {
    const noonET = at('2026-07-15T16:00:00Z');
    expect(nextSendableTime(noonET, 'review').getTime()).toBe(noonET.getTime());
  });

  it('exempts enroute — the client needs to know the truck is coming now', () => {
    const preDawn = at('2026-07-15T10:30:00Z'); // 6:30am ET
    expect(isQuietHour(preDawn)).toBe(true);
    expect(nextSendableTime(preDawn, 'enroute').getTime()).toBe(preDawn.getTime());
  });
});

describe('toE164', () => {
  it('normalises the shapes a homeowner actually types', () => {
    expect(toE164('(540) 555-0142')).toBe('+15405550142');
    expect(toE164('540-555-0142')).toBe('+15405550142');
    expect(toE164('15405550142')).toBe('+15405550142');
    expect(toE164('+15405550142')).toBe('+15405550142');
  });

  it('returns null rather than guessing at a number it cannot parse', () => {
    // A wrong number is a message to a stranger — never guess.
    expect(toE164('555-0142')).toBeNull();
    expect(toE164('12345')).toBeNull();
    expect(toE164('')).toBeNull();
    expect(toE164(null)).toBeNull();
  });
});

describe('resolveChannel — SMS first, but only when SMS can actually send', () => {
  const both = { email: 'sarah@example.com', phone: '(540) 555-0142' };

  it('prefers SMS when Twilio is configured', () => {
    expect(resolveChannel(both, { email: true, sms: true })).toBe('sms');
  });

  it('falls back to email when SMS is NOT configured — never silently no-ops', () => {
    // The failure this guards: preferring a channel with no provider would route
    // every message to the logging adapter, so the dashboard reads "sent" and
    // the homeowner's phone stays dark.
    expect(resolveChannel(both, { email: true, sms: false })).toBe('email');
  });

  it('uses SMS when that is the only contact detail, configured or not', () => {
    expect(resolveChannel({ phone: '5405550142' }, { email: true, sms: false })).toBe('sms');
  });

  it('uses email when that is the only contact detail', () => {
    expect(resolveChannel({ email: 'sarah@example.com' }, { email: false, sms: true })).toBe('email');
  });

  it('returns null when there is no way to reach them', () => {
    expect(resolveChannel({}, { email: true, sms: true })).toBeNull();
    expect(resolveChannel({ email: 'not-an-email', phone: '555' }, { email: true, sms: true })).toBeNull();
  });

  it('hands the address back in the format the provider needs', () => {
    expect(recipientAddress({ phone: '(540) 555-0142' }, 'sms')).toBe('+15405550142');
    expect(recipientAddress({ email: ' sarah@example.com ' }, 'email')).toBe('sarah@example.com');
  });
});

describe('resolveChannel — the homeowner\'s stated preference', () => {
  const both = { email: 'sarah@example.com', phone: '(540) 555-0142' };
  const allConfigured = { email: true, sms: true };

  it('honours "email me" even though SMS is the default', () => {
    expect(resolveChannel({ ...both, preferredChannel: 'email' }, allConfigured)).toBe('email');
  });

  it('honours "text me"', () => {
    expect(resolveChannel({ ...both, preferredChannel: 'sms' }, allConfigured)).toBe('sms');
  });

  it('falls back rather than going silent when the asked-for channel cannot deliver', () => {
    // A broken promise beats no message at all.
    expect(resolveChannel({ ...both, preferredChannel: 'email' }, { email: false, sms: true })).toBe('sms');
    expect(resolveChannel({ ...both, preferredChannel: 'sms' }, { email: true, sms: false })).toBe('email');
  });

  it('ignores a preference for a channel they gave no contact detail for', () => {
    expect(resolveChannel({ phone: '5405550142', preferredChannel: 'email' }, allConfigured)).toBe('sms');
    expect(resolveChannel({ email: 'a@b.com', preferredChannel: 'sms' }, allConfigured)).toBe('email');
  });

  it('still records an attempt on a deployment with no providers at all', () => {
    expect(resolveChannel({ ...both, preferredChannel: 'email' }, { email: false, sms: false })).toBe('email');
  });

  it('falls back to SMS-first when they never chose', () => {
    expect(resolveChannel({ ...both, preferredChannel: null }, allConfigured)).toBe('sms');
    expect(resolveChannel(both, allConfigured)).toBe('sms');
  });
});

describe('renderMessage', () => {
  const base = { builderName: 'No Worries Home Improvements', clientName: 'Sarah Chen' };

  it('carries the bundle ask in the T-24h reminder — the revenue rung', () => {
    const msg = renderMessage('confirm_24h', {
      ...base,
      jobSummary: 'the TV mount',
      scheduledAt: at('2026-07-16T13:00:00Z'), // 9am ET Thursday
    });
    expect(msg.body.toLowerCase()).toContain('anything else you want me to look at while i');
    expect(msg.body).toContain('Thursday');
    expect(msg.body).toContain('the TV mount');
  });

  it('uses a first name, and degrades to "there" when there is no name', () => {
    expect(renderMessage('checkin', base).body).toContain('Hi Sarah');
    expect(renderMessage('checkin', { ...base, clientName: null }).body).toContain('Hi there');
  });

  it('sends the review link only on the public route', () => {
    const msg = renderMessage('review', {
      ...base,
      reviewRoute: 'public_review',
      reviewUrl: 'https://g.page/r/example',
    });
    expect(msg.body).toContain('https://g.page/r/example');
  });

  it('never puts a review link in front of an unhappy client', () => {
    const msg = renderMessage('review', {
      ...base,
      reviewRoute: 'make_it_right',
      reviewUrl: 'https://g.page/r/example',
      makeItRightUrl: 'https://sturdy.app/fix/123',
    });
    expect(msg.body).not.toContain('g.page');
    expect(msg.body).toContain('no charge');
    expect(msg.body).toContain('https://sturdy.app/fix/123');
  });

  it('keeps the enroute message short and includes the ETA when given', () => {
    expect(renderMessage('enroute', { ...base, etaMinutes: 20 }).body).toContain('20 minutes out');
    expect(renderMessage('enroute', base).body).not.toContain('minutes out');
  });

  it('never leaks product or AI jargon into client-facing copy', () => {
    for (const kind of FOLLOWUP_KINDS) {
      const msg = renderMessage(kind, { ...base, jobSummary: 'the drywall patch' });
      const text = `${msg.subject} ${msg.body}`.toLowerCase();
      for (const banned of ['sturdy', ' ai ', 'estimate id', 'lead']) {
        expect(text).not.toContain(banned);
      }
      expect(msg.body.length).toBeGreaterThan(0);
    }
  });
});

describe('SMS body — the two things that cost money', () => {
  const base = { builderName: 'No Worries Home Improvements', clientName: 'Sarah Chen' };

  it('stays inside the GSM-7 alphabet, so one em dash cannot triple the bill', () => {
    // A single non-GSM-7 character drops the segment from 160 chars to 70.
    for (const kind of FOLLOWUP_KINDS) {
      const msg = renderMessage(kind, {
        ...base,
        jobSummary: 'the TV mount',
        scheduledAt: new Date('2026-07-16T13:00:00Z'),
        etaMinutes: 20,
        reviewRoute: 'public_review',
        reviewUrl: 'https://g.page/r/example',
      });
      expect(isGsm7(msg.smsBody), `${kind} left GSM-7: ${msg.smsBody}`).toBe(true);
    }
  });

  it('scrubs smart punctuation dragged in by the Builder’s own business name', () => {
    const msg = renderMessage('checkin', {
      builderName: 'O’Brien — Fine Carpentry',
      clientName: 'Sarah',
      jobSummary: 'the trim',
    });
    expect(isGsm7(msg.smsBody)).toBe(true);
    expect(msg.smsBody).toContain("O'Brien - Fine Carpentry");
  });

  it('fits the two-segment budget on realistic inputs', () => {
    for (const kind of FOLLOWUP_KINDS) {
      const msg = renderMessage(kind, {
        ...base,
        jobSummary: 'the TV mount',
        scheduledAt: new Date('2026-07-16T13:00:00Z'),
        reviewRoute: 'public_review',
        reviewUrl: 'https://g.page/r/example',
      });
      expect(smsSegments(msg.smsBody), `${kind}: ${msg.smsBody.length} chars`)
        .toBeLessThanOrEqual(SMS_SEGMENT_BUDGET);
    }
  });

  it('keeps the bundle ask and the private-door line through the trim', () => {
    const confirm = renderMessage('confirm_24h', { ...base, jobSummary: 'the TV mount' });
    expect(confirm.smsBody.toLowerCase()).toContain('anything else you want me to look at');

    const review = renderMessage('review', { ...base, reviewRoute: 'public_review', reviewUrl: 'https://g.page/x' });
    expect(review.smsBody.toLowerCase()).toContain("tell me first");
  });

  it('counts segments by encoding, not by length alone', () => {
    expect(smsSegments('a'.repeat(160))).toBe(1);
    expect(smsSegments('a'.repeat(161))).toBe(2);
    expect(smsSegments(`${'a'.repeat(100)}—`)).toBe(2); // one em dash → UCS-2, 70/segment
    expect(toGsmSafe('a—b')).toBe('a-b');
  });
});

describe('provider adapters (mocked fetch — never run against live credentials)', () => {
  const env = { ...process.env };
  const message = { subject: 'Tomorrow', body: 'Long email body', smsBody: 'Short sms body' };

  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => {
    process.env = { ...env };
  });

  it('resend posts JSON with bearer auth and the EMAIL body', async () => {
    process.env.RESEND_API_KEY = 're_test';
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await resendEmailAdapter.send({
      channel: 'email',
      to: 'sarah@example.com',
      from: 'jobs@nwhi.com',
      message,
    });

    expect(result).toEqual({ ok: true, providerId: 'msg_1' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test');
    const sent = JSON.parse(init.body as string);
    expect(sent).toMatchObject({ from: 'jobs@nwhi.com', to: ['sarah@example.com'], subject: 'Tomorrow' });
    expect(sent.text).toBe('Long email body');
  });

  it('resend surfaces the provider status instead of throwing', async () => {
    process.env.RESEND_API_KEY = 're_test';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('domain not verified', { status: 403 })));

    const result = await resendEmailAdapter.send({ channel: 'email', to: 'a@b.com', from: 'x@y.com', message });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain('resend 403');
    expect(result.ok === false && result.error).toContain('domain not verified');
  });

  it('twilio posts form-encoded with basic auth and the SMS body', async () => {
    process.env.TWILIO_ACCOUNT_SID = 'AC123';
    process.env.TWILIO_AUTH_TOKEN = 'tok';
    delete process.env.TWILIO_MESSAGING_SERVICE_SID;
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ sid: 'SM1' }), { status: 201 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await twilioSmsAdapter.send({
      channel: 'sms',
      to: '+15405550142',
      from: '+15715550100',
      message,
    });

    expect(result).toEqual({ ok: true, providerId: 'SM1' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('AC123:tok').toString('base64')}`,
    );
    const form = new URLSearchParams(init.body as string);
    expect(form.get('To')).toBe('+15405550142');
    expect(form.get('From')).toBe('+15715550100');
    expect(form.get('Body')).toBe('Short sms body'); // the SMS variant, not the email body
  });

  it('twilio prefers a Messaging Service over a bare From (A2P 10DLC registration)', async () => {
    process.env.TWILIO_ACCOUNT_SID = 'AC123';
    process.env.TWILIO_AUTH_TOKEN = 'tok';
    process.env.TWILIO_MESSAGING_SERVICE_SID = 'MG999';
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    await twilioSmsAdapter.send({ channel: 'sms', to: '+15405550142', from: '+15715550100', message });
    const form = new URLSearchParams(fetchMock.mock.calls[0][1].body as string);
    expect(form.get('MessagingServiceSid')).toBe('MG999');
    expect(form.get('From')).toBeNull();
  });

  it('reports missing credentials rather than attempting a call', async () => {
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.RESEND_API_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect((await twilioSmsAdapter.send({ channel: 'sms', to: '+1', from: '', message })).ok).toBe(false);
    expect((await resendEmailAdapter.send({ channel: 'email', to: 'a@b.com', from: '', message })).ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('capabilitiesFromEnv requires a sender, not just credentials', () => {
    process.env.TWILIO_ACCOUNT_SID = 'AC123';
    process.env.TWILIO_AUTH_TOKEN = 'tok';
    delete process.env.TWILIO_MESSAGING_SERVICE_SID;
    delete process.env.FOLLOWUP_SMS_FROM;
    expect(capabilitiesFromEnv().sms).toBe(false);

    process.env.FOLLOWUP_SMS_FROM = '+15715550100';
    expect(capabilitiesFromEnv().sms).toBe(true);
  });
});
