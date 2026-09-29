/**
 * The address an anonymous intake actually came from.
 *
 * THE LEFTMOST `x-forwarded-for` ENTRY IS ATTACKER-CONTROLLED. The header is a
 * chain — `client, proxy1, proxy2` — and each hop APPENDS. Anyone can send
 * `X-Forwarded-For: 1.2.3.4` and have it become the leftmost value, so the
 * common `xff.split(',')[0]` idiom reads a number the submitter chose. A
 * limiter keyed on that is not a limiter: rotate the header, bypass the cap.
 *
 * So, in order:
 *
 *  1. `x-real-ip`, which the platform sets and overwrites. Not forgeable from
 *     outside, because a client-supplied copy is replaced at the edge.
 *  2. The LAST `x-forwarded-for` entry — appended by the nearest proxy, which
 *     is the closest thing to trustworthy in that header. Still preferable to
 *     the first, which is pure input.
 *
 * Returns null rather than guessing. A null simply does not participate in the
 * IP cap; the per-client cap still applies, and a real homeowner behind an
 * unusual proxy is never turned away because a header was missing. Losing a
 * genuine lead costs the Builder more than one unthrottled submission.
 */
export function clientIpFrom(headers: Headers): string | null {
  const real = headers.get('x-real-ip')?.trim();
  if (real && isAddress(real)) return real;

  const chain = headers.get('x-forwarded-for');
  if (!chain) return null;

  const hops = chain
    .split(',')
    .map(h => h.trim())
    .filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) {
    if (isAddress(hops[i])) return hops[i];
  }
  return null;
}

/**
 * Shape check only. The column is `inet`, so Postgres is the real validator —
 * this exists so a junk header becomes a null here rather than an insert error
 * that loses the whole lead.
 */
function isAddress(value: string): boolean {
  // Strip an IPv6 zone index and any bracket/port wrapper a proxy may add.
  const bare = value.replace(/^\[|\]$/g, '').split('%')[0];
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(bare)) {
    return bare.split('.').every(part => Number(part) <= 255);
  }
  // Loose IPv6: hex groups and colons, at least one colon. Postgres rejects
  // anything this lets through that is not genuinely an address.
  return /^[0-9a-f:]+$/i.test(bare) && bare.includes(':');
}
