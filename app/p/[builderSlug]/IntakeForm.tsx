'use client';

import { useState } from 'react';

// Stage 1 intake form (homeowner-facing).
//
// Voice: plain and warm, zero AI jargon. Buttons say what happens.
// Styling: portal build-conventions — Inter, CSS custom properties, no hardcoded
// hex in markup, mobile-first (the homeowner is on their phone, on the couch).
//
// Photos are compressed client-side before upload. The canvas re-encode also
// drops EXIF (including GPS location) — privacy by construction, and it keeps
// the request small enough for a serverless body limit.

type PhotoKind = 'wide' | 'close' | 'context';
type Slot = { kind: PhotoKind; label: string; hint: string };

const SLOTS: Slot[] = [
  { kind: 'wide', label: 'The whole area', hint: 'Stand back so we can see the space' },
  { kind: 'close', label: 'Up close', hint: 'The actual problem spot' },
  { kind: 'context', label: 'What’s around it', hint: 'Walls, floor, nearby fixtures' },
];

const CATEGORIES = [
  'Drain or plumbing',
  'Drywall or ceiling',
  'Deck or porch',
  'Fence or gate',
  'Furniture assembly',
  'Electrical',
  'Painting',
  'Something else',
];

const MAX_EXTRAS = 5;

function compress(file: File, maxPx = 1400): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) { URL.revokeObjectURL(url); reject(new Error('no canvas')); return; }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

export default function IntakeForm({
  builderSlug,
  businessName,
  logoUrl,
  accent,
}: {
  builderSlug: string;
  businessName: string;
  logoUrl: string | null;
  accent?: string;
}) {
  const [category, setCategory] = useState('');
  const [slotPhotos, setSlotPhotos] = useState<Partial<Record<PhotoKind, string>>>({});
  const [extras, setExtras] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  // Only asked when the homeowner gives BOTH — with one contact detail there is
  // nothing to choose, and an extra control for a decision that doesn't exist is
  // friction on the one form that must not have any.
  const [preferredChannel, setPreferredChannel] = useState<'sms' | 'email' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const photoCount = Object.keys(slotPhotos).length + extras.length;
  const canSubmit =
    !busy && !!category && photoCount > 0 && (email.trim() !== '' || phone.trim() !== '');

  async function onSlotPick(kind: PhotoKind, file: File | undefined) {
    if (!file) return;
    try {
      const dataUrl = await compress(file);
      setSlotPhotos(prev => ({ ...prev, [kind]: dataUrl }));
    } catch {
      setError('That photo didn’t load. Try taking it again.');
    }
  }

  async function onExtraPick(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_EXTRAS - extras.length;
    const picked = Array.from(files).slice(0, room);
    try {
      const urls = await Promise.all(picked.map(f => compress(f)));
      setExtras(prev => [...prev, ...urls]);
    } catch {
      setError('One of those photos didn’t load. Try again.');
    }
  }

  async function submit() {
    setBusy(true);
    setError(null);
    const photos = [
      ...Object.entries(slotPhotos).map(([kind, dataUrl]) => ({ kind, dataUrl })),
      ...extras.map(dataUrl => ({ kind: 'context', dataUrl })),
    ];
    try {
      const res = await fetch('/api/intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          builderSlug,
          category,
          note,
          name,
          email,
          phone,
          preferredChannel,
          photos,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Something went wrong. Please try again.');
      } else {
        setDone(true);
      }
    } catch {
      setError('We couldn’t reach the server. Check your signal and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <main className="portal-shell" style={accent ? { ['--accent' as string]: accent } : undefined}>
        <Styles />
        <Header businessName={businessName} logoUrl={logoUrl} />
        <div className="card center">
          <h1 className="h1">Got it — thank you!</h1>
          <p className="body">
            {businessName} has your photos and will take a look. You’ll hear back with a price,
            usually within a few hours.
          </p>
        </div>
        <Footer />
      </main>
    );
  }

  return (
    <main className="portal-shell" style={accent ? { ['--accent' as string]: accent } : undefined}>
      <Styles />
      <Header businessName={businessName} logoUrl={logoUrl} />

      <h1 className="h1">What needs fixing?</h1>
      <p className="body">
        Send a few photos and {businessName} will get you a price — no visit needed to start.
      </p>

      <section className="card">
        <h2 className="h2">Pick what’s closest</h2>
        <div className="chips">
          {CATEGORIES.map(c => (
            <button
              key={c}
              type="button"
              className={`chip${category === c ? ' chip-on' : ''}`}
              onClick={() => setCategory(c)}
            >
              {c}
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <h2 className="h2">Show us the job</h2>
        <p className="hint">These three shots help us price it right the first time.</p>
        <div className="slots">
          {SLOTS.map(s => (
            <label key={s.kind} className={`slot${slotPhotos[s.kind] ? ' slot-filled' : ''}`}>
              {slotPhotos[s.kind] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={slotPhotos[s.kind]} alt={s.label} className="thumb" />
              ) : (
                <span className="slot-plus">+</span>
              )}
              <span className="slot-label">{s.label}</span>
              <span className="slot-hint">{s.hint}</span>
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={e => onSlotPick(s.kind, e.target.files?.[0])}
              />
            </label>
          ))}
        </div>

        {extras.length > 0 && (
          <div className="extras">
            {extras.map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={src} alt={`Extra ${i + 1}`} className="extra-thumb" />
            ))}
          </div>
        )}

        {extras.length < MAX_EXTRAS && (
          <label className="ghost-btn">
            Add more photos
            <input
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={e => onExtraPick(e.target.files)}
            />
          </label>
        )}
      </section>

      <section className="card">
        <h2 className="h2">Anything we should know?</h2>
        <textarea
          className="input"
          rows={3}
          value={note}
          placeholder="How long it’s been going on, what you’ve already tried…"
          onChange={e => setNote(e.target.value)}
        />
      </section>

      <section className="card">
        <h2 className="h2">Where should we send the price?</h2>
        <input
          className="input"
          placeholder="Your name"
          value={name}
          onChange={e => setName(e.target.value)}
        />
        <input
          className="input"
          type="email"
          inputMode="email"
          placeholder="Email"
          value={email}
          onChange={e => setEmail(e.target.value)}
        />
        <input
          className="input"
          type="tel"
          inputMode="tel"
          placeholder="Phone"
          value={phone}
          onChange={e => setPhone(e.target.value)}
        />
        {email.trim() !== '' && phone.trim() !== '' ? (
          <>
            <p className="hint">How should we reach you?</p>
            <div className="chips">
              {([
                ['sms', 'Text me'],
                ['email', 'Email me'],
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`chip${preferredChannel === value ? ' chip-on' : ''}`}
                  aria-pressed={preferredChannel === value}
                  onClick={() => setPreferredChannel(preferredChannel === value ? null : value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        ) : (
          <p className="hint">Email or phone — whichever you check most.</p>
        )}
      </section>

      {error && <p className="error">{error}</p>}

      <div className="submit-bar">
        <button type="button" className="primary" disabled={!canSubmit} onClick={submit}>
          {busy ? 'Sending…' : 'Send my photos'}
        </button>
      </div>

      <Footer />
    </main>
  );
}

function Header({ businessName, logoUrl }: { businessName: string; logoUrl: string | null }) {
  return (
    <header className="portal-header">
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logoUrl} alt={businessName} className="logo" />
      ) : null}
      <span className="biz">{businessName}</span>
    </header>
  );
}

function Footer() {
  return <p className="powered">Powered by Sturdy</p>;
}

function Styles() {
  return (
    <style>{`
      :root {
        --bg: #FAF7F2;
        --surface: #FFFFFF;
        --ink: #1C1A17;
        --muted: #6B6459;
        --line: #E6DFD4;
        --accent: #C2410C;
        --accent-soft: #FDF0E7;
        --danger: #B3261E;
        --radius: 14px;
      }
      * { box-sizing: border-box; }
      .portal-shell {
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif;
        background: var(--bg); color: var(--ink);
        min-height: 100vh; max-width: 560px; margin: 0 auto;
        padding: 20px 18px calc(96px + env(safe-area-inset-bottom));
      }
      .portal-header { display: flex; align-items: center; gap: 10px; margin-bottom: 22px; }
      .logo { height: 34px; width: auto; border-radius: 6px; }
      .biz { font-weight: 600; font-size: 16px; letter-spacing: -0.01em; }
      .h1 { font-size: 26px; line-height: 1.2; letter-spacing: -0.02em; margin: 0 0 8px; }
      .h2 { font-size: 15px; font-weight: 600; margin: 0 0 10px; }
      .body { font-size: 15px; line-height: 1.55; color: var(--muted); margin: 0 0 20px; }
      .hint { font-size: 13px; color: var(--muted); margin: 8px 0 0; }
      .card {
        background: var(--surface); border: 1px solid var(--line);
        border-radius: var(--radius); padding: 16px; margin-bottom: 14px;
      }
      .card.center { text-align: center; padding: 32px 20px; }
      .chips { display: flex; flex-wrap: wrap; gap: 8px; }
      .chip {
        font: inherit; font-size: 14px; padding: 9px 14px; border-radius: 999px;
        border: 1px solid var(--line); background: var(--surface); color: var(--ink);
        cursor: pointer; -webkit-tap-highlight-color: transparent;
      }
      .chip-on { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); font-weight: 600; }
      .slots { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
      .slot {
        display: flex; flex-direction: column; align-items: center; gap: 3px;
        border: 1px dashed var(--line); border-radius: 12px; padding: 12px 6px;
        text-align: center; cursor: pointer; background: var(--bg); overflow: hidden;
      }
      .slot-filled { border-style: solid; border-color: var(--accent); }
      .slot-plus { font-size: 22px; color: var(--muted); line-height: 1.4; }
      .slot-label { font-size: 12px; font-weight: 600; }
      .slot-hint { font-size: 10px; color: var(--muted); line-height: 1.3; }
      .thumb { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 8px; }
      .extras { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
      .extra-thumb { width: 58px; height: 58px; object-fit: cover; border-radius: 8px; border: 1px solid var(--line); }
      .ghost-btn {
        display: block; text-align: center; margin-top: 12px; padding: 11px;
        border: 1px solid var(--line); border-radius: 10px; font-size: 14px;
        color: var(--muted); cursor: pointer;
      }
      .input {
        font: inherit; font-size: 16px; width: 100%; padding: 12px 13px;
        border: 1px solid var(--line); border-radius: 10px; background: var(--bg);
        color: var(--ink); margin-bottom: 10px; resize: none;
      }
      .input:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
      .error { color: var(--danger); font-size: 14px; margin: 4px 2px 0; }
      .submit-bar {
        position: fixed; left: 0; right: 0; bottom: 0; padding: 12px 18px calc(12px + env(safe-area-inset-bottom));
        background: color-mix(in srgb, var(--bg) 92%, transparent);
        backdrop-filter: blur(10px); border-top: 1px solid var(--line);
      }
      .primary {
        font: inherit; font-size: 16px; font-weight: 600; width: 100%; max-width: 524px;
        margin: 0 auto; display: block; padding: 15px; border: none; border-radius: 12px;
        background: var(--accent); color: #fff; cursor: pointer;
      }
      .primary:disabled { background: var(--line); color: var(--muted); cursor: not-allowed; }
      .powered { text-align: center; font-size: 12px; color: var(--muted); margin: 20px 0 0; }
      .portal-note { padding: 40px 20px; text-align: center; color: var(--muted); }
    `}</style>
  );
}
