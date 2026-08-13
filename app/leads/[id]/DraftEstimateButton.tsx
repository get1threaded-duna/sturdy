'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function DraftEstimateButton({
  leadId,
  hasEstimate,
  disabled,
  disabledReason,
}: {
  leadId: string;
  hasEstimate: boolean;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  async function run() {
    setRunning(true);
    setError('');
    try {
      const response = await fetch(`/api/leads/${encodeURIComponent(leadId)}/estimate`, { method: 'POST' });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || 'Could not draft an estimate.');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not draft an estimate.');
    } finally {
      setRunning(false);
    }
  }

  const off = Boolean(disabled) || running;

  return (
    <div style={{ marginTop: 12 }}>
      <button
        type="button"
        onClick={run}
        disabled={off}
        style={{
          background: off ? '#1E2530' : '#C05621', color: off ? '#8899AA' : '#F5EEE8', border: 0,
          borderRadius: 7, padding: '8px 12px', fontSize: 11, fontWeight: 700,
          letterSpacing: 1, textTransform: 'uppercase',
          cursor: running ? 'wait' : disabled ? 'not-allowed' : 'pointer',
        }}
      >
        {running ? 'Pricing the job…' : hasEstimate ? 'Draft again' : 'Draft estimate'}
      </button>
      {disabled && disabledReason && (
        <p style={{ color: '#8899AA', fontSize: 11, margin: '8px 0 0' }}>{disabledReason}</p>
      )}
      {error && <p role="alert" style={{ color: '#D9A24A', fontSize: 11, margin: '8px 0 0' }}>{error}</p>}
    </div>
  );
}
