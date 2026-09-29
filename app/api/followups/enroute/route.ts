import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { planAllowsLadder, renderMessage } from '@/lib/followups/ladder';
import {
  adapterFor,
  capabilitiesFromEnv,
  recipientAddress,
  resolveChannel,
  senderFor,
} from '@/lib/followups/deliver';

// "On my way" — the one rung that cannot be scheduled, because only the Builder
// knows when they actually left. Sends immediately rather than queueing: a
// 20-minutes-out message picked up by the next cron tick is worthless.
//
// Builder-authenticated (unlike the cron dispatcher), so reads go through the
// normal session client and RLS scopes the job to this Builder for free.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ETA_MAX_MINUTES = 240;

export async function POST(req: NextRequest) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  if (!planAllowsLadder(builder.plan)) {
    return NextResponse.json({ error: 'Client messaging is a Business plan feature.' }, { status: 402 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const jobId = typeof body.jobId === 'string' ? body.jobId : '';
  if (!jobId) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });

  const rawEta = Number(body.etaMinutes);
  const etaMinutes =
    Number.isFinite(rawEta) && rawEta > 0 ? Math.min(Math.round(rawEta), ETA_MAX_MINUTES) : null;

  const db = await createClient();

  // RLS restricts this to the signed-in Builder's jobs; a wrong id reads as absent.
  const { data: job } = await db
    .from('jobs')
    .select('id, leads ( clients ( name, email, phone, preferred_channel ) )')
    .eq('id', jobId)
    .single();

  if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 });

  const client =
    (
      job as unknown as {
        leads: {
          clients: {
            name: string | null;
            email: string | null;
            phone: string | null;
            preferred_channel: 'sms' | 'email' | null;
          } | null;
        } | null;
      }
    ).leads?.clients ?? null;

  const channel = client
    ? resolveChannel(
        { email: client.email, phone: client.phone, preferredChannel: client.preferred_channel },
        capabilitiesFromEnv(),
      )
    : null;
  const to = client && channel ? recipientAddress({ email: client.email, phone: client.phone }, channel) : null;
  if (!channel || !to) {
    return NextResponse.json({ error: 'No email or phone on file for this client.' }, { status: 409 });
  }

  const message = renderMessage('enroute', {
    clientName: client?.name,
    builderName: builder.business_name,
    etaMinutes,
  });

  const result = await adapterFor(channel).send({ channel, to, from: senderFor(channel), message });

  // The row is the record that it happened — written either way, so a failed
  // send is visible on the job rather than lost in a log. Unique (job_id, kind)
  // means a double tap updates instead of sending twice.
  await db.from('followups').upsert(
    {
      builder_id: builder.id,
      job_id: jobId,
      kind: 'enroute',
      fire_at: new Date().toISOString(),
      status: result.ok ? 'sent' : 'failed',
      channel,
      sent_at: result.ok ? new Date().toISOString() : null,
      last_error: result.ok ? null : result.error,
    },
    { onConflict: 'job_id,kind' },
  );

  if (!result.ok) {
    return NextResponse.json({ error: 'Could not send the message.' }, { status: 502 });
  }
  return NextResponse.json({ ok: true, channel });
}
