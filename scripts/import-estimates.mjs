#!/usr/bin/env node
/**
 * One-time importer for historical estimates (scripts/seed-estimates.json) into
 * Supabase. Uses the SERVICE ROLE key (bypasses RLS) — this is an owner-run
 * admin seed, not app code.
 *
 * Usage (Node 20.9+):
 *   node --env-file=.env.local scripts/import-estimates.mjs --builder <slug> [--dry-run]
 *   node --env-file=.env.local scripts/import-estimates.mjs --email you@business.com
 *
 * Env required: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *
 * Safe to re-run: an estimate is skipped when the target builder already has one
 * with the same customer_name + project_summary. Start with --dry-run.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── args ─────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
function flag(name) {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && (args[i + 1] === undefined || args[i + 1].startsWith('--'))
    ? true
    : i !== -1
      ? args[i + 1]
      : undefined;
}
const dryRun = args.includes('--dry-run');
const builderSlug = flag('builder') ?? process.env.SEED_BUILDER_SLUG;
const builderEmail = flag('email') ?? process.env.SEED_BUILDER_EMAIL;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function die(msg) {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
}

if (!url || !serviceKey) {
  die('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Run with: node --env-file=.env.local scripts/import-estimates.mjs --builder <slug>');
}
if (!builderSlug && !builderEmail) {
  die('Specify the target builder: --builder <slug> or --email <email>.');
}

const toCents = (dollars) => Math.round((Number(dollars) || 0) * 100);

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// ── resolve builder ──────────────────────────────────────────────────────────
async function resolveBuilderId() {
  if (builderSlug) {
    const { data, error } = await supabase
      .from('builders')
      .select('id, slug, business_name')
      .eq('slug', builderSlug)
      .maybeSingle();
    if (error) die(`Lookup failed: ${error.message}`);
    if (!data) die(`No builder with slug "${builderSlug}".`);
    return data;
  }
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('builder_id')
    .eq('email', builderEmail)
    .maybeSingle();
  if (error) die(`Lookup failed: ${error.message}`);
  if (!profile) die(`No profile with email "${builderEmail}".`);
  const { data: builder } = await supabase
    .from('builders')
    .select('id, slug, business_name')
    .eq('id', profile.builder_id)
    .single();
  return builder;
}

async function alreadyImported(builderId, est) {
  const { data } = await supabase
    .from('estimates')
    .select('id')
    .eq('builder_id', builderId)
    .eq('customer_name', est.customer_name)
    .eq('project_summary', est.project_summary)
    .limit(1);
  return (data?.length ?? 0) > 0;
}

async function importOne(builderId, est) {
  if (await alreadyImported(builderId, est)) {
    console.log(`  ↩ skip (already imported): ${est.customer_name} — ${est.source_file}`);
    return { skipped: true };
  }

  const lineItems = est.line_items.map((li, i) => {
    const qty = Number(li.quantity) || 1;
    return {
      category: li.category,
      description: li.description,
      quantity: qty,
      unit: li.unit,
      // amount_usd is the final line total; unit cost is amount / quantity.
      unit_cost_cents: toCents(li.amount_usd / qty),
      position: i,
    };
  });

  if (dryRun) {
    const total = lineItems.reduce((s, li) => s + li.unit_cost_cents * li.quantity, 0);
    console.log(`  + would import: ${est.customer_name} · ${est.issued_at} · $${(total / 100).toFixed(2)} · ${lineItems.length} line(s)`);
    return { dryRun: true };
  }

  const { data: row, error } = await supabase
    .from('estimates')
    .insert({
      builder_id: builderId,
      project_summary: est.project_summary ?? '',
      notes: est.notes ?? '',
      markup_pct: est.markup_pct ?? 0,
      status: est.status ?? 'final',
      customer_name: est.customer_name ?? null,
      issued_at: est.issued_at ?? null,
    })
    .select('id')
    .single();
  if (error) die(`Insert failed (${est.source_file}): ${error.message}`);

  const items = lineItems.map((li) => ({ ...li, estimate_id: row.id, builder_id: builderId }));
  const { error: liError } = await supabase.from('line_items').insert(items);
  if (liError) {
    await supabase.from('estimates').delete().eq('id', row.id);
    die(`Line-item insert failed (${est.source_file}), rolled back header: ${liError.message}`);
  }
  console.log(`  ✓ imported: ${est.customer_name} — ${est.source_file}`);
  return { imported: true };
}

async function main() {
  const seed = JSON.parse(readFileSync(join(__dirname, 'seed-estimates.json'), 'utf8'));
  const builder = await resolveBuilderId();

  console.log(`\nTarget builder: ${builder.business_name} (${builder.slug})`);
  console.log(dryRun ? 'Mode: DRY RUN (no writes)\n' : 'Mode: WRITE\n');

  const tally = { imported: 0, skipped: 0, dryRun: 0 };
  for (const est of seed.estimates) {
    const r = await importOne(builder.id, est);
    if (r.imported) tally.imported++;
    if (r.skipped) tally.skipped++;
    if (r.dryRun) tally.dryRun++;
  }

  console.log(
    `\nDone. imported=${tally.imported} skipped=${tally.skipped}` +
      (dryRun ? ` would-import=${tally.dryRun}` : '') +
      '\n'
  );
}

main().catch((e) => die(e.message));
