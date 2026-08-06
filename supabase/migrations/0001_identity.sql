-- 0001_identity.sql
-- Foundation of Phase 0: the two-entity identity model.
--   builders  = THE BUSINESS. Owns slug, branding, and (later) billing + Connect.
--   profiles  = THE LOGIN. 1:1 with auth.users, carries builder_id + role.
-- Every downstream table keys RLS on builder_id.

create extension if not exists pgcrypto; -- gen_random_uuid()

-- ─────────────────────────────────────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────────────────────────────────────

create table public.builders (
  id                         uuid primary key default gen_random_uuid(),
  slug                       text not null unique,
  business_name              text not null,
  logo_url                   text,
  brand_tokens               jsonb not null default '{}'::jsonb,
  -- Nullable now, populated in Phase 1 / Slice A. Added here so onboarding the
  -- Connect account later is a data change, not a schema migration.
  stripe_connect_account_id  text,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now()
);

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  builder_id  uuid not null references public.builders(id) on delete cascade,
  role        text not null default 'owner' check (role in ('owner','admin','member')),
  email       text,
  created_at  timestamptz not null default now()
);

create index profiles_builder_id_idx on public.profiles (builder_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- updated_at maintenance
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger builders_set_updated_at
  before update on public.builders
  for each row execute function public.set_updated_at();

-- ─────────────────────────────────────────────────────────────────────────────
-- Signup: one auth user -> one builder + one linked profile.
-- SECURITY DEFINER so it writes past the deny-by-default RLS below.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  new_builder_id uuid;
  base_slug      text;
  final_slug     text;
  n              int := 0;
begin
  -- Derive a URL-safe slug from the email local-part; fall back to 'builder'.
  base_slug := regexp_replace(lower(split_part(new.email, '@', 1)), '[^a-z0-9]+', '-', 'g');
  base_slug := coalesce(nullif(base_slug, ''), 'builder');

  -- Ensure uniqueness (builder, builder-1, builder-2, ...).
  final_slug := base_slug;
  while exists (select 1 from public.builders where slug = final_slug) loop
    n := n + 1;
    final_slug := base_slug || '-' || n;
  end loop;

  insert into public.builders (slug, business_name)
  values (final_slug, coalesce(new.raw_user_meta_data->>'business_name', base_slug))
  returning id into new_builder_id;

  insert into public.profiles (id, builder_id, email)
  values (new.id, new_builder_id, new.email);

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ─────────────────────────────────────────────────────────────────────────────
-- RLS helper: the current user's builder_id.
-- SECURITY DEFINER bypasses RLS on profiles (no recursion), STABLE so the
-- planner evaluates it once per statement (initplan) — fast, and it works the
-- instant migrations apply, with no dashboard/JWT-hook configuration required.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.current_builder_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select builder_id from public.profiles where id = (select auth.uid());
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- RLS: deny by default, then open the minimum.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.builders enable row level security;
alter table public.profiles enable row level security;

-- A login reads/updates only its own business row.
create policy builders_select_own on public.builders
  for select using (id = public.current_builder_id());

create policy builders_update_own on public.builders
  for update using (id = public.current_builder_id())
  with check (id = public.current_builder_id());
-- No client-side insert/delete of builders: only the signup trigger (definer)
-- and the service role create/remove businesses.

-- A login reads only its own profile row.
create policy profiles_select_own on public.profiles
  for select using (id = (select auth.uid()));
