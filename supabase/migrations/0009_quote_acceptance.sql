-- Stage 5 — digital acceptance.
--
-- The homeowner is anonymous: no account, no session, just the slug they were
-- texted. So acceptance goes through SECURITY DEFINER functions for the same
-- reason the quote page does — the database decides what an anonymous caller
-- may write, and it is exactly two things: accept this quote, or ask for
-- changes to it.
--
-- What acceptance has to be, legally and practically:
--
--   * ATTRIBUTABLE — a typed name, an IP, and a timestamp. At this ticket size
--     that is sufficient; the point is a record of who agreed and when.
--   * PINNED TO A VERSION — acceptance_hash fixes WHAT was agreed to. Without
--     it, an estimate edited afterward would silently rewrite history, and the
--     Builder would have no way to show what the customer actually saw.
--   * IDEMPOTENT — a double-tap on a phone must not accept twice or create two
--     jobs. The guard is `status <> 'accepted'` inside the same statement.
--
-- Photo consent is captured HERE, at acceptance, per spec Stage 5/8 — not as an
-- awkward ask after the job when the Builder wants to post before/afters.

alter table public.quotes
  add column if not exists change_request_note text;

comment on column public.quotes.change_request_note is
  'Set when a client asks for changes instead of accepting. Spec Stage 5: a customer who wants something different should be able to say so rather than ghosting.';

-- Accepting converts the lead into a job, which is what Stages 6-10 hang off.
create or replace function public.accept_quote(
  p_builder_slug  text,
  p_quote_slug    text,
  p_sig_name      text,
  p_photo_consent boolean,
  p_hash          text,
  p_ip            text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_quote   public.quotes%rowtype;
  v_builder uuid;
  v_lead    uuid;
  v_job     uuid;
begin
  if coalesce(btrim(p_sig_name), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'Please type your name to accept.');
  end if;

  -- Lock the row so two taps cannot both pass the status check.
  select q.* into v_quote
  from public.quotes q
  join public.builders b on b.id = q.builder_id
  where b.slug = p_builder_slug
    and q.public_slug = p_quote_slug
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'This quote could not be found.');
  end if;

  if v_quote.status = 'accepted' then
    -- Already done. Report success: from the customer's side it IS accepted,
    -- and an error here would be alarming and untrue.
    return jsonb_build_object('ok', true, 'already', true);
  end if;

  if v_quote.status not in ('sent', 'viewed') then
    return jsonb_build_object('ok', false, 'error', 'This quote is no longer open.');
  end if;

  if v_quote.expires_at is not null and v_quote.expires_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'This quote has expired. Ask for an updated one.');
  end if;

  v_builder := v_quote.builder_id;

  update public.quotes
  set status              = 'accepted',
      accepted_at         = now(),
      acceptance_sig_name = btrim(p_sig_name),
      acceptance_ip       = nullif(p_ip, '')::inet,
      acceptance_hash     = p_hash,
      photo_consent       = coalesce(p_photo_consent, false)
  where id = v_quote.id;

  select e.lead_id into v_lead
  from public.estimates e
  where e.id = v_quote.estimate_id;

  if v_lead is not null then
    update public.leads set status = 'accepted' where id = v_lead;
  end if;

  -- Stage 6 onward works from a job, so create it now rather than later.
  insert into public.jobs (builder_id, lead_id, quote_id, status)
  values (v_builder, v_lead, v_quote.id, 'scheduled')
  returning id into v_job;

  return jsonb_build_object('ok', true, 'job_id', v_job);
end;
$fn$;

-- Spec Stage 5 edge case: a customer who wants something different should be
-- able to say so, rather than silently ghosting the Builder.
create or replace function public.request_quote_changes(
  p_builder_slug text,
  p_quote_slug   text,
  p_note         text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_id uuid;
begin
  if coalesce(btrim(p_note), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'Tell us what you would like changed.');
  end if;

  select q.id into v_id
  from public.quotes q
  join public.builders b on b.id = q.builder_id
  where b.slug = p_builder_slug
    and q.public_slug = p_quote_slug
    and q.status in ('sent', 'viewed');

  if not found then
    return jsonb_build_object('ok', false, 'error', 'This quote is no longer open.');
  end if;

  -- Deliberately does NOT change status: the quote stays live so the customer
  -- can still accept it, and the Builder decides whether to revise.
  update public.quotes
  set change_request_note = left(btrim(p_note), 2000)
  where id = v_id;

  return jsonb_build_object('ok', true);
end;
$fn$;

grant execute on function public.accept_quote(text, text, text, boolean, text, text) to anon, authenticated;
grant execute on function public.request_quote_changes(text, text, text) to anon, authenticated;
