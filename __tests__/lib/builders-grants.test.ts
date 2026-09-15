import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'fs';

// RLS is row-level, not column-level, and that gap was live in production.
//
// builders_update_own (0001) correctly decides WHICH row a login may update.
// 0003 then put `plan` and `subscription_status` on that row, and Supabase's
// default grants let `authenticated` UPDATE every column RLS lets through. So
// a signed-in Builder could PATCH their own row with the public anon key and
// set plan = 'business' — a paid tier, for free, with no exploit involved.
//
// 0014 revokes the blanket UPDATE and re-grants column by column. These tests
// guard the grant LIST, because the failure mode is not someone deleting the
// migration — it is someone adding a column to it years from now without
// realising which side of the line it falls on.

const MIGRATIONS = 'supabase/migrations';
const files = readdirSync(MIGRATIONS).sort();
const sql = (f: string) => readFileSync(`${MIGRATIONS}/${f}`, 'utf8');

/** The column list inside `grant update ( ... ) on public.builders`. */
function grantedBuilderColumns(): string[] {
  const granted: string[] = [];
  for (const file of files) {
    const text = sql(file);
    // Strip comments FIRST. A `)` inside one — "(0006, 0007, 0010)" — would
    // otherwise close the column list early and this would read as granting
    // nothing, which is the one wrong answer that makes every check below pass.
    const bare = text.replace(/--[^\n]*/g, '');
    const re = /grant\s+update\s*\(([\s\S]*?)\)\s*on\s+public\.builders/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(bare)) !== null) {
      for (const raw of m[1].split(',')) {
        const col = raw.trim();
        if (col) granted.push(col);
      }
    }
  }
  return granted;
}

// Writing any of these is a privilege escalation, not a preference.
const NEVER_GRANTABLE = [
  ['plan', 'a Builder could give themselves a paid tier'],
  ['subscription_status', 'a Builder could mark themselves active without paying'],
  ['stripe_customer_id', "repointing it attaches someone else's card"],
  ['stripe_connect_account_id', 'payouts would be redirectable'],
  ['slug', "taking a competitor's slug hijacks their public quote links"],
  ['id', 'row identity'],
] as const;

describe('builders: UPDATE is granted column by column', () => {
  it('revokes the blanket UPDATE from authenticated', () => {
    const revoked = files.some(f =>
      /revoke\s+update\s+on\s+public\.builders\s+from\s+authenticated/i.test(sql(f))
    );
    expect(revoked, 'no migration revokes UPDATE on builders from authenticated').toBe(true);
  });

  it('grants something back, or the settings screen can never be built', () => {
    expect(grantedBuilderColumns().length).toBeGreaterThan(0);
  });

  it.each(NEVER_GRANTABLE)('never grants %s — %s', column => {
    expect(grantedBuilderColumns()).not.toContain(column);
  });

  it('grants the branding and rate-card columns a Builder does own', () => {
    const granted = grantedBuilderColumns();
    for (const column of ['business_name', 'logo_url', 'standard_rate_cents', 'default_markup_pct']) {
      expect(granted, `${column} should be Builder-editable`).toContain(column);
    }
  });

  it('revokes UPDATE from anon as well', () => {
    // anon holds no session so RLS already refuses every row. This is the
    // guard against a future policy being more generous than it means to be.
    const revoked = files.some(f =>
      /revoke\s+update\s+on\s+public\.builders\s+from\s+anon/i.test(sql(f))
    );
    expect(revoked).toBe(true);
  });
});

describe('nothing writes a billing column with a session client', () => {
  // The grants make such a write fail at the database, which is the point —
  // but it would fail SILENTLY at a moment a Builder is trying to pay, and
  // checkout would then mint a second Stripe customer on the next attempt.
  it('the checkout route persists stripe_customer_id with the admin client', () => {
    const route = readFileSync('app/api/stripe/checkout/route.ts', 'utf8');
    expect(route).toMatch(/createAdminClient/);
    expect(route).not.toMatch(/from '@\/lib\/supabase\/server'/);
  });
});
