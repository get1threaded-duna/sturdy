-- 0006_builder_rates.sql
-- Stage 3 prerequisite: the Builder's price book has to live server-side.
--
-- Until now the rate card existed only in the browser (localStorage key
-- `sturdy_ratecard`), which is device-local and invisible to any server route.
-- Stage 3 drafts estimates on the server from a lead's analysis, so it needs the
-- Builder's real rates — otherwise every draft falls back to regional defaults
-- and the quote doesn't look like the Builder wrote it (spec §3, Stage 3).
--
-- Money is integer cents, matching 0002. Percentages stay numeric.
-- Every column is nullable: a Builder who hasn't set rates yet still gets a
-- draft, grounded in regional defaults instead (the spec's fallback path).

alter table public.builders
  add column standard_rate_cents    integer,   -- normal labor, $/hr in cents
  add column specialty_rate_cents   integer,   -- licensed/skilled labor, $/hr in cents
  add column service_call_min_cents integer,   -- floor for showing up
  add column default_markup_pct     numeric(5,2),
  add column round_to_cents         integer,   -- round line totals to this increment
  add column zip                    text,      -- regional pricing signal
  add column output_format          text
    check (output_format is null or output_format in ('scope_grouped','itemized'));

-- Link a draft estimate back to the lead it came from. Nullable: estimates
-- created in the legacy Builder app have no lead.
alter table public.estimates
  add column lead_id uuid references public.leads(id) on delete set null;

create index estimates_lead_idx on public.estimates (lead_id);

-- RLS is unchanged: both tables already deny by default and scope every row to
-- builder_id via current_builder_id(). New columns inherit those policies.
