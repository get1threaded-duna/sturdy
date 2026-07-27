import Link from 'next/link';
import { getCurrentBuilder } from '@/lib/subscription';
import { PLANS } from '@/lib/plans';
import BillingActions from './BillingActions';

/**
 * Minimal billing surface: shows the builder's current plan and the buttons to
 * upgrade (Stripe Checkout) or manage/cancel (Stripe Billing Portal). Reads the
 * plan server-side through getCurrentBuilder(), so it always reflects what the
 * webhook last wrote to builders.plan.
 */
export default async function BillingPage() {
  const builder = await getCurrentBuilder();

  const wrap: React.CSSProperties = {
    minHeight: '100dvh',
    display: 'grid',
    placeItems: 'center',
    background: '#05080C',
    color: '#E8EDF2',
    padding: 24,
    fontFamily: 'system-ui, -apple-system, sans-serif',
  };

  if (!builder) {
    return (
      <main style={wrap}>
        <div style={{ maxWidth: 360, textAlign: 'center' }}>
          <h1 style={{ fontSize: 22, letterSpacing: 3, margin: '0 0 12px' }}>BILLING</h1>
          <p style={{ color: '#8A97A6', fontSize: 14 }}>
            Please <Link href="/login" style={{ color: '#2F6BFF' }}>sign in</Link> to manage your plan.
          </p>
        </div>
      </main>
    );
  }

  const plan = PLANS[builder.plan];

  return (
    <main style={wrap}>
      <div style={{ width: '100%', maxWidth: 380 }}>
        <h1 style={{ fontSize: 22, letterSpacing: 3, margin: '0 0 4px' }}>BILLING</h1>
        <p style={{ color: '#8A97A6', fontSize: 14, margin: '0 0 20px' }}>{builder.business_name}</p>

        <div
          style={{
            background: '#0D1520',
            border: '1px solid #1E2A3A',
            borderRadius: 12,
            padding: '16px 18px',
          }}
        >
          <div style={{ fontSize: 12, color: '#8A97A6', letterSpacing: 1 }}>CURRENT PLAN</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>
            {plan.name}
            {plan.priceUsd > 0 && (
              <span style={{ fontSize: 14, fontWeight: 400, color: '#8A97A6' }}>
                {' '}· ${plan.priceUsd}/mo
              </span>
            )}
          </div>
          <div style={{ fontSize: 12, color: '#8A97A6', marginTop: 6 }}>
            Status: {builder.subscription_status}
          </div>
        </div>

        <BillingActions currentPlan={builder.plan} hasCustomer={!!builder.stripe_customer_id} />
      </div>
    </main>
  );
}
