-- 0010_followups.sql
-- Stage 9 — the follow-up ladder (spec §3 Stage 9, §4 `followups`).
--
-- WHY THIS IS DECLARATIVE: the rungs are scheduled by a trigger on `jobs`, not by
-- whichever route happens to move a job. Phase 2 (scheduling UI) and Phase 3
-- (completion flow) can land in any order and the ladder starts working the
-- moment a job's status/scheduled_at actually moves — no route has to remember
-- to call a scheduler.
--
-- SPEC ADDITION (noted per the skill's output habits): spec §4 gives
-- kind = (review|checkin|maintenance) — the post-completion rungs only. Two
-- pre-job rungs are added here because Stage 6 already promises a T-24h reminder
-- and because the T-24h message is where the Builder asks "anything else while
-- I'm there" (the bundle ask, the highest-yield line in the whole ladder):
--   confirm_24h  T-24h before scheduled_at   (Stage 6 reminder + bundle ask)
--   enroute      manual, never auto-scheduled (Builder taps "On my way")
-- Plus `thanks` (same-day close-out), which the spec folds into the T+1 message
-- but which reads wrong bundled with a review ask.
--
-- The T+1 REVIEW GATE is spec §9's guardrail and is NOT optional: `review` is
-- scheduled pending, but the dispatcher must not send a public review ask when
-- job_outcomes.internal_rating is low — it routes to the private make-it-right
-- flow instead. Enforced in lib/followups/ladder.ts (gateReview) and covered by
-- tests; the column below records which way it went.

-- ─────────────────────────────────────────────────────────────────────────────
-- Builder-level rung settings (spec §3: "Builder can edit/disable any rung")
-- ─────────────────────────────────────────────────────────────────────────────
-- jsonb rather than a settings table: the shape is a small map of
-- kind -> { enabled, offset_minutes } and nothing joins against it.
alter table public.builders
  add column followup_settings jsonb not null default '{}'::jsonb;

-- Where the `review` rung points. Spec §3 Stage 9: "the only review that matters
-- for local trades" is the Builder's Google Business Profile. Its own column
-- rather than a brand_tokens key — the dispatcher must not send a review ask
-- with a missing link, so this needs to be checkable, not buried in jsonb.
alter table public.builders
  add column review_url text;

-- ─────────────────────────────────────────────────────────────────────────────
-- How this client wants to be reached
-- ─────────────────────────────────────────────────────────────────────────────
-- The intake form already tells the homeowner "Email or phone - whichever you
-- check most", so this records the answer instead of guessing at it. Nullable:
-- a client who gave only one contact detail has already answered by omission,
-- and every client created before this migration keeps the default routing.
alter table public.clients
  add column preferred_channel text check (preferred_channel in ('sms','email'));

-- ─────────────────────────────────────────────────────────────────────────────
-- followups
-- ─────────────────────────────────────────────────────────────────────────────
create table public.followups (
  id         uuid primary key default gen_random_uuid(),
  builder_id uuid not null references public.builders(id) on delete cascade,
  job_id     uuid not null references public.jobs(id) on delete cascade,
  kind       text not null
               check (kind in ('confirm_24h','enroute','thanks','review','checkin','maintenance')),
  fire_at    timestamptz not null,
  -- 'sending' is a claim marker, not a resting state: the dispatcher takes a row
  -- atomically (see claim_due_followups) so two overlapping cron invocations can
  -- never both send the same message.
  status     text not null default 'pending'
               check (status in ('pending','sending','sent','skipped','cancelled','failed')),
  -- Resolved at send time, not schedule time: the spec is email-first and SMS is
  -- a Business-tier enhancement, so the channel depends on plan + contact info
  -- the client may not have given yet when the rung was scheduled.
  channel    text check (channel in ('email','sms')),
  attempts   integer not null default 0,
  last_error text,
  skip_reason text,          -- e.g. 'review_gated_low_rating', 'no_contact', 'plan'
  sent_at    timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One rung of each kind per job. This is the idempotency guarantee the whole
-- design leans on: the trigger re-runs on every jobs UPDATE and the dispatcher
-- may retry, and neither can produce a duplicate message to a homeowner.
create unique index followups_job_kind_idx on public.followups (job_id, kind);

-- The dispatcher's only query: pending rungs whose time has come.
create index followups_due_idx on public.followups (fire_at) where status = 'pending';
create index followups_builder_idx on public.followups (builder_id);

create trigger followups_set_updated_at
  before update on public.followups
  for each row execute function public.set_updated_at();

-- ─────────────────────────────────────────────────────────────────────────────
-- Scheduling trigger
-- ─────────────────────────────────────────────────────────────────────────────
-- SECURITY DEFINER: fires under the Builder's session but writes rows the
-- Builder's own policy would also allow, so this is convenience, not escalation.
-- Kept STRICT about what it touches: only this job's rungs.
create or replace function public.schedule_job_followups()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Only pending rungs are ever moved or cancelled. A rung already sent is
  -- history and must never be rewritten by a later job edit.
  v_completed_at timestamptz := coalesce(new.updated_at, now());
begin
  -- Pre-job rung: T-24h before the appointment.
  if new.scheduled_at is not null and new.status in ('scheduled','in_progress') then
    insert into public.followups (builder_id, job_id, kind, fire_at)
    values (new.builder_id, new.id, 'confirm_24h', new.scheduled_at - interval '24 hours')
    on conflict (job_id, kind) do update
      set fire_at = excluded.fire_at
      where followups.status = 'pending';   -- a reschedule moves it; a sent one stays put
  end if;

  -- Post-job rungs, scheduled once the job is marked complete.
  if new.status = 'complete' and (tg_op = 'INSERT' or old.status is distinct from 'complete') then
    insert into public.followups (builder_id, job_id, kind, fire_at)
    values
      (new.builder_id, new.id, 'thanks',      v_completed_at + interval '2 hours'),
      (new.builder_id, new.id, 'review',      v_completed_at + interval '24 hours'),
      (new.builder_id, new.id, 'checkin',     v_completed_at + interval '7 days'),
      (new.builder_id, new.id, 'maintenance', v_completed_at + interval '90 days')
    on conflict (job_id, kind) do nothing;

    -- The appointment happened; a reminder about it is now noise.
    update public.followups
       set status = 'cancelled', skip_reason = 'job_completed'
     where job_id = new.id and kind = 'confirm_24h' and status = 'pending';
  end if;

  return new;
end;
$$;

create trigger jobs_schedule_followups
  after insert or update of scheduled_at, status on public.jobs
  for each row execute function public.schedule_job_followups();

-- ─────────────────────────────────────────────────────────────────────────────
-- RLS — same shape as every other portal table (0005).
-- The dispatcher runs service-role and bypasses this; the Builder needs read +
-- the ability to disable a rung before it fires.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.followups enable row level security;

create policy followups_owner_all on public.followups
  for all using (builder_id = public.current_builder_id())
  with check (builder_id = public.current_builder_id());

-- ─────────────────────────────────────────────────────────────────────────────
-- Atomic claim for the dispatcher
-- ─────────────────────────────────────────────────────────────────────────────
-- Vercel cron can overlap (a slow run still in flight when the next fires), and
-- a duplicate message to a homeowner is the one failure mode with no undo.
-- FOR UPDATE SKIP LOCKED + a status flip in one statement makes claiming a row
-- exclusive; a row left in 'sending' by a crashed run is reclaimed after
-- p_stale_minutes.
create or replace function public.claim_due_followups(p_limit integer default 50, p_stale_minutes integer default 15)
returns setof public.followups
language sql
security definer
set search_path = public
as $$
  update public.followups f
     set status = 'sending', attempts = f.attempts + 1
   where f.id in (
     select id from public.followups
      where fire_at <= now()
        and (status = 'pending' or (status = 'sending' and updated_at < now() - make_interval(mins => p_stale_minutes)))
      order by fire_at
      for update skip locked
      limit p_limit
   )
  returning f.*;
$$;

-- Service role only. Nothing about this is safe to expose to a Builder session,
-- let alone an anon one.
revoke all on function public.claim_due_followups(integer, integer) from public, anon, authenticated;
