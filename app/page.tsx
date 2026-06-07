'use client';

import { useState, useRef } from 'react';
import { transcribeAudio } from './actions/transcribe';

type Photo = { file: File; preview: string };

export default function Home() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [textNotes, setTextNotes] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  // --- Photo handling ---
  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const remainingSlots = 4 - photos.length;
    const filesToAdd = files.slice(0, remainingSlots);

    const newPhotos: Photo[] = filesToAdd.map((file) => ({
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

  // --- Voice recording ---
  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        setAudioBlob(blob);
        stream.getTracks().forEach((t) => t.stop());

        // Auto-transcribe as soon as recording stops
        setIsTranscribing(true);
        setTranscribeError(null);
        setTranscript('');

        const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
        const formData = new FormData();
        formData.append('audio', blob, `recording.${ext}`);

        try {
          const result = await transcribeAudio(formData);
          if (result.text) {
            setTranscript(result.text);
          } else {
            setTranscribeError(result.error || 'Transcription failed');
          }
        } catch (err) {
          setTranscribeError('Network error. Try again.');
        } finally {
          setIsTranscribing(false);
        }
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      setRecordingDuration(0);

      timerRef.current = setInterval(() => {
        setRecordingDuration((d) => d + 1);
      }, 1000);
    } catch (err) {
      console.error('Mic access denied:', err);
      alert('Microphone access is required to record voice notes.');
    }
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
    setIsRecording(false);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const clearAudio = () => {
    setAudioBlob(null);
    setTranscript('');
    setTranscribeError(null);
    setRecordingDuration(0);
  };

  const formatDuration = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  // --- Submit ---
  const canSubmit =
    !isRecording &&
    !isTranscribing &&
    (photos.length > 0 || transcript.length > 0 || textNotes.trim().length > 0);

  const handleGenerate = () => {
    console.log('Generate triggered', {
      photoCount: photos.length,
      transcript,
      textNotes,
    });
    alert(
      `Captured:\n• ${photos.length} photo(s)\n• Voice: ${transcript || '(none)'}\n• Notes: ${textNotes || '(none)'}\n\nBlock 3 wires this to Claude.`
    );
  };

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 pb-32">
      <header className="sticky top-0 z-10 bg-zinc-950/80 backdrop-blur-md border-b border-zinc-800 px-6 py-4">
        <div className="flex items-center justify-between max-w-md mx-auto">
          <h1 className="text-2xl font-bold tracking-tight">FORGE</h1>
          <span className="text-xs font-mono uppercase tracking-widest text-zinc-500">
            capture
          </span>
        </div>
      </header>

      <div className="max-w-md mx-auto px-6 pt-6 space-y-6">
        {/* Photos */}
        <section>
          <label className="block text-sm font-medium text-zinc-300 mb-2">
            Photos <span className="text-zinc-500">({photos.length}/4)</span>
          </label>

          {photos.length > 0 && (
            <div className="grid grid-cols-4 gap-2 mb-3">
              {photos.map((photo, i) => (
                <div key={i} className="relative aspect-square">
                  <img
                    src={photo.preview}
                    alt=""
                    className="w-full h-full object-cover rounded-lg border border-zinc-800"
                  />
                  <button
                    onClick={() => removePhoto(i)}
                    className="absolute -top-1 -right-1 w-6 h-6 bg-zinc-800 border border-zinc-700 rounded-full text-zinc-300 text-xs flex items-center justify-center"
                    aria-label="Remove photo"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          {photos.length < 4 && (
            <label className="flex items-center justify-center w-full min-h-14 py-4 px-6 bg-zinc-900 border border-dashed border-zinc-700 rounded-xl text-zinc-300 font-medium active:bg-zinc-800 transition cursor-pointer">
              <span className="mr-2">📷</span>
              {photos.length === 0 ? 'Add photos' : 'Add more'}
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handlePhotoSelect}
                className="hidden"
              />
            </label>
          )}
        </section>

        {/* Voice */}
        <section>
          <label className="block text-sm font-medium text-zinc-300 mb-2">
            Voice note
          </label>

          {!audioBlob && !isRecording && !isTranscribing && (
            <button
              onClick={startRecording}
              className="flex items-center justify-center w-full min-h-14 py-4 bg-zinc-900 border border-zinc-800 rounded-xl text-zinc-300 font-medium active:bg-zinc-800 transition"
            >
              <span className="mr-2">🎙️</span>
              Start recording
            </button>
          )}

          {isRecording && (
            <button
              onClick={stopRecording}
              className="flex items-center justify-center w-full min-h-14 py-4 bg-red-600 rounded-xl text-white font-medium active:bg-red-700 transition"
            >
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
                  <p className="text-zinc-300 text-sm leading-relaxed">
                    "{transcript}"
                  </p>
                </div>
              )}
              {transcribeError && (
                <div className="p-4 bg-red-950/40 border border-red-900 rounded-xl">
                  <p className="text-red-300 text-sm">{transcribeError}</p>
                </div>
              )}
              <button
                onClick={clearAudio}
                className="text-zinc-500 text-sm underline"
              >
                Re-record
              </button>
            </div>
          )}
        </section>

        {/* Text notes */}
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
      </div>

      <div className="fixed bottom-0 left-0 right-0 bg-zinc-950/95 backdrop-blur-md border-t border-zinc-800 px-6 py-4">
        <div className="max-w-md mx-auto">
          <button
            onClick={handleGenerate}
            disabled={!canSubmit}
            className="w-full min-h-14 py-4 bg-white text-zinc-950 font-semibold rounded-xl disabled:bg-zinc-800 disabled:text-zinc-600 active:bg-zinc-200 transition"
          >
            Generate Estimate
          </button>
        </div>
      </div>
    </main>
  );
}
