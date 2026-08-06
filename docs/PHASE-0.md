# Phase 0 — Supabase persistence

Moves estimates from in-memory-only React state to Supabase as the database of
record. No new features. This doc is the setup + verification runbook; the
architectural rationale lives in `CLAUDE.md` and the `sturdy-client-portal`
skill's spec.

## What shipped

- **Migrations** (`supabase/migrations/`): `0001_identity`, `0002_estimates`,
  `0003_subscriptions`. Two-entity model — `builders` (the business) +
  `profiles` (the login); RLS on `builder_id` everywhere via the
  `current_builder_id()` helper.
- **Auth**: magic-link login (`app/login`, `app/auth/callback`); session refresh
  in `proxy.ts` (Next 16's rename of `middleware`).
- **Estimate persistence**: `lib/estimates/store.ts` (dollars ↔ integer cents),
  wired into `app/page.tsx` (write on generate, read latest on load).
- **Billing** (keyed to `builders`): `lib/{plans,subscription,stripe}.ts` and
  `app/api/stripe/{checkout,webhook,portal}`.

## Setup

1. Create a Supabase project. Copy `.env.example` → `.env.local` and fill in the
   Supabase URL + keys and the Stripe keys / Price IDs.
2. Apply migrations:
   - Local: `supabase start` then `supabase db reset` (runs all three on a fresh DB).
   - Hosted: `supabase link --project-ref <ref>` then `supabase db push`.
3. Stripe: create Pro ($19.99) and Business ($29.99) recurring Prices; set
   `STRIPE_PRICE_PRO` / `STRIPE_PRICE_BUSINESS`. Point a webhook at
   `/api/stripe/webhook` for `checkout.session.completed` and
   `customer.subscription.*`; put its signing secret in `STRIPE_WEBHOOK_SECRET`.

## Manual gates (do these — they are NOT in the migrations)

- [ ] **PITR / backups enabled** on the Supabase project *before* any production
      data. Non-negotiable.
- [ ] Auth → URL config: add `<site>/auth/callback` to redirect URLs.

## Verification (§6 of the kickoff)

- [ ] `supabase db reset` runs all three migrations clean on an empty DB.
- [ ] A new signup creates **both** a `builders` row and a linked `profiles`
      row (the `handle_new_user` trigger).
- [ ] **RLS proven:** sign in as builder A, confirm you cannot read builder B's
      estimates.
- [ ] `SUPABASE_SERVICE_ROLE_KEY` is in **zero** client bundles:
      `grep -r "service_role" .next/` and `grep -rn "SUPABASE_SERVICE_ROLE_KEY" .next/`
      return nothing.
- [ ] Estimate created on phone appears on laptop after login.
- [ ] Stripe test checkout flips `builders.plan`; portal cancel flips it back.

## Importing historical estimates

Five closed-job estimates (transcribed from the customer PDFs) live in
`scripts/seed-estimates.json`; `scripts/import-estimates.mjs` loads them into a
target builder using the service-role key.

```bash
# Preview first — no writes:
node --env-file=.env.local scripts/import-estimates.mjs --builder <slug> --dry-run
# Then import for real:
node --env-file=.env.local scripts/import-estimates.mjs --builder <slug>
# (or target by owner email: --email you@business.com)
```

Re-runnable: an estimate is skipped if the builder already has one with the same
customer_name + project_summary. Migration `0004_estimate_customer.sql` adds the
nullable `customer_name` + `issued_at` columns these rows use.

**Fidelity caveats** (the source is customer-facing PDFs, not structured data):
- `markup_pct = 0` — the printed amounts are already final prices; re-applying a
  markup would double-charge.
- `category = 'labor'` for every line — none of the docs itemized materials.
- `quantity = 1`, `unit = 'job'` where the document didn't state otherwise.
- `status = 'final'` (closed jobs). The one issued as an invoice
  (Amanda Cameron) is imported as a final estimate; Phase 0 has no invoice table.

Edit `seed-estimates.json` before importing if any of these need correcting.

## Not done here

- Anything Phase 1+: client portal, clients/leads/quotes/jobs, invoicing,
  scheduling, Stripe Connect onboarding.
