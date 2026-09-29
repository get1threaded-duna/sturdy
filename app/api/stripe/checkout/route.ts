import { NextResponse, type NextRequest } from 'next/server';
import { getStripe } from '@/lib/stripe';
import { PLANS, type PlanId } from '@/lib/plans';
import { getCurrentBuilder } from '@/lib/subscription';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Create a Stripe Checkout session for a paid plan. The Stripe customer is
 * attached to the BUILDER (business), not the login — so a second seat never
 * spawns a second subscription.
 */
export async function POST(request: NextRequest) {
  const builder = await getCurrentBuilder();
  if (!builder) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }

  const stripe = getStripe();
  const { plan } = (await request.json().catch(() => ({}))) as { plan?: PlanId };
  const target = plan ? PLANS[plan] : undefined;
  if (!target?.stripePriceId) {
    return NextResponse.json({ error: 'Unknown or unpriced plan' }, { status: 400 });
  }

  // Reuse the builder's Stripe customer, or create one and persist it.
  let customerId = builder.stripe_customer_id;
  if (!customerId) {
    const customer = await stripe.customers.create({
      name: builder.business_name,
      metadata: { builder_id: builder.id },
    });
    customerId = customer.id;

    // Admin client, not the session client. `stripe_customer_id` is a billing
    // column and 0014 revokes it from `authenticated` — a Builder who can
    // repoint their own customer id can attach someone else's card, which is
    // the same class of problem as writing their own plan.
    //
    // Ownership is not taken on trust: `builder.id` comes from
    // getCurrentBuilder() above, which resolves the signed-in login through
    // profiles.builder_id. The row is re-scoped by that id here, so elevating
    // the client does not widen what this route can touch.
    const admin = createAdminClient();
    const { error } = await admin
      .from('builders')
      .update({ stripe_customer_id: customerId })
      .eq('id', builder.id);
    // Losing this write is not fatal to the checkout — Stripe already has the
    // customer — but the next visit would create a SECOND customer for the same
    // business, which is how duplicate subscriptions start. Say so in the logs.
    if (error) {
      console.error('checkout: could not persist stripe_customer_id:', error.message);
    }
  }

  const origin = request.nextUrl.origin;
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: customerId,
    line_items: [{ price: target.stripePriceId, quantity: 1 }],
    success_url: `${origin}/?checkout=success`,
    cancel_url: `${origin}/?checkout=cancelled`,
    // Tag the subscription so the webhook can resolve it even if the customer
    // record is ever detached.
    subscription_data: { metadata: { builder_id: builder.id } },
  });

  return NextResponse.json({ url: session.url });
}
