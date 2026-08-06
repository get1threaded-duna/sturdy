'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function AnalyzeLeadButton({ leadId, hasAnalysis }: { leadId: string; hasAnalysis: boolean }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  async function run() {
    setRunning(true);
    setError('');
    try {
      const response = await fetch(`/api/leads/${encodeURIComponent(leadId)}/analyze`, { method: 'POST' });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || 'Photo analysis failed.');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Photo analysis failed.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      <button
        type="button"
        onClick={run}
        disabled={running}
        style={{
          background: running ? '#1E2530' : '#4A90D9', color: '#EEF0F0', border: 0,
          borderRadius: 7, padding: '8px 12px', fontSize: 11, fontWeight: 700,
          letterSpacing: 1, textTransform: 'uppercase', cursor: running ? 'wait' : 'pointer',
        }}
      >
        {running ? 'Reading photos…' : hasAnalysis ? 'Analyze again' : 'Analyze photos'}
      </button>
      {error && <p role="alert" style={{ color: '#D9A24A', fontSize: 11, margin: '8px 0 0' }}>{error}</p>}
    </div>
  );
}
