-- 0009_stripe_events.sql
-- Webhook idempotency ledger. Stripe delivers at-least-once and retries on any
-- non-2xx, so the same event.id can arrive multiple times. The webhook records
-- each processed event here and skips ids it has already handled.
--
-- (Ordering — a stale subscription.updated arriving after subscription.deleted —
-- is handled in code by re-fetching the live subscription from Stripe, whose
-- current status is authoritative regardless of delivery order.)

create table public.stripe_events (
  id          text primary key,          -- Stripe event id (evt_...)
  type        text not null,
  received_at timestamptz not null default now()
);

-- Only the service role (the webhook) touches this table. Enable RLS with no
-- policies so anon / authenticated are denied by default; service role bypasses.
alter table public.stripe_events enable row level security;
