import { NextResponse, type NextRequest } from 'next/server';
import { getStripe } from '@/lib/stripe';
import { PLANS, type PlanId } from '@/lib/plans';
import { getCurrentBuilder } from '@/lib/subscription';
import { createClient } from '@/lib/supabase/server';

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

    const supabase = await createClient();
    await supabase
      .from('builders')
      .update({ stripe_customer_id: customerId })
      .eq('id', builder.id);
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
