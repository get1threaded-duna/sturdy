-- ═══════════════════════════════════════════════════════════════════════════
-- 0001_foundation.sql — Sturdy Client Portal foundational data model
-- Maps to product-spec §4. Covers Phase 1 (Stages 1–5) plus job_outcomes, which
-- spec §6 says to start capturing from Phase 1 day one even before anything reads it.
--
-- Auth model (single-tenant pilot, multi-tenant-ready):
--   A Builder's Supabase auth user id IS builders.id. Every table carries builder_id,
--   so one uniform RLS policy — builder_id = auth.uid() — gates all Builder-app access.
--   The service-role key (server AI routes) bypasses RLS entirely; that is how Stage 2–3
--   analysis/estimate writes happen. Never use the service role from a client session.
--
-- Deliberately NOT opened here (Phase 1 work, so nothing is public by default):
--   • Client magic-link write access (Stage 1 submit, Stage 5 accept).
--   • Public quote-page reads via unguessable public_slug (do this with a SECURITY DEFINER
--     RPC, not a blanket select policy).
--   • material_items / content_packs / followups tables land in Phases 2–3.
-- ═══════════════════════════════════════════════════════════════════════════

create extension if not exists "pgcrypto";  -- gen_random_uuid()

-- ── Enums (state machines) ───────────────────────────────────────────────────
create type lead_status   as enum ('new','analyzing','estimated','quoted','accepted','declined','needs_visit');
create type job_status     as enum ('scheduled','in_progress','complete','closed');
create type photo_kind     as enum ('wide','close','context','after');
create type line_category  as enum ('labor','materials');

-- ── Shared updated_at trigger ────────────────────────────────────────────────
create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;

-- ── builders ─────────────────────────────────────────────────────────────────
-- id = the Builder's Supabase auth user id. Mirrors today's forge_ratecard.
-- Money stored as integer cents; markup/round as their natural units.
create table builders (
  id                     uuid primary key,
  business_name          text,
  phone                  text,
  email                  text,
  zip                    text,
  logo_url               text,
  signature_url          text,
  standard_rate_cents    integer,
  specialty_rate_cents   integer,
  service_call_min_cents integer,
  default_markup_pct     numeric(5,2) not null default 30,
  round_to_cents         integer      not null default 2500,
  output_format          text         not null default 'scope_grouped'
                           check (output_format in ('scope_grouped','itemized')),
  created_at             timestamptz  not null default now(),
  updated_at             timestamptz  not null default now()
);

-- ── clients ──────────────────────────────────────────────────────────────────
create table clients (
  id         uuid primary key default gen_random_uuid(),
  builder_id uuid not null references builders(id) on delete cascade,
  name       text,
  email      text,
  phone      text,
  created_at timestamptz not null default now()
);

-- ── leads ────────────────────────────────────────────────────────────────────
create table leads (
  id         uuid primary key default gen_random_uuid(),
  builder_id uuid not null references builders(id) on delete cascade,
  client_id  uuid references clients(id) on delete set null,
  category   text,
  note       text,
  status     lead_status not null default 'new',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── lead_photos ──────────────────────────────────────────────────────────────
create table lead_photos (
  id            uuid primary key default gen_random_uuid(),
  builder_id    uuid not null references builders(id) on delete cascade,
  lead_id       uuid not null references leads(id) on delete cascade,
  url           text not null,
  kind          photo_kind,
  exif_stripped boolean not null default true,
  created_at    timestamptz not null default now()
);

-- ── ai_analyses ──────────────────────────────────────────────────────────────
create table ai_analyses (
  id              uuid primary key default gen_random_uuid(),
  builder_id      uuid not null references builders(id) on delete cascade,
  lead_id         uuid not null references leads(id) on delete cascade,
  summary         text,
  structured_json jsonb,
  confidence      numeric(4,3),          -- 0.000–1.000; low → needs_visit path
  model_version   text,
  created_at      timestamptz not null default now()
);

-- ── estimates ────────────────────────────────────────────────────────────────
-- Base for quotes; mirrors today's EstimateResult { project_summary, line_items, notes }.
create table estimates (
  id              uuid primary key default gen_random_uuid(),
  builder_id      uuid not null references builders(id) on delete cascade,
  lead_id         uuid references leads(id) on delete set null,
  project_summary text,
  notes           text,
  markup_pct      numeric(5,2) not null default 30,
  created_at      timestamptz  not null default now(),
  updated_at      timestamptz  not null default now()
);

-- ── line_items ───────────────────────────────────────────────────────────────
create table line_items (
  id              uuid primary key default gen_random_uuid(),
  builder_id      uuid not null references builders(id) on delete cascade,
  estimate_id     uuid not null references estimates(id) on delete cascade,
  category        line_category not null default 'labor',
  description     text not null,
  quantity        numeric(10,2) not null default 1,
  unit            text not null default 'job',
  unit_cost_cents integer not null default 0,
  position        integer not null default 0,   -- display order
  created_at      timestamptz not null default now()
);

-- ── quotes (extends estimates) ───────────────────────────────────────────────
create table quotes (
  id                  uuid primary key default gen_random_uuid(),
  builder_id          uuid not null references builders(id) on delete cascade,
  estimate_id         uuid not null references estimates(id) on delete cascade,
  public_slug         text not null unique,          -- unguessable; drives sturdy.app/p/.../j/<slug>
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

-- ── jobs ─────────────────────────────────────────────────────────────────────
create table jobs (
  id           uuid primary key default gen_random_uuid(),
  builder_id   uuid not null references builders(id) on delete cascade,
  lead_id      uuid references leads(id) on delete set null,
  quote_id     uuid references quotes(id) on delete set null,
  address      text,
  scheduled_at timestamptz,
  status       job_status not null default 'scheduled',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ── job_outcomes (Phase 4 asset; capture starts in Phase 1) ──────────────────
create table job_outcomes (
  id                    uuid primary key default gen_random_uuid(),
  builder_id            uuid not null references builders(id) on delete cascade,
  job_id                uuid not null references jobs(id) on delete cascade,
  est_hours             numeric(6,2),
  actual_hours          numeric(6,2),
  est_materials_cents   integer,
  actual_materials_cents integer,
  surprise_note         text,
  internal_rating       smallint check (internal_rating between 1 and 5),
  created_at            timestamptz not null default now()
);

-- ── Indexes (FK lookups) ─────────────────────────────────────────────────────
create index on clients(builder_id);
create index on leads(builder_id);
create index on leads(client_id);
create index on lead_photos(lead_id);
create index on ai_analyses(lead_id);
create index on estimates(builder_id);
create index on line_items(estimate_id);
create index on quotes(builder_id);
create index on jobs(builder_id);
create index on job_outcomes(job_id);

-- ── updated_at triggers ──────────────────────────────────────────────────────
create trigger t_builders_updated  before update on builders  for each row execute function set_updated_at();
create trigger t_leads_updated     before update on leads     for each row execute function set_updated_at();
create trigger t_estimates_updated before update on estimates for each row execute function set_updated_at();
create trigger t_quotes_updated    before update on quotes    for each row execute function set_updated_at();
create trigger t_jobs_updated      before update on jobs      for each row execute function set_updated_at();

-- ── Row-level security ───────────────────────────────────────────────────────
-- Enable on EVERY table (never leave a table open). Uniform Builder-owner policy:
-- the Builder's login user id equals builders.id, so builder_id = auth.uid() everywhere.
alter table builders     enable row level security;
alter table clients      enable row level security;
alter table leads        enable row level security;
alter table lead_photos  enable row level security;
alter table ai_analyses  enable row level security;
alter table estimates    enable row level security;
alter table line_items   enable row level security;
alter table quotes       enable row level security;
alter table jobs         enable row level security;
alter table job_outcomes enable row level security;

create policy builder_self on builders
  for all using (id = auth.uid()) with check (id = auth.uid());

create policy builder_all on clients      for all using (builder_id = auth.uid()) with check (builder_id = auth.uid());
create policy builder_all on leads        for all using (builder_id = auth.uid()) with check (builder_id = auth.uid());
create policy builder_all on lead_photos  for all using (builder_id = auth.uid()) with check (builder_id = auth.uid());
create policy builder_all on ai_analyses  for all using (builder_id = auth.uid()) with check (builder_id = auth.uid());
create policy builder_all on estimates    for all using (builder_id = auth.uid()) with check (builder_id = auth.uid());
create policy builder_all on line_items   for all using (builder_id = auth.uid()) with check (builder_id = auth.uid());
create policy builder_all on quotes       for all using (builder_id = auth.uid()) with check (builder_id = auth.uid());
create policy builder_all on jobs         for all using (builder_id = auth.uid()) with check (builder_id = auth.uid());
create policy builder_all on job_outcomes for all using (builder_id = auth.uid()) with check (builder_id = auth.uid());

-- ── Seed (run after the No Worries Builder auth user exists) ──────────────────
-- insert into builders (id, business_name, zip, standard_rate_cents, default_markup_pct)
-- values ('<no-worries-auth-uid>', 'No Worries Home Improvements', '22309', 6500, 30);
