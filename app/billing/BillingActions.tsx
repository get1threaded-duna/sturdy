'use client';

import { useState } from 'react';

type PlanId = 'free' | 'pro' | 'business';

/**
 * Buttons that drive the Stripe routes: checkout for an upgrade, portal to
 * manage/cancel. Each POSTs, then redirects to the URL Stripe hands back.
 */
export default function BillingActions({
  currentPlan,
  hasCustomer,
}: {
  currentPlan: PlanId;
  hasCustomer: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  async function go(path: string, body?: object) {
    setBusy(path + JSON.stringify(body ?? {}));
    setError('');
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
        return;
      }
      setError(data.error || 'Something went wrong.');
    } catch {
      setError('Network error. Try again.');
    }
    setBusy(null);
  }

  const btn = (bg: string): React.CSSProperties => ({
    width: '100%',
    background: bg,
    border: 'none',
    borderRadius: 10,
    color: '#fff',
    fontSize: 15,
    fontWeight: 600,
    padding: '13px 14px',
    marginTop: 10,
    cursor: 'pointer',
  });

  return (
    <div style={{ marginTop: 20 }}>
      {currentPlan !== 'pro' && (
        <button
          disabled={!!busy}
          style={btn('#2F6BFF')}
          onClick={() => go('/api/stripe/checkout', { plan: 'pro' })}
        >
          Upgrade to Pro — $19.99/mo
        </button>
      )}
      {currentPlan !== 'business' && (
        <button
          disabled={!!busy}
          style={btn('#C05621')}
          onClick={() => go('/api/stripe/checkout', { plan: 'business' })}
        >
          Upgrade to Business — $29.99/mo
        </button>
      )}
      {hasCustomer && (
        <button
          disabled={!!busy}
          style={btn('#1E2A3A')}
          onClick={() => go('/api/stripe/portal')}
        >
          Manage billing
        </button>
      )}
      {busy && <p style={{ color: '#8A97A6', fontSize: 13, marginTop: 12 }}>Redirecting to Stripe…</p>}
      {error && <p style={{ color: '#F08A8A', fontSize: 13, marginTop: 12 }}>{error}</p>}
    </div>
  );
}
