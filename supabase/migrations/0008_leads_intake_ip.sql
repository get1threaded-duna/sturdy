-- 0008_leads_intake_ip.sql
-- Abuse control for the PUBLIC, anonymous intake endpoint (app/api/intake).
--
-- The per-contact hourly cap (0005-era logic in the route) only fires for a
-- RETURNING client; a fresh email each request skips it, leaving lead creation
-- — and the per-lead Claude analysis it triggers — unbounded. Recording the
-- caller IP lets the route rate-limit per IP (and enforce a per-builder ceiling)
-- before that branch.
--
-- Nullable + no default: unknown-IP requests still insert (and are caught by the
-- per-builder ceiling instead). Mirrors quotes.acceptance_ip (0005).

alter table public.leads
  add column intake_ip inet;

-- Supports the route's "leads for this builder+IP in the last hour" count.
create index leads_builder_ip_created_idx
  on public.leads (builder_id, intake_ip, created_at desc);

-- RLS unchanged: leads_owner_all already scopes every row to builder_id via
-- current_builder_id(); the new column inherits it. Writes to intake_ip come
-- from the service-role intake route, which bypasses RLS.
