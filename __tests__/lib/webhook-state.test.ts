import { describe, expect, it } from 'vitest';
import {
  effectivePlan,
  eventCreatedIso,
  isStaleEvent,
  mapStatus,
} from '@/lib/billing/webhook-state';

// Stripe does not guarantee event order, and the subscription handlers read
// `event.data.object` — the subscription as it was when the event was EMITTED.
// Applying events in arrival order therefore lets an older truth overwrite a
// newer one, in both directions:
//
//   cancel emitted 10:01, renewal emitted 10:00, delivered renewal-last
//     -> cancelled customer sits on a paid plan indefinitely
//   renewal emitted 10:01, cancel emitted 10:00, delivered cancel-last
//     -> a paying customer is cut off
//
// Neither surfaces as an error. Both surface as a support email.

const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

describe('isStaleEvent — a late delivery must not overwrite newer state', () => {
  const applied = '2026-09-15T10:01:00.000Z';

  it('drops an event emitted before the one already applied', () => {
    expect(isStaleEvent(sec('2026-09-15T10:00:00Z'), applied)).toBe(true);
  });

  it('applies an event emitted after', () => {
    expect(isStaleEvent(sec('2026-09-15T10:02:00Z'), applied)).toBe(false);
  });

  it('applies the first event a builder ever receives', () => {
    expect(isStaleEvent(sec('2026-09-15T10:00:00Z'), null)).toBe(false);
  });

  it('applies an event sharing a second with the applied one', () => {
    // Stripe's `created` has one-second resolution, so two genuinely distinct
    // events can share it. Skipping on equality would lose a real state
    // change. A true replay is caught by the event-id ledger, which is exact.
    expect(isStaleEvent(sec(applied), applied)).toBe(false);
  });

  it('fails OPEN on an unparseable stored timestamp', () => {
    // Freezing a builder's plan because a column got corrupted is worse than
    // applying an event that might be out of order.
    expect(isStaleEvent(sec('2026-09-15T10:00:00Z'), 'not a date')).toBe(false);
  });

  it('reads Stripe seconds, not milliseconds', () => {
    // event.created is Unix SECONDS. Treating it as ms would place every event
    // in 1970 and mark all of them stale — the whole webhook would go quiet.
    const ms = Date.parse('2026-09-15T10:02:00Z');
    expect(isStaleEvent(ms, applied)).toBe(false); // correct: seconds
    expect(isStaleEvent(Math.floor(ms / 1000), applied)).toBe(false);
  });
});

describe('the cancel/renew race, in both directions', () => {
  const renewal = sec('2026-09-15T10:00:00Z');
  const cancel = sec('2026-09-15T10:01:00Z');

  it('a renewal arriving after a later cancellation is dropped', () => {
    const afterCancel = eventCreatedIso(cancel);
    expect(isStaleEvent(renewal, afterCancel)).toBe(true);
  });

  it('a cancellation arriving after a later renewal is dropped', () => {
    const later = sec('2026-09-15T10:02:00Z');
    expect(isStaleEvent(cancel, eventCreatedIso(later))).toBe(true);
  });
});

describe('eventCreatedIso', () => {
  it('converts Stripe seconds to an ISO timestamp', () => {
    expect(eventCreatedIso(sec('2026-09-15T10:00:00Z'))).toBe('2026-09-15T10:00:00.000Z');
  });

  it('round-trips through isStaleEvent', () => {
    const t = sec('2026-09-15T10:00:00Z');
    expect(isStaleEvent(t - 1, eventCreatedIso(t))).toBe(true);
    expect(isStaleEvent(t + 1, eventCreatedIso(t))).toBe(false);
  });
});

describe('effectivePlan — a cancelled subscription never keeps its plan', () => {
  it('drops to free on cancellation even though the price id is still attached', () => {
    expect(effectivePlan('canceled', 'business')).toBe('free');
  });

  it('keeps the plan while active', () => {
    expect(effectivePlan('active', 'business')).toBe('business');
  });

  it('falls back to free when the price maps to no known plan', () => {
    // A price created in the Stripe dashboard that lib/plans does not know.
    // Guessing a paid tier from an unknown price is how you give away product.
    expect(effectivePlan('active', null)).toBe('free');
  });
});

describe('mapStatus', () => {
  it.each([
    ['trialing', 'trialing'],
    ['active', 'active'],
    ['past_due', 'past_due'],
  ] as const)('passes %s through', (input, expected) => {
    expect(mapStatus(input)).toBe(expected);
  });

  it.each(['canceled', 'unpaid', 'incomplete_expired'] as const)(
    'treats %s as canceled — all three mean the money stopped',
    status => {
      expect(mapStatus(status)).toBe('canceled');
    }
  );

  it('falls back to inactive for anything unrecognised', () => {
    expect(mapStatus('incomplete')).toBe('inactive');
    expect(mapStatus('paused' as never)).toBe('inactive');
  });

  it('every mapped value satisfies the CHECK constraint on builders', () => {
    // 0003 constrains subscription_status to this set. A value outside it
    // fails the UPDATE, which the route now surfaces as a 500 and Stripe
    // retries forever.
    const allowed = ['inactive', 'trialing', 'active', 'past_due', 'canceled'];
    const statuses = [
      'trialing', 'active', 'past_due', 'canceled', 'unpaid',
      'incomplete', 'incomplete_expired', 'paused',
    ] as const;
    for (const s of statuses) {
      expect(allowed, `mapStatus(${s})`).toContain(mapStatus(s as never));
    }
  });
});
