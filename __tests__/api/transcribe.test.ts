import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { transcriptionsCreate } = vi.hoisted(() => ({ transcriptionsCreate: vi.fn() }));

vi.mock('openai', () => ({
  default: class OpenAI {
    audio = { transcriptions: { create: transcriptionsCreate } };
  },
}));

import { POST } from '@/app/api/transcribe/route';

const postForm = (form: FormData) =>
  POST(
    new Request('http://localhost/api/transcribe', {
      method: 'POST',
      body: form,
    }) as unknown as NextRequest
  );

const audioForm = (bytes = 'fake-audio-bytes') => {
  const form = new FormData();
  form.append('audio', new File([bytes], 'rec.webm', { type: 'audio/webm' }));
  return form;
};

beforeEach(() => {
  transcriptionsCreate.mockReset();
});

describe('POST /api/transcribe', () => {
  it('returns 400 when no audio field is sent', async () => {
    const res = await postForm(new FormData());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('No audio received');
    expect(transcriptionsCreate).not.toHaveBeenCalled();
  });

  it('returns 400 when the audio file is empty', async () => {
    const res = await postForm(audioForm(''));
    expect(res.status).toBe(400);
    expect(transcriptionsCreate).not.toHaveBeenCalled();
  });

  it('transcribes the audio and returns the text', async () => {
    transcriptionsCreate.mockResolvedValue({ text: 'replace the blower motor' });
    const res = await postForm(audioForm());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'replace the blower motor' });

    const args = transcriptionsCreate.mock.calls[0][0];
    expect(args.model).toBe('whisper-large-v3-turbo');
    expect(args.language).toBe('en');
    expect(args.file).toBeInstanceOf(File);
    expect(args.file.name).toBe('rec.webm');
  });

  it('returns 500 with the message when transcription fails', async () => {
    transcriptionsCreate.mockRejectedValue(new Error('rate limited'));
    const res = await postForm(audioForm());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('rate limited');
  });

  it('returns 500 with a generic message on a non-Error failure', async () => {
    transcriptionsCreate.mockRejectedValue('boom');
    const res = await postForm(audioForm());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('Transcription failed');
  });
});
