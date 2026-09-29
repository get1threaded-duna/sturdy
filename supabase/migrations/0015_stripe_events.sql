-- Make the Stripe webhook order-safe and replay-safe.
--
-- Two problems, and the second is the dangerous one.
--
-- REPLAY. Stripe retries any delivery that does not return 2xx, and can send
-- the same event more than once regardless. Today every delivery re-runs the
-- plan update. That happens to be survivable, because applySubscription writes
-- absolute state rather than a delta — applying it twice lands on the same
-- row. What is missing is not correctness so much as a record: there is no way
-- to answer "did we ever process evt_123" when a customer disputes their plan.
--
-- ORDER. This one is a live billing bug. Stripe does NOT guarantee ordering,
-- and `customer.subscription.*` handlers read `event.data.object` — a snapshot
-- taken when the event was EMITTED, not current state. So:
--
--   1. customer.subscription.updated  (active)    emitted 10:00
--   2. customer.subscription.deleted  (canceled)  emitted 10:01
--
-- delivered 2 then 1 — routine, and more likely after a retry — leaves the
-- business on `active` with a cancelled subscription. Paid tier, forever, for
-- free. The reverse order cuts off a paying customer.
--
-- `builders.billing_event_at` records the emit time of the newest event
-- applied. An event older than that is acknowledged and dropped rather than
-- written, so a late delivery can never overwrite a newer truth.
--
-- Emit time, NOT receipt time: receipt order is exactly what is unreliable.

create table if not exists public.stripe_events (
  -- Stripe's own event id (evt_...). Primary key IS the idempotency guard:
  -- a duplicate delivery collides here instead of reaching the handler.
  id           text primary key,
  type         text not null,
  received_at  timestamptz not null default now(),
  -- Null means claimed but not finished — a delivery that failed partway, or
  -- is still running. A retry of such an event is allowed through, which is
  -- the point: a crash mid-write must not permanently mark the event done.
  processed_at timestamptz
);

create index if not exists stripe_events_received_idx
  on public.stripe_events (received_at desc);

-- RLS on every table, deny by default, in the same migration as the table.
--
-- Deliberately NO policies. Enabled RLS with zero policies denies every row to
-- every client role, which is exactly right: this table is written only by the
-- webhook, which holds the service role and bypasses RLS entirely. A Builder
-- has no business reading Stripe's event log, and `anon` certainly does not.
alter table public.stripe_events enable row level security;

-- The emit timestamp of the newest billing event applied to this row. Nullable:
-- existing builders have no recorded event, and treating "unknown" as "older
-- than everything" is the safe reading — the first event after this migration
-- applies normally.
alter table public.builders
  add column if not exists billing_event_at timestamptz;

comment on column public.builders.billing_event_at is
  'Stripe emit time (event.created) of the newest billing event applied. Guards against out-of-order webhook delivery overwriting newer state with older.';
comment on table public.stripe_events is
  'Ledger of processed Stripe webhook events. Service-role only — RLS is enabled with no policies, which denies all client access.';
