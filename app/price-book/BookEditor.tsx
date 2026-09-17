'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { readError } from '@/lib/api-response';
import type { BookTaskRow } from '@/lib/pricing/book-admin';

/**
 * Edit the price book in place.
 *
 * MONEY IS TYPED IN DOLLARS AND STORED IN CENTS, and the conversion happens
 * here, once, on submit. Every price in this system is an integer of cents; a
 * form that posted 175 meaning dollars would create a $1.75 task and the
 * estimator would quote it without complaint.
 *
 * Retiring is not deleting. A task switched off stops being offered and stays
 * visible, because an estimate drafted last month cites it by name.
 */

const C = {
  surf: '#111620', border: '#1E2530', blue: '#4A90D9', orange: '#C05621',
  text: '#EEF0F0', muted: '#8899AA', faint: '#3A4A58', warn: '#D9A24A',
};

const money = (cents: number) => (cents / 100).toFixed(2);

type Draft = {
  name: string;
  description: string;
  kind: 'fixed' | 'comparable';
  dollars: string;
  unit: string;
  category: string;
  scope_note: string;
  confidence: 'confirmed' | 'needs_review';
};

const emptyDraft = (): Draft => ({
  name: '', description: '', kind: 'fixed', dollars: '',
  unit: 'job', category: '', scope_note: '', confidence: 'confirmed',
});

const draftFrom = (task: BookTaskRow): Draft => ({
  name: task.name,
  description: task.description ?? '',
  kind: task.kind,
  dollars: money(task.price_cents),
  unit: task.unit,
  category: task.category ?? '',
  scope_note: task.scope_note ?? '',
  confidence: task.confidence,
});

export function BookEditor({ tasks }: { tasks: BookTaskRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send(path: string, method: 'POST' | 'PATCH', body: unknown) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(await readError(response, 'That didn’t save.'));
      setEditing(null);
      setAdding(false);
      setDraft(emptyDraft());
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t save.');
    } finally {
      setBusy(false);
    }
  }

  function save(id: string | null) {
    const dollars = Number(draft.dollars);
    if (!Number.isFinite(dollars) || dollars < 0) {
      setError('Enter a price like 175 or 175.50.');
      return;
    }
    const body = {
      name: draft.name,
      description: draft.description || null,
      kind: draft.kind,
      // Dollars in, cents out — rounded here so no fractional cent ever reaches
      // the database.
      price_cents: Math.round(dollars * 100),
      unit: draft.unit,
      category: draft.category || null,
      scope_note: draft.scope_note || null,
      confidence: draft.confidence,
    };
    if (id) send(`/api/price-book/${encodeURIComponent(id)}`, 'PATCH', body);
    else send('/api/price-book', 'POST', body);
  }

  const input = (value: string, onChange: (v: string) => void, placeholder: string, wide = false) => (
    <input
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      style={{
        background: '#080A0D', color: C.text, border: `1px solid ${C.border}`,
        borderRadius: 7, padding: '8px 10px', fontSize: 13, width: wide ? '100%' : 110,
        fontFamily: 'inherit',
      }}
    />
  );

  const button = (label: string, onClick: () => void, outlined = false) => (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      style={{
        background: outlined ? 'none' : busy ? C.border : C.orange,
        color: outlined ? (busy ? C.muted : C.warn) : busy ? C.muted : '#F5EEE8',
        border: outlined ? `1px solid ${busy ? C.border : C.warn}` : 0,
        borderRadius: 7, padding: '7px 11px', fontSize: 11, fontWeight: 700,
        letterSpacing: 1, textTransform: 'uppercase', cursor: busy ? 'wait' : 'pointer',
      }}
    >
      {busy ? '…' : label}
    </button>
  );

  const form = (id: string | null) => (
    <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
      {input(draft.name, v => setDraft({ ...draft, name: v }), 'Task name', true)}
      {input(draft.description, v => setDraft({ ...draft, description: v }), 'What it includes', true)}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ fontSize: 13, color: C.muted }}>$</span>
        {input(draft.dollars, v => setDraft({ ...draft, dollars: v }), '175.00')}
        {input(draft.unit, v => setDraft({ ...draft, unit: v }), 'job')}
        {input(draft.category, v => setDraft({ ...draft, category: v }), 'doors')}
        <select
          value={draft.kind}
          onChange={e => setDraft({ ...draft, kind: e.target.value as Draft['kind'] })}
          style={{
            background: '#080A0D', color: C.text, border: `1px solid ${C.border}`,
            borderRadius: 7, padding: '8px 10px', fontSize: 13, fontFamily: 'inherit',
          }}
        >
          <option value="fixed">Fixed — copied exactly</option>
          <option value="comparable">Comparable — anchor only</option>
        </select>
      </div>
      {draft.kind === 'comparable' &&
        input(draft.scope_note, v => setDraft({ ...draft, scope_note: v }), 'Why this job cost what it did', true)}
      {draft.confidence === 'needs_review' && (
        <label style={{ fontSize: 12, color: C.warn, display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            type="checkbox"
            onChange={e => setDraft({ ...draft, confidence: e.target.checked ? 'confirmed' : 'needs_review' })}
          />
          This price is current
        </label>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        {button('Save', () => save(id))}
        {button('Cancel', () => { setEditing(null); setAdding(false); setError(''); }, true)}
      </div>
    </div>
  );

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        {adding
          ? <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, padding: 14 }}>{form(null)}</div>
          : button('Add a price', () => { setDraft(emptyDraft()); setAdding(true); setEditing(null); setError(''); })}
      </div>

      {error && <p role="alert" style={{ color: C.warn, fontSize: 12, margin: '0 0 12px' }}>{error}</p>}

      {tasks.length === 0 && (
        <p style={{ fontSize: 13, color: C.muted, lineHeight: 1.6 }}>
          No prices yet. Sturdy will estimate from your hourly rate until you add some —
          which works, but your own numbers are better than anything it can calculate.
        </p>
      )}

      {tasks.map(task => (
        <div
          key={task.id}
          style={{
            background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10,
            padding: 14, marginBottom: 8, opacity: task.active ? 1 : 0.55,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14, color: C.text }}>
                {task.name}
                {!task.active && <span style={{ color: C.faint, fontSize: 11 }}> · retired</span>}
              </div>
              <div style={{ fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', color: task.kind === 'fixed' ? C.blue : C.faint, marginTop: 3 }}>
                {task.kind === 'fixed' ? 'Fixed' : 'Comparable'}
                {task.category ? ` · ${task.category}` : ''}
                {task.confidence === 'needs_review' ? ' · check this price' : ''}
                {task.source_ref ? ` · from #${task.source_ref}` : ''}
              </div>
            </div>
            <div style={{ fontSize: 15, color: C.orange, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
              ${money(task.price_cents)}
              <span style={{ color: C.faint, fontSize: 11 }}> /{task.unit}</span>
            </div>
          </div>

          {task.description && (
            <p style={{ fontSize: 12, color: C.muted, margin: '8px 0 0', lineHeight: 1.55 }}>{task.description}</p>
          )}
          {task.scope_note && (
            <p style={{ fontSize: 12, color: C.faint, margin: '6px 0 0', lineHeight: 1.55 }}>{task.scope_note}</p>
          )}

          {editing === task.id ? (
            form(task.id)
          ) : (
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              {button('Edit', () => { setDraft(draftFrom(task)); setEditing(task.id); setAdding(false); setError(''); }, true)}
              {button(
                task.active ? 'Retire' : 'Restore',
                () => send(`/api/price-book/${encodeURIComponent(task.id)}`, 'PATCH', { setActive: !task.active }),
                true
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
