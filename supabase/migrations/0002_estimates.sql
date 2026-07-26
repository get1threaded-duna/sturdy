-- 0002_estimates.sql
-- Estimates become the database of record (previously in-memory useState only).
--
-- NOTE: product-spec §4 lists `estimates` and `line_items` as "assumed existing".
-- They did not exist — this migration creates them. Regenerate the spec to fix
-- that assumption.
--
-- Money is stored as INTEGER CENTS. The app's LineItem.unit_cost is a float
-- dollar amount; the persistence layer converts (round(dollars*100) in,
-- cents/100 out).

create table public.estimates (
  id              uuid primary key default gen_random_uuid(),
  builder_id      uuid not null references public.builders(id) on delete cascade,
  project_summary text not null default '',
  notes           text not null default '',
  -- Snapshot of the rate-card markup at save time, so a later rate change does
  -- not silently re-price a historical estimate.
  markup_pct      numeric(5,2) not null default 0,
  status          text not null default 'draft' check (status in ('draft','final')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index estimates_builder_created_idx
  on public.estimates (builder_id, created_at desc);

create table public.line_items (
  id              uuid primary key default gen_random_uuid(),
  estimate_id     uuid not null references public.estimates(id) on delete cascade,
  -- Denormalized so RLS is a single-column check with no join.
  builder_id      uuid not null references public.builders(id) on delete cascade,
  category        text not null check (category in ('materials','labor')),
  description     text not null default '',
  quantity        numeric(12,3) not null default 0,
  unit            text not null default '',
  unit_cost_cents integer not null default 0,
  position        integer not null default 0,
  created_at      timestamptz not null default now()
);

create index line_items_estimate_position_idx
  on public.line_items (estimate_id, position);

create trigger estimates_set_updated_at
  before update on public.estimates
  for each row execute function public.set_updated_at();

-- ─────────────────────────────────────────────────────────────────────────────
-- RLS: a builder owns exactly their own estimates + line items.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.estimates enable row level security;
alter table public.line_items enable row level security;

create policy estimates_owner_all on public.estimates
  for all
  using (builder_id = public.current_builder_id())
  with check (builder_id = public.current_builder_id());

create policy line_items_owner_all on public.line_items
  for all
  using (builder_id = public.current_builder_id())
  with check (builder_id = public.current_builder_id());
