'use client';

import { useState } from 'react';
import { readError } from '@/lib/api-response';

/**
 * Stage 5 — the homeowner accepts.
 *
 * Typed name plus timestamp is a legally sufficient signature at this ticket
 * size, and it is what someone will actually complete on a phone on their
 * couch. An e-signature canvas would look more official and convert worse.
 *
 * Photo consent sits here on purpose (spec Stage 5/8): asking permission while
 * someone is saying yes is easy, and asking after the job — when the Builder
 * wants to post the before/after — is awkward and often too late.
 *
 * "Ask for changes" is offered beside Accept because the alternative isn't a
 * clean no, it's silence. A customer who wants a different price will simply
 * stop replying unless there's somewhere to say so.
 */
export function AcceptQuote({
  builderSlug,
  quoteSlug,
  businessName,
}: {
  builderSlug: string;
  quoteSlug: string;
  businessName: string;
}) {
  const [mode, setMode] = useState<'idle' | 'accepting' | 'changes'>('idle');
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<'accepted' | 'sent' | null>(null);

  const base = `/api/p/${encodeURIComponent(builderSlug)}/j/${encodeURIComponent(quoteSlug)}`;

  async function accept(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please type your name to accept.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${base}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signatureName: name, photoConsent: consent }),
      });
      if (!res.ok) throw new Error(await readError(res, 'We could not record that.'));
      setDone('accepted');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not record that.');
      setBusy(false);
    }
  }

  async function sendChanges(e: React.FormEvent) {
    e.preventDefault();
    if (!note.trim()) {
      setError('Tell us what you would like changed.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${base}/changes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      });
      if (!res.ok) throw new Error(await readError(res, 'We could not send that.'));
      setDone('sent');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not send that.');
      setBusy(false);
    }
  }

  if (done === 'accepted') {
    return (
      <section className="card accept-done">
        <h2 className="h2">Accepted — thank you</h2>
        <p className="body" style={{ margin: 0 }}>
          {businessName} has been notified and will be in touch to arrange a time.
        </p>
      </section>
    );
  }

  if (done === 'sent') {
    return (
      <section className="card accept-done">
        <h2 className="h2">Message sent</h2>
        <p className="body" style={{ margin: 0 }}>
          {businessName} will take a look and get back to you. This quote stays
          open in the meantime — you can still accept it from this page.
        </p>
      </section>
    );
  }

  if (mode === 'changes') {
    return (
      <section className="card">
        <h2 className="h2">Ask for changes</h2>
        <form onSubmit={sendChanges}>
          <textarea
            className="input"
            rows={4}
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="What would you like done differently?"
            aria-label="What would you like changed"
          />
          <button type="submit" className="primary-btn" disabled={busy}>
            {busy ? 'Sending…' : 'Send'}
          </button>
          <button type="button" className="ghost-btn" onClick={() => { setMode('idle'); setError(''); }}>
            Back
          </button>
          {error && <p className="err">{error}</p>}
        </form>
      </section>
    );
  }

  return (
    <section className="card">
      <h2 className="h2">Accept this quote</h2>
      <form onSubmit={accept}>
        <label className="field-label" htmlFor="sig">Type your full name</label>
        <input
          id="sig"
          className="input"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Your name"
          autoComplete="name"
          enterKeyHint="done"
        />
        <p className="hint">
          Typing your name here signs this quote, and records the date and time.
        </p>

        <label className="consent">
          <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
          <span>
            {businessName} may use before/after photos of this work to show what
            they do. Optional — you can change your mind any time.
          </span>
        </label>

        <button type="submit" className="primary-btn" disabled={busy}>
          {busy ? 'Recording…' : 'Accept quote'}
        </button>
        <button type="button" className="ghost-btn" onClick={() => { setMode('changes'); setError(''); }}>
          I&apos;d like something changed
        </button>
        {error && <p className="err">{error}</p>}
      </form>

      <style>{`
        .field-label { display: block; font-size: 13px; font-weight: 600; margin: 0 0 6px; }
        .input {
          font: inherit; font-size: 16px; width: 100%; padding: 12px 13px;
          border: 1px solid var(--line); border-radius: 10px; background: var(--bg);
          color: var(--ink); margin-bottom: 8px;
        }
        .hint { font-size: 13px; color: var(--muted); margin: 0 0 16px; line-height: 1.5; }
        .consent {
          display: flex; gap: 10px; align-items: flex-start;
          font-size: 13px; line-height: 1.5; color: var(--muted); margin-bottom: 18px;
        }
        .consent input { margin-top: 2px; width: 18px; height: 18px; flex: none; }
        .primary-btn {
          font: inherit; font-size: 16px; font-weight: 600; width: 100%;
          padding: 14px; border: 0; border-radius: 12px;
          background: var(--accent); color: #fff; cursor: pointer;
        }
        .primary-btn:disabled { opacity: 0.6; cursor: default; }
        .ghost-btn {
          font: inherit; display: block; width: 100%; text-align: center;
          margin-top: 10px; padding: 11px; border: 1px solid var(--line);
          border-radius: 10px; font-size: 14px; color: var(--muted);
          background: none; cursor: pointer;
        }
        .err { font-size: 13px; color: var(--danger, #B3261E); margin: 12px 0 0; }
        .accept-done { border-color: var(--accent); background: var(--accent-soft); }
      `}</style>
    </section>
  );
}
