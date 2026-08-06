-- 0005_portal.sql
-- Client Portal data model (product-spec §4), layered on the Phase 0 foundation.
-- Adds ONLY the tables 0001–0004 don't already provide; it does not redefine
-- builders / estimates / line_items.
--
-- Conventions inherited from Phase 0 (kept identical on purpose):
--   • public schema, integer cents for money, text + check for state machines.
--   • Every table carries builder_id (denormalized) so RLS is a single-column
--     check with no join.
--   • RLS keys on public.current_builder_id() — the STABLE SECURITY DEFINER helper
--     from 0001 — NOT auth.uid(): a login maps to its builder via profiles.
--   • updated_at maintained by public.set_updated_at() (also from 0001).
--
-- Deliberately NOT opened here (Phase 1 work; deny-by-default until then):
--   • Client magic-link write access (Stage 1 submit, Stage 5 accept).
--   • Public quote-page reads via the unguessable public_slug — do that with a
--     SECURITY DEFINER RPC, never a blanket select policy.
--   • material_items / content_packs / followups land in Phases 2–3.

-- ─────────────────────────────────────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────────────────────────────────────

create table public.clients (
  id         uuid primary key default gen_random_uuid(),
  builder_id uuid not null references public.builders(id) on delete cascade,
  name       text,
  email      text,
  phone      text,
  created_at timestamptz not null default now()
);
create index clients_builder_idx on public.clients (builder_id);

create table public.leads (
  id         uuid primary key default gen_random_uuid(),
  builder_id uuid not null references public.builders(id) on delete cascade,
  client_id  uuid references public.clients(id) on delete set null,
  category   text,
  note       text,
  status     text not null default 'new'
               check (status in ('new','analyzing','estimated','quoted','accepted','declined','needs_visit')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index leads_builder_idx on public.leads (builder_id);
create index leads_client_idx  on public.leads (client_id);

create table public.lead_photos (
  id            uuid primary key default gen_random_uuid(),
  builder_id    uuid not null references public.builders(id) on delete cascade,
  lead_id       uuid not null references public.leads(id) on delete cascade,
  url           text not null,
  kind          text check (kind in ('wide','close','context','after')),
  exif_stripped boolean not null default true,   -- EXIF location stripped on ingest (privacy)
  created_at    timestamptz not null default now()
);
create index lead_photos_lead_idx on public.lead_photos (lead_id);

create table public.ai_analyses (
  id              uuid primary key default gen_random_uuid(),
  builder_id      uuid not null references public.builders(id) on delete cascade,
  lead_id         uuid not null references public.leads(id) on delete cascade,
  summary         text,
  structured_json jsonb,
  confidence      numeric(4,3),   -- 0.000–1.000; below threshold → needs_visit path
  model_version   text,
  created_at      timestamptz not null default now()
);
create index ai_analyses_lead_idx on public.ai_analyses (lead_id);

-- quotes extends estimates: a customer-facing, versioned, acceptable document.
create table public.quotes (
  id                  uuid primary key default gen_random_uuid(),
  builder_id          uuid not null references public.builders(id) on delete cascade,
  estimate_id         uuid not null references public.estimates(id) on delete cascade,
  public_slug         text not null unique,          -- unguessable; drives sturdy.app/p/<builder>/j/<slug>
  status              text not null default 'draft'
                        check (status in ('draft','sent','viewed','accepted','expired','declined')),
  viewed_count        integer not null default 0,
  ballpark_low_cents  integer,
  ballpark_high_cents integer,
  expires_at          timestamptz,
  accepted_at         timestamptz,
  acceptance_ip       inet,
  acceptance_sig_name text,
  acceptance_hash     text,                          -- hash of the accepted quote version
  photo_consent       boolean not null default false, -- consent captured AT acceptance (spec Stage 5/8)
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index quotes_builder_idx on public.quotes (builder_id);

create table public.jobs (
  id           uuid primary key default gen_random_uuid(),
  builder_id   uuid not null references public.builders(id) on delete cascade,
  lead_id      uuid references public.leads(id) on delete set null,
  quote_id     uuid references public.quotes(id) on delete set null,
  address      text,
  scheduled_at timestamptz,
  status       text not null default 'scheduled'
                 check (status in ('scheduled','in_progress','complete','closed')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index jobs_builder_idx on public.jobs (builder_id);

-- job_outcomes: the Phase 4 knowledge-base asset. Capture starts now (spec §6),
-- even though nothing reads it until estimate grounding is built.
create table public.job_outcomes (
  id                     uuid primary key default gen_random_uuid(),
  builder_id             uuid not null references public.builders(id) on delete cascade,
  job_id                 uuid not null references public.jobs(id) on delete cascade,
  est_hours              numeric(6,2),
  actual_hours           numeric(6,2),
  est_materials_cents    integer,
  actual_materials_cents integer,
  surprise_note          text,
  internal_rating        smallint check (internal_rating between 1 and 5),
  created_at             timestamptz not null default now()
);
create index job_outcomes_job_idx on public.job_outcomes (job_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- updated_at triggers (reuse the Phase 0 function)
-- ─────────────────────────────────────────────────────────────────────────────
create trigger leads_set_updated_at  before update on public.leads  for each row execute function public.set_updated_at();
create trigger quotes_set_updated_at before update on public.quotes for each row execute function public.set_updated_at();
create trigger jobs_set_updated_at   before update on public.jobs   for each row execute function public.set_updated_at();

-- ─────────────────────────────────────────────────────────────────────────────
-- RLS: deny by default; a builder owns exactly their own portal rows.
-- Same shape as estimates_owner_all in 0002.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.clients      enable row level security;
alter table public.leads        enable row level security;
alter table public.lead_photos  enable row level security;
alter table public.ai_analyses  enable row level security;
alter table public.quotes       enable row level security;
alter table public.jobs         enable row level security;
alter table public.job_outcomes enable row level security;

create policy clients_owner_all on public.clients
  for all using (builder_id = public.current_builder_id()) with check (builder_id = public.current_builder_id());

create policy leads_owner_all on public.leads
  for all using (builder_id = public.current_builder_id()) with check (builder_id = public.current_builder_id());

create policy lead_photos_owner_all on public.lead_photos
  for all using (builder_id = public.current_builder_id()) with check (builder_id = public.current_builder_id());

create policy ai_analyses_owner_all on public.ai_analyses
  for all using (builder_id = public.current_builder_id()) with check (builder_id = public.current_builder_id());

create policy quotes_owner_all on public.quotes
  for all using (builder_id = public.current_builder_id()) with check (builder_id = public.current_builder_id());

create policy jobs_owner_all on public.jobs
  for all using (builder_id = public.current_builder_id()) with check (builder_id = public.current_builder_id());

create policy job_outcomes_owner_all on public.job_outcomes
  for all using (builder_id = public.current_builder_id()) with check (builder_id = public.current_builder_id());
