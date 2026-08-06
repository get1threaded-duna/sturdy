import { describe, expect, it } from 'vitest';
import { formatPhone } from '@/lib/format';

describe('formatPhone', () => {
  it('formats a bare 10-digit US number', () => {
    expect(formatPhone('5713540654')).toBe('(571) 354-0654');
  });

  it('formats 10 digits regardless of punctuation', () => {
    expect(formatPhone('571-354-0654')).toBe('(571) 354-0654');
    expect(formatPhone('(571) 354 0654')).toBe('(571) 354-0654');
    expect(formatPhone('571.354.0654')).toBe('(571) 354-0654');
  });

  it('strips a leading 1 from 11-digit US numbers', () => {
    expect(formatPhone('15713540654')).toBe('(571) 354-0654');
    expect(formatPhone('+1 571 354 0654')).toBe('(571) 354-0654');
  });

  it('passes anything else through as typed, trimmed', () => {
    expect(formatPhone('354-0654')).toBe('354-0654');
    expect(formatPhone(' +44 20 7946 0958 ')).toBe('+44 20 7946 0958');
    expect(formatPhone('25713540654')).toBe('25713540654'); // 11 digits, not US
  });

  it('returns an empty string for empty input', () => {
    expect(formatPhone('')).toBe('');
    expect(formatPhone('   ')).toBe('');
  });
});
