@AGENTS.md

## Current scope: Phase 0 — Supabase persistence

Goal: move estimate persistence from in-memory React state to Supabase as the
database of record. NO new features.

Identity model (decided):
- `builders` = the business. Owns slug, branding, plan, stripe_customer_id,
  stripe_connect_account_id.
- `profiles` = the login. 1:1 with auth.users, carries builder_id + role.
- All RLS keys on builder_id, via the `current_builder_id()` helper (a STABLE
  SECURITY DEFINER function) — NOT a JWT custom-claim hook. This is self-
  contained: it works the instant migrations apply, with no dashboard step, and
  `supabase db reset` exercises it on a fresh DB.

Migrations, in order (supabase/migrations/):
- 0001_identity.sql       builders, profiles, signup trigger, current_builder_id, RLS
- 0002_estimates.sql      estimates, line_items (integer cents), RLS
- 0003_subscriptions.sql  billing columns on builders (plan, subscription_status,
                          stripe_customer_id). stripe_connect_account_id already
                          added, nullable, in 0001.

Also:
- lib/subscription.ts: getBuilderPlan() (resolves profiles.builder_id ->
  builders.plan). getCurrentBuilder() for the routes.
- Stripe checkout + webhook + portal routes resolve against builders.
- Auth is magic-link only (app/login + app/auth/callback). Session refresh lives
  in proxy.ts (Next 16 renamed the middleware convention to `proxy`).
- Estimate read/write path goes through lib/estimates/store.ts. localStorage
  remains an offline draft cache only; Supabase is the source of truth.

Out of scope: client portal, clients/leads/quotes/jobs tables, invoicing,
scheduling, Stripe Connect onboarding.

Engineering rules:
- Integer cents for all money. RLS on every table, deny-by-default, written in
  the same migration as the table. Service role never in NEXT_PUBLIC_. Forward-
  only migrations.

Stop and ask before: applying any migration to production Supabase, deleting
data, or changing the tier/pricing model.

Done when: an estimate created on device A appears on device B after login;
migrations run clean on a fresh DB; RLS proven across two builders.

This Next.js has breaking changes vs. training data (see AGENTS.md). Notably:
`cookies()`/`headers()`/`params` are async, and `middleware` is now `proxy.ts`.
Read node_modules/next/dist/docs/ before writing framework code.
