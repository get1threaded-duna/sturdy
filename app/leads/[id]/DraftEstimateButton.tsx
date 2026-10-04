'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { readError } from '@/lib/api-response';

export function DraftEstimateButton({
  leadId,
  hasEstimate,
  disabled,
  disabledReason,
  needsVisit,
  initialRequiresMultipleVisits = false,
}: {
  leadId: string;
  hasEstimate: boolean;
  disabled?: boolean;
  disabledReason?: string;
  /** The read asked for a site visit. The Builder may still price it. */
  needsVisit?: boolean;
  initialRequiresMultipleVisits?: boolean;
}) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [requiresMultipleVisits, setRequiresMultipleVisits] = useState(initialRequiresMultipleVisits);

  async function run(overrideVisitGate = false) {
    setRunning(true);
    setError('');
    try {
      const response = await fetch(`/api/leads/${encodeURIComponent(leadId)}/estimate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overrideVisitGate, requiresMultipleVisits }),
      });
      if (!response.ok) throw new Error(await readError(response, 'Could not draft an estimate.'));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not draft an estimate.');
    } finally {
      setRunning(false);
    }
  }

  const off = Boolean(disabled) || running;

      <div style={{ marginTop: 12 }}>
        <p style={{ color: '#8899AA', fontSize: 11, margin: '0 0 7px' }}>Can this job be finished in one trip?</p>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            onClick={() => setRequiresMultipleVisits(false)}
            disabled={running}
            style={{
              flex: 1, padding: '7px 8px', borderRadius: 7,
              border: `1px solid ${!requiresMultipleVisits ? '#4A90D9' : '#1E2530'}`,
              background: !requiresMultipleVisits ? 'rgba(74,144,217,.12)' : 'none',
              color: !requiresMultipleVisits ? '#4A90D9' : '#8899AA',
              fontSize: 10, letterSpacing: 1, cursor: running ? 'wait' : 'pointer',
            }}
          >
            YES · ONE TRIP
          </button>
          <button
            type="button"
            onClick={() => setRequiresMultipleVisits(true)}
            disabled={running}
            style={{
              flex: 1, padding: '7px 8px', borderRadius: 7,
              border: `1px solid ${requiresMultipleVisits ? '#D9A24A' : '#1E2530'}`,
              background: requiresMultipleVisits ? 'rgba(217,162,74,.10)' : 'none',
              color: requiresMultipleVisits ? '#D9A24A' : '#8899AA',
              fontSize: 10, letterSpacing: 1, cursor: running ? 'wait' : 'pointer',
            }}
          >
            NO · MULTI-VISIT
          </button>
        </div>
      </div>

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
