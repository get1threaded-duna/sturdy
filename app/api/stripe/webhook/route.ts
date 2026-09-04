import { NextResponse, type NextRequest } from 'next/server';
import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe';
import { planIdForPriceId } from '@/lib/plans';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Stripe webhook. Runs with NO user session, so it resolves the Stripe customer
 * to a builder and writes billing state via the service-role client (bypassing
 * RLS). The raw request body is required for signature verification.
 *
 * Two correctness guards:
 *  • Ordering — Stripe does not guarantee event order, so a stale
 *    subscription.updated (active) can arrive AFTER subscription.deleted and
 *    re-activate a canceled builder. We defend by re-fetching the live
 *    subscription from Stripe and trusting its current status, not the event
 *    payload. (checkout.session.completed already worked this way.)
 *  • Idempotency — delivery is at-least-once and Stripe retries on non-2xx, so
 *    we skip any event.id already recorded in public.stripe_events.
 */

// Map Stripe's subscription.status to our builders.subscription_status enum.
function mapStatus(s: Stripe.Subscription.Status): string {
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

// Re-fetch the live subscription and reconcile the builder's plan from it. Taking
// the current object (not the event payload) makes this safe under out-of-order
// delivery: whatever event triggers it, the builder ends up matching reality.
async function reconcileSubscription(subscriptionId: string) {
  const stripe = getStripe();
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);

  const customerId =
    typeof subscription.customer === 'string'
      ? subscription.customer
      : subscription.customer.id;

  const priceId = subscription.items.data[0]?.price.id ?? null;
  const plan = planIdForPriceId(priceId);
  const status = mapStatus(subscription.status);

  // A canceled/expired subscription drops the business back to free.
  const effectivePlan = status === 'canceled' ? 'free' : plan ?? 'free';

  const admin = createAdminClient();
  await admin
    .from('builders')
    .update({ plan: effectivePlan, subscription_status: status })
    .eq('stripe_customer_id', customerId);
}

// Pull the subscription id out of the events we care about, or null to ignore.
function subscriptionIdFor(event: Stripe.Event): string | null {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session;
      if (!session.subscription) return null;
      return typeof session.subscription === 'string'
        ? session.subscription
        : session.subscription.id;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return (event.data.object as Stripe.Subscription).id;
    default:
      return null;
  }
}

export async function POST(request: NextRequest) {
  const stripe = getStripe();
  const body = await request.text();
  const signature = request.headers.get('stripe-signature');
  if (!signature) {
    return NextResponse.json({ error: 'Missing signature' }, { status: 400 });
  }

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET!
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid signature';
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const admin = createAdminClient();

  // Idempotency: if we've already recorded this event id, ack and stop.
  const { data: seen } = await admin
    .from('stripe_events')
    .select('id')
    .eq('id', event.id)
    .maybeSingle();
  if (seen) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  const subscriptionId = subscriptionIdFor(event);
  if (subscriptionId) {
    await reconcileSubscription(subscriptionId);
  }

  // Record AFTER successful processing, so an event that throws mid-way is
  // retried by Stripe rather than marked done. reconcileSubscription is
  // idempotent, so a reprocessed event is harmless. A failure to record is
  // logged, not swallowed — the event still succeeded.
  const { error: recordErr } = await admin
    .from('stripe_events')
    .insert({ id: event.id, type: event.type });
  if (recordErr) {
    console.error('stripe_events record failed for', event.id, recordErr.message);
  }

  return NextResponse.json({ received: true });
}
