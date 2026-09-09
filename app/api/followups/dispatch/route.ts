import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  type FollowupKind,
  gateReview,
  isRungEnabled,
  nextSendableTime,
  parseFollowupSettings,
  planAllowsLadder,
  renderMessage,
} from '@/lib/followups/ladder';
import {
  adapterFor,
  capabilitiesFromEnv,
  recipientAddress,
  resolveChannel,
  senderFor,
} from '@/lib/followups/deliver';
import type { PlanId } from '@/lib/plans';

// Stage 9 dispatcher. Runs on a schedule (vercel.json), not from any user action.
//
// It never SCHEDULES anything — the trigger in 0010_followups.sql owns that. This
// only decides, for rungs that are already due: send, skip, or defer. Keeping
// scheduling in the database and sending here is what makes the ladder work no
// matter which code path moves a job.
//
// Runs service-role (there is no session on a cron request), so every gate that
// RLS would normally enforce is enforced explicitly below.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const BATCH_LIMIT = 50;

type ClaimedRow = { id: string; kind: FollowupKind; job_id: string; builder_id: string };

type ContextRow = {
  id: string;
  kind: FollowupKind;
  builders: {
    business_name: string;
    plan: PlanId | null;
    followup_settings: unknown;
    review_url: string | null;
  } | null;
  jobs: {
    scheduled_at: string | null;
    status: string;
    job_outcomes: { internal_rating: number | null }[] | null;
    leads: {
      category: string | null;
      clients: {
        name: string | null;
        email: string | null;
        phone: string | null;
        preferred_channel: 'sms' | 'email' | null;
      } | null;
    } | null;
  } | null;
};

/** Vercel cron sends `Authorization: Bearer $CRON_SECRET`. */
function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // unset means locked, never open
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

export async function POST(req: NextRequest) {
  return handle(req);
}

// Vercel cron issues GET. Same handler, same auth.
export async function GET(req: NextRequest) {
  return handle(req);
}

async function handle(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: 'Not configured.' }, { status: 503 });
  }

  const db = createAdminClient();
  const now = new Date();
  // Resolved once per run, not per message: it's the same process env either way.
  const caps = capabilitiesFromEnv();

  const { data: claimed, error: claimError } = await db.rpc('claim_due_followups', {
    p_limit: BATCH_LIMIT,
  });
  if (claimError) {
    return NextResponse.json({ error: claimError.message }, { status: 500 });
  }

  const rows = (claimed ?? []) as ClaimedRow[];
  if (rows.length === 0) {
    return NextResponse.json({ claimed: 0, sent: 0, skipped: 0, deferred: 0, failed: 0 });
  }

  const { data: contexts, error: ctxError } = await db
    .from('followups')
    .select(
      `id, kind,
       builders!inner ( business_name, plan, followup_settings, review_url ),
       jobs!inner ( scheduled_at, status,
                    job_outcomes ( internal_rating ),
                    leads ( category, clients ( name, email, phone, preferred_channel ) ) )`,
    )
    .in(
      'id',
      rows.map((r) => r.id),
    );
  if (ctxError) {
    // Release the claim so the next run retries instead of stranding the batch.
    await db
      .from('followups')
      .update({ status: 'pending', last_error: ctxError.message })
      .in('id', rows.map((r) => r.id));
    return NextResponse.json({ error: ctxError.message }, { status: 500 });
  }

  const byId = new Map((contexts as unknown as ContextRow[]).map((c) => [c.id, c]));
  const tally = { claimed: rows.length, sent: 0, skipped: 0, deferred: 0, failed: 0 };

  const skip = async (id: string, reason: string) => {
    tally.skipped++;
    await db.from('followups').update({ status: 'skipped', skip_reason: reason }).eq('id', id);
  };

  for (const row of rows) {
    const ctx = byId.get(row.id);
    if (!ctx?.builders || !ctx.jobs) {
      await skip(row.id, 'missing_context');
      continue;
    }

    const builder = ctx.builders;
    const job = ctx.jobs;
    const kind = ctx.kind;

    // Spec §5 — Business tier owns the follow-up ladder.
    if (!planAllowsLadder((builder.plan ?? 'free') as PlanId)) {
      await skip(row.id, 'plan');
      continue;
    }

    if (!isRungEnabled(parseFollowupSettings(builder.followup_settings), kind)) {
      await skip(row.id, 'disabled');
      continue;
    }

    // A reminder for an appointment that already happened (or a job that never
    // got there) is noise. The trigger cancels most of these; this catches the rest.
    if (kind === 'confirm_24h' && !['scheduled', 'in_progress'].includes(job.status)) {
      await skip(row.id, 'job_not_upcoming');
      continue;
    }

    // Quiet hours: push rather than send. The row goes back to pending with a
    // later fire_at, so the next run picks it up at a civilised hour.
    const sendable = nextSendableTime(now, kind);
    if (sendable.getTime() > now.getTime()) {
      tally.deferred++;
      await db
        .from('followups')
        .update({ status: 'pending', fire_at: sendable.toISOString() })
        .eq('id', row.id);
      continue;
    }

    const client = job.leads?.clients ?? null;
    const channel = resolveChannel(
      { email: client?.email, phone: client?.phone, preferredChannel: client?.preferred_channel },
      caps,
    );
    if (!channel || !client) {
      await skip(row.id, 'no_contact');
      continue;
    }
    const to = recipientAddress({ email: client.email, phone: client.phone }, channel);
    if (!to) {
      await skip(row.id, 'no_contact');
      continue;
    }

    // Spec §9 guardrail: an unhappy client is never handed a public review link.
    const rating = job.job_outcomes?.[0]?.internal_rating ?? null;
    const reviewRoute = gateReview(rating);
    if (kind === 'review' && reviewRoute === 'public_review' && !builder.review_url) {
      await skip(row.id, 'no_review_url');
      continue;
    }

    const message = renderMessage(kind, {
      clientName: client.name,
      builderName: builder.business_name,
      jobSummary: job.leads?.category ?? null,
      scheduledAt: job.scheduled_at ? new Date(job.scheduled_at) : null,
      reviewUrl: builder.review_url,
      reviewRoute,
    });

    const result = await adapterFor(channel).send({
      channel,
      to,
      from: senderFor(channel),
      message,
    });

    if (result.ok) {
      tally.sent++;
      await db
        .from('followups')
        .update({ status: 'sent', channel, sent_at: new Date().toISOString(), last_error: null })
        .eq('id', row.id);
    } else {
      tally.failed++;
      // Back to pending: claim_due_followups increments attempts, so a rung that
      // keeps failing is visible in the data rather than silently retried forever.
      await db
        .from('followups')
        .update({ status: 'pending', channel, last_error: result.error })
        .eq('id', row.id);
    }
  }

  return NextResponse.json(tally);
}
