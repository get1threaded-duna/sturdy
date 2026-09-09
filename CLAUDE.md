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
- 0004_estimate_customer.sql  customer_name, issued_at on estimates (nullable).
- 0005_portal.sql         Client Portal tables (clients, leads, lead_photos,
                          ai_analyses, quotes, jobs, job_outcomes). Same RLS via
                          current_builder_id(); quotes extend estimates. See the
                          sturdy-client-portal skill (spec §4) before touching these.

Also:
- lib/subscription.ts: getBuilderPlan() (resolves profiles.builder_id ->
  builders.plan). getCurrentBuilder() for the routes.
- Stripe checkout + webhook + portal routes resolve against builders.
- Auth is magic-link only (app/login + app/auth/callback). Session refresh lives
  in proxy.ts (Next 16 renamed the middleware convention to `proxy`).
- Estimate read/write path goes through lib/estimates/store.ts. localStorage
  remains an offline draft cache only; Supabase is the source of truth.

- 0010_followups.sql      Stage 9 follow-up ladder: `followups` table, the
                          scheduling trigger on `jobs`, `claim_due_followups()`,
                          and `builders.followup_settings` / `builders.review_url`.
                          Scheduling is a DB trigger; sending is
                          app/api/followups/dispatch (Vercel cron, see vercel.json).
                          Rungs beyond the spec's three are documented in the
                          migration header. NOT YET APPLIED to any Supabase project.
                          BOTH channels ship: SMS (Twilio) and email (Resend).
                          Routing order is (1) clients.preferred_channel, the
                          homeowner's own pick at intake, (2) SMS, (3) email,
                          (4) whatever contact exists so the attempt is recorded.
                          Every step is capability-aware — a channel is only
                          preferred when its provider is configured, so nothing
                          requires SMS and no preference can route into silence.
                          SMS as the default tiebreak REVERSES the
                          sturdy-client-portal skill's build-conventions 'email
                          first for follow-ups'; decided 2026-09-09, regenerate
                          that skill reference so it matches.

Portal data model landed (0005_portal.sql) — the clients/leads/quotes/jobs tables
now exist. Still out of scope for Phase 0: the portal UI/flows themselves, invoicing,
scheduling, Stripe Connect onboarding. Portal feature work is Phase 1 (spec §6).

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
