import { describe, expect, it } from 'vitest';
import { clientIpFrom } from '@/lib/leads/client-ip';

// `/p/<slug>` is public and unauthenticated by design, and every accepted lead
// costs the Builder photo storage plus an Anthropic vision call. The cap that
// protects them is only as good as the address it keys on — and the usual way
// of reading that address is one an attacker chooses.

const h = (headers: Record<string, string>) => new Headers(headers);

describe('clientIpFrom — the leftmost XFF entry is attacker-controlled', () => {
  it('does NOT trust the first entry in the chain', () => {
    // `X-Forwarded-For: <anything>` from the client becomes the leftmost value.
    // `xff.split(',')[0]` — the common idiom — reads exactly that, so rotating
    // the header rotates the rate-limit key and the cap does nothing.
    const spoofed = h({ 'x-forwarded-for': '1.2.3.4, 203.0.113.7' });
    expect(clientIpFrom(spoofed)).not.toBe('1.2.3.4');
    expect(clientIpFrom(spoofed)).toBe('203.0.113.7');
  });

  it('prefers x-real-ip, which the platform overwrites', () => {
    const headers = h({ 'x-real-ip': '203.0.113.9', 'x-forwarded-for': '1.2.3.4' });
    expect(clientIpFrom(headers)).toBe('203.0.113.9');
  });

  it('falls back to the chain when x-real-ip is absent', () => {
    expect(clientIpFrom(h({ 'x-forwarded-for': '203.0.113.7' }))).toBe('203.0.113.7');
  });

  it('skips junk at the end of the chain rather than giving up', () => {
    expect(clientIpFrom(h({ 'x-forwarded-for': '203.0.113.7, unknown' }))).toBe('203.0.113.7');
  });
});

describe('clientIpFrom — returning null is a valid answer', () => {
  // Null does not participate in the IP cap; the per-client cap still applies.
  // A real homeowner behind an unusual proxy must never be turned away because
  // a header was missing — a lost lead costs the Builder a job, an extra lead
  // costs a few cents.
  it.each([
    ['no headers at all', {}],
    ['an empty chain', { 'x-forwarded-for': '' }],
    ['commas and nothing else', { 'x-forwarded-for': ', ,' }],
    ['a hostname', { 'x-forwarded-for': 'proxy.internal' }],
    ['an octet over 255', { 'x-forwarded-for': '999.1.1.1' }],
    ['a half-written address', { 'x-forwarded-for': '10.0.0' }],
  ])('returns null for %s', (_label, headers) => {
    expect(clientIpFrom(h(headers as Record<string, string>))).toBeNull();
  });

  it('ignores a junk x-real-ip and still reads the chain', () => {
    const headers = h({ 'x-real-ip': 'not-an-ip', 'x-forwarded-for': '203.0.113.7' });
    expect(clientIpFrom(headers)).toBe('203.0.113.7');
  });
});

describe('clientIpFrom — shapes a proxy really sends', () => {
  it('accepts IPv6', () => {
    expect(clientIpFrom(h({ 'x-real-ip': '2001:db8::1' }))).toBe('2001:db8::1');
  });

  it('accepts IPv6 in brackets', () => {
    expect(clientIpFrom(h({ 'x-real-ip': '[2001:db8::1]' }))).toBe('[2001:db8::1]');
  });

  it('accepts an IPv6 address carrying a zone index', () => {
    expect(clientIpFrom(h({ 'x-real-ip': 'fe80::1%eth0' }))).toBe('fe80::1%eth0');
  });

  it('trims surrounding whitespace in the chain', () => {
    expect(clientIpFrom(h({ 'x-forwarded-for': '  203.0.113.7  ' }))).toBe('203.0.113.7');
  });

  it('never throws, whatever arrives', () => {
    for (const value of ['', ',,,', '::::', '...', 'a'.repeat(5000), '1.2.3.4,']) {
      expect(() => clientIpFrom(h({ 'x-forwarded-for': value }))).not.toThrow();
    }
  });
});
