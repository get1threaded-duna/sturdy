import { NextResponse, type NextRequest } from 'next/server';
import { getStripe } from '@/lib/stripe';
import { getCurrentBuilder } from '@/lib/subscription';

/**
 * Open the Stripe Billing Portal so a builder can upgrade, downgrade, or cancel.
 * Cancellations flow back through the webhook, which flips the plan to free.
 */
export async function POST(request: NextRequest) {
  const builder = await getCurrentBuilder();
  if (!builder) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }
  if (!builder.stripe_customer_id) {
    return NextResponse.json({ error: 'No billing account yet' }, { status: 400 });
  }

  const stripe = getStripe();
  const session = await stripe.billingPortal.sessions.create({
    customer: builder.stripe_customer_id,
    return_url: `${request.nextUrl.origin}/`,
  });

  return NextResponse.json({ url: session.url });
}
