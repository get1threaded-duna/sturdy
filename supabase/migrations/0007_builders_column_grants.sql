-- 0007_builders_column_grants.sql
-- Column-level protection for billing state on `builders`.
--
-- RLS is ROW-level, not COLUMN-level. builders_update_own (0001) lets a login
-- update its own builder row, and 0003 later added `plan` /
-- `subscription_status` (plus `stripe_customer_id`, `stripe_connect_account_id`)
-- to that same row. Under Supabase's default grants the `authenticated` role
-- can UPDATE every column, so a signed-in builder could self-upgrade their plan
-- and mark themselves active — bypassing Stripe entirely.
--
-- Fix: revoke the blanket UPDATE and re-grant it only on the columns the app
-- legitimately lets a builder edit (branding + rate card). Billing / identity
-- columns become writable only by the service role — the Stripe webhook and the
-- checkout route (which now uses the admin client to persist stripe_customer_id).
--
-- RLS is unchanged: builders_update_own still gates WHICH row; these grants gate
-- WHICH columns within it.

revoke update on public.builders from authenticated;

grant update (
  business_name,
  logo_url,
  brand_tokens,
  standard_rate_cents,
  specialty_rate_cents,
  service_call_min_cents,
  default_markup_pct,
  round_to_cents,
  zip,
  output_format
) on public.builders to authenticated;
