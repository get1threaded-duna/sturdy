import { NextResponse, type NextRequest } from 'next/server';
import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe';
import { planIdForPriceId } from '@/lib/plans';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  effectivePlan,
  eventCreatedIso,
  isStaleEvent,
  mapStatus,
} from '@/lib/billing/webhook-state';

/**
 * Stripe webhook. Runs with NO user session, so it resolves the Stripe customer
 * to a builder and writes billing state via the service-role client (bypassing
 * RLS). The raw request body is required for signature verification.
 *
 * Three things this route has to get right, none of which it used to:
 *
 *  1. ORDER. Stripe does not guarantee it, and the subscription handlers read
 *     a snapshot taken at emit time. See isStaleEvent — a late cancellation
 *     must not overwrite a newer renewal.
 *  2. REPLAY. Deliveries repeat. The `stripe_events` ledger makes processing
 *     once-only and, as importantly, answerable: "did we ever see evt_123".
 *  3. FAILURE. A write that fails must NOT return 200. Stripe treats 2xx as
 *     "delivered, stop trying", so a swallowed error left a paying customer on
 *     the free plan with nothing retrying and nothing logged.
 */

type Admin = ReturnType<typeof createAdminClient>;

/** Write billing state for the customer this subscription belongs to. */
async function applySubscription(
  admin: Admin,
  subscription: Stripe.Subscription,
  eventCreatedSec: number
): Promise<void> {
  const customerId =
    typeof subscription.customer === 'string'
      ? subscription.customer
      : subscription.customer.id;

  const priceId = subscription.items.data[0]?.price.id ?? null;
  const status = mapStatus(subscription.status);
  const plan = effectivePlan(status, planIdForPriceId(priceId));

  const { data: builder, error: readErr } = await admin
    .from('builders')
    .select('id, billing_event_at')
    .eq('stripe_customer_id', customerId)
    .maybeSingle();
  if (readErr) throw new Error(`builder lookup failed: ${readErr.message}`);

  // No builder for this customer. Not retryable — retrying cannot conjure the
  // row — so this is acknowledged rather than failed, but it is never silent:
  // it means a checkout completed without stripe_customer_id being persisted,
  // and somebody is paying for a plan nobody is receiving.
  if (!builder) {
    console.error(
      `stripe-webhook: no builder for customer ${customerId} — payment received, plan NOT applied`
    );
    return;
  }

  if (isStaleEvent(eventCreatedSec, builder.billing_event_at as string | null)) {
    console.log(
      `stripe-webhook: skipping event older than applied state for builder ${builder.id}`
    );
    return;
  }

  const { error: writeErr } = await admin
    .from('builders')
    .update({
      plan,
      subscription_status: status,
      billing_event_at: eventCreatedIso(eventCreatedSec),
    })
    .eq('id', builder.id);
  if (writeErr) throw new Error(`billing update failed: ${writeErr.message}`);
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

  // Claim the event. The primary key on stripe_events.id is what makes this a
  // guard rather than a log: a duplicate delivery collides instead of reaching
  // the handler.
  const { error: claimErr } = await admin
    .from('stripe_events')
    .insert({ id: event.id, type: event.type });

  if (claimErr) {
    // 23505 = unique_violation. Seen before — but "seen" is not "finished".
    if (claimErr.code !== '23505') {
      console.error('stripe-webhook: could not claim event:', claimErr.message);
      return NextResponse.json({ error: 'Could not record event' }, { status: 500 });
    }
    const { data: prior } = await admin
      .from('stripe_events')
      .select('processed_at')
      .eq('id', event.id)
      .maybeSingle();
    // A claim with no processed_at is a delivery that died partway. Letting the
    // retry through is the whole reason the column exists: marking an event
    // done at claim time would make one crash permanently lose a plan change.
    if (prior?.processed_at) {
      return NextResponse.json({ received: true, duplicate: true });
    }
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.subscription) {
          const subId =
            typeof session.subscription === 'string'
              ? session.subscription
              : session.subscription.id;
          // Re-fetched rather than read off the event: this is the one handler
          // that can cheaply get CURRENT state instead of an emit-time snapshot.
          const subscription = await stripe.subscriptions.retrieve(subId);
          await applySubscription(admin, subscription, event.created);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        await applySubscription(admin, event.data.object as Stripe.Subscription, event.created);
        break;
      }
      default:
        // Unhandled event types are acknowledged so Stripe stops retrying.
        break;
    }
  } catch (err) {
    // 500 on purpose. Stripe reads any 2xx as "delivered, stop trying", so
    // returning one here is how a paying customer silently stays on `free`.
    // The claim row keeps processed_at null, so the retry runs the handler.
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error(`stripe-webhook: ${event.type} ${event.id} failed:`, message);
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 });
  }

  // Mark done only once the work actually succeeded.
  const { error: doneErr } = await admin
    .from('stripe_events')
    .update({ processed_at: new Date().toISOString() })
    .eq('id', event.id);
  // The work IS done; failing to note it would make Stripe retry and re-apply
  // the same absolute state, which is harmless. Not worth a 500.
  if (doneErr) {
    console.error('stripe-webhook: could not mark event processed:', doneErr.message);
  }

  return NextResponse.json({ received: true });
}
