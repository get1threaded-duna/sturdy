import type Stripe from 'stripe';

/**
 * The decisions the Stripe webhook makes, separated from the I/O that carries
 * them out.
 *
 * These were inline in the route, which meant the only way to test "does a
 * late cancellation overwrite a newer renewal" was to stand up Stripe and
 * Supabase. They are pure functions of an event, so they are tested as such.
 */

/** Map Stripe's subscription status onto `builders.subscription_status`. */
export function mapStatus(s: Stripe.Subscription.Status): string {
  switch (s) {
    case 'trialing':
      return 'trialing';
    case 'active':
      return 'active';
    case 'past_due':
      return 'past_due';
    case 'canceled':
    case 'unpaid':
    case 'incomplete_expired':
      return 'canceled';
    default:
      return 'inactive';
  }
}

/**
 * What the business should be on. A cancelled or expired subscription drops
 * back to free — never to the plan whose price id is still attached to it.
 */
export function effectivePlan(status: string, planForPrice: string | null): string {
  return status === 'canceled' ? 'free' : planForPrice ?? 'free';
}

/**
 * Is this event older than the newest one already applied?
 *
 * STRIPE DOES NOT GUARANTEE ORDER, and `customer.subscription.*` handlers read
 * `event.data.object` — the subscription as it was when the event was EMITTED.
 * So a cancellation emitted at 10:01 and a renewal emitted at 10:00 can arrive
 * in either order, and applying them in arrival order leaves a cancelled
 * customer on a paid plan, or cuts off a paying one.
 *
 * Compared on EMIT time (`event.created`), because receipt order is precisely
 * what cannot be trusted.
 *
 * @param eventCreatedSec `event.created` — Unix SECONDS, as Stripe sends it.
 * @param appliedAt       `builders.billing_event_at`, or null if none applied.
 */
export function isStaleEvent(eventCreatedSec: number, appliedAt: string | null): boolean {
  // No event applied yet: nothing can be older than nothing.
  if (!appliedAt) return false;
  const applied = Date.parse(appliedAt);
  // An unparseable timestamp must not silently drop live billing events — fail
  // open and let the write happen, rather than freezing a builder's plan.
  if (Number.isNaN(applied)) return false;

  // STRICTLY older. Equal timestamps are applied, not skipped: Stripe's
  // `created` has one-second resolution, so two genuinely distinct events can
  // share it, and dropping the second would lose a real state change. Equality
  // is also what a retry of the SAME event looks like — that case is caught by
  // the event-id ledger instead, which is exact.
  return eventCreatedSec * 1000 < applied;
}

/** `event.created` as an ISO timestamp, for storing on the builder row. */
export function eventCreatedIso(eventCreatedSec: number): string {
  return new Date(eventCreatedSec * 1000).toISOString();
}
