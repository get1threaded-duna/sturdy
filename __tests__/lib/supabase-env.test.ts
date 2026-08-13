import { afterEach, describe, expect, it } from 'vitest';
import { requireEnv } from '@/lib/supabase/env';

const KEY = 'SUPABASE_ENV_TEST_VAR';

afterEach(() => {
  delete process.env[KEY];
});

describe('requireEnv', () => {
  it('returns the value when set', () => {
    process.env[KEY] = 'https://example.supabase.co';
    expect(requireEnv(KEY)).toBe('https://example.supabase.co');
  });

  it('names the missing variable, so a 500 is diagnosable from the logs', () => {
    expect(() => requireEnv(KEY)).toThrow(KEY);
  });

  it('treats an empty string as missing — a blank Vercel var is not configured', () => {
    process.env[KEY] = '';
    expect(() => requireEnv(KEY)).toThrow(KEY);
  });
});
