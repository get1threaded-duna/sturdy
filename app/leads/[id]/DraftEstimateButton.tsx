'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function DraftEstimateButton({
  leadId,
  hasEstimate,
  disabled,
  disabledReason,
  needsVisit,
}: {
  leadId: string;
  hasEstimate: boolean;
  disabled?: boolean;
  disabledReason?: string;
  /** The read asked for a site visit. The Builder may still price it. */
  needsVisit?: boolean;
}) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  async function run(overrideVisitGate = false) {
    setRunning(true);
    setError('');
    try {
      const response = await fetch(`/api/leads/${encodeURIComponent(leadId)}/estimate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overrideVisitGate }),
      });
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

  // A read that asked for a site visit still gets a way through — the Builder
  // knows things the photos don't show. Deliberately the quieter, outlined
  // control: available, not encouraged.
  if (needsVisit) {
    return (
      <div style={{ marginTop: 12 }}>
        <button
          type="button"
          onClick={() => run(true)}
          disabled={running}
          style={{
            background: 'none', color: running ? '#8899AA' : '#D9A24A',
            border: `1px solid ${running ? '#1E2530' : '#D9A24A'}`,
            borderRadius: 7, padding: '8px 12px', fontSize: 11, fontWeight: 700,
            letterSpacing: 1, textTransform: 'uppercase',
            cursor: running ? 'wait' : 'pointer',
          }}
        >
          {running ? 'Pricing the job…' : hasEstimate ? 'Draft again anyway' : 'Draft anyway'}
        </button>
        <p style={{ color: '#8899AA', fontSize: 11, margin: '8px 0 0', lineHeight: 1.6 }}>
          Sturdy wants a site visit for this one. If you already know the job, price it
          from what the photos do show — the draft will say it was priced past a
          low-confidence read, and nothing sends until you send it.
        </p>
        {error && <p role="alert" style={{ color: '#D9A24A', fontSize: 11, margin: '8px 0 0' }}>{error}</p>}
      </div>
    );
  }

  return (
    <div style={{ marginTop: 12 }}>
      <button
        type="button"
        onClick={() => run(false)}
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
