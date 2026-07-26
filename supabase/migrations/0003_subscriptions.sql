-- 0003_subscriptions.sql
-- Billing lives on the BUSINESS, not the login. This is the rekeyed version of
-- the prior (never-merged) profiles-based subscriptions migration: plan and
-- Stripe customer identity hang off builders so that a second seat on one
-- business never means a second subscription.
--
-- stripe_connect_account_id already exists on builders (added in 0001).

alter table public.builders
  add column plan text not null default 'free'
    check (plan in ('free','pro','business')),
  add column subscription_status text not null default 'inactive'
    check (subscription_status in ('inactive','trialing','active','past_due','canceled')),
  add column stripe_customer_id text unique;

-- Webhook path resolves stripe_customer_id -> builder on every event.
create index builders_stripe_customer_idx
  on public.builders (stripe_customer_id);
