'use server';

import OpenAI from 'openai';

const openai = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: 'https://api.groq.com/openai/v1',
});

export async function transcribeAudio(
  formData: FormData
): Promise<{ text?: string; error?: string }> {
  const audioFile = formData.get('audio') as File | null;

  if (!audioFile) {
    return { error: 'No audio file provided' };
  }

  if (audioFile.size < 1000) {
    return { error: 'Recording too short. Try again.' };
  }

  try {
    const transcription = await openai.audio.transcriptions.create({
      file: audioFile,
      model: 'whisper-large-v3-turbo',
      language: 'en',
    });

    return { text: transcription.text };
  } catch (err) {
    console.error('Whisper error:', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    return { error: `Transcription failed: ${message}` };
  }
}