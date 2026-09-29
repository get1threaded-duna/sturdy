import Anthropic from '@anthropic-ai/sdk';
import { createAdminClient } from '@/lib/supabase/admin';

const BUCKET = 'lead-photos';
export const ANALYSIS_MODEL = process.env.ANTHROPIC_VISION_MODEL || 'claude-sonnet-5';
export const VISIT_CONFIDENCE_THRESHOLD = 0.65;
const MAX_IMAGE_BYTES = 18_000_000;

/**
 * How many photos actually reach the model.
 *
 * Vision latency scales with pixels, and the product promises an estimate in
 * about ninety seconds. Eight photos of the same wall do not make the read
 * eight times better — the first few establish the condition and the rest
 * mostly repeat it. Every photo is still stored and shown to the Builder; this
 * caps only what is sent for analysis.
 */
const MAX_IMAGES_ANALYZED = 4;

/**
 * How long an in-flight analysis can hold its claim before another attempt may
 * take it over.
 *
 * Analysis runs in `after()`, so if the serverless invocation is killed — a
 * timeout, a deploy, a crash mid-request — neither the success path nor the
 * catch runs, and the lead stays `analyzing` forever. Since a lead in that
 * state is refused as "already running", it becomes permanently unanalyzable
 * and unestimable: a lead that can never turn into money, with no way for a
 * Builder to recover it short of editing the database.
 *
 * A generous ceiling (a real read is seconds to tens of seconds) so this only
 * ever reclaims genuinely dead work, never a run still in progress.
 */
export const STALE_ANALYSIS_MS = 10 * 60 * 1000;

export type LeadAnalysis = {
  summary: string;
  observed_conditions: string[];
  likely_scope: string[];
  unknowns: string[];
  safety_concerns: string[];
  recommended_next_step: 'remote_estimate' | 'site_visit';
  confidence: number;
};

// Structured outputs support a deliberately narrow slice of JSON Schema. Size and
// range keywords — minLength, maxLength, maxItems, minimum, maximum, multipleOf —
// are REJECTED with a 400 when the schema is passed raw to output_config.format
// (the SDK only strips them when you build the schema through its helpers).
// Keep this schema to types, enums, required, and additionalProperties.
//
// Nothing is lost: parseLeadAnalysis below enforces every one of those bounds at
// runtime — it caps each list at 8, trims strings, and clamps confidence to 0–1.
// Runtime validation was always the real guarantee; the schema keywords were
// belt-and-braces that the API doesn't accept.
export const ANALYSIS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'summary', 'observed_conditions', 'likely_scope', 'unknowns',
    'safety_concerns', 'recommended_next_step', 'confidence',
  ],
  properties: {
    summary: { type: 'string' },
    observed_conditions: { type: 'array', items: { type: 'string' } },
    likely_scope: { type: 'array', items: { type: 'string' } },
    unknowns: { type: 'array', items: { type: 'string' } },
    safety_concerns: { type: 'array', items: { type: 'string' } },
    recommended_next_step: { type: 'string', enum: ['remote_estimate', 'site_visit'] },
    confidence: { type: 'number' },
  },
} as const;

function cleanStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map(item => item.trim())
    .filter(Boolean)
    .slice(0, 8);
}

/** Runtime validation remains necessary even when the provider honors JSON Schema. */
export function parseLeadAnalysis(value: unknown): LeadAnalysis {
  if (!value || typeof value !== 'object') throw new Error('Claude returned an invalid analysis.');
  const raw = value as Record<string, unknown>;
  const summary = typeof raw.summary === 'string' ? raw.summary.trim() : '';
  const confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)
    ? Math.max(0, Math.min(1, raw.confidence))
    : NaN;
  if (!summary || Number.isNaN(confidence)) throw new Error('Claude returned an incomplete analysis.');

  return {
    summary,
    observed_conditions: cleanStrings(raw.observed_conditions),
    likely_scope: cleanStrings(raw.likely_scope),
    unknowns: cleanStrings(raw.unknowns),
    safety_concerns: cleanStrings(raw.safety_concerns),
    recommended_next_step: raw.recommended_next_step === 'remote_estimate'
      ? 'remote_estimate'
      : 'site_visit',
    confidence,
  };
}

type AnalysisResult = { status: 'analyzed' | 'needs_visit'; analysis: LeadAnalysis };

/**
 * The lead's current status forbids a fresh read — it is mid-analysis, or it
 * has moved past `new`/`needs_visit` into the estimate flow. A conflict with
 * existing state, not a server fault, so callers answer 409.
 *
 * Typed rather than message-matched: the route used to test the error text for
 * 'already running', which silently sent the sibling case ('This lead cannot be
 * analyzed now.', thrown one line away in the same guard) to 500.
 */
export class LeadStateError extends Error {
  readonly status = 409;

  constructor(message: string) {
    super(message);
    this.name = 'LeadStateError';
  }
}

/**
 * Analyze one lead after its builder ownership is known. This function uses the
 * service role, so it independently re-checks builder_id before touching photos.
 */
export async function analyzeLead(leadId: string, builderId: string): Promise<AnalysisResult> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('Photo analysis is not configured.');
  const supabase = createAdminClient();

  const { data: lead } = await supabase
    .from('leads')
    .select('id, builder_id, category, note, status, updated_at')
    .eq('id', leadId)
    .eq('builder_id', builderId)
    .maybeSingle();
  if (!lead) throw new Error('Lead not found.');

  const startable = ['new', 'needs_visit'];
  if (!startable.includes(lead.status as string)) {
    // A dead run's claim can be taken over; a live one cannot. Without this an
    // interrupted analysis pins the lead forever — see STALE_ANALYSIS_MS.
    const stale =
      lead.status === 'analyzing' &&
      Date.now() - new Date(lead.updated_at as string).getTime() > STALE_ANALYSIS_MS;
    if (!stale) {
      throw new LeadStateError(
        lead.status === 'analyzing'
          ? 'Analysis is already running.'
          : 'This lead cannot be analyzed now.'
      );
    }
  }

  const originalStatus = lead.status as string;
  // Where a failure should leave the lead. Reverting a reclaimed stale run to
  // 'analyzing' would re-pin it for another ten minutes; 'new' is the honest
  // state — nothing is running and the Builder can try again immediately.
  const statusOnFailure = originalStatus === 'analyzing' ? 'new' : originalStatus;
  const { data: claimed } = await supabase
    .from('leads')
    .update({ status: 'analyzing' })
    .eq('id', leadId)
    .eq('builder_id', builderId)
    .eq('status', originalStatus)
    .select('id')
    .maybeSingle();
  if (!claimed) throw new LeadStateError('Analysis is already running.');

  try {
    const { data: photoRows, error: photoError } = await supabase
      .from('lead_photos')
      .select('url, kind')
      .eq('lead_id', leadId)
      .eq('builder_id', builderId)
      .order('created_at', { ascending: true });
    if (photoError || !photoRows?.length) throw new Error('This lead has no usable photos.');

    const images: Anthropic.Messages.ImageBlockParam[] = [];
    let totalBytes = 0;
    let omitted = 0;
    for (const photo of photoRows) {
      if (images.length >= MAX_IMAGES_ANALYZED) { omitted += 1; continue; }
      const { data: blob, error } = await supabase.storage.from(BUCKET).download(photo.url as string);
      if (error || !blob) { omitted += 1; continue; }
      if (totalBytes + blob.size > MAX_IMAGE_BYTES) { omitted += 1; continue; }
      totalBytes += blob.size;
      const mediaType = normalizeMediaType(blob.type);
      images.push({
        type: 'image',
        source: { type: 'base64', media_type: mediaType, data: Buffer.from(await blob.arrayBuffer()).toString('base64') },
      });
    }
    if (images.length === 0) throw new Error('This lead has no usable photos.');

    const prompt = `You are the vision seam for Sturdy, a contractor estimating tool. Read only what the supplied job photos and homeowner note support.

Category: ${lead.category || 'Not provided'}
Homeowner note: ${lead.note || 'Not provided'}
Photos supplied to you: ${images.length}${omitted ? ` (${omitted} omitted because they could not be safely loaded)` : ''}

Return a concise field read for a professional Builder. Separate visible facts from likely scope. Put every important hidden condition, missing measurement, access issue, code question, or diagnostic uncertainty in unknowns. Do not give prices, quantities you cannot see, or claim a diagnosis from appearance alone.

Confidence rubric:
- 0.85–1.00 only when the condition, access, dimensions, and required work are exceptionally clear.
- 0.65–0.84 when a remote estimate is reasonable but assumptions remain.
- Below 0.65 when diagnosis, safety, concealed damage, measurements, access, or scope needs an on-site visit.
Set recommended_next_step to site_visit whenever confidence is below 0.65, or when safety/licensing/diagnostic uncertainty makes remote estimating irresponsible.`;

    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    // Timed because "it feels slow" is not something you can optimise against.
    const startedAt = Date.now();
    const response = await anthropic.messages.create({
      model: ANALYSIS_MODEL,
      // Enough headroom that a detailed read is never truncated mid-JSON;
      // parseLeadAnalysis caps the lists afterwards regardless.
      max_tokens: 4000,
      messages: [{ role: 'user', content: [...images, { type: 'text', text: prompt }] }],
      output_config: { format: { type: 'json_schema', schema: ANALYSIS_SCHEMA } },
    });
    const text = response.content
      .filter((block): block is Anthropic.Messages.TextBlock => block.type === 'text')
      .map(block => block.text)
      .join('');
    if (response.stop_reason === 'max_tokens') {
      throw new Error('The photo read came back too long. Try again with fewer photos.');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('Sturdy could not read its own analysis. Try again.');
    }
    console.log(
      `lead-analysis: ${Date.now() - startedAt}ms, ${images.length} image(s), ${totalBytes} bytes, model ${ANALYSIS_MODEL}`
    );
    const analysis = parseLeadAnalysis(parsed);

    // The numeric threshold is authoritative even if the model's recommendation disagrees.
    if (analysis.confidence < VISIT_CONFIDENCE_THRESHOLD) {
      analysis.recommended_next_step = 'site_visit';
    }
    const status = analysis.recommended_next_step === 'site_visit' ? 'needs_visit' : 'analyzed';

    const { error: insertError } = await supabase.from('ai_analyses').insert({
      builder_id: builderId,
      lead_id: leadId,
      summary: analysis.summary,
      structured_json: analysis,
      confidence: analysis.confidence,
      model_version: ANALYSIS_MODEL,
    });
    if (insertError) throw insertError;

    // The Stage 1 state machine has no standalone `analyzed` state; a successful
    // remote read remains `new` until Stage 3 creates the estimate.
    const leadStatus = status === 'needs_visit' ? 'needs_visit' : 'new';
    const { error: statusError } = await supabase
      .from('leads')
      .update({ status: leadStatus })
      .eq('id', leadId)
      .eq('builder_id', builderId)
      .eq('status', 'analyzing');
    if (statusError) throw statusError;

    return { status, analysis };
  } catch (error) {
    await supabase
      .from('leads')
      .update({ status: statusOnFailure })
      .eq('id', leadId)
      .eq('builder_id', builderId)
      .eq('status', 'analyzing');
    throw error;
  }
}

function normalizeMediaType(value: string): 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' {
  if (value === 'image/png' || value === 'image/gif' || value === 'image/webp') return value;
  return 'image/jpeg';
}
