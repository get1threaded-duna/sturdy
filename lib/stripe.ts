import Stripe from 'stripe';

/**
 * Lazily-instantiated server-side Stripe client. Deferred (not constructed at
 * module load) so importing a route during `next build` doesn't throw when the
 * secret key isn't present in the build environment. Secret key never reaches
 * the browser.
 */
let _stripe: Stripe | null = null;

export function getStripe(): Stripe {
  if (!_stripe) {
    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
      apiVersion: '2026-06-24.dahlia',
      typescript: true,
    });
  }
  return _stripe;
}
