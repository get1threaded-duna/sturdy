'use client';

import { useState } from 'react';
import { readError } from '@/lib/api-response';

/**
 * The approval gate, as a button.
 *
 * Everything upstream is private: Stage 3 writes drafts, and no code path puts
 * a number in front of a client. Pressing this is the moment a Builder decides
 * a price is theirs to stand behind — so it asks first, and it hands back a
 * link to copy rather than sending on anyone's behalf. Sturdy does not get to
 * choose when a customer hears from their contractor.
 */
export function SendQuoteButton({ estimateId }: { estimateId: string }) {
  const [state, setState] = useState<'idle' | 'confirm' | 'sending'>('idle');
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  async function send() {
    setState('sending');
    setError('');
    try {
      const response = await fetch(`/api/estimates/${encodeURIComponent(estimateId)}/quote`, {
        method: 'POST',
      });
      if (!response.ok) throw new Error(await readError(response, 'Could not create the link.'));
      const body = (await response.json()) as { url: string };
      setUrl(`${window.location.origin}${body.url}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the link.');
      setState('confirm');
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Copy failed — select the link and copy it manually.');
    }
  }

  if (url) {
    return (
      <div style={{ marginTop: 12 }}>
        <p style={{ fontSize: 11, color: '#3DAE6B', margin: '0 0 8px', letterSpacing: 1, textTransform: 'uppercase' }}>
          Quote link ready
        </p>
        <p style={{ fontSize: 12, color: '#8899AA', margin: '0 0 8px', wordBreak: 'break-all', lineHeight: 1.5 }}>
          {url}
        </p>
        <button
          type="button"
          onClick={copy}
          style={{
            background: '#C05621', color: '#F5EEE8', border: 0, borderRadius: 7,
            padding: '8px 12px', fontSize: 11, fontWeight: 700, letterSpacing: 1,
            textTransform: 'uppercase', cursor: 'pointer',
          }}
        >
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <p style={{ fontSize: 11, color: '#8899AA', margin: '8px 0 0', lineHeight: 1.6 }}>
          Text or email this to your customer. It expires in 30 days, and you&apos;ll see
          when they open it.
        </p>
        {error && <p style={{ color: '#D9A24A', fontSize: 11, margin: '8px 0 0' }}>{error}</p>}
      </div>
    );
  }

  return (
    <div style={{ marginTop: 12 }}>
      {state === 'idle' ? (
        <button
          type="button"
          onClick={() => setState('confirm')}
          style={{
            background: '#C05621', color: '#F5EEE8', border: 0, borderRadius: 7,
            padding: '8px 12px', fontSize: 11, fontWeight: 700, letterSpacing: 1,
            textTransform: 'uppercase', cursor: 'pointer',
          }}
        >
          Send as quote
        </button>
      ) : (
        <>
          <p style={{ fontSize: 12, color: '#EEF0F0', margin: '0 0 8px', lineHeight: 1.6 }}>
            This makes the price visible to your customer at a private link. Send it
            only when the numbers are yours.
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={send}
              disabled={state === 'sending'}
              style={{
                background: state === 'sending' ? '#1E2530' : '#C05621',
                color: state === 'sending' ? '#8899AA' : '#F5EEE8',
                border: 0, borderRadius: 7, padding: '8px 12px', fontSize: 11,
                fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase',
                cursor: state === 'sending' ? 'wait' : 'pointer',
              }}
            >
              {state === 'sending' ? 'Creating…' : 'Yes, create the link'}
            </button>
            <button
              type="button"
              onClick={() => setState('idle')}
              style={{
                background: 'none', color: '#8899AA', border: '1px solid #1E2530',
                borderRadius: 7, padding: '8px 12px', fontSize: 11, fontWeight: 700,
                letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer',
              }}
            >
              Not yet
            </button>
          </div>
        </>
      )}
      {error && <p style={{ color: '#D9A24A', fontSize: 11, margin: '8px 0 0' }}>{error}</p>}
    </div>
  );
}
