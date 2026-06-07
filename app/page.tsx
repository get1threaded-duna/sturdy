'use client';

import { useState, useRef } from 'react';
import { transcribeAudio } from './actions/transcribe';

type Photo = { file: File; preview: string };

type LineItem = {
  category: 'materials' | 'labor';
  description: string;
  quantity: number;
  unit: string;
  unit_cost: number;
};

type EstimateResult = {
  project_summary: string;
  line_items: LineItem[];
  notes: string;
};

// Compress image to max 1024px and 80% JPEG quality before sending to server
// Prevents 413 Payload Too Large on Vercel serverless functions
const compressImage = (file: File, maxPx = 1024): Promise<string> =>
  new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.src = url;
  });

export default function Home() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [textNotes, setTextNotes] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [estimate, setEstimate] = useState<EstimateResult | null>(null);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [markup, setMarkup] = useState(30);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const newPhotos: Photo[] = files.slice(0, 4 - photos.length).map((file) => ({
      file,
      preview: URL.createObjectURL(file),
    }));
    setPhotos((prev) => [...prev, ...newPhotos]);
    e.target.value = '';
  };

  const removePhoto = (index: number) => {
    setPhotos((prev) => {
      URL.revokeObjectURL(prev[index].preview);
      return prev.filter((_, i) => i !== index);
    });
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        setAudioBlob(blob);
        stream.getTracks().forEach((t) => t.stop());

        setIsTranscribing(true);
        setTranscribeError(null);
        setTranscript('');

        const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
        const formData = new FormData();
        formData.append('audio', blob, `recording.${ext}`);

        try {
          const result = await transcribeAudio(formData);
          if (result.text) setTranscript(result.text);
          else setTranscribeError(result.error || 'Transcription failed');
        } catch {
          setTranscribeError('Network error. Try again.');
        } finally {
          setIsTranscribing(false);
        }
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      setRecordingDuration(0);
      timerRef.current = setInterval(() => setRecordingDuration((d) => d + 1), 1000);
    } catch {
      alert('Microphone access is required to record voice notes.');
    }
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
    setIsRecording(false);
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  };

  const clearAudio = () => {
    setAudioBlob(null);
    setTranscript('');
    setTranscribeError(null);
    setRecordingDuration(0);
  };

  const formatDuration = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  const handleGenerate = async () => {
    setIsGenerating(true);
    setGenerateError(null);
    setEstimate(null);

    try {
      const res = await fetch('/api/generate-estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript, textNotes }),
      });
      const result = await res.json();
      if (result.estimate) setEstimate(result.estimate);
      else setGenerateError(result.error || 'Something went wrong');
    } catch {
      setGenerateError('Network error. Try again.');
    } finally {
      setIsGenerating(false);
    }
  };

  const resetAll = () => {
    photos.forEach((p) => URL.revokeObjectURL(p.preview));
    setPhotos([]);
    setAudioBlob(null);
    setTranscript('');
    setTextNotes('');
    setEstimate(null);
    setGenerateError(null);
    setRecordingDuration(0);
    setMarkup(30);
  };

  const withMarkup = (cost: number) => cost * (1 + markup / 100);

  const subtotal = estimate
    ? estimate.line_items.reduce((sum, item) => sum + item.quantity * item.unit_cost, 0)
    : 0;

  const total = withMarkup(subtotal);

  const canSubmit =
    !isRecording &&
    !isTranscribing &&
    !isGenerating &&
    (photos.length > 0 || transcript.length > 0 || textNotes.trim().length > 0);

  // --- ESTIMATE VIEW ---
  if (estimate) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100 pb-32">
        <header className="sticky top-0 z-10 bg-zinc-950/80 backdrop-blur-md border-b border-zinc-800 px-6 py-4">
          <div className="flex items-center justify-between max-w-md mx-auto">
            <button onClick={resetAll} className="text-zinc-400 text-sm">← New job</button>
            <h1 className="text-xl font-bold tracking-tight">FORGE</h1>
            <span className="text-xs font-mono uppercase tracking-widest text-zinc-500">estimate</span>
          </div>
        </header>

        <div className="max-w-md mx-auto px-6 pt-6 space-y-6">
          <div className="p-4 bg-zinc-900 border border-zinc-800 rounded-xl">
            <p className="text-zinc-300 text-sm leading-relaxed">{estimate.project_summary}</p>
          </div>

          <section>
            <h2 className="text-sm font-medium text-zinc-400 mb-3 uppercase tracking-widest">Line Items</h2>
            <div className="space-y-2">
              {estimate.line_items.map((item, i) => (
                <div key={i} className="flex items-start justify-between p-3 bg-zinc-900 border border-zinc-800 rounded-xl">
                  <div className="flex-1 mr-4">
                    <p className="text-zinc-100 text-sm font-medium">{item.description}</p>
                    <p className="text-zinc-500 text-xs mt-0.5">
                      {item.quantity} {item.unit} × ${item.unit_cost.toFixed(2)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-zinc-100 text-sm font-medium">
                      ${withMarkup(item.quantity * item.unit_cost).toFixed(2)}
                    </p>
                    <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                      item.category === 'labor'
                        ? 'bg-blue-950 text-blue-300'
                        : 'bg-zinc-800 text-zinc-400'
                    }`}>
                      {item.category}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section>
            <div className="flex items-center justify-between mb-2">
              <label className="text-sm font-medium text-zinc-300">Profit markup</label>
              <span className="text-sm font-mono text-zinc-300">{markup}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={markup}
              onChange={(e) => setMarkup(Number(e.target.value))}
              className="w-full accent-white"
            />
            <div className="flex justify-between text-xs text-zinc-500 mt-1">
              <span>0%</span>
              <span>100%</span>
            </div>
          </section>

          {estimate.notes && (
            <div className="p-3 bg-zinc-900/50 border border-zinc-800 rounded-xl">
              <p className="text-zinc-500 text-xs">{estimate.notes}</p>
            </div>
          )}

          <div className="p-4 bg-zinc-900 border border-zinc-700 rounded-xl">
            <div className="flex justify-between items-center">
              <span className="text-zinc-300 font-medium">Total</span>
              <span className="text-2xl font-bold text-white">${total.toFixed(2)}</span>
            </div>
            <p className="text-zinc-500 text-xs mt-1">Includes {markup}% markup on ${subtotal.toFixed(2)} base</p>
          </div>
        </div>

        <div className="fixed bottom-0 left-0 right-0 bg-zinc-950/95 backdrop-blur-md border-t border-zinc-800 px-6 py-4">
          <div className="max-w-md mx-auto">
            <button className="w-full min-h-14 py-4 bg-white text-zinc-950 font-semibold rounded-xl active:bg-zinc-200 transition">
              Generate PDF — Block 4
            </button>
          </div>
        </div>
      </main>
    );
  }

  // --- CAPTURE VIEW ---
  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 pb-32">
      <header className="sticky top-0 z-10 bg-zinc-950/80 backdrop-blur-md border-b border-zinc-800 px-6 py-4">
        <div className="flex items-center justify-between max-w-md mx-auto">
          <h1 className="text-2xl font-bold tracking-tight">FORGE</h1>
          <span className="text-xs font-mono uppercase tracking-widest text-zinc-500">capture</span>
        </div>
      </header>

      <div className="max-w-md mx-auto px-6 pt-6 space-y-6">
        <section>
          <label className="block text-sm font-medium text-zinc-300 mb-2">
            Photos <span className="text-zinc-500">({photos.length}/4)</span>
          </label>
          {photos.length > 0 && (
            <div className="grid grid-cols-4 gap-2 mb-3">
              {photos.map((photo, i) => (
                <div key={i} className="relative aspect-square">
                  <img src={photo.preview} alt="" className="w-full h-full object-cover rounded-lg border border-zinc-800" />
                  <button onClick={() => removePhoto(i)} className="absolute -top-1 -right-1 w-6 h-6 bg-zinc-800 border border-zinc-700 rounded-full text-zinc-300 text-xs flex items-center justify-center">×</button>
                </div>
              ))}
            </div>
          )}
          {photos.length < 4 && (
            <label className="flex items-center justify-center w-full min-h-14 py-4 px-6 bg-zinc-900 border border-dashed border-zinc-700 rounded-xl text-zinc-300 font-medium active:bg-zinc-800 transition cursor-pointer">
              <span className="mr-2">📷</span>
              {photos.length === 0 ? 'Add photos' : 'Add more'}
              <input type="file" accept="image/*" multiple onChange={handlePhotoSelect} className="hidden" />
            </label>
          )}
        </section>

        <section>
          <label className="block text-sm font-medium text-zinc-300 mb-2">Voice note</label>
          {!audioBlob && !isRecording && !isTranscribing && (
            <button onClick={startRecording} className="flex items-center justify-center w-full min-h-14 py-4 bg-zinc-900 border border-zinc-800 rounded-xl text-zinc-300 font-medium active:bg-zinc-800 transition">
              <span className="mr-2">🎙️</span>Start recording
            </button>
          )}
          {isRecording && (
            <button onClick={stopRecording} className="flex items-center justify-center w-full min-h-14 py-4 bg-red-600 rounded-xl text-white font-medium">
              <span className="mr-2 inline-block w-2 h-2 bg-white rounded-full animate-pulse" />
              Recording {formatDuration(recordingDuration)} — tap to stop
            </button>
          )}
          {isTranscribing && (
            <div className="flex items-center justify-center w-full min-h-14 py-4 bg-zinc-900 border border-zinc-800 rounded-xl text-zinc-300">
              <span className="mr-2 inline-block w-4 h-4 border-2 border-zinc-500 border-t-zinc-300 rounded-full animate-spin" />
              Transcribing...
            </div>
          )}
          {audioBlob && !isRecording && !isTranscribing && (
            <div className="space-y-2">
              {transcript && (
                <div className="p-4 bg-zinc-900 border border-zinc-800 rounded-xl">
                  <p className="text-zinc-300 text-sm leading-relaxed">"{transcript}"</p>
                </div>
              )}
              {transcribeError && (
                <div className="p-4 bg-red-950/40 border border-red-900 rounded-xl">
                  <p className="text-red-300 text-sm">{transcribeError}</p>
                </div>
              )}
              <button onClick={clearAudio} className="text-zinc-500 text-sm underline">Re-record</button>
            </div>
          )}
        </section>

        <section>
          <label className="block text-sm font-medium text-zinc-300 mb-2">
            Notes <span className="text-zinc-500">(optional)</span>
          </label>
          <textarea
            value={textNotes}
            onChange={(e) => setTextNotes(e.target.value)}
            placeholder="Anything the voice note missed..."
            rows={3}
            className="w-full px-4 py-3 bg-zinc-900 border border-zinc-800 rounded-xl text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600 resize-none"
          />
        </section>

        {generateError && (
          <div className="p-4 bg-red-950/40 border border-red-900 rounded-xl">
            <p className="text-red-300 text-sm">{generateError}</p>
          </div>
        )}
      </div>

      <div className="fixed bottom-0 left-0 right-0 bg-zinc-950/95 backdrop-blur-md border-t border-zinc-800 px-6 py-4">
        <div className="max-w-md mx-auto">
          <button
            onClick={handleGenerate}
            disabled={!canSubmit}
            className="w-full min-h-14 py-4 bg-white text-zinc-950 font-semibold rounded-xl disabled:bg-zinc-800 disabled:text-zinc-600 active:bg-zinc-200 transition"
          >
            {isGenerating ? (
              <span className="flex items-center justify-center gap-2">
                <span className="inline-block w-4 h-4 border-2 border-zinc-400 border-t-zinc-800 rounded-full animate-spin" />
                Generating estimate...
              </span>
            ) : (
              'Generate Estimate'
            )}
          </button>
        </div>
      </div>
    </main>
  );
}
