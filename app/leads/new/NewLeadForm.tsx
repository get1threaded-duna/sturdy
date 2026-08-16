'use client';

import { useState } from 'react';
import { compressImage } from '@/lib/photo-compress';
import { readError } from '@/lib/api-response';

// Builder-facing, so the dark Sturdy chrome and trade shorthand — this is the
// contractor entering a job they took the call for, not a homeowner being
// walked through a form.

const C = {
  bg: '#080A0D', surf: '#111620', elev: '#1A2030', border: '#1E2530',
  blue: '#4A90D9', orange: '#C05621', text: '#EEF0F0', muted: '#8899AA', faint: '#3A4A58',
};

const CATEGORIES = [
  'Plumbing', 'Drywall or ceiling', 'Roof or gutters', 'Deck or fence',
  'Kitchen or bath', 'Flooring', 'Doors or windows', 'Electrical',
  'Painting', 'Something else',
];

const MAX_PHOTOS = 8;

const field = {
  width: '100%',
  boxSizing: 'border-box' as const,
  background: C.elev,
  border: `1px solid ${C.border}`,
  borderRadius: 8,
  color: C.text,
  fontSize: 16,
  padding: '11px 12px',
  outline: 'none',
  fontFamily: 'inherit',
};

const label = {
  display: 'block',
  fontSize: 10,
  letterSpacing: 2,
  textTransform: 'uppercase' as const,
  color: C.blue,
  margin: '0 0 6px',
};

export default function NewLeadForm() {
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    setError('');
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) {
      setError(`That's the ${MAX_PHOTOS}-photo limit.`);
      return;
    }
    try {
      const picked = Array.from(files).slice(0, room);
      const urls = await Promise.all(picked.map(f => compressImage(f)));
      setPhotos(prev => [...prev, ...urls]);
    } catch {
      setError("One of those photos couldn't be read. Try another.");
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (photos.length === 0) {
      setError('Add at least one photo — the read is built from them.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category, note, name, email, phone,
          photos: photos.map(dataUrl => ({ kind: 'context', dataUrl })),
        }),
      });
      if (!res.ok) {
        setError(await readError(res, "That didn't save. Try again."));
        setBusy(false);
        return;
      }
      const data = (await res.json()) as { leadId: string };
      // Full navigation so the freshly written lead is server-rendered.
      window.location.assign(`/leads/${data.leadId}`);
    } catch {
      setError('Network error. Try again.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <label style={label} htmlFor="category">What kind of work</label>
        <select id="category" value={category} onChange={e => setCategory(e.target.value)} style={field}>
          {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      <div>
        <label style={label} htmlFor="note">The job</label>
        <textarea
          id="note"
          value={note}
          onChange={e => setNote(e.target.value)}
          rows={4}
          placeholder="What they asked for, measurements you took, anything the photos don't show."
          style={{ ...field, resize: 'vertical' }}
        />
        {/* Measurements are the usual reason a read lands below the confidence
            gate — photos can't show linear feet or ceiling height. Saying so
            here is cheaper than a site visit. */}
        <p style={{ fontSize: 11, color: C.faint, margin: '6px 0 0', lineHeight: 1.5 }}>
          Include dimensions if you have them. Photos can&apos;t show linear feet or
          ceiling height, and without those a job usually routes to a site visit.
        </p>
      </div>

      <div>
        <label style={label}>Photos ({photos.length}/{MAX_PHOTOS})</label>
        <input
          type="file"
          accept="image/*"
          multiple
          onChange={e => addPhotos(e.target.files)}
          style={{ ...field, fontSize: 13, padding: 10 }}
        />
        {photos.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 8, marginTop: 10 }}>
            {photos.map((src, i) => (
              <div key={i} style={{ position: 'relative' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt={`Photo ${i + 1}`} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 8, border: `1px solid ${C.border}`, display: 'block' }} />
                <button
                  type="button"
                  onClick={() => setPhotos(prev => prev.filter((_, j) => j !== i))}
                  aria-label={`Remove photo ${i + 1}`}
                  style={{ position: 'absolute', top: 4, right: 4, background: 'rgba(8,10,13,0.85)', border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, fontSize: 12, lineHeight: 1, padding: '3px 6px', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <label style={label}>Customer (optional)</label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="Name" style={field} />
          <input value={email} onChange={e => setEmail(e.target.value)} type="email" placeholder="Email" autoComplete="off" style={field} />
          <input value={phone} onChange={e => setPhone(e.target.value)} type="tel" placeholder="Phone" style={field} />
        </div>
        <p style={{ fontSize: 11, color: C.faint, margin: '6px 0 0', lineHeight: 1.5 }}>
          Matching an existing customer by email or phone files this under them
          instead of creating a duplicate.
        </p>
      </div>

      <button
        type="submit"
        disabled={busy}
        style={{
          width: '100%', padding: '14px', background: 'none',
          border: `1px solid ${busy ? C.border : C.orange}`, borderRadius: 10,
          fontSize: 15, letterSpacing: 2, textTransform: 'uppercase',
          color: busy ? C.faint : C.orange, cursor: busy ? 'default' : 'pointer',
          fontFamily: 'inherit',
        }}
      >
        {busy ? 'Saving…' : 'Create lead'}
      </button>

      {error && <p style={{ color: '#F08A8A', fontSize: 13, margin: 0, lineHeight: 1.5 }}>{error}</p>}
    </form>
  );
}
