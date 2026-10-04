import { NextRequest, NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { analyzeLead } from '@/lib/lead-analysis';
import {
  draftEstimateForLead,
  type DraftRateOverrides,
} from '@/lib/estimates/draft';
import {
  CATEGORY_MAX,
  NAME_MAX,
  NOTE_MAX,
  clean,
  createLead,
  decodePhotos,
} from '@/lib/leads/create';
import { describeAiFailure } from '@/lib/ai-failure';

export const maxDuration = 300;

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function percent(value: unknown): number | undefined {
  const n = finite(value);
  return n === undefined ? undefined : Math.min(100, n);
}

function rateOverrides(raw: unknown): DraftRateOverrides {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const out: DraftRateOverrides = {};

  const standard = finite(r.standardRate);
  const specialty = finite(r.specialtyRate);
  const minimum = finite(r.serviceCallMin);
  const markup = percent(r.defaultMarkup);
  const roundTo = finite(r.roundTo);
  const depositThreshold = finite(r.depositThreshold);
  const depositPercent = percent(r.depositPercent);

  if (standard !== undefined) out.standard_rate_cents = Math.round(standard * 100);
  if (specialty !== undefined) out.specialty_rate_cents = Math.round(specialty * 100);
  if (minimum !== undefined) out.service_call_min_cents = Math.round(minimum * 100);
  if (markup !== undefined) out.default_markup_pct = markup;
  if (roundTo !== undefined) out.round_to_cents = Math.round(roundTo * 100);
  if (depositThreshold !== undefined) out.deposit_threshold_cents = Math.round(depositThreshold * 100);
  if (depositPercent !== undefined) out.deposit_percent = depositPercent;

  if (typeof r.zip === 'string' && r.zip.trim()) out.zip = r.zip.trim().slice(0, 20);
  if (r.outputFormat === 'scope_grouped' || r.outputFormat === 'itemized') {
    out.output_format = r.outputFormat;
  }

  return out;
}

/**
 * Homepage Quick Estimate bridge.
 *
 * It deliberately owns no pricing logic. It creates the same lead rows as the
 * Builder intake, runs the same photo analysis, then calls the same Stage 3
 * estimator that /leads uses. If vision says site visit, we stop there and let
 * the Builder make the explicit "draft anyway" decision in the Leads workspace.
 */
export async function POST(req: NextRequest) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Sign in to create an estimate.' }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const category = clean(body.category, CATEGORY_MAX) || 'Something else';
  const note = clean(body.note, NOTE_MAX);
  const name = clean(body.name, NAME_MAX);
  const email = clean(body.email, NAME_MAX).toLowerCase();
  const phone = clean(body.phone, 40);
  const requiresMultipleVisits = body.requiresMultipleVisits === true;

  const decoded = decodePhotos(body.photos);
  if (!decoded.ok) return NextResponse.json({ error: decoded.error }, { status: decoded.status });

  const created = await createLead({
    builderId: builder.id,
    category,
    note,
    name,
    email,
    phone,
    photos: decoded.photos,
    requiresMultipleVisits,
    rateLimitPerHour: null,
  });
  if (!created.ok) {
    return NextResponse.json({ error: created.error }, { status: created.status });
  }

  const leadId = created.leadId;

  try {
    const analysis = await analyzeLead(leadId, builder.id);
    if (analysis.status === 'needs_visit') {
      return NextResponse.json({ ok: true, leadId, status: 'needs_visit' });
    }

    const draft = await draftEstimateForLead(leadId, builder.id, {
      requiresMultipleVisits,
      rateOverrides: rateOverrides(body.rateCard),
    });

    return NextResponse.json({
      ok: true,
      leadId,
      estimateId: draft.estimateId,
      status: 'estimated',
    });
  } catch (error) {
    console.error('Quick Estimate failed:', error);
    const ai = describeAiFailure(error);
    const message = ai?.message ?? (
      error instanceof Error ? error.message : 'Could not finish this estimate.'
    );

    // The lead and photos are already safe. Give the client the id so it can
    // move the Builder into Leads instead of making them upload everything again.
    return NextResponse.json(
      { error: message, leadId, retryable: ai?.retryable ?? false },
      { status: ai ? 502 : 500 }
    );
  }
}
