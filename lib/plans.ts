/**
 * Plan catalog. Prices are the source of truth in Stripe; the Stripe Price IDs
 * are supplied via env so the same code runs against test and live modes.
 *
 * Kept intentionally dumb (no DB, no Stripe calls) so it can be imported from
 * anywhere — client or server.
 */

export type PlanId = 'free' | 'pro' | 'business';

export interface Plan {
  id: PlanId;
  name: string;
  priceUsd: number;
  /** Stripe Price ID; undefined for the free plan (no checkout). */
  stripePriceId?: string;
}

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Free',
    priceUsd: 0,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    priceUsd: 19.99,
    stripePriceId: process.env.STRIPE_PRICE_PRO,
  },
  business: {
    id: 'business',
    name: 'Business',
    priceUsd: 29.99,
    stripePriceId: process.env.STRIPE_PRICE_BUSINESS,
  },
};

/** Resolve a Stripe Price ID back to our internal plan id (used by the webhook). */
export function planIdForPriceId(priceId: string | null | undefined): PlanId | null {
  if (!priceId) return null;
  if (priceId === PLANS.pro.stripePriceId) return 'pro';
  if (priceId === PLANS.business.stripePriceId) return 'business';
  return null;
}
