-- Column-level protection for billing state on `builders`.
--
-- RLS IS ROW-LEVEL, NOT COLUMN-LEVEL. That distinction is the whole bug.
--
-- `builders_update_own` (0001) lets a login update its own builder row, and it
-- is correct about WHICH row. But 0003 then added `plan` and
-- `subscription_status` to that same row, and under Supabase's default grants
-- the `authenticated` role may UPDATE every column of any row RLS lets through.
--
-- So a signed-in Builder can do this with their own session token and the
-- public anon key — no exploit, just the documented API:
--
--   PATCH /rest/v1/builders?id=eq.<their own id>
--   { "plan": "business", "subscription_status": "active" }
--
-- and self-upgrade to a paid plan, bypassing Stripe entirely. Nothing in the
-- app re-checks the plan against Stripe; lib/subscription.ts reads it straight
-- off this row.
--
-- FIX: revoke the blanket UPDATE and re-grant it column by column, on the
-- columns a Builder legitimately owns — their branding and their rate card.
-- Billing and identity columns become writable only by the service role, which
-- is the Stripe webhook's client and is never exposed to a browser.
--
-- RLS is unchanged. `builders_update_own` still decides WHICH row; these grants
-- decide WHICH columns within it. Both are needed: a grant without RLS would
-- let one Builder edit another's branding.
--
-- Deliberately NOT grantable, and why each one matters:
--
--   plan, subscription_status   the bug above — paid tier for free
--   stripe_customer_id          repointing it attaches someone else's card
--   stripe_connect_account_id   payouts. Reachable once Connect ships (Phase 1)
--   slug                        the public quote URL; taking a competitor's
--                               slug would hijack their quote links
--   id, created_at, updated_at  identity and audit
--
-- `stripe_customer_id` had one legitimate writer — the checkout route, using
-- the session client. That is changed in the same commit to use the admin
-- client, because a Builder being able to write their own customer id is the
-- same class of problem as writing their own plan.
--
-- Re-runnable: revoke and grant are both idempotent in Postgres.

revoke update on public.builders from authenticated;

grant update (
  -- Branding: the Builder's own presentation, shown on their quote pages.
  business_name,
  logo_url,
  brand_tokens,

  -- Rate card (0006, 0007, 0010). Their pricing policy, theirs to set.
  -- Currently written only from localStorage in the legacy `/` screen; these
  -- grants are what will let a real settings UI write them without the
  -- service role.
  standard_rate_cents,
  specialty_rate_cents,
  service_call_min_cents,
  small_job_min_cents,
  small_job_max_hours,
  default_markup_pct,
  round_to_cents,
  materials_markup_bands,
  zip,
  output_format
) on public.builders to authenticated;

-- `anon` must never update anything here. It holds no session, so RLS already
-- refuses every row — this is belt and braces against a future policy that is
-- more generous than it means to be.
revoke update on public.builders from anon;

comment on table public.builders is
  'The business. UPDATE is granted column-by-column to `authenticated` (0014): branding and rate card only. Billing columns (plan, subscription_status, stripe_customer_id, stripe_connect_account_id) and identity (slug) are service-role only — RLS is row-level and cannot protect them.';
