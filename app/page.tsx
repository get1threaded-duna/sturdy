'use client';

import { useState, useRef, useEffect } from 'react';
import jsPDF from 'jspdf';

type Photo = { file: File; preview: string };
type LineItem = { category: 'materials' | 'labor'; description: string; quantity: number; unit: string; unit_cost: number };
type EstimateResult = { project_summary: string; line_items: LineItem[]; notes: string };

const C = {
  bg: '#080A0D', surf: '#111620', elev: '#1A2030', border: '#1E2530',
  blue: '#4A90D9', orange: '#C05621', orangeDim: 'rgba(192,86,33,0.12)',
  blueDim: 'rgba(74,144,217,0.12)', text: '#EEF0F0', muted: '#8899AA',
  faint: '#3A4A58', lightBg: '#EEEFF2',
};
const F = { display: "'Bebas Neue', sans-serif", body: "'Barlow', sans-serif", mono: "'DM Mono', monospace" };

const compressImage = (file: File, maxPx = 1024): Promise<string> =>
  new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, maxPx / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    img.src = url;
  });

// ── Shared UI primitives ─────────────────────────────────────────────────────
const Label = ({ children }: { children: React.ReactNode }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
    <div style={{ width: 2, height: 10, background: C.blue, borderRadius: 1 }} />
    <span style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 3, textTransform: 'uppercase' as const, color: C.blue }}>{children}</span>
  </div>
);

const Dots = ({ total, active }: { total: number; active: number }) => (
  <div style={{ display: 'flex', gap: 6, justifyContent: 'center', marginBottom: 14 }}>
    {Array.from({ length: total }).map((_, i) => (
      <div key={i} style={{ height: 6, width: i === active ? 18 : 6, borderRadius: 3, background: i === active ? C.orange : '#CCC', transition: 'all .2s' }} />
    ))}
  </div>
);

// ── Main component ────────────────────────────────────────────────────────────
export default function Home() {
  // Onboarding
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  const [step, setStep] = useState(0);
  useEffect(() => { setOnboarded(!!localStorage.getItem('forge_onboarded')); }, []);
  const completeOnboarding = () => { localStorage.setItem('forge_onboarded', 'true'); setOnboarded(true); };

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
  const [estimate, setEstimate] = useState<EstimateResult | null>(null);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [markup, setMarkup] = useState(30);
  const [customerName, setCustomerName] = useState('');

  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const newPhotos: Photo[] = files.slice(0, 4 - photos.length).map(f => ({ file: f, preview: URL.createObjectURL(f) }));
    setPhotos(prev => [...prev, ...newPhotos]);
    e.target.value = '';
  };
  const removePhoto = (i: number) => setPhotos(prev => { URL.revokeObjectURL(prev[i].preview); return prev.filter((_, j) => j !== i); });

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      recorder.onstop = async () => {
        const mt = recorder.mimeType || 'audio/mp4';
        const blob = new Blob(chunksRef.current, { type: mt });
        setAudioBlob(blob);
        stream.getTracks().forEach(t => t.stop());
        setIsTranscribing(true); setTranscribeError(null); setTranscript('');
        const fd = new FormData();
        fd.append('audio', blob, `rec.${mt.includes('webm') ? 'webm' : 'm4a'}`);
        try {
          const res = await fetch('/api/transcribe', { method: 'POST', body: fd });
          const r = await res.json();
          if (r.text) setTranscript(r.text); else setTranscribeError(r.error || 'Try again');
        } catch { setTranscribeError('Network error. Try again.'); }
        finally { setIsTranscribing(false); }
      };
      recorder.start();
      recRef.current = recorder;
      setIsRecording(true); setRecDur(0);
      timerRef.current = setInterval(() => setRecDur(d => d + 1), 1000);
    } catch { alert('Mic access required.'); }
  };
  const stopRecording = () => { recRef.current?.stop(); setIsRecording(false); if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; } };
  const clearAudio = () => { setAudioBlob(null); setTranscript(''); setTranscribeError(null); setRecDur(0); };

  const handleGenerate = async () => {
    setIsGenerating(true); setGenerateError(null); setEstimate(null);
    try {
      const res = await fetch('/api/generate-estimate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ transcript, textNotes }) });
      const r = await res.json();
      if (r.estimate) setEstimate(r.estimate); else setGenerateError(r.error || 'Something went wrong');
    } catch { setGenerateError('Network error. Try again.'); }
    finally { setIsGenerating(false); }
  };

  const resetAll = () => {
    photos.forEach(p => URL.revokeObjectURL(p.preview));
    setPhotos([]); setAudioBlob(null); setTranscript(''); setTextNotes('');
    setEstimate(null); setGenerateError(null); setRecDur(0); setMarkup(30); setCustomerName('');
  };

  const withMarkup = (cost: number) => cost * (1 + markup / 100);
  const subtotal = estimate ? estimate.line_items.reduce((s, i) => s + i.quantity * i.unit_cost, 0) : 0;
  const total = withMarkup(subtotal);
  const canSubmit = !isRecording && !isTranscribing && !isGenerating && (photos.length > 0 || transcript.length > 0 || textNotes.trim().length > 0);

  const generatePDF = () => {
    if (!estimate) return;
    const doc = new jsPDF(); const W = doc.internal.pageSize.getWidth();
    doc.setFont('helvetica', 'bold'); doc.setFontSize(24); doc.text('FORGE', 20, 22);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(150);
    doc.text(new Date().toLocaleDateString(), W - 20, 18, { align: 'right' });
    if (customerName) doc.text(customerName, W - 20, 25, { align: 'right' });
    doc.setDrawColor(20, 24, 32); doc.setLineWidth(0.6); doc.line(20, 29, W - 20, 29);
    doc.setTextColor(74, 144, 217); doc.setFontSize(8); doc.setFont('helvetica', 'bold');
    doc.text('PROJECT', 22, 38);
    doc.setTextColor(80); doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    doc.text(doc.splitTextToSize(estimate.project_summary, W - 40), 22, 45);
    let y = 60;
    doc.setTextColor(74, 144, 217); doc.setFontSize(8); doc.setFont('helvetica', 'bold');
    doc.text('LINE ITEMS', 22, y); y += 4;
    doc.setDrawColor(220); doc.setLineWidth(0.3); doc.line(20, y, W - 20, y); y += 5;
    doc.setFont('helvetica', 'normal'); doc.setTextColor(40);
    for (const item of estimate.line_items) {
      const lt = withMarkup(item.quantity * item.unit_cost);
      const lines = doc.splitTextToSize(item.description, 95);
      doc.setFontSize(9); doc.text(lines, 22, y);
      doc.setTextColor(130); doc.setFontSize(8);
      doc.text(`${item.quantity} ${item.unit}`, 125, y);
      doc.text(`$${item.unit_cost.toFixed(2)}`, 148, y);
      doc.setTextColor(40); doc.setFontSize(9);
      doc.text(`$${lt.toFixed(2)}`, W - 20, y, { align: 'right' });
      const rh = lines.length > 1 ? 13 : 9;
      y += rh; doc.setDrawColor(240); doc.setLineWidth(0.2); doc.line(20, y, W - 20, y); y += 4;
      if (y > 252) { doc.addPage(); y = 20; }
    }
    y += 3; doc.setDrawColor(20, 24, 32); doc.setLineWidth(0.6); doc.line(20, y, W - 20, y); y += 8;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(30);
    doc.text('Total', 22, y); doc.text(`$${total.toFixed(2)}`, W - 20, y, { align: 'right' });
    if (estimate.notes) {
      y += 14; doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(150);
      doc.text(doc.splitTextToSize(`Note: ${estimate.notes}`, W - 40), 22, y);
    }
    const H = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(190);
    doc.text('ESTIMATE GENERATED BY FORGE · NOT A FINAL INVOICE', W / 2, H - 10, { align: 'center' });
    window.open(URL.createObjectURL(doc.output('blob')), '_blank');
  };

  // ── Loading guard ──────────────────────────────────────────────────────────
  if (onboarded === null) return (
    <main style={{ background: C.bg, minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <span style={{ fontFamily: F.display, fontSize: 32, letterSpacing: 4, color: C.blue }}>FORGE</span>
    </main>
  );

  // ── Onboarding ─────────────────────────────────────────────────────────────
  if (!onboarded) {
    const isSplash = step === 0;
    return (
      <main style={{ background: isSplash ? '#070A0E' : C.lightBg, minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
        <style>{`
          @keyframes waveBar { 0%,100%{transform:scaleY(1)} 50%{transform:scaleY(1.9)} }
          @keyframes recPulse { 0%,100%{opacity:1} 50%{opacity:0.3} }
        `}</style>

        {/* SPLASH */}
        {step === 0 && (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', padding: '60px 24px 36px' }}>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 20 }}>
              <div style={{ width: 110, height: 110, borderRadius: 22, background: '#0D1520', border: '1.5px solid #1E3A5F', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 60px rgba(74,144,217,0.25), 0 0 120px rgba(74,144,217,0.1)' }}>
                <span style={{ fontFamily: F.display, fontSize: 18, letterSpacing: 4, color: C.blue }}>FORGE</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, marginTop: 6 }}>
                <p style={{ fontFamily: F.display, fontSize: 42, letterSpacing: 3, color: C.text, textAlign: 'center', lineHeight: 1.05, margin: 0 }}>ESTIMATE<br />ANYTHING</p>
                <p style={{ fontSize: 14, color: C.faint, textAlign: 'center', lineHeight: 1.6, maxWidth: 260, margin: 0 }}>Voice-to-quote in under 90 seconds. Built for contractors on the job site.</p>
              </div>
            </div>
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button onClick={() => setStep(1)} style={{ width: '100%', padding: '16px', background: C.orange, border: 'none', borderRadius: 14, fontFamily: F.display, fontSize: 20, letterSpacing: 3, color: '#F5EEE8', cursor: 'pointer' }}>GET STARTED →</button>
              <button onClick={completeOnboarding} style={{ background: 'none', border: 'none', color: '#333', fontSize: 12, cursor: 'pointer', padding: 4, fontFamily: F.body }}>Skip intro</button>
            </div>
          </div>
        )}

        {/* SLIDE WRAPPER */}
        {step > 0 && (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '18px 18px 26px', justifyContent: 'space-between' }}>
            {/* Card */}
            <div style={{ background: '#fff', borderRadius: 20, flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', marginBottom: 18, boxShadow: '0 2px 12px rgba(0,0,0,0.06)' }}>

              {/* SLIDE 1 VISUAL — Photo */}
              {step === 1 && (
                <div style={{ flex: 1, background: '#EEF4F8', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, position: 'relative', minHeight: 240 }}>
                  <div style={{ position: 'absolute', top: 12, right: 12, background: C.orange, color: '#fff', fontFamily: F.mono, fontSize: 9, padding: '3px 7px', borderRadius: 4, letterSpacing: 1 }}>3 PHOTOS</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 7, width: '100%' }}>
                    {[0,1,2].map(i => (
                      <div key={i} style={{ aspectRatio: '1', background: 'linear-gradient(135deg,#1A2535,#2A3D58)', borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <span style={{ fontSize: 22, color: C.blue }}>📷</span>
                      </div>
                    ))}
                    <div style={{ aspectRatio: '1', border: '1.5px dashed #DDE', borderRadius: 9 }} />
                    <div style={{ gridColumn: 'span 2', background: C.orange, borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px', gap: 7 }}>
                      <span style={{ fontSize: 13, color: '#F5EEE8', fontFamily: F.body, fontWeight: 600, letterSpacing: 1 }}>📷 ADD PHOTOS</span>
                    </div>
                  </div>
                </div>
              )}

              {/* SLIDE 2 VISUAL — Voice */}
              {step === 2 && (
                <div style={{ flex: 1, background: '#0A0C10', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18, padding: 24, minHeight: 240 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 3, height: 56 }}>
                    {[14,28,44,52,38,56,48,44,36,52,56,40,24,14].map((h, i) => (
                      <div key={i} style={{ width: 3, height: h, borderRadius: 2, background: C.blue, animation: `waveBar 1s ease-in-out infinite`, animationDelay: `${i * 0.08}s` }} />
                    ))}
                  </div>
                  <div style={{ background: C.orange, borderRadius: 50, padding: '7px 16px', display: 'flex', alignItems: 'center', gap: 7 }}>
                    <div style={{ width: 7, height: 7, background: '#F5EEE8', borderRadius: '50%', animation: 'recPulse 1s infinite' }} />
                    <span style={{ fontFamily: F.mono, fontSize: 10, color: '#F5EEE8', letterSpacing: 1 }}>REC 0:18 — TAP TO STOP</span>
                  </div>
                  <p style={{ fontFamily: F.body, fontSize: 11, color: '#4A5260', textAlign: 'center', maxWidth: 200, lineHeight: 1.6, fontStyle: 'italic', margin: 0 }}>"Replacing the condenser fan motor... capacitors didn't help... need parts and labor priced out..."</p>
                </div>
              )}

              {/* SLIDE 3 VISUAL — Estimate */}
              {step === 3 && (
                <div style={{ flex: 1, background: '#070A0E', display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'center', gap: 8, padding: '18px 16px', minHeight: 240 }}>
                  <div style={{ background: '#0A0C10', border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px' }}>
                    {[['Diagnostic and service call','$174.15'],['Fan motor replacement','$256.50'],['Condenser fan motor (1/4 HP)','$384.75'],['Dual run capacitor','$60.75'],['System test and startup','$87.75']].map(([l,v],i) => (
                      <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: i < 4 ? `1px solid ${C.border}` : 'none' }}>
                        <span style={{ fontSize: 10, color: '#566' }}>{l}</span>
                        <span style={{ fontFamily: F.mono, fontSize: 10, color: '#C8D0D8' }}>{v}</span>
                      </div>
                    ))}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, marginTop: 3 }}>
                      <span style={{ fontSize: 10, letterSpacing: 2, textTransform: 'uppercase' as const, color: '#445' }}>Total</span>
                      <span style={{ fontFamily: F.display, fontSize: 30, color: C.orange, letterSpacing: 1 }}>$988</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 7 }}>
                    <div style={{ flex: 1, background: '#0D1520', border: `1px solid #1E3A5F`, borderRadius: 9, padding: 9, textAlign: 'center' as const }}>
                      <div style={{ fontFamily: F.mono, fontSize: 9, color: C.blue, letterSpacing: 2, textTransform: 'uppercase' as const, marginBottom: 2 }}>Markup</div>
                      <div style={{ fontFamily: F.mono, fontSize: 15, color: C.blue }}>35%</div>
                    </div>
                    <div style={{ flex: 2, background: C.orange, borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, padding: '9px 12px' }}>
                      <span style={{ fontFamily: F.display, fontSize: 14, letterSpacing: 2, color: '#F5EEE8' }}>GENERATE PDF →</span>
                    </div>
                  </div>
                </div>
              )}

              {/* SLIDE 4 VISUAL — PDF */}
              {step === 4 && (
                <div style={{ flex: 1, background: '#F7F8FA', display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'center', gap: 8, padding: '18px 16px', minHeight: 240 }}>
                  <div style={{ background: '#EEF6FF', border: '1px solid #DDEEFF', borderRadius: 6, padding: '6px 10px', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                    <span style={{ fontSize: 14 }}>📲</span>
                    <span style={{ fontSize: 11, color: C.blue, fontWeight: 500 }}>What your customer receives</span>
                  </div>
                  <div style={{ background: '#fff', borderRadius: 10, border: '1px solid #E8E8E8', padding: '14px 16px', boxShadow: '0 4px 20px rgba(0,0,0,0.08)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10, paddingBottom: 10, borderBottom: '2px solid #0A0C10' }}>
                      <span style={{ fontFamily: F.display, fontSize: 22, letterSpacing: 2, color: '#0A0C10' }}>FORGE</span>
                      <div style={{ textAlign: 'right' as const }}>
                        <div style={{ fontFamily: F.mono, fontSize: 9, color: '#888' }}>June 7, 2026</div>
                        <div style={{ fontFamily: F.mono, fontSize: 9, color: '#555', marginTop: 2 }}>Johnson Residence</div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 5 }}>
                      <div style={{ width: 2, height: 9, background: C.blue, borderRadius: 1 }} />
                      <span style={{ fontSize: 9, fontWeight: 600, letterSpacing: 2, textTransform: 'uppercase' as const, color: C.blue }}>Line Items</span>
                    </div>
                    {[['Diagnostic and service call','$174.15'],['Fan motor replacement labor','$256.50'],['Condenser fan motor','$384.75'],['Dual run capacitor','$60.75'],['System test and startup','$87.75']].map(([l,v],i,arr) => (
                      <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: i < arr.length-1 ? '1px solid #F5F5F5' : 'none' }}>
                        <span style={{ fontSize: 10, color: '#333' }}>{l}</span>
                        <span style={{ fontFamily: F.mono, fontSize: 10, color: '#111' }}>{v}</span>
                      </div>
                    ))}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, paddingTop: 10, borderTop: '2px solid #0A0C10' }}>
                      <span style={{ fontSize: 11, fontWeight: 700, color: '#0A0C10' }}>Total</span>
                      <span style={{ fontFamily: F.mono, fontSize: 15, fontWeight: 700, color: '#0A0C10' }}>$988.20</span>
                    </div>
                    <div style={{ fontFamily: F.mono, fontSize: 8, color: '#CCC', textAlign: 'center' as const, marginTop: 10, letterSpacing: 1 }}>ESTIMATE GENERATED BY FORGE · NOT A FINAL INVOICE</div>
                  </div>
                </div>
              )}

              {/* Slide text */}
              <div style={{ padding: '18px 20px 20px', borderTop: '1px solid #F0F0F0' }}>
                {step === 1 && <><p style={{ fontFamily: F.body, fontSize: 20, fontWeight: 700, color: '#0A0C10', margin: '0 0 5px' }}>Photograph the job</p><p style={{ fontSize: 13, color: '#888', lineHeight: 1.55, margin: 0 }}>Snap up to 4 photos from your camera or gallery. FORGE reads the site so you don't have to type it.</p></>}
                {step === 2 && <><p style={{ fontFamily: F.body, fontSize: 20, fontWeight: 700, color: '#0A0C10', margin: '0 0 5px' }}>Describe it out loud</p><p style={{ fontSize: 13, color: '#888', lineHeight: 1.55, margin: 0 }}>Talk through the job naturally. FORGE transcribes every word and turns trade language into a structured estimate.</p></>}
                {step === 3 && <><p style={{ fontFamily: F.body, fontSize: 20, fontWeight: 700, color: '#0A0C10', margin: '0 0 5px' }}>Quote in seconds</p><p style={{ fontSize: 13, color: '#888', lineHeight: 1.55, margin: 0 }}>AI generates real line items with labor and materials broken out. Adjust your markup, then one tap to PDF.</p></>}
                {step === 4 && <><p style={{ fontFamily: F.body, fontSize: 20, fontWeight: 700, color: '#0A0C10', margin: '0 0 5px' }}>Your customer gets this</p><p style={{ fontSize: 13, color: '#888', lineHeight: 1.55, margin: 0 }}>A clean, branded PDF — no markup percentages, no AI mentions. Just a professional quote they'll trust.</p></>}
              </div>
            </div>

            <Dots total={4} active={step - 1} />

            {step < 4
              ? <button onClick={() => setStep(s => s + 1)} style={{ padding: '12px 32px', background: '#0A0C10', border: 'none', borderRadius: 50, fontFamily: F.body, fontSize: 14, fontWeight: 500, color: '#fff', cursor: 'pointer', display: 'block', margin: '0 auto' }}>Next</button>
              : <button onClick={completeOnboarding} style={{ padding: '14px 44px', background: C.orange, border: 'none', borderRadius: 50, fontFamily: F.display, fontSize: 18, letterSpacing: 2, color: '#F5EEE8', cursor: 'pointer', display: 'block', margin: '0 auto' }}>START ESTIMATING →</button>
            }
          </div>
        )}
      </main>
    );
  }

  // ── Estimate view ──────────────────────────────────────────────────────────
  if (estimate) return (
    <main style={{ background: C.bg, color: C.text, minHeight: '100vh', paddingBottom: 100, fontFamily: F.body }}>
      <header style={{ position: 'sticky', top: 0, zIndex: 10, background: 'rgba(8,10,13,0.85)', backdropFilter: 'blur(12px)', borderBottom: `1px solid ${C.border}`, padding: '14px 20px' }}>
        <div style={{ maxWidth: 480, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <button onClick={resetAll} style={{ background: 'none', border: 'none', color: C.faint, fontSize: 11, fontFamily: F.mono, letterSpacing: 2, textTransform: 'uppercase', cursor: 'pointer' }}>← NEW JOB</button>
          <span style={{ fontFamily: F.display, fontSize: 22, letterSpacing: 2, color: C.text }}>FORGE</span>
          <span style={{ fontFamily: F.mono, fontSize: 10, color: C.blue, letterSpacing: 2 }}>ESTIMATE</span>
        </div>
      </header>

      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 20px 0' }}>
        <div style={{ background: C.surf, borderLeft: `2px solid ${C.orange}`, borderRadius: '0 10px 10px 0', padding: '12px 14px', fontSize: 13, color: C.muted, lineHeight: 1.5, marginBottom: 20 }}>
          {estimate.project_summary}
        </div>

        <div style={{ marginBottom: 20 }}>
          <Label>Customer</Label>
          <input type="text" value={customerName} onChange={e => setCustomerName(e.target.value)} placeholder="Name — appears on PDF" style={{ width: '100%', background: C.surf, border: `1px solid ${C.border}`, borderRadius: 8, color: C.text, fontSize: 13, fontFamily: F.body, padding: '11px 14px', outline: 'none', boxSizing: 'border-box' as const }} onFocus={e => e.target.style.borderColor = C.blue} onBlur={e => e.target.style.borderColor = C.border} />
        </div>

        <div style={{ marginBottom: 4 }}>
          <Label>Line Items</Label>
          {estimate.line_items.map((item, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', padding: '10px 0', borderBottom: `1px solid ${C.elev}` }}>
              <div style={{ flex: 1, marginRight: 12 }}>
                <p style={{ fontSize: 13, color: '#C8D0D8', margin: '0 0 3px' }}>{item.description}</p>
                <p style={{ fontFamily: F.mono, fontSize: 11, color: C.faint, margin: 0 }}>{item.quantity} {item.unit} × ${item.unit_cost.toFixed(2)}</p>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <p style={{ fontFamily: F.mono, fontSize: 13, color: C.text, margin: '0 0 4px' }}>${withMarkup(item.quantity * item.unit_cost).toFixed(2)}</p>
                <span style={{ fontSize: 9, letterSpacing: 1, textTransform: 'uppercase' as const, padding: '2px 6px', borderRadius: 3, background: item.category === 'labor' ? C.blueDim : C.orangeDim, color: item.category === 'labor' ? C.blue : C.orange }}>{item.category}</span>
              </div>
            </div>
          ))}
        </div>

        <div style={{ height: 1, background: C.elev, margin: '20px 0' }} />

        <div style={{ marginBottom: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 2, textTransform: 'uppercase' as const, color: C.faint }}>Profit markup</span>
            <span style={{ fontFamily: F.mono, fontSize: 14, color: C.orange }}>{markup}%</span>
          </div>
          <input type="range" min={0} max={100} value={markup} onChange={e => setMarkup(Number(e.target.value))} style={{ width: '100%', accentColor: C.orange }} />
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 10, color: C.faint }}>0%</span><span style={{ fontSize: 10, color: C.faint }}>100%</span>
          </div>
        </div>

        {estimate.notes && (
          <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 8, padding: '10px 12px', marginBottom: 20 }}>
            <p style={{ fontSize: 11, color: C.faint, margin: 0, lineHeight: 1.5 }}>{estimate.notes}</p>
          </div>
        )}

        <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, padding: '16px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <div>
            <div style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 3, textTransform: 'uppercase' as const, color: C.faint, marginBottom: 3 }}>Total</div>
            <div style={{ fontFamily: F.mono, fontSize: 10, color: C.border }}>includes {markup}% on ${subtotal.toFixed(2)}</div>
          </div>
          <span style={{ fontFamily: F.display, fontSize: 44, color: C.orange, letterSpacing: 1, lineHeight: 1 }}>${Math.round(total).toLocaleString()}</span>
        </div>
      </div>

      <div style={{ position: 'fixed', bottom: 0, left: 0, right: 0, background: 'rgba(8,10,13,0.95)', backdropFilter: 'blur(12px)', borderTop: `1px solid ${C.border}`, padding: '14px 20px' }}>
        <div style={{ maxWidth: 480, margin: '0 auto' }}>
          <button onClick={generatePDF} style={{ width: '100%', padding: '16px', background: 'none', border: `1px solid ${C.orange}`, borderRadius: 10, fontFamily: F.display, fontSize: 20, letterSpacing: 3, color: C.orange, cursor: 'pointer', transition: 'all .15s' }} onMouseEnter={e => { (e.target as HTMLElement).style.background = C.orange; (e.target as HTMLElement).style.color = '#F5EEE8'; }} onMouseLeave={e => { (e.target as HTMLElement).style.background = 'none'; (e.target as HTMLElement).style.color = C.orange; }}>
            GENERATE PDF →
          </button>
        </div>
      </div>
    </main>
  );

  // ── Capture view ────────────────────────────────────────────────────────────
  return (
    <main style={{ background: C.bg, color: C.text, minHeight: '100vh', paddingBottom: 100, fontFamily: F.body }}>
      <header style={{ position: 'sticky', top: 0, zIndex: 10, background: 'rgba(8,10,13,0.85)', backdropFilter: 'blur(12px)', borderBottom: `1px solid ${C.border}`, padding: '14px 20px' }}>
        <div style={{ maxWidth: 480, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontFamily: F.display, fontSize: 26, letterSpacing: 2, color: C.text }}>FORGE</span>
          <span style={{ fontFamily: F.mono, fontSize: 10, color: C.blue, letterSpacing: 2 }}>CAPTURE</span>
        </div>
      </header>

      <div style={{ maxWidth: 480, margin: '0 auto', padding: '22px 20px 0' }}>

        {/* Photos */}
        <div style={{ marginBottom: 22 }}>
          <Label>Photos ({photos.length}/4)</Label>
          {photos.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginBottom: 8 }}>
              {photos.map((p, i) => (
                <div key={i} style={{ position: 'relative', aspectRatio: '1' }}>
                  <img src={p.preview} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 8, border: `1px solid ${C.border}` }} />
                  <button onClick={() => removePhoto(i)} style={{ position: 'absolute', top: -4, right: -4, width: 20, height: 20, background: C.elev, border: `1px solid ${C.border}`, borderRadius: '50%', color: C.muted, fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>×</button>
                </div>
              ))}
            </div>
          )}
          {photos.length < 4 && (
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', minHeight: 54, padding: '14px 20px', background: C.surf, border: `1px dashed ${C.border}`, borderRadius: 10, color: C.muted, fontSize: 13, cursor: 'pointer', boxSizing: 'border-box' as const }}>
              <span style={{ marginRight: 8 }}>📷</span>
              {photos.length === 0 ? 'Add photos' : 'Add more'}
              <input type="file" accept="image/*" multiple onChange={handlePhotoSelect} style={{ display: 'none' }} />
            </label>
          )}
        </div>

        {/* Voice */}
        <div style={{ marginBottom: 22 }}>
          <Label>Voice note</Label>
          {!audioBlob && !isRecording && !isTranscribing && (
            <button onClick={startRecording} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', minHeight: 54, padding: 14, background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, color: C.muted, fontSize: 13, fontFamily: F.body, cursor: 'pointer' }}>
              <span style={{ marginRight: 8 }}>🎙️</span>Start recording
            </button>
          )}
          {isRecording && (
            <button onClick={stopRecording} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', minHeight: 54, padding: 14, background: C.orange, border: 'none', borderRadius: 10, color: '#F5EEE8', fontSize: 13, fontFamily: F.body, cursor: 'pointer' }}>
              <span style={{ marginRight: 8, width: 8, height: 8, background: '#F5EEE8', borderRadius: '50%', display: 'inline-block', animation: 'recPulse 1s infinite' }} />
              Recording {fmt(recDur)} — tap to stop
            </button>
          )}
          {isTranscribing && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', minHeight: 54, background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, color: C.muted, gap: 10 }}>
              <div style={{ width: 16, height: 16, border: `2px solid ${C.faint}`, borderTop: `2px solid ${C.blue}`, borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
              <style>{`@keyframes spin{to{transform:rotate(360deg)}} @keyframes recPulse{0%,100%{opacity:1}50%{opacity:0.3}}`}</style>
              Transcribing...
            </div>
          )}
          {audioBlob && !isRecording && !isTranscribing && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {transcript && (
                <div style={{ background: C.surf, borderLeft: `2px solid ${C.blue}`, borderRadius: '0 8px 8px 0', padding: '10px 14px' }}>
                  <p style={{ fontSize: 13, color: C.muted, lineHeight: 1.6, margin: 0, fontStyle: 'italic' }}>"{transcript}"</p>
                </div>
              )}
              {transcribeError && (
                <div style={{ background: 'rgba(192,86,33,0.08)', border: `1px solid ${C.orange}`, borderRadius: 8, padding: '10px 14px' }}>
                  <p style={{ fontSize: 13, color: C.orange, margin: 0 }}>{transcribeError}</p>
                </div>
              )}
              <button onClick={clearAudio} style={{ background: 'none', border: 'none', color: C.faint, fontSize: 12, cursor: 'pointer', fontFamily: F.mono, letterSpacing: 1, padding: '2px 0', textAlign: 'left', textDecoration: 'underline' }}>Re-record</button>
            </div>
          )}
        </div>

        {/* Notes */}
        <div style={{ marginBottom: 22 }}>
          <Label>Notes <span style={{ color: C.faint, textTransform: 'lowercase', letterSpacing: 0, fontSize: 11, fontFamily: F.body }}>(optional)</span></Label>
          <textarea value={textNotes} onChange={e => setTextNotes(e.target.value)} placeholder="Anything the voice note missed..." rows={3} style={{ width: '100%', background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, color: C.text, fontSize: 13, fontFamily: F.body, padding: '12px 14px', outline: 'none', resize: 'none', boxSizing: 'border-box' as const }} onFocus={e => e.target.style.borderColor = C.blue} onBlur={e => e.target.style.borderColor = C.border} />
        </div>

        {generateError && (
          <div style={{ background: 'rgba(192,86,33,0.08)', border: `1px solid ${C.orange}`, borderRadius: 8, padding: '10px 14px', marginBottom: 16 }}>
            <p style={{ fontSize: 13, color: C.orange, margin: 0 }}>{generateError}</p>
          </div>
        )}
      </div>

      <div style={{ position: 'fixed', bottom: 0, left: 0, right: 0, background: 'rgba(8,10,13,0.95)', backdropFilter: 'blur(12px)', borderTop: `1px solid ${C.border}`, padding: '14px 20px' }}>
        <div style={{ maxWidth: 480, margin: '0 auto' }}>
          <button onClick={handleGenerate} disabled={!canSubmit} style={{ width: '100%', padding: '16px', background: canSubmit ? C.orange : C.elev, border: 'none', borderRadius: 10, fontFamily: F.display, fontSize: 20, letterSpacing: 3, color: canSubmit ? '#F5EEE8' : C.faint, cursor: canSubmit ? 'pointer' : 'not-allowed', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            {isGenerating ? (
              <><div style={{ width: 16, height: 16, border: `2px solid ${C.faint}`, borderTop: '2px solid #F5EEE8', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />GENERATING...</>
            ) : 'GENERATE ESTIMATE →'}
          </button>
        </div>
      </div>
    </main>
  );
}