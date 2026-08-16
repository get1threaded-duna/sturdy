import { describe, expect, it } from 'vitest';
import { OTP_LENGTH, isCompleteOtp, normalizeOtp } from '@/lib/auth/otp';

// Someone reading a code off a phone notification will paste it with a space,
// pick up a trailing newline from an email, or type O for zero. None of those
// should read as a wrong code — the sign-in is hard enough already.

describe('normalizeOtp', () => {
  it('keeps a clean code unchanged', () => {
    expect(normalizeOtp('123456')).toBe('123456');
  });

  it('strips spaces from a pasted code', () => {
    expect(normalizeOtp('123 456')).toBe('123456');
  });

  it('strips surrounding whitespace and newlines', () => {
    expect(normalizeOtp('\n 123456 \t')).toBe('123456');
  });

  it('drops letters rather than failing on them', () => {
    expect(normalizeOtp('12a34b56')).toBe('123456');
  });

  it('truncates past the code length instead of silently accepting more', () => {
    expect(normalizeOtp('1234567890')).toBe('123456');
  });

  it('returns empty for input with no digits', () => {
    expect(normalizeOtp('abcdef')).toBe('');
  });
});

describe('isCompleteOtp', () => {
  it('accepts a full code', () => {
    expect(isCompleteOtp('123456')).toBe(true);
  });

  it('accepts a full code that needed normalizing', () => {
    expect(isCompleteOtp('123 456')).toBe(true);
  });

  it.each(['', '1', '12345'])('rejects the partial code %o', (partial) => {
    expect(isCompleteOtp(partial)).toBe(false);
  });

  it('agrees with OTP_LENGTH rather than hardcoding six', () => {
    expect(isCompleteOtp('9'.repeat(OTP_LENGTH))).toBe(true);
    expect(isCompleteOtp('9'.repeat(OTP_LENGTH - 1))).toBe(false);
  });
});
