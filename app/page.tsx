'use client';

import { useState, useRef, useEffect } from 'react';
import jsPDF from 'jspdf';
import {
  type EstimateResult, type EditItem, type EditDraft,
  applyMarkup, estimateSubtotal, editDraftSubtotal, toEditDraft, commitEditDraft,
} from '@/lib/estimate';
import { formatPhone } from '@/lib/format';
import { serializeDraft, parseDraft } from '@/lib/draft';
import { RATE_CARD_DEFAULTS, parseRateCard, buildRateCardPayload } from '@/lib/rate-card';
import { saveEstimate, loadLatestEstimate, updateEstimateCustomerName } from '@/lib/estimates/store';
import { deliverPdf, pdfFilename } from '@/lib/deliver-pdf';
import { calculateDeposit } from '@/lib/deposit';
import { calculateDeposit } from '@/lib/deposit';

// ── Types ────────────────────────────────────────────────────────────────────
type Photo = { file: File; preview: string };

// ── Design tokens ────────────────────────────────────────────────────────────
const C = {
  bg: '#080A0D', surf: '#111620', elev: '#1A2030', border: '#1E2530',
  blue: '#4A90D9', orange: '#C05621', orangeDim: 'rgba(192,86,33,0.12)',
  blueDim: 'rgba(74,144,217,0.12)', text: '#EEF0F0', muted: '#8899AA',
  faint: '#3A4A58', lightBg: '#EEEFF2',
};
const F = { display: "'Bebas Neue', sans-serif", body: "'Barlow', sans-serif", mono: "'DM Mono', monospace" };

// ── Helpers ──────────────────────────────────────────────────────────────────
const STORAGE_KEYS = {
  onboarded: 'sturdy_onboarded',
  quoteCount: 'sturdy_quote_count',
  draft: 'sturdy_draft',
  rateCard: 'sturdy_ratecard',
} as const;

// Keep this bridge for one release so existing users retain settings and drafts.
const migrateLegacyStorage = () => {
  const legacyKeys: Record<keyof typeof STORAGE_KEYS, string> = {
    onboarded: 'forge_onboarded',
    quoteCount: 'forge_quote_count',
    draft: 'forge_draft',
    rateCard: 'forge_ratecard',
  };
  for (const key of Object.keys(STORAGE_KEYS) as Array<keyof typeof STORAGE_KEYS>) {
    const nextKey = STORAGE_KEYS[key];
    if (localStorage.getItem(nextKey) === null) {
      const legacyValue = localStorage.getItem(legacyKeys[key]);
      if (legacyValue !== null) localStorage.setItem(nextKey, legacyValue);
    }
  }
};

const compressImage = (file: File, maxPx = 1024): Promise<string> =>
  new Promise(resolve => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, maxPx / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.8));
    }; img.src = url;
  });

// ── Sturdy Haptic Language ─────────────────────────────────────────────────
// Every vibration communicates purpose. Never decoration.
// Progressive: patterns grow more substantial as the Builder moves toward completion.
const Hx = {
  soft:     () => { try { (navigator as any).vibrate?.(8) } catch {} },                              // "I'm here" — button tap, opening
  progress: () => { try { (navigator as any).vibrate?.([8, 60, 8]) } catch {} },                     // "Moving forward" — step complete, recording captured
  success:  () => { try { (navigator as any).vibrate?.([12, 80, 7]) } catch {} },                    // "Done well" — estimate ready, rates saved
  confirm:  () => { try { (navigator as any).vibrate?.([14, 65, 9, 55, 6]) } catch {} },             // "Locked in" — PDF sent, commitment made
  momentum: () => { try { (navigator as any).vibrate?.([6, 45, 10, 45, 16]) } catch {} },            // "Launched" — get started, onboarding complete
  tick:     () => { try { (navigator as any).vibrate?.(4) } catch {} },                              // "Checkpoint" — slider milestone
};
const haptic = (ms = 8) => Hx.soft(); // PressButton baseline

// ── PressButton — touch-action: manipulation fixes iOS zoom bubble ────────────
function PressButton({ children, style, disabled, onClick, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const [p, setP] = useState(false);
  return (
    <button {...props} disabled={disabled} onClick={onClick}
      onPointerDown={() => { if (!disabled) { setP(true); haptic(); } }}
      onPointerUp={() => setP(false)} onPointerLeave={() => setP(false)} onPointerCancel={() => setP(false)}
      style={{
        ...style,
        transform: p && !disabled ? 'scale(0.96)' : 'scale(1)',
        opacity: p && !disabled ? 0.82 : 1,
        transition: 'transform 0.12s cubic-bezier(0.25,0.46,0.45,0.94), opacity 0.1s ease, background 0.15s ease',
        WebkitTapHighlightColor: 'transparent',
        userSelect: 'none',
        touchAction: 'manipulation',
        cursor: disabled ? 'not-allowed' : 'pointer',
      }}>
      {children}
    </button>
  );
}

function PressLabel({ children, style, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  const [p, setP] = useState(false);
  return (
    <label {...props}
      onPointerDown={() => { setP(true); haptic(); }}
      onPointerUp={() => setP(false)} onPointerLeave={() => setP(false)}
      style={{
        ...style,
        transform: p ? 'scale(0.97)' : 'scale(1)',
        opacity: p ? 0.82 : 1,
        transition: 'transform 0.12s ease, opacity 0.1s ease',
        WebkitTapHighlightColor: 'transparent',
        userSelect: 'none',
        touchAction: 'manipulation',
      }}>
      {children}
    </label>
  );
}

// ── Shared UI ────────────────────────────────────────────────────────────────
const Label = ({ children }: { children: React.ReactNode }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
    <div style={{ width: 2, height: 10, background: C.blue, borderRadius: 1 }} />
    <span style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 3, textTransform: 'uppercase' as const, color: C.blue }}>{children}</span>
  </div>
);

const Dots = ({ total, active }: { total: number; active: number }) => (
  <div style={{ display: 'flex', gap: 6, justifyContent: 'center', marginBottom: 16 }}>
    {Array.from({ length: total }).map((_, i) => (
      <div key={i} style={{ height: 6, width: i === active ? 20 : 6, borderRadius: 3, background: i === active ? C.orange : '#CCC', transition: 'all .3s cubic-bezier(0.16,1,0.3,1)' }} />
    ))}
  </div>
);

// ── Sturdy Motion System ──────────────────────────────────────────────────────
// Spring curves — named for what they communicate, never for decoration.
// enter: things arrive with confidence. exit: things leave with purpose.
// bounce: reserved for moments of delight (success, completion).
const SPRING = {
  enter:    'cubic-bezier(0.16, 1, 0.3, 1)',
  exit:     'cubic-bezier(0.4, 0, 1, 1)',
  bounce:   'cubic-bezier(0.34, 1.56, 0.64, 1)',
  standard: 'cubic-bezier(0.4, 0, 0.2, 1)',
  gentle:   'cubic-bezier(0.25, 1, 0.5, 1)',
};
const DUR = { instant: '80ms', quick: '150ms', standard: '240ms', deliberate: '380ms', dramatic: '520ms' };

const GlobalStyles = () => (
  <style>{`
    /* ── Entrance animations ── */
    @keyframes fadeUp    { from { opacity:0; transform:translateY(14px); } to { opacity:1; transform:translateY(0); } }
    @keyframes slideUp   { from { opacity:0; transform:translateY(28px); } to { opacity:1; transform:translateY(0); } }
    @keyframes slideIn   { from { opacity:0; transform:translateY(32px) scale(0.98); } to { opacity:1; transform:translateY(0) scale(1); } }
    @keyframes staggerIn { from { opacity:0; transform:translateX(-10px); } to { opacity:1; transform:translateX(0); } }
    @keyframes popIn     { 0%{opacity:0;transform:scale(0.88)} 65%{transform:scale(1.04)} 100%{opacity:1;transform:scale(1)} }
    @keyframes logoIn    { 0%{opacity:0;transform:scale(0.8)} 70%{transform:scale(1.04)} 100%{opacity:1;transform:scale(1)} }
    /* Spring entrance — overshoots slightly then settles */
    @keyframes springIn  { 0%{opacity:0;transform:scale(0.92) translateY(12px)} 60%{opacity:1;transform:scale(1.02) translateY(-2px)} 100%{opacity:1;transform:scale(1) translateY(0)} }
    /* Line items reveal one by one */
    @keyframes lineItemReveal { from{opacity:0;transform:translateY(10px)} to{opacity:1;transform:translateY(0)} }
    /* Success bounce — for estimate arrival and completion moments */
    @keyframes successBounce { 0%{transform:scale(1)} 30%{transform:scale(1.06)} 60%{transform:scale(0.97)} 100%{transform:scale(1)} }
    /* Total number emphasis on arrival */
    @keyframes totalPop { 0%{transform:scale(0.85);opacity:0} 65%{transform:scale(1.08)} 100%{transform:scale(1);opacity:1} }
    /* Send completion flash */
    @keyframes sendFlash { 0%{background:rgba(61,174,107,0.15)} 100%{background:transparent} }

    /* ── AI Thinking ── */
    @keyframes thinkDot  { 0%,80%,100%{transform:scale(0.6);opacity:0.3} 40%{transform:scale(1);opacity:1} }
    @keyframes thinkPhrase { 0%{opacity:0;transform:translateY(6px)} 15%,85%{opacity:1;transform:translateY(0)} 100%{opacity:0;transform:translateY(-6px)} }
    @keyframes sBreathe  { 0%,100%{opacity:0.5;transform:scale(0.96)} 50%{opacity:1;transform:scale(1.02)} }

    /* ── Skeleton shimmer ── */
    @keyframes skelShimmer {
      0%   { background-position: -400px 0; }
      100% { background-position:  400px 0; }
    }
    .skel {
      background: linear-gradient(90deg, #111620 25%, #1A2030 50%, #111620 75%);
      background-size: 800px 100%;
      animation: skelShimmer 1.4s ease infinite;
      border-radius: 8px;
    }

    /* ── Persistent utility ── */
    @keyframes glowBreathe { 0%,100%{box-shadow:0 0 50px rgba(74,144,217,0.2),0 0 100px rgba(74,144,217,0.08)} 50%{box-shadow:0 0 80px rgba(74,144,217,0.45),0 0 160px rgba(74,144,217,0.18)} }
    @keyframes recPulse    { 0%,100%{opacity:1} 50%{opacity:0.3} }
    @keyframes waveBar     { 0%,100%{transform:scaleY(1)} 50%{transform:scaleY(1.9)} }
    @keyframes spin        { to{transform:rotate(360deg)} }
    @keyframes shimmer     { 0%{opacity:0.4} 50%{opacity:1} 100%{opacity:0.4} }

    /* ── Touch & select ── */
    * { -webkit-touch-callout:none; -webkit-user-select:none; user-select:none; }
    input,textarea,[contenteditable] { -webkit-user-select:text; user-select:text; }
    button,label,input,textarea,[role="button"] { touch-action:manipulation; -webkit-tap-highlight-color:transparent; }
    input,textarea { touch-action:auto; }
  `}</style>
);

// ── Main component ────────────────────────────────────────────────────────────
export default function Home() {
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  const [showReturnFlash, setShowReturnFlash] = useState(false);
  const [returnFlashOut, setReturnFlashOut] = useState(false);
  const [quoteCount, setQuoteCount] = useState(0);
  const [countDisplay, setCountDisplay] = useState(0);
  const [step, setStep] = useState(0);
  const [splashIn, setSplashIn] = useState(false);
  useEffect(() => {
    migrateLegacyStorage();
    const alreadyOnboarded = !!localStorage.getItem(STORAGE_KEYS.onboarded);
    const savedCount = parseInt(localStorage.getItem(STORAGE_KEYS.quoteCount) || '0', 10);
    setQuoteCount(savedCount);
    setHasDraft(!!localStorage.getItem(STORAGE_KEYS.draft));
    if (alreadyOnboarded) {
      setShowReturnFlash(true);
      // count-up animation
      let i = 0; const target = savedCount;
      const step = Math.max(1, Math.ceil(target / 18));
      const tick = setInterval(() => { i = Math.min(i + step, target); setCountDisplay(i); if (i >= target) clearInterval(tick); }, 55);
      // slam out after 1.5s, reveal app
      setTimeout(() => setReturnFlashOut(true), 1400);
      setTimeout(() => { setShowReturnFlash(false); setOnboarded(true); }, 1900);
    } else {
      setOnboarded(false);
    }
  }, []);
  useEffect(() => { if (onboarded === false && step === 0) { const t = setTimeout(() => setSplashIn(true), 60); return () => clearTimeout(t); } }, [onboarded, step]);
  const completeOnboarding = () => { localStorage.setItem(STORAGE_KEYS.onboarded, 'true'); setOnboarded(true); };

  // Keyboard height — fixed calculation: innerHeight minus visual viewport height
  const [kbH, setKbH] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const kb = window.innerHeight - vv.height;
      setKbH(Math.max(0, kb));
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    // Fallback: focusin/out for older iOS
    const onFocus = () => setTimeout(update, 350);
    const onBlur = () => setTimeout(() => setKbH(0), 150);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
    };
  }, []);

  // Capture states
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [recDur, setRecDur] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [textNotes, setTextNotes] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [sendSuccess, setSendSuccess] = useState(false);
  const [estimate, setEstimate] = useState<EstimateResult | null>(null);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [markup, setMarkup] = useState(30);
  const [customerName, setCustomerName] = useState('');
  const [requiresMultipleVisits, setRequiresMultipleVisits] = useState(false);
  const [docType, setDocType] = useState<'estimate' | 'invoice'>('estimate');
  const [savedEstimateId, setSavedEstimateId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadLatestEstimate()
      .then(res => {
        if (!cancelled && res) {
          setEstimate(res.estimate);
          setMarkup(res.markup || 30);
          setCustomerName(res.customerName);
          setRequiresMultipleVisits(false);
          setSavedEstimateId(res.id);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const persistCustomerName = () => {
    if (savedEstimateId) void updateEstimateCustomerName(savedEstimateId, customerName);
  };

  // ── Edit mode + draft persistence ─────────────────────────────────────────────
  const [editMode, setEditMode] = useState(false);
  const [edit, setEdit] = useState<EditDraft | null>(null);
  const [discardArm, setDiscardArm] = useState(false);   // two-tap discard safety
  const [hasDraft, setHasDraft] = useState(false);        // shows resume chip
  const [sendError, setSendError] = useState('');         // PDF delivery failed
  // Set once the estimate has been sent. "Resume" is for work you were interrupted
  // in the middle of — a finished, sent quote coming back as an unfinished draft
  // reads like you never sent it. Cleared the moment this becomes live work again.
  const [sent, setSent] = useState(false);

  // Enter edit mode — snapshot the estimate into editable strings
  const startEdit = () => {
    if (!estimate) return;
    setEdit(toEditDraft(estimate));
    setEditMode(true);
    Hx.soft();
  };

  // Commit — parse strings, drop empty lines, write back to the real estimate
  const commitEdit = () => {
    if (!edit) return;
    const next = commitEditDraft(edit, estimate!.project_summary);
    if (!next) { cancelEdit(); return; } // never commit an empty estimate
    setEstimate(next);
    setEditMode(false);
    setEdit(null);
    setSent(false); // edited after sending — it's live work again, so it can resume

    Hx.success(); // "Done well"
  };

  const cancelEdit = () => { setEditMode(false); setEdit(null); Hx.soft(); };

  // Per-line operations
  const setItem = (i: number, patch: Partial<EditItem>) =>
    setEdit(e => e && ({ ...e, line_items: e.line_items.map((it, j) => (j === i ? { ...it, ...patch } : it)) }));

  const removeItem = (i: number) => {
    setEdit(e => e && ({ ...e, line_items: e.line_items.filter((_, j) => j !== i) }));
    Hx.soft();
  };

  const addItem = () => {
    setEdit(e => e && ({
      ...e,
      line_items: [...e.line_items, { category: 'labor' as const, description: '', quantity: '1', unit: 'job', unit_cost: '' }],
    }));
    Hx.soft();
  };

  // Live subtotal while editing (from draft strings)
  const editSubtotal = edit ? editDraftSubtotal(edit.line_items) : 0;

  // ── Draft persistence ─────────────────────────────────────────────────────────
  // Auto-save whenever the committed estimate, markup, or customer changes
  useEffect(() => {
    if (!estimate || sent) return; // a sent quote is finished work, not a draft
    try {
      localStorage.setItem(STORAGE_KEYS.draft, serializeDraft({ estimate, markup, customerName, requiresMultipleVisits }));
    } catch {}
  }, [estimate, markup, customerName, requiresMultipleVisits, sent]);

  const resumeDraft = () => {
    try {
      const d = parseDraft(localStorage.getItem(STORAGE_KEYS.draft));
      if (d) {
        setEstimate(d.estimate);
        setMarkup(d.markup);
        setCustomerName(d.customerName);
        setRequiresMultipleVisits(d.requiresMultipleVisits);
        setSent(false);
        Hx.progress(); // "Moving forward"
      }
    } catch {}
  };

  // Two-tap discard: first tap arms ("Discard?"), second tap within 2.5s confirms
  const discardEstimate = () => {
    if (!discardArm) {
      setDiscardArm(true);
      setTimeout(() => setDiscardArm(false), 2500);
      Hx.soft();
      return;
    }
    try { localStorage.removeItem(STORAGE_KEYS.draft); } catch {}
    setHasDraft(false);
    setEstimate(null);
    setEditMode(false);
    setEdit(null);
    setDiscardArm(false);
    // reset capture inputs for a clean new job
    setPhotos([]);
    setTranscript('');
    setTextNotes('');
    setRequiresMultipleVisits(false);
    setAudioBlob(null);
    setRequiresMultipleVisits(false);
    Hx.progress();
  };

  // Shared input style for edit fields
  const editInput = {
    background: C.elev,
    border: `1px solid ${C.border}`,
    borderRadius: 8,
    color: C.text,
    fontSize: 13,
    fontFamily: F.body,
    padding: '10px 12px',
    outline: 'none',
    boxSizing: 'border-box' as const,
    width: '100%',
  };

  // AI thinking phrase rotation — the Builder feels Sturdy working, not just waiting
  const thinkPhrases = ['Reading the job...', 'Applying your rates...', 'Building your scope...', 'Checking the numbers...'];
  const [thinkPhrase, setThinkPhrase] = useState(0);
  useEffect(() => {
    if (!isGenerating) { setThinkPhrase(0); return; }
    const t = setInterval(() => setThinkPhrase(p => (p + 1) % 4), 1900);
    return () => clearInterval(t);
  }, [isGenerating]);

  // ── Rate card (the Sturdy brain) — stored in localStorage, no backend yet ───
  const [showSettings, setShowSettings] = useState(false);
  const [rateCard, setRateCard] = useState({
    ...RATE_CARD_DEFAULTS,
    signature: '',
  });
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.rateCard);
      if (saved) { const r = parseRateCard(saved); if (r) { setRateCard(prev => ({ ...prev, ...r })); if (r.defaultMarkup) setMarkup(Number(r.defaultMarkup)); } }
    } catch {}
  }, []);
  const saveRateCard = () => {
    localStorage.setItem(STORAGE_KEYS.rateCard, JSON.stringify(rateCard));
    if (rateCard.defaultMarkup) setMarkup(Number(rateCard.defaultMarkup));
    Hx.success(); setShowSettings(false);
  };
  const rcSet = (k: string, v: string) => setRateCard(prev => ({ ...prev, [k]: v }));
  // Logo upload — compress to a small data URL stored in the rate card (localStorage)
  const handleLogoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 320; let { width, height } = img;
        if (width > max || height > max) { const s = max / Math.max(width, height); width *= s; height *= s; }
        const c = document.createElement('canvas'); c.width = width; c.height = height;
        const ctx = c.getContext('2d');
        if (ctx) { ctx.drawImage(img, 0, 0, width, height); rcSet('logo', c.toDataURL('image/png')); Hx.success(); }
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  };
  // Signature upload — stamped above the "Authorized by" line on estimates.
  // Signatures tend to be wide and short, so allow more width than the logo.
  const handleSignatureSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 480; let { width, height } = img;
        if (width > max || height > max) { const s = max / Math.max(width, height); width *= s; height *= s; }
        const c = document.createElement('canvas'); c.width = width; c.height = height;
        const ctx = c.getContext('2d');
        if (ctx) { ctx.drawImage(img, 0, 0, width, height); rcSet('signature', c.toDataURL('image/png')); Hx.success(); }
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  };

  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const canSubmit = !isRecording && !isTranscribing && !isGenerating &&
    (photos.length > 0 || transcript.length > 0 || textNotes.trim().length > 0);

  // Photo handlers
  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const np: Photo[] = Array.from(e.target.files || []).slice(0, 4 - photos.length)
      .map(f => ({ file: f, preview: URL.createObjectURL(f) }));
    setPhotos(prev => [...prev, ...np]); e.target.value = '';
  };
  const removePhoto = (i: number) => setPhotos(prev => { URL.revokeObjectURL(prev[i].preview); return prev.filter((_, j) => j !== i); });

  // Voice handlers
  const startRecording = async () => {
    Hx.soft();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Pick a container Whisper decodes reliably. iOS Safari only offers mp4/aac;
      // Chrome/Android offer webm/opus. Choosing explicitly avoids the silent-decode bug.
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/mpeg'];
      const chosen = preferred.find(t => (window as any).MediaRecorder?.isTypeSupported?.(t)) || '';
      const recorder = chosen ? new MediaRecorder(stream, { mimeType: chosen }) : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      recorder.onstop = async () => {
        const mt = recorder.mimeType || chosen || 'audio/mp4';
        const blob = new Blob(chunksRef.current, { type: mt });
        setAudioBlob(blob); stream.getTracks().forEach(t => t.stop());
        // Guard: too little audio data means the mic captured nothing usable.
        if (blob.size < 2000) { setTranscribeError("Didn't catch that — hold the phone closer and try again."); return; }
        setIsTranscribing(true); setTranscribeError(null); setTranscript('');
        const ext = mt.includes('webm') ? 'webm' : mt.includes('mpeg') ? 'mp3' : 'mp4';
        const fd = new FormData(); fd.append('audio', blob, `rec.${ext}`);
        try {
          const res = await fetch('/api/transcribe', { method: 'POST', body: fd });
          const r = await res.json();
          const clean = (r.text || '').trim();
          // Whisper hallucinates short filler ("Thank you", "you", ".") on silent/undecodable audio.
          const junk = ['thank you', 'thanks for watching', 'you', '.', 'thank you.', 'bye', 'thank you for watching'];
          if (!clean || junk.includes(clean.toLowerCase())) {
            setTranscribeError("Didn't catch clear speech — re-record and describe the job out loud.");
          } else if (r.text) { setTranscript(clean); }
          else { setTranscribeError(r.error || 'Try again'); }
        } catch { setTranscribeError('Network error. Try again.'); }
        finally { setIsTranscribing(false); }
      };
      recorder.start(); recRef.current = recorder; setIsRecording(true); setRecDur(0);
      timerRef.current = setInterval(() => setRecDur(d => d + 1), 1000);
    } catch { alert('Mic access required.'); }
  };
  const stopRecording = () => {
    Hx.progress(); recRef.current?.stop(); setIsRecording(false);
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  };
  const clearAudio = () => { setAudioBlob(null); setTranscript(''); setTranscribeError(null); setRecDur(0); };

  const handleGenerate = async () => {
    Hx.soft(); setIsGenerating(true); setGenerateError(null); setEstimate(null); setSent(false);
    try {
      const rcPayload = buildRateCardPayload(rateCard);
      const res = await fetch('/api/generate-estimate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ transcript, textNotes, rateCard: rcPayload }) });
      const r = await res.json();
      if (r.estimate) {
        Hx.success();
        setEstimate(r.estimate);
        setSavedEstimateId(null);
        saveEstimate(r.estimate, markup, customerName)
          .then(id => { if (id) setSavedEstimateId(id); })
          .catch(() => {});
      }
      else {
        // The server classifies the failure and sends back something already
        // safe to show, plus whether pressing Generate again can help. The old
        // code here rewrote every technical-looking error as "busy moment",
        // which told a Builder to retry forever against a rejected API key.
        // The regex is kept as a backstop for older responses and for anything
        // that reaches here without having been classified.
        const looksTechnical = /[{}"]|error_type|overloaded_error|request_id/i.test(r.error || '');
        const msg = r.error && !looksTechnical
          ? r.error
          : "Sturdy hit a busy moment. Tap Generate again — your photos and voice note are saved.";
        setGenerateError(msg);
      }
    } catch { setGenerateError('Network error. Try again.'); }
    finally { setIsGenerating(false); }
  };

  const resetAll = () => {
    photos.forEach(p => URL.revokeObjectURL(p.preview));
    setPhotos([]); setAudioBlob(null); setTranscript(''); setTextNotes('');
    setEstimate(null); setGenerateError(null); setRecDur(0); setMarkup(30); setCustomerName(''); setRequiresMultipleVisits(false); setSavedEstimateId(null);
    setRequiresMultipleVisits(false);
    setEditMode(false); setEdit(null); setDiscardArm(false); setSent(false);
  };

  const withMarkup = (cost: number) => applyMarkup(cost, markup);
  const subtotal = estimate ? estimateSubtotal(estimate.line_items) : 0;
  const total = withMarkup(subtotal);
  const displayTotal = withMarkup(editMode ? editSubtotal : subtotal);
  const deposit = calculateDeposit(displayTotal, requiresMultipleVisits, {
    threshold: Number(rateCard.depositThreshold || '500'),
    percentage: Number(rateCard.depositPercent || '50'),
  });
  const reviewTotal = withMarkup(editMode ? editSubtotal : subtotal);
  const deposit = calculateDeposit(reviewTotal, requiresMultipleVisits, {
    threshold: rateCard.depositThreshold === '' ? 500 : Number(rateCard.depositThreshold),
    percentage: rateCard.depositPercent === '' ? 50 : Number(rateCard.depositPercent),
  });

  const generatePDF = () => {
    if (!estimate) return;
    const isInvoice = docType === 'invoice';
    const doc = new jsPDF(); const W = doc.internal.pageSize.getWidth();
    // ── Header: the contractor's business is the brand, not ours ──
    const biz = (rateCard.businessName || 'STURDY').toUpperCase();
    let nameX = 20;
    if (rateCard.logo) {
      try {
        // Logo top-left; keep aspect ratio within a 22mm box
        const props = doc.getImageProperties(rateCard.logo);
        const box = 20; const ratio = props.width / props.height;
        const lw = ratio >= 1 ? box : box * ratio;
        const lh = ratio >= 1 ? box / ratio : box;
        doc.addImage(rateCard.logo, 'PNG', 20, 10, lw, lh);
        nameX = 20 + lw + 6; // business name sits to the right of the logo
      } catch { nameX = 20; }
    }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(rateCard.logo ? 18 : 22); doc.setTextColor(20);
    doc.text(biz, nameX, rateCard.logo ? 22 : 20);
    const contact = [rateCard.phone, rateCard.email, rateCard.zip && `ZIP ${rateCard.zip}`].filter(Boolean).join('   ·   ');
    if (contact) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(130); doc.text(contact, nameX, rateCard.logo ? 28 : 26); }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(isInvoice ? 196 : 74, isInvoice ? 94 : 144, isInvoice ? 39 : 217);
    doc.text(isInvoice ? 'INVOICE' : 'ESTIMATE', W - 20, 18, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(150);
    const docNo = (isInvoice ? 'INV-' : 'EST-') + new Date().toISOString().slice(2, 10).replace(/-/g, '');
    doc.text(`${docNo}   ${new Date().toLocaleDateString()}`, W - 20, 24, { align: 'right' });
    if (customerName) doc.text(`${isInvoice ? 'Bill to' : 'Prepared for'}: ${customerName}`, W - 20, 29, { align: 'right' });
    doc.setDrawColor(20, 24, 32); doc.setLineWidth(0.6); doc.line(20, 33, W - 20, 33);

    doc.setTextColor(74, 144, 217); doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.text('SUMMARY', 22, 42);
    doc.setTextColor(80); doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    const sum = doc.splitTextToSize(estimate.project_summary, W - 40);
    doc.text(sum, 22, 48);
    let y = 48 + sum.length * 5 + 8;
    doc.setTextColor(74, 144, 217); doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.text('SCOPE OF WORK', 22, y); y += 4;
    doc.setDrawColor(220); doc.setLineWidth(0.3); doc.line(20, y, W - 20, y); y += 6;
    for (const item of estimate.line_items) {
      const lt = withMarkup(item.quantity * item.unit_cost);
      const lines = doc.splitTextToSize(item.description, 135);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(40); doc.text(lines, 22, y);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text(`$${lt.toFixed(2)}`, W - 20, y, { align: 'right' });
      y += Math.max(lines.length * 4.6, 7) + 4;
      doc.setDrawColor(240); doc.setLineWidth(0.2); doc.line(20, y - 2, W - 20, y - 2);
      if (y > 248) { doc.addPage(); y = 24; }
    }
    y += 2; doc.setDrawColor(20, 24, 32); doc.setLineWidth(0.6); doc.line(20, y, W - 20, y); y += 9;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(30);
    doc.text(isInvoice ? 'Amount Due' : 'Total Estimate', 22, y); doc.text(`$${total.toFixed(2)}`, W - 20, y, { align: 'right' });
    if (!isInvoice && deposit.required) {
      y += 7; doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(192, 86, 33);
      doc.text(`Deposit required before scheduling (${deposit.percentage}%):`, 22, y);
      doc.text(`$${deposit.amount.toFixed(2)}`, W - 20, y, { align: 'right' });
    }
    y += 6; doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(150);
    doc.text(isInvoice ? 'Payment due within 30 days of the date above.' : 'Valid for 30 days from the date above.', 22, y);
    if (estimate.notes) {
      y += 11; doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(150);
      const nl = doc.splitTextToSize(`Note: ${estimate.notes}`, W - 40);
      doc.text(nl, 22, y); y += nl.length * 4;
    }
    y += 16; if (y > 250) { doc.addPage(); y = 30; }
    if (isInvoice) {
      // Invoice: payment acknowledgment line instead of approval signature
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(90);
      doc.text('Thank you for your business.', 22, y);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(140);
      doc.text('Please remit payment by the due date above. Contact us with any questions about this invoice.', 22, y + 6);
    } else {
      // Estimate: the Builder authorizes the quote they're sending. Customer acceptance
      // happens over whatever channel they're already using (text/email), so the document
      // carries no customer signature line — just the Builder's own sign-off.
      // Size the signature first so we can reserve exactly the headroom it needs above the
      // line — a tall/vertical signature prints large instead of shrinking to fit a short slot.
      let sigW = 0, sigH = 0;
      if (rateCard.signature) {
        try {
          const props = doc.getImageProperties(rateCard.signature);
          const maxW = 58, maxH = 22, ratio = props.width / props.height;
          sigW = maxW; sigH = maxW / ratio;
          if (sigH > maxH) { sigH = maxH; sigW = maxH * ratio; }
        } catch { sigW = 0; sigH = 0; /* bad image data — fall back to a blank line */ }
      }
      const lineY = y + Math.max(12, sigH + 3);
      // Stamp the Builder's signature above the "Authorized by" line, if uploaded.
      if (sigW > 0) {
        try { doc.addImage(rateCard.signature, 'PNG', 20, lineY - sigH - 1, sigW, sigH); } catch { /* skip */ }
      }
      // Authorization date — prefilled with today's send date, above the date line.
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(60);
      doc.text(new Date().toLocaleDateString(), 90, lineY - 1.5);
      doc.setDrawColor(170); doc.setLineWidth(0.4);
      doc.line(20, lineY, 82, lineY);        // Authorized by (Builder)
      doc.line(90, lineY, 152, lineY);       // Date
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(120);
      doc.text('Authorized by', 20, lineY + 4);
      doc.text('Date', 90, lineY + 4);
    }

    const H = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(190);
    doc.text(isInvoice ? 'Invoice   ·   Prepared with Sturdy' : 'This is an estimate, not a final invoice   ·   Prepared with Sturdy', W / 2, H - 10, { align: 'center' });
    setSendError('');
    // Share sheet on a phone, download on a desktop. window.open on a blob: URL
    // fails outright in mobile Chrome — "Chrome cannot handle this link" — which
    // is exactly where a Builder presses this. Fired without awaiting so the
    // haptic and the success state land immediately; deliverPdf never throws
    // into the render path.
    void deliverPdf(
      doc.output('blob'),
      pdfFilename(isInvoice ? 'invoice' : 'estimate', customerName),
      isInvoice ? 'Invoice' : 'Estimate'
    ).catch(() => setSendError('Could not open the PDF. Try again.'));
    Hx.confirm();
    setSendSuccess(true);
    setTimeout(() => setSendSuccess(false), 2200);
    // Retire the resume pointer. The estimate stays in state so it can be re-sent
    // or turned into an invoice — only the "unfinished work" marker is cleared.
    setSent(true);
    setHasDraft(false);
    try { localStorage.removeItem(STORAGE_KEYS.draft); } catch {}
    // track quote count for returning-user animation
    const next = quoteCount + 1;
    setQuoteCount(next);
    localStorage.setItem(STORAGE_KEYS.quoteCount, String(next));
  };

  // Loading
  if (onboarded === null && !showReturnFlash) return (
    <main style={{ background: C.bg, minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <GlobalStyles />
      <span style={{ fontFamily: F.display, fontSize: 32, letterSpacing: 4, color: C.blue, animation: 'logoIn 0.6s cubic-bezier(0.16,1,0.3,1)' }}>STURDY</span>
    </main>
  );

  // ── Returning user flash ────────────────────────────────────────────────────
  if (showReturnFlash) return (
    <main style={{ background: C.bg, minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'relative' }}>
      <GlobalStyles />
      <style>{`
        @keyframes sturdyIn { 0%{opacity:0;transform:scale(0.4) rotate(-8deg)} 60%{opacity:1;transform:scale(1.08) rotate(1deg)} 80%{transform:scale(0.97) rotate(0deg)} 100%{transform:scale(1) rotate(0deg)} }
        @keyframes wordIn { 0%{opacity:0;transform:translateY(18px)} 100%{opacity:1;transform:translateY(0)} }
        @keyframes barFill { 0%{width:0%} 100%{width:100%} }
        @keyframes countUp { 0%{opacity:0;transform:translateY(10px)} 100%{opacity:1;transform:translateY(0)} }
        @keyframes slamDown { 0%{opacity:1;transform:translateY(0) scale(1)} 100%{opacity:0;transform:translateY(120px) scale(0.92)} }
        @keyframes glowPulse { 0%,100%{box-shadow:0 0 0px transparent} 50%{box-shadow:0 0 48px rgba(196,94,39,0.45)} }
        .return-wrap { animation: ${returnFlashOut ? 'slamDown 0.45s cubic-bezier(0.4,0,1,1) forwards' : 'none'} }
        .sturdy-mark { animation: sturdyIn 0.55s cubic-bezier(0.16,1,0.3,1) forwards, glowPulse 1.1s ease 0.5s infinite }
        .sturdy-word { animation: wordIn 0.45s cubic-bezier(0.16,1,0.3,1) 0.35s both }
        .sturdy-count { animation: countUp 0.4s cubic-bezier(0.16,1,0.3,1) 0.55s both }
        .sturdy-bar { animation: barFill 1.3s cubic-bezier(0.4,0,0.2,1) 0.2s both }
      `}</style>
      <div className="return-wrap" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20 }}>
        {/* S mark */}
        <div className="sturdy-mark" style={{ width: 88, height: 88, borderRadius: 22, background: 'linear-gradient(160deg,#141D2A,#05080C)', display: 'grid', placeItems: 'center', border: '1px solid #1E2A3A' }}>
          <svg width="56" height="56" viewBox="0 0 1024 1024">
            <defs><linearGradient id="rf" x1="0" y1="0" x2="0.25" y2="1"><stop offset="0" stopColor="#E78440"/><stop offset="0.5" stopColor="#C45E27"/><stop offset="1" stopColor="#A23F18"/></linearGradient></defs>
            <path d="M 700 360 C 700 296 556 280 466 318 C 354 362 354 472 512 514 C 670 556 670 664 558 706 C 468 742 324 726 324 664" fill="none" stroke="url(#rf)" strokeWidth="124" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </div>
        {/* wordmark */}
        <div className="sturdy-word" style={{ fontFamily: F.display, fontSize: 38, letterSpacing: 6, color: C.text }}>STURDY</div>
        {/* quote count */}
        <div className="sturdy-count" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
          <span style={{ fontFamily: F.mono, fontSize: 48, fontWeight: 600, color: C.orange, lineHeight: 1 }}>{countDisplay}</span>
          <span style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 3, color: C.muted, textTransform: 'uppercase' }}>
            {quoteCount === 1 ? 'quote generated' : 'quotes generated'}
          </span>
        </div>
        {/* progress bar */}
        <div style={{ width: 160, height: 2, background: '#1A2030', borderRadius: 2, overflow: 'hidden', marginTop: 8 }}>
          <div className="sturdy-bar" style={{ height: '100%', background: `linear-gradient(90deg, ${C.blue}, ${C.orange})`, borderRadius: 2 }} />
        </div>
      </div>
    </main>
  );

  // ── Onboarding ─────────────────────────────────────────────────────────────
  if (!onboarded) return (
    <main style={{ background: step === 0 ? '#070A0E' : C.lightBg, minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <GlobalStyles />

      {/* SPLASH — React-state-driven transitions (reliable on iOS) */}
      {step === 0 && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', padding: '64px 28px 40px' }}>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 0 }}>
            {/* Glow ring */}
            <div style={{ width: 120, height: 120, borderRadius: 26, background: 'linear-gradient(145deg, #0D1828, #0A1020)', border: '1px solid #1E3A5F', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 32, animation: 'glowBreathe 4s ease-in-out 0.8s infinite', opacity: splashIn ? 1 : 0, transform: splashIn ? 'scale(1)' : 'scale(0.6)', transition: 'opacity 0.5s ease, transform 0.6s cubic-bezier(0.16,1,0.3,1)' }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                <span style={{ fontFamily: F.display, fontSize: 22, letterSpacing: 5, color: C.blue, lineHeight: 1 }}>STURDY</span>
                <div style={{ width: 28, height: 2, background: `linear-gradient(90deg, transparent, ${C.blue}, transparent)`, borderRadius: 1 }} />
              </div>
            </div>
            <p style={{ fontFamily: F.display, fontSize: 46, letterSpacing: 3, color: C.text, textAlign: 'center', lineHeight: 1, margin: '0 0 14px', opacity: splashIn ? 1 : 0, transform: splashIn ? 'translateY(0)' : 'translateY(36px)', transition: 'opacity 0.55s ease 0.18s, transform 0.6s cubic-bezier(0.16,1,0.3,1) 0.18s' }}>QUOTE<br />LIKE A PRO</p>
            <p style={{ fontSize: 15, color: '#566a7a', textAlign: 'center', lineHeight: 1.65, maxWidth: 270, margin: 0, opacity: splashIn ? 1 : 0, transform: splashIn ? 'translateY(0)' : 'translateY(24px)', transition: 'opacity 0.5s ease 0.34s, transform 0.55s ease 0.34s' }}>Voice-to-quote in under 90 seconds.<br />Built for contractors on the job site.</p>
          </div>
          <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10, opacity: splashIn ? 1 : 0, transform: splashIn ? 'translateY(0)' : 'translateY(20px)', transition: 'opacity 0.45s ease 0.52s, transform 0.5s ease 0.52s' }}>
            <PressButton onClick={() => { Hx.momentum(); setStep(1); }} style={{ width: '100%', padding: '17px', background: C.orange, border: 'none', borderRadius: 14, fontFamily: F.display, fontSize: 22, letterSpacing: 3, color: '#F5EEE8' }}>GET STARTED →</PressButton>
            <PressButton onClick={completeOnboarding} style={{ background: 'none', border: 'none', color: '#3A4A58', fontSize: 12, padding: 4, fontFamily: F.body }}>Skip intro</PressButton>
          </div>
        </div>
      )}

      {/* FEATURE SLIDES */}
      {step > 0 && (
        <div key={step} style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '18px 18px 28px', justifyContent: 'space-between', animation: 'slideUp 0.35s cubic-bezier(0.16,1,0.3,1)' }}>
          <div style={{ background: '#fff', borderRadius: 22, flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', marginBottom: 20, boxShadow: '0 4px 24px rgba(0,0,0,0.08)' }}>

            {/* SLIDE 1 — Photo capture UI */}
            {step === 1 && (
              <div style={{ flex: 1, background: '#EAF2F8', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px 20px', position: 'relative', minHeight: 260 }}>
                <div style={{ position: 'absolute', top: 14, left: 14, background: C.bg, borderRadius: 8, padding: '4px 10px', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ fontFamily: F.display, fontSize: 13, letterSpacing: 2, color: C.blue }}>STURDY</span>
                  <span style={{ fontFamily: F.mono, fontSize: 8, color: C.faint, letterSpacing: 2 }}>CAPTURE</span>
                </div>
                <div style={{ position: 'absolute', top: 14, right: 14, background: C.orange, color: '#fff', fontFamily: F.mono, fontSize: 9, padding: '3px 8px', borderRadius: 4, letterSpacing: 1 }}>3 / 4</div>
                <div style={{ width: '100%', marginTop: 32 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 10 }}>
                    {[
                      { src: '/onboard/floor-drain.png' },
                      { src: '/onboard/wiring.png' },
                      { src: '/onboard/hvac-motor.png' },
                    ].map((p, i) => (
                      <div key={i} style={{ aspectRatio: '1', borderRadius: 10, border: `1px solid ${C.border}`, overflow: 'hidden', position: 'relative' as const, animation: `popIn 0.3s ease ${i*0.1}s both` }}>
                        <img src={p.src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                      </div>
                    ))}
                  </div>
                  <div style={{ background: C.orange, borderRadius: 10, padding: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#F5EEE8" strokeWidth="2"><circle cx="12" cy="12" r="3"/><path d="M20.94 11A9 9 0 1 0 12 21"/><path d="M16 8l2-2 2 2"/><path d="M20.94 11A9 9 0 0 0 12 3"/></svg>
                    <span style={{ fontFamily: F.body, fontSize: 13, fontWeight: 600, color: '#F5EEE8', letterSpacing: 0.5 }}>Add more photos</span>
                  </div>
                </div>
              </div>
            )}

            {/* SLIDE 2 — Voice recording */}
            {step === 2 && (
              <div style={{ flex: 1, background: '#06090D', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 20, padding: 28, minHeight: 260 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 3, height: 60 }}>
                  {[12,22,38,50,34,58,46,42,32,54,60,44,28,16,10].map((h, i) => (
                    <div key={i} style={{ width: 4, borderRadius: 2, background: i % 3 === 0 ? C.orange : C.blue, height: h, animation: `waveBar ${0.8 + (i % 3) * 0.15}s ease-in-out infinite`, animationDelay: `${i * 0.07}s` }} />
                  ))}
                </div>
                <div style={{ background: C.orange, borderRadius: 50, padding: '9px 20px', display: 'flex', alignItems: 'center', gap: 8, boxShadow: `0 0 20px rgba(192,86,33,0.4)` }}>
                  <div style={{ width: 8, height: 8, background: '#F5EEE8', borderRadius: '50%', animation: 'recPulse 1s infinite' }} />
                  <span style={{ fontFamily: F.mono, fontSize: 11, color: '#F5EEE8', letterSpacing: 1 }}>REC 0:24 · TAP TO STOP</span>
                </div>
                <div style={{ background: 'rgba(74,144,217,0.08)', border: `1px solid rgba(74,144,217,0.2)`, borderLeft: `2px solid ${C.blue}`, borderRadius: '0 8px 8px 0', padding: '10px 14px', maxWidth: 240 }}>
                  <p style={{ fontFamily: F.body, fontSize: 12, color: C.muted, lineHeight: 1.6, margin: 0, fontStyle: 'italic' }}>"Condenser fan motor replacement — bad motor, capacitors already ruled out — need motor, labor, and diagnostic..."</p>
                </div>
              </div>
            )}

            {/* SLIDE 3 — Estimate result */}
            {step === 3 && (
              <div style={{ flex: 1, background: C.bg, display: 'flex', flexDirection: 'column', gap: 8, padding: '18px 16px', minHeight: 260, justifyContent: 'center' }}>
                <div style={{ background: C.surf, borderLeft: `2px solid ${C.orange}`, borderRadius: '0 8px 8px 0', padding: '10px 12px', marginBottom: 4 }}>
                  <p style={{ fontFamily: F.body, fontSize: 11, color: C.muted, margin: 0, lineHeight: 1.5 }}>Replace failed condenser fan motor — parts, labor, and diagnostic fee.</p>
                </div>
                {[
                  { label: 'Diagnostic and service call', val: '$174.15', cat: 'labor' },
                  { label: 'Fan motor replacement labor', val: '$256.50', cat: 'labor' },
                  { label: 'Condenser fan motor (1/4 HP)', val: '$384.75', cat: 'materials' },
                  { label: 'Dual run capacitor', val: '$60.75', cat: 'materials' },
                ].map((row, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderBottom: `1px solid ${C.elev}`, animation: `staggerIn 0.25s ease ${i*0.07}s both` }}>
                    <div>
                      <p style={{ fontSize: 11, color: '#C8D0D8', margin: '0 0 2px' }}>{row.label}</p>
                      <span style={{ fontSize: 9, padding: '1px 5px', borderRadius: 3, background: row.cat === 'labor' ? C.blueDim : C.orangeDim, color: row.cat === 'labor' ? C.blue : C.orange }}>{row.cat}</span>
                    </div>
                    <span style={{ fontFamily: F.mono, fontSize: 12, color: C.text }}>{row.val}</span>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0 0', borderTop: `1px solid ${C.border}`, marginTop: 4 }}>
                  <span style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 2, textTransform: 'uppercase' as const, color: C.faint }}>Total</span>
                  <span style={{ fontFamily: F.display, fontSize: 34, color: C.orange, letterSpacing: 1 }}>$988</span>
                </div>
              </div>
            )}

            {/* SLIDE 4 — Customer PDF */}
            {step === 4 && (
              <div style={{ flex: 1, background: '#F5F6F8', display: 'flex', flexDirection: 'column', gap: 8, padding: '18px 16px', minHeight: 260, justifyContent: 'center' }}>
                <div style={{ background: '#EEF4FF', border: '1px solid #CCDDF5', borderRadius: 8, padding: '7px 12px', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <span style={{ fontSize: 16 }}>📲</span>
                  <span style={{ fontSize: 12, color: '#2E6DAA', fontWeight: 600 }}>What your customer receives</span>
                </div>
                <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #E0E4EA', padding: '14px 16px', boxShadow: '0 6px 24px rgba(0,0,0,0.07)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', paddingBottom: 10, marginBottom: 10, borderBottom: '1.5px solid #0A0C10' }}>
                    <span style={{ fontFamily: F.display, fontSize: 24, letterSpacing: 2, color: '#0A0C10' }}>STURDY</span>
                    <div style={{ textAlign: 'right' as const }}>
                      <p style={{ fontFamily: F.mono, fontSize: 9, color: '#999', margin: '0 0 2px' }}>June 7, 2026</p>
                      <p style={{ fontFamily: F.mono, fontSize: 9, color: '#555', margin: 0 }}>Johnson Residence</p>
                    </div>
                  </div>
                  {[['Diagnostic and service call','$174.15'],['Fan motor replacement','$256.50'],['Condenser fan motor','$384.75'],['Dual run capacitor','$60.75'],['System test and startup','$87.75']].map(([l,v],i,arr) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: i < arr.length-1 ? '1px solid #F2F2F2' : 'none' }}>
                      <span style={{ fontSize: 10, color: '#333' }}>{l}</span>
                      <span style={{ fontFamily: F.mono, fontSize: 10, color: '#111' }}>{v}</span>
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, paddingTop: 10, borderTop: '1.5px solid #0A0C10' }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#0A0C10' }}>Total</span>
                    <span style={{ fontFamily: F.mono, fontSize: 16, fontWeight: 700, color: '#0A0C10' }}>$988.20</span>
                  </div>
                  <p style={{ fontFamily: F.mono, fontSize: 7, color: '#CCC', textAlign: 'center' as const, marginTop: 10, letterSpacing: 1 }}>ESTIMATE BY STURDY · NOT A FINAL INVOICE</p>
                </div>
              </div>
            )}

            {/* Slide text */}
            <div style={{ padding: '16px 20px 18px', borderTop: '1px solid #EBEBEB' }}>
              {step === 1 && <><p style={{ fontFamily: F.body, fontSize: 20, fontWeight: 700, color: '#0A0C10', margin: '0 0 5px' }}>Show Sturdy the job</p><p style={{ fontSize: 13, color: '#888', lineHeight: 1.55, margin: 0 }}>Snap up to 4 photos from the job site. Sturdy reads what's there so you don't have to type it out.</p></>}
              {step === 2 && <><p style={{ fontFamily: F.body, fontSize: 20, fontWeight: 700, color: '#0A0C10', margin: '0 0 5px' }}>Describe it out loud</p><p style={{ fontSize: 13, color: '#888', lineHeight: 1.55, margin: 0 }}>Talk through the job naturally. Sturdy transcribes every word and turns trade language into a structured estimate.</p></>}
              {step === 3 && <><p style={{ fontFamily: F.body, fontSize: 20, fontWeight: 700, color: '#0A0C10', margin: '0 0 5px' }}>Quote in seconds</p><p style={{ fontSize: 13, color: '#888', lineHeight: 1.55, margin: 0 }}>Real line items, labor and materials broken out. Adjust your markup, then one tap to PDF.</p></>}
              {step === 4 && <><p style={{ fontFamily: F.body, fontSize: 20, fontWeight: 700, color: '#0A0C10', margin: '0 0 5px' }}>Your customer gets this</p><p style={{ fontSize: 13, color: '#888', lineHeight: 1.55, margin: 0 }}>A clean, branded PDF — no markup percentages, no AI mentions. Just a quote they'll trust.</p></>}
            </div>
          </div>

          <Dots total={4} active={step - 1} />
          {step < 4
            ? <PressButton onClick={() => { Hx.progress(); setStep(s => s + 1); }} style={{ padding: '13px 36px', background: '#0A0C10', border: 'none', borderRadius: 50, fontFamily: F.body, fontSize: 15, fontWeight: 600, color: '#fff', display: 'block', margin: '0 auto' }}>Next</PressButton>
            : <PressButton onClick={completeOnboarding} style={{ padding: '14px 48px', background: C.orange, border: 'none', borderRadius: 50, fontFamily: F.display, fontSize: 20, letterSpacing: 2, color: '#F5EEE8', display: 'block', margin: '0 auto' }}>START ESTIMATING →</PressButton>
          }
        </div>
      )}
    </main>
  );

  // ── AI Thinking Screen — replaces the spinner, makes the wait feel purposeful ──
  if (isGenerating) return (
    <main style={{ background: C.bg, color: C.text, minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: F.body, gap: 32 }}>
      <GlobalStyles />
      {/* Breathing S mark */}
      <div style={{ width: 72, height: 72, borderRadius: 18, background: 'linear-gradient(160deg,#141D2A,#05080C)', display: 'grid', placeItems: 'center', border: `1px solid ${C.border}`, animation: 'sBreathe 2s ease-in-out infinite' }}>
        <svg width="44" height="44" viewBox="0 0 1024 1024">
          <defs><linearGradient id="tg" x1="0" y1="0" x2=".25" y2="1"><stop offset="0" stopColor="#E78440"/><stop offset=".5" stopColor="#C45E27"/><stop offset="1" stopColor="#A23F18"/></linearGradient></defs>
          <path d="M 700 360 C 700 296 556 280 466 318 C 354 362 354 472 512 514 C 670 556 670 664 558 706 C 468 742 324 726 324 664" fill="none" stroke="url(#tg)" strokeWidth="124" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </div>
      {/* Rotating phrase — each phrase has meaning, not filler */}
      <div style={{ height: 28, overflow: 'hidden', position: 'relative', width: 220, textAlign: 'center' }}>
        {['Reading the job...', 'Applying your rates...', 'Building your scope...', 'Checking the numbers...'].map((p, i) => (
          <span key={i} style={{ position: 'absolute', left: 0, right: 0, fontFamily: F.mono, fontSize: 12, letterSpacing: 2, color: C.muted, animation: thinkPhrase === i ? 'thinkPhrase 1.9s ease both' : 'none', opacity: thinkPhrase === i ? 1 : 0 }}>{p}</span>
        ))}
      </div>
      {/* Three thinking dots */}
      <div style={{ display: 'flex', gap: 8 }}>
        {[0, 1, 2].map(i => (
          <div key={i} style={{ width: 7, height: 7, borderRadius: '50%', background: C.orange, animation: `thinkDot 1.2s ease-in-out ${i * 0.18}s infinite` }} />
        ))}
      </div>
      {/* Skeleton line items — Builder sees the shape of what's coming */}
      <div style={{ width: '100%', maxWidth: 420, padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {[80, 60, 70].map((w, i) => (
          <div key={i} style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, padding: '14px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', animation: `fadeUp 0.4s ${SPRING.enter} ${i * 80}ms both` }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, marginRight: 16 }}>
              <div className="skel" style={{ height: 10, width: `${w}%` }} />
              <div className="skel" style={{ height: 8, width: '45%' }} />
            </div>
            <div className="skel" style={{ height: 14, width: 52, flexShrink: 0 }} />
          </div>
        ))}
      </div>
    </main>
  );

  // ── Estimate view ──────────────────────────────────────────────────────────
  if (estimate) return (
    <main style={{ background: C.bg, color: C.text, minHeight: '100vh', paddingBottom: 100, fontFamily: F.body, animation: `slideIn ${DUR.deliberate} ${SPRING.enter} both` }}>
      <GlobalStyles />
      <header style={{ position: 'sticky', top: 0, zIndex: 10, background: 'rgba(8,10,13,0.92)', backdropFilter: 'blur(14px)', borderBottom: `1px solid ${C.border}`, padding: '14px 20px' }}>
        <div style={{ maxWidth: 480, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <PressButton onClick={resetAll} style={{ background: 'none', border: 'none', color: C.faint, fontSize: 11, fontFamily: F.mono, letterSpacing: 2, textTransform: 'uppercase' as const, padding: '6px 8px' }}>← NEW QUOTE</PressButton>
          <span style={{ fontFamily: F.display, fontSize: 22, letterSpacing: 2, color: C.text }}>STURDY</span>
          <span style={{ fontFamily: F.mono, fontSize: 10, color: C.blue, letterSpacing: 2 }}>REVIEW</span>
        </div>
      </header>
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 20px 0' }}>
        <div style={{ background: C.surf, borderLeft: `2px solid ${C.orange}`, borderRadius: '0 10px 10px 0', padding: '12px 14px', fontSize: 13, color: C.muted, lineHeight: 1.5, marginBottom: 20, animation: 'fadeUp 0.3s ease 0.05s both' }}>{estimate.project_summary}</div>
        <div style={{ marginBottom: 20, animation: 'fadeUp 0.3s ease 0.1s both' }}>
          <Label>Customer</Label>
          <input type="text" value={customerName} onChange={e => setCustomerName(e.target.value)} placeholder="Client name — appears on the estimate"
            style={{ width: '100%', background: C.surf, border: `1px solid ${C.border}`, borderRadius: 8, color: C.text, fontSize: 13, fontFamily: F.body, padding: '11px 14px', outline: 'none', boxSizing: 'border-box' as const, transition: 'border-color 0.2s ease' }}
            onFocus={e => e.target.style.borderColor = C.blue} onBlur={e => { e.target.style.borderColor = C.border; persistCustomerName(); }} />
        </div>
        <div style={{ marginBottom: 4, animation: `fadeUp ${DUR.standard} ${SPRING.enter} 0.15s both` }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <Label>Scope of Work</Label>
            <div style={{ display: 'flex', gap: 8 }}>
              {!editMode && (
                <PressButton onClick={discardEstimate} style={{
                  background: discardArm ? 'rgba(217,74,74,0.12)' : 'none',
                  border: `1px solid ${discardArm ? '#D94A4A' : C.border}`,
                  borderRadius: 6, padding: '5px 10px',
                  color: discardArm ? '#D94A4A' : C.faint,
                  fontFamily: F.mono, fontSize: 10, letterSpacing: 1, textTransform: 'uppercase' as const,
                  transition: 'all 0.2s ease',
                }}>
                  {discardArm ? 'Discard?' : 'New'}
                </PressButton>
              )}
              {!editMode && (
                <PressButton onClick={startEdit} style={{
                  background: C.blueDim, border: `1px solid rgba(74,144,217,0.35)`,
                  borderRadius: 6, padding: '5px 12px', color: C.blue,
                  fontFamily: F.mono, fontSize: 10, letterSpacing: 1, textTransform: 'uppercase' as const,
                }}>
                  ✎ Edit
                </PressButton>
              )}
            </div>
          </div>
          {!editMode ? (
            /* ── READ MODE ── */
            estimate.line_items.map((item, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', padding: '12px 0', borderBottom: `1px solid ${C.elev}`, animation: `lineItemReveal ${DUR.standard} ${SPRING.enter} ${180 + i * 65}ms both`, transition: `background ${DUR.quick} ${SPRING.gentle}` }}>
                <div style={{ flex: 1, marginRight: 12 }}>
                  <p style={{ fontSize: 13, color: '#C8D0D8', margin: '0 0 3px', lineHeight: 1.5 }}>{item.description}</p>
                  <p style={{ fontFamily: F.mono, fontSize: 11, color: C.faint, margin: 0 }}>{item.quantity} {item.unit} × ${item.unit_cost.toFixed(2)}</p>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <p style={{ fontFamily: F.mono, fontSize: 13, color: C.text, margin: '0 0 4px' }}>${withMarkup(item.quantity * item.unit_cost).toFixed(2)}</p>
                  <span style={{ fontSize: 9, letterSpacing: 1, textTransform: 'uppercase' as const, padding: '2px 6px', borderRadius: 3, background: item.category === 'labor' ? C.blueDim : C.orangeDim, color: item.category === 'labor' ? C.blue : C.orange }}>{item.category}</span>
                </div>
              </div>
            ))
          ) : edit && (
            /* ── EDIT MODE ── */
            <>
              {/* Summary */}
              <div style={{ marginBottom: 14 }}>
                <span style={{ fontFamily: F.mono, fontSize: 9, letterSpacing: 2, textTransform: 'uppercase' as const, color: C.faint, display: 'block', marginBottom: 5 }}>Project summary</span>
                <textarea value={edit.project_summary} rows={2}
                  onChange={e => setEdit(d => d && ({ ...d, project_summary: e.target.value }))}
                  style={{ ...editInput, resize: 'none' as const, lineHeight: 1.5 }} />
              </div>

              {/* Lines */}
              {edit.line_items.map((item, i) => {
                const lineTotal = (parseFloat(item.quantity) || 0) * (parseFloat(item.unit_cost) || 0);
                return (
                  <div key={i} style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, padding: '12px 12px 10px', marginBottom: 10, animation: `fadeUp ${DUR.standard} ${SPRING.enter} both` }}>
                    {/* Description + delete */}
                    <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                      <textarea value={item.description} rows={2} placeholder="What's the work?"
                        onChange={e => setItem(i, { description: e.target.value })}
                        style={{ ...editInput, resize: 'none' as const, lineHeight: 1.45, flex: 1 }} />
                      <PressButton onClick={() => removeItem(i)} aria-label="Delete line" style={{
                        background: 'none', border: `1px solid ${C.border}`, borderRadius: 8,
                        color: '#D94A4A', fontSize: 15, width: 36, flexShrink: 0, alignSelf: 'flex-start', height: 36,
                      }}>✕</PressButton>
                    </div>
                    {/* Qty · unit · unit cost */}
                    <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                      <div style={{ flex: 1 }}>
                        <span style={{ fontFamily: F.mono, fontSize: 8, letterSpacing: 1.5, textTransform: 'uppercase' as const, color: C.faint, display: 'block', marginBottom: 3 }}>Qty</span>
                        <input type="text" inputMode="decimal" value={item.quantity}
                          onChange={e => setItem(i, { quantity: e.target.value })}
                          style={{ ...editInput, fontFamily: F.mono, textAlign: 'center' as const }} />
                      </div>
                      <div style={{ flex: 1 }}>
                        <span style={{ fontFamily: F.mono, fontSize: 8, letterSpacing: 1.5, textTransform: 'uppercase' as const, color: C.faint, display: 'block', marginBottom: 3 }}>Unit</span>
                        <input type="text" value={item.unit} placeholder="hr / ea / job"
                          onChange={e => setItem(i, { unit: e.target.value })}
                          style={{ ...editInput, fontFamily: F.mono, textAlign: 'center' as const }} />
                      </div>
                      <div style={{ flex: 1.4 }}>
                        <span style={{ fontFamily: F.mono, fontSize: 8, letterSpacing: 1.5, textTransform: 'uppercase' as const, color: C.faint, display: 'block', marginBottom: 3 }}>Unit cost $</span>
                        <input type="text" inputMode="decimal" value={item.unit_cost} placeholder="0.00"
                          onChange={e => setItem(i, { unit_cost: e.target.value })}
                          style={{ ...editInput, fontFamily: F.mono, textAlign: 'right' as const }} />
                      </div>
                    </div>
                    {/* Category toggle + live line total */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {(['labor', 'materials'] as const).map(cat => (
                          <PressButton key={cat} onClick={() => setItem(i, { category: cat })} style={{
                            padding: '4px 10px', borderRadius: 5,
                            background: item.category === cat ? (cat === 'labor' ? C.blueDim : C.orangeDim) : 'none',
                            border: `1px solid ${item.category === cat ? (cat === 'labor' ? C.blue : C.orange) : C.border}`,
                            color: item.category === cat ? (cat === 'labor' ? C.blue : C.orange) : C.faint,
                            fontSize: 9, letterSpacing: 1, textTransform: 'uppercase' as const, fontFamily: F.mono,
                          }}>{cat}</PressButton>
                        ))}
                      </div>
                      <span style={{ fontFamily: F.mono, fontSize: 12, color: lineTotal > 0 ? C.text : C.faint }}>
                        ${withMarkup(lineTotal).toFixed(2)}
                      </span>
                    </div>
                  </div>
                );
              })}

              {/* Add line */}
              <PressButton onClick={addItem} style={{
                width: '100%', padding: '13px', background: 'none',
                border: `1px dashed ${C.border}`, borderRadius: 10, color: C.muted,
                fontFamily: F.mono, fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase' as const, marginBottom: 14,
              }}>+ Add line</PressButton>

              {/* Notes */}
              <div style={{ marginBottom: 4 }}>
                <span style={{ fontFamily: F.mono, fontSize: 9, letterSpacing: 2, textTransform: 'uppercase' as const, color: C.faint, display: 'block', marginBottom: 5 }}>Notes · assumptions · exclusions</span>
                <textarea value={edit.notes} rows={3} placeholder="Optional"
                  onChange={e => setEdit(d => d && ({ ...d, notes: e.target.value }))}
                  style={{ ...editInput, resize: 'none' as const, lineHeight: 1.5 }} />
              </div>
            </>
          )}
        </div>
        <div style={{ height: 1, background: C.elev, margin: '20px 0', animation: 'fadeUp 0.3s ease 0.4s both' }} />
        <div style={{ marginBottom: 20, animation: 'fadeUp 0.3s ease 0.45s both' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 2, textTransform: 'uppercase' as const, color: C.faint }}>Your margin</span>
            <span style={{ fontFamily: F.mono, fontSize: 14, color: C.orange }}>{markup}%</span>
          </div>
          <input type="range" min={0} max={100} value={markup} onChange={e => {
            const v = Number(e.target.value); setMarkup(v);
            if ([0,10,15,20,25,30,35,40,50,75,100].includes(v)) Hx.tick();
          }} style={{ width: '100%', accentColor: C.orange }} />
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 10, color: C.faint }}>0%</span><span style={{ fontSize: 10, color: C.faint }}>100%</span>
          </div>
        </div>
        {!editMode && estimate.notes && (
          <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 8, padding: '10px 12px', marginBottom: 20, animation: 'fadeUp 0.3s ease 0.5s both' }}>
            <p style={{ fontSize: 11, color: C.faint, margin: 0, lineHeight: 1.5 }}>{estimate.notes}</p>
          </div>
        )}
        {/* Document type toggle — estimate vs invoice (hidden while editing) */}
        {!editMode && (
          <div style={{ display: 'flex', gap: 4, background: C.surf, border: `1px solid ${C.border}`, borderRadius: 12, padding: 4, marginBottom: 14, animation: 'fadeUp 0.3s ease 0.4s both' }}>
            {(['estimate', 'invoice'] as const).map(t => (
              <PressButton key={t} onClick={() => { Hx.soft(); setDocType(t); }} style={{ flex: 1, padding: '10px', borderRadius: 8, border: 'none', background: docType === t ? C.orange : 'transparent', color: docType === t ? '#F5EEE8' : C.faint, fontFamily: F.mono, fontSize: 11, letterSpacing: 2, textTransform: 'uppercase' as const, fontWeight: 700, transition: `all ${DUR.quick} ${SPRING.gentle}` }}>{t}</PressButton>
            ))}
          </div>
        )}
        <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, padding: '16px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: docType === 'estimate' && deposit.required ? 8 : 20, animation: `springIn ${DUR.deliberate} ${SPRING.bounce} 0.42s both` }}>
          <div>
            <div style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 3, textTransform: 'uppercase' as const, color: C.faint, marginBottom: 3 }}>{docType === 'invoice' ? 'Amount Due' : 'Total Estimate'}</div>
            <div style={{ fontFamily: F.mono, fontSize: 10, color: C.elev }}>incl. {markup}% on ${(editMode ? editSubtotal : subtotal).toFixed(2)}</div>
          </div>
          <span style={{ fontFamily: F.display, fontSize: 44, color: C.orange, letterSpacing: 1, lineHeight: 1, animation: `totalPop ${DUR.deliberate} ${SPRING.bounce} 0.48s both` }}>${Math.round(reviewTotal).toLocaleString()}</span>
        </div>
        {docType === 'estimate' && deposit.required && (
          <div style={{ background: C.orangeDim, border: `1px solid rgba(192,86,33,0.35)`, borderRadius: 10, padding: '11px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <span style={{ fontFamily: F.mono, fontSize: 10, color: C.orange, letterSpacing: 0.4 }}>Deposit required before scheduling ({deposit.percentage}%)</span>
            <span style={{ fontFamily: F.mono, fontSize: 14, fontWeight: 700, color: C.orange }}>${deposit.amount.toFixed(2)}</span>
          </div>
        )}
      </div>
      <div style={{ position: 'fixed', bottom: kbH, left: 0, right: 0, background: 'rgba(8,10,13,0.95)', backdropFilter: 'blur(14px)', borderTop: `1px solid ${C.border}`, padding: '14px 20px', transition: `bottom ${DUR.standard} ${SPRING.enter}` }}>
        <div style={{ maxWidth: 480, margin: '0 auto' }}>
          {!editMode ? (
            <>
              <PressButton onClick={generatePDF} style={{ width: '100%', padding: '16px', background: sendSuccess ? 'rgba(61,174,107,0.12)' : 'none', border: `1px solid ${sendSuccess ? '#3DAE6B' : C.orange}`, borderRadius: 10, fontFamily: F.display, fontSize: 20, letterSpacing: 3, color: sendSuccess ? '#3DAE6B' : C.orange, transition: `all ${DUR.standard} ${SPRING.gentle}`, animation: sendSuccess ? `sendFlash ${DUR.dramatic} ${SPRING.gentle}` : 'none' }}>
                {sendSuccess ? `✓ ${docType === 'invoice' ? 'INVOICE' : 'ESTIMATE'} SENT` : `SEND ${docType === 'invoice' ? 'INVOICE' : 'ESTIMATE'} →`}
              </PressButton>
              {sendError && (
                <p style={{ fontFamily: F.mono, fontSize: 11, color: '#D9A24A', margin: '8px 0 0', textAlign: 'center' }}>{sendError}</p>
              )}
            </>
          ) : (
            <div style={{ display: 'flex', gap: 10 }}>
              <PressButton onClick={cancelEdit} style={{
                flex: 1, padding: '16px', background: 'none',
                border: `1px solid ${C.border}`, borderRadius: 10, color: C.muted,
                fontFamily: F.mono, fontSize: 12, letterSpacing: 2, textTransform: 'uppercase' as const,
              }}>Cancel</PressButton>
              <PressButton onClick={commitEdit} style={{
                flex: 2, padding: '16px', background: C.blueDim,
                border: `1px solid ${C.blue}`, borderRadius: 10, color: C.blue,
                fontFamily: F.mono, fontSize: 12, letterSpacing: 2, textTransform: 'uppercase' as const,
              }}>Done — Save changes</PressButton>
            </div>
          )}
        </div>
      </div>
    </main>
  );

  // ── Capture view ────────────────────────────────────────────────────────────
  return (
    <main style={{ background: C.bg, color: C.text, minHeight: '100vh', paddingBottom: 100, fontFamily: F.body }}>
      <GlobalStyles />

      {/* ── SETTINGS / RATE CARD OVERLAY ──────────────────────────────────────── */}
      {showSettings && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 50, background: C.bg, overflowY: 'auto', animation: 'slideUp 0.3s cubic-bezier(0.16,1,0.3,1)' }}>
          <header style={{ position: 'sticky', top: 0, zIndex: 10, background: 'rgba(8,10,13,0.92)', backdropFilter: 'blur(14px)', borderBottom: `1px solid ${C.border}`, padding: '14px 20px' }}>
            <div style={{ maxWidth: 480, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <PressButton onClick={() => setShowSettings(false)} style={{ background: 'none', border: 'none', color: C.faint, fontSize: 11, fontFamily: F.mono, letterSpacing: 2, textTransform: 'uppercase' as const, padding: '6px 8px' }}>← BACK</PressButton>
              <span style={{ fontFamily: F.display, fontSize: 22, letterSpacing: 2, color: C.text }}>MY RATES</span>
              <span style={{ width: 40 }} />
            </div>
          </header>
          <div style={{ maxWidth: 480, margin: '0 auto', padding: '22px 20px 40px' }}>
            <p style={{ fontSize: 13, color: C.muted, lineHeight: 1.6, margin: '0 0 24px' }}>Set these once. Every estimate Sturdy builds will use <span style={{ color: C.text }}>your prices, your market, your format</span> — instead of generic averages. This is what makes a quote look like you wrote it.</p>

            {/* Logo upload — prints at the top of every estimate & invoice */}
            <div style={{ marginBottom: 24 }}>
              <label style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 2, textTransform: 'uppercase' as const, color: C.blue, display: 'block', marginBottom: 8 }}>Business logo — appears on your PDF</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{ width: 72, height: 72, borderRadius: 12, border: `1px solid ${C.border}`, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flexShrink: 0 }}>
                  {rateCard.logo
                    ? <img src={rateCard.logo} alt="Logo" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                    : <span style={{ fontFamily: F.mono, fontSize: 8, color: '#999', letterSpacing: 1, textAlign: 'center' as const, padding: 4 }}>NO LOGO</span>}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label style={{ display: 'inline-block', padding: '9px 16px', borderRadius: 8, border: `1px solid ${C.orange}`, color: C.orange, fontFamily: F.mono, fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' as const, cursor: 'pointer' }}>
                    {rateCard.logo ? 'Change logo' : 'Upload logo'}
                    <input type="file" accept="image/*" onChange={handleLogoSelect} style={{ display: 'none' }} />
                  </label>
                  {rateCard.logo && (
                    <PressButton onClick={() => { Hx.soft(); rcSet('logo', ''); }} style={{ background: 'none', border: 'none', color: C.faint, fontFamily: F.mono, fontSize: 10, letterSpacing: 1, textTransform: 'uppercase' as const, textAlign: 'left' as const, padding: 0 }}>Remove</PressButton>
                  )}
                </div>
              </div>
            </div>

            {/* Signature upload — stamped on the "Authorized by" line of every estimate */}
            <div style={{ marginBottom: 24 }}>
              <label style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 2, textTransform: 'uppercase' as const, color: C.blue, display: 'block', marginBottom: 8 }}>Signature — signs your estimates</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{ width: 120, height: 56, borderRadius: 12, border: `1px solid ${C.border}`, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flexShrink: 0, padding: 6, boxSizing: 'border-box' as const }}>
                  {rateCard.signature
                    ? <img src={rateCard.signature} alt="Signature" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                    : <span style={{ fontFamily: F.mono, fontSize: 8, color: '#999', letterSpacing: 1, textAlign: 'center' as const, padding: 4 }}>NO SIGNATURE</span>}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label style={{ display: 'inline-block', padding: '9px 16px', borderRadius: 8, border: `1px solid ${C.orange}`, color: C.orange, fontFamily: F.mono, fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' as const, cursor: 'pointer' }}>
                    {rateCard.signature ? 'Change signature' : 'Upload signature'}
                    <input type="file" accept="image/*" onChange={handleSignatureSelect} style={{ display: 'none' }} />
                  </label>
                  {rateCard.signature && (
                    <PressButton onClick={() => { Hx.soft(); rcSet('signature', ''); }} style={{ background: 'none', border: 'none', color: C.faint, fontFamily: F.mono, fontSize: 10, letterSpacing: 1, textTransform: 'uppercase' as const, textAlign: 'left' as const, padding: 0 }}>Remove</PressButton>
                  )}
                </div>
              </div>
              <p style={{ fontSize: 11, color: C.faint, lineHeight: 1.5, margin: '8px 0 0' }}>Sits above the “Authorized by” line, so every estimate goes out already signed by you.</p>
            </div>

            {([
              ['businessName', 'Business name', 'No Worries Home Improvements', 'text'],
              ['phone', 'Phone — appears on your estimate', '(703) 555-0142', 'text'],
              ['email', 'Email — appears on your estimate', 'you@noworries.com', 'text'],
              ['zip', 'ZIP code', '22309', 'number'],
              ['standardRate', 'Standard labor rate ($/hr)', '65', 'number'],
              ['specialtyRate', 'Specialty rate ($/hr) — optional', '95', 'number'],
              ['serviceCallMin', 'Service call minimum ($)', '125', 'number'],
              ['defaultMarkup', 'Default markup (%)', '30', 'number'],
              ['depositThreshold', 'Deposit threshold ($)', '500', 'number'],
              ['depositPercent', 'Deposit required (%)', '50', 'number'],
              ['depositThreshold', 'Deposit threshold ($)', '500', 'number'],
              ['depositPercent', 'Deposit amount (%)', '50', 'number'],
            ] as const).map(([key, label, ph, type]) => (
              <div key={key} style={{ marginBottom: 18 }}>
                <Label>{label}</Label>
                <input type={type} inputMode={type === 'number' ? 'decimal' : 'text'} value={(rateCard as any)[key]} onChange={e => rcSet(key, e.target.value)} placeholder={ph}
                  style={{ width: '100%', background: C.surf, border: `1px solid ${C.border}`, borderRadius: 8, color: C.text, fontSize: 14, fontFamily: type === 'number' ? F.mono : F.body, padding: '12px 14px', outline: 'none', boxSizing: 'border-box' as const, transition: 'border-color 0.2s ease' }}
                  onFocus={e => e.target.style.borderColor = C.blue} onBlur={e => e.target.style.borderColor = C.border} />
              </div>
            ))}

            {/* Rounding */}
            <div style={{ marginBottom: 18 }}>
              <Label>Round line totals to</Label>
              <div style={{ display: 'flex', gap: 8 }}>
                {['0', '5', '25', '50'].map(v => (
                  <PressButton key={v} onClick={() => rcSet('roundTo', v)} style={{ flex: 1, padding: '11px 0', background: rateCard.roundTo === v ? C.blueDim : C.surf, border: `1px solid ${rateCard.roundTo === v ? C.blue : C.border}`, borderRadius: 8, color: rateCard.roundTo === v ? C.blue : C.muted, fontFamily: F.mono, fontSize: 13 }}>{v === '0' ? 'None' : `$${v}`}</PressButton>
                ))}
              </div>
            </div>

            {/* Output format — the structural lever */}
            <div style={{ marginBottom: 28 }}>
              <Label>Estimate format</Label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {([
                  ['scope_grouped', 'Scope-grouped', 'Bundle work into named scopes with one price each — how most pros quote. Reads clean to customers.'],
                  ['itemized', 'Itemized', 'Every material and labor task as its own line. More granular, more lines.'],
                ] as const).map(([v, title, desc]) => (
                  <PressButton key={v} onClick={() => rcSet('outputFormat', v)} style={{ textAlign: 'left' as const, padding: '14px', background: rateCard.outputFormat === v ? C.orangeDim : C.surf, border: `1px solid ${rateCard.outputFormat === v ? C.orange : C.border}`, borderRadius: 10, display: 'block' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <div style={{ width: 14, height: 14, borderRadius: '50%', border: `2px solid ${rateCard.outputFormat === v ? C.orange : C.faint}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        {rateCard.outputFormat === v && <div style={{ width: 6, height: 6, borderRadius: '50%', background: C.orange }} />}
                      </div>
                      <span style={{ fontFamily: F.body, fontSize: 14, fontWeight: 600, color: rateCard.outputFormat === v ? C.orange : C.text }}>{title}</span>
                    </div>
                    <p style={{ fontSize: 12, color: C.muted, lineHeight: 1.5, margin: '0 0 0 22px' }}>{desc}</p>
                  </PressButton>
                ))}
              </div>
            </div>

            <PressButton onClick={saveRateCard} style={{ width: '100%', padding: '16px', background: C.orange, border: 'none', borderRadius: 10, fontFamily: F.display, fontSize: 20, letterSpacing: 3, color: '#F5EEE8' }}>SAVE MY RATES →</PressButton>
          </div>
        </div>
      )}

      <header style={{ position: 'sticky', top: 0, zIndex: 10, background: 'rgba(8,10,13,0.92)', backdropFilter: 'blur(14px)', borderBottom: `1px solid ${C.border}`, padding: '14px 20px', animation: 'fadeUp 0.3s ease' }}>
        <div style={{ maxWidth: 480, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 14 }}>
            <span style={{ fontFamily: F.display, fontSize: 26, letterSpacing: 2, color: C.text }}>STURDY</span>
            {/* The Client Portal inbox had no entry point — reachable only by URL. */}
            <a
              href="/leads"
              style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 2, color: C.blue, textDecoration: 'none' }}
            >
              LEADS →
            </a>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
            <PressButton onClick={() => { haptic(); setShowSettings(true); }} style={{ background: 'none', border: 'none', display: 'flex', alignItems: 'center', gap: 6, padding: '4px 6px' }}>
              <span style={{ fontFamily: F.mono, fontSize: 10, color: rateCard.standardRate ? C.orange : C.blue, letterSpacing: 2 }}>{rateCard.standardRate ? 'MY RATES' : 'SET MY RATES'}</span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={rateCard.standardRate ? C.orange : C.blue} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            </PressButton>
            {!rateCard.standardRate && (
              <span style={{ fontFamily: F.mono, fontSize: 7, color: C.faint, letterSpacing: 1, paddingRight: 6 }}>set once · quote right every time</span>
            )}
          </div>
        </div>
      </header>
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '22px 20px 0' }}>
        {hasDraft && !estimate && (
          <PressButton onClick={resumeDraft} style={{
            display: 'flex', alignItems: 'center', gap: 8, margin: '0 auto 18px',
            padding: '9px 16px', background: C.orangeDim, border: `1px solid rgba(192,86,33,0.35)`,
            borderRadius: 20, color: C.orange, fontFamily: F.mono, fontSize: 11,
            letterSpacing: 1, textTransform: 'uppercase' as const,
            animation: `fadeUp ${DUR.standard} ${SPRING.enter} both`,
          }}>
            ↺ Resume last estimate
          </PressButton>
        )}
        {/* Photos */}
        <div style={{ marginBottom: 22, animation: 'fadeUp 0.35s ease 0.08s both' }}>
          <Label>Photos ({photos.length}/4)</Label>
          {photos.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginBottom: 8 }}>
              {photos.map((p, i) => (
                <div key={i} style={{ position: 'relative', aspectRatio: '1', animation: 'popIn 0.25s ease' }}>
                  <img src={p.preview} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 8, border: `1px solid ${C.border}` }} />
                  <PressButton onClick={() => removePhoto(i)} style={{ position: 'absolute', top: -4, right: -4, width: 20, height: 20, background: C.elev, border: `1px solid ${C.border}`, borderRadius: '50%', color: C.muted, fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>×</PressButton>
                </div>
              ))}
            </div>
          )}
          {photos.length < 4 && (
            <PressLabel style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', minHeight: 54, padding: '14px 20px', background: C.surf, border: `1px dashed ${C.border}`, borderRadius: 10, color: C.muted, fontSize: 13, cursor: 'pointer', boxSizing: 'border-box' as const }}>
              <span style={{ marginRight: 8 }}>📷</span>
              {photos.length === 0 ? 'Add photos' : 'Add more'}
              <input type="file" accept="image/*" multiple onChange={handlePhotoSelect} style={{ display: 'none' }} />
            </PressLabel>
          )}
        </div>
        {/* Voice */}
        <div style={{ marginBottom: 22, animation: 'fadeUp 0.35s ease 0.16s both' }}>
          <Label>Voice note</Label>
          {!audioBlob && !isRecording && !isTranscribing && (
            <PressButton onClick={startRecording} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', minHeight: 54, padding: 14, background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, color: C.muted, fontSize: 13, fontFamily: F.body }}>
              <span style={{ marginRight: 8 }}>🎙️</span>Start recording
            </PressButton>
          )}
          {isRecording && (
            <PressButton onClick={stopRecording} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', minHeight: 54, padding: 14, background: C.orange, border: 'none', borderRadius: 10, color: '#F5EEE8', fontSize: 13, fontFamily: F.body }}>
              <span style={{ marginRight: 8, width: 8, height: 8, background: '#F5EEE8', borderRadius: '50%', display: 'inline-block', animation: 'recPulse 1s infinite' }} />
              Recording {fmt(recDur)} — tap to stop
            </PressButton>
          )}
          {isTranscribing && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', minHeight: 54, background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, color: C.muted, gap: 10 }}>
              <div style={{ width: 16, height: 16, border: `2px solid ${C.faint}`, borderTop: `2px solid ${C.blue}`, borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
              Transcribing...
            </div>
          )}
          {audioBlob && !isRecording && !isTranscribing && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {transcript && (
                <div style={{ background: C.surf, borderLeft: `2px solid ${C.blue}`, borderRadius: '0 8px 8px 0', padding: '10px 14px', animation: 'fadeUp 0.3s ease' }}>
                  <p style={{ fontSize: 13, color: C.muted, lineHeight: 1.6, margin: 0, fontStyle: 'italic' }}>"{transcript}"</p>
                </div>
              )}
              {transcribeError && (
                <div style={{ background: 'rgba(192,86,33,0.08)', border: `1px solid ${C.orange}`, borderRadius: 8, padding: '10px 14px', animation: 'fadeUp 0.25s ease' }}>
                  <p style={{ fontSize: 13, color: C.orange, margin: 0 }}>{transcribeError}</p>
                </div>
              )}
              <PressButton onClick={clearAudio} style={{ background: 'none', border: 'none', color: C.faint, fontSize: 12, fontFamily: F.mono, letterSpacing: 1, padding: '2px 0', textAlign: 'left' as const, textDecoration: 'underline' }}>Re-record</PressButton>
            </div>
          )}
        </div>
        {/* Visit count — deterministic deposit trigger, never delegated to AI */}
        <div style={{ marginBottom: 22, animation: 'fadeUp 0.35s ease 0.22s both' }}>
          <Label>Can this be finished in one trip?</Label>
          <div style={{ display: 'flex', gap: 8 }}>
            <PressButton onClick={() => setRequiresMultipleVisits(false)} style={{ flex: 1, padding: '12px 10px', background: !requiresMultipleVisits ? C.blueDim : C.surf, border: `1px solid ${!requiresMultipleVisits ? C.blue : C.border}`, borderRadius: 9, color: !requiresMultipleVisits ? C.blue : C.muted, fontFamily: F.mono, fontSize: 11, letterSpacing: 1 }}>YES · ONE TRIP</PressButton>
            <PressButton onClick={() => setRequiresMultipleVisits(true)} style={{ flex: 1, padding: '12px 10px', background: requiresMultipleVisits ? C.orangeDim : C.surf, border: `1px solid ${requiresMultipleVisits ? C.orange : C.border}`, borderRadius: 9, color: requiresMultipleVisits ? C.orange : C.muted, fontFamily: F.mono, fontSize: 11, letterSpacing: 1 }}>NO · RETURN TRIP</PressButton>
          </div>
        </div>
        {/* Notes */}
        <div style={{ marginBottom: 22, animation: 'fadeUp 0.35s ease 0.24s both' }}>
          <Label>Notes <span style={{ color: C.faint, textTransform: 'lowercase', letterSpacing: 0, fontSize: 11, fontFamily: F.body }}>(optional)</span></Label>
          <textarea value={textNotes} onChange={e => setTextNotes(e.target.value)} placeholder="Anything the voice note missed..." rows={3}
            style={{ width: '100%', background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, color: C.text, fontSize: 13, fontFamily: F.body, padding: '12px 14px', outline: 'none', resize: 'none', boxSizing: 'border-box' as const, transition: 'border-color 0.2s ease' }}
            onFocus={e => e.target.style.borderColor = C.blue} onBlur={e => e.target.style.borderColor = C.border} />
        </div>
        <div style={{ marginBottom: 22, animation: 'fadeUp 0.35s ease 0.3s both' }}>
          <Label>Scheduling</Label>
          <p style={{ fontSize: 13, color: C.muted, margin: '0 0 10px' }}>Can this be finished in one trip?</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <PressButton onClick={() => setRequiresMultipleVisits(false)} style={{ flex: 1, padding: '11px 0', background: !requiresMultipleVisits ? C.blueDim : C.surf, border: `1px solid ${!requiresMultipleVisits ? C.blue : C.border}`, borderRadius: 8, color: !requiresMultipleVisits ? C.blue : C.muted, fontFamily: F.mono, fontSize: 12 }}>YES · ONE TRIP</PressButton>
            <PressButton onClick={() => setRequiresMultipleVisits(true)} style={{ flex: 1, padding: '11px 0', background: requiresMultipleVisits ? C.orangeDim : C.surf, border: `1px solid ${requiresMultipleVisits ? C.orange : C.border}`, borderRadius: 8, color: requiresMultipleVisits ? C.orange : C.muted, fontFamily: F.mono, fontSize: 12 }}>NO · MULTI-VISIT</PressButton>
          </div>
        </div>
        {generateError && (
          <div style={{ background: 'rgba(192,86,33,0.08)', border: `1px solid ${C.orange}`, borderRadius: 8, padding: '10px 14px', marginBottom: 16, animation: 'fadeUp 0.25s ease' }}>
            <p style={{ fontSize: 13, color: C.orange, margin: 0 }}>{generateError}</p>
          </div>
        )}
      </div>
      {/* Fixed bottom — floats above keyboard */}
      <div style={{ position: 'fixed', bottom: kbH, left: 0, right: 0, background: 'rgba(8,10,13,0.95)', backdropFilter: 'blur(14px)', borderTop: `1px solid ${C.border}`, padding: '14px 20px', transition: 'bottom 0.3s cubic-bezier(0.16,1,0.3,1)' }}>
        <div style={{ maxWidth: 480, margin: '0 auto' }}>
          <div key={String(canSubmit)} style={{ animation: canSubmit ? 'popIn 0.35s cubic-bezier(0.16,1,0.3,1)' : 'none' }}>
            <PressButton onClick={handleGenerate} disabled={!canSubmit}
              style={{ width: '100%', padding: '16px', background: canSubmit ? C.orange : C.elev, border: 'none', borderRadius: 10, fontFamily: F.display, fontSize: 20, letterSpacing: 3, color: canSubmit ? '#F5EEE8' : C.faint, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
              {isGenerating
                ? <><div style={{ width: 16, height: 16, border: `2px solid ${C.faint}`, borderTop: '2px solid #F5EEE8', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />GENERATING...</>
                : 'GENERATE ESTIMATE →'}
            </PressButton>
          </div>
        </div>
      </div>
    </main>
  );
}