import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { ESTIMATE_MODEL } from '@/lib/estimates/model';

// A hardcoded model id sat here for months and only surfaced when it stopped
// being valid — the API answered 400 and the Builder saw "Sturdy hit a busy
// moment", which reads as "try again later" for a fault that retrying can
// never fix. Share the lead pipeline's model so there is one place to change.
export const maxDuration = 60;

type RateCard = {
  businessName?: string;
  zip?: string;
  standardRate?: number;
  specialtyRate?: number;
  serviceCallMin?: number;
  defaultMarkup?: number;
  roundTo?: number;
  outputFormat?: 'scope_grouped' | 'itemized';
};

export async function POST(req: NextRequest) {
  try {
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const { transcript, textNotes, rateCard } = await req.json() as {
      transcript?: string; textNotes?: string; rateCard?: RateCard;
    };

    const jobDescription = [
      transcript && `Voice: ${transcript}`,
      textNotes && `Notes: ${textNotes}`,
    ].filter(Boolean).join('\n');

    if (!jobDescription.trim()) {
      return NextResponse.json({ error: 'Add a voice note or text description first' }, { status: 400 });
    }

    // ── Build the rate-card context block (the FORGE brain) ──────────────────
    const rc = rateCard || {};
    const scopeGrouped = rc.outputFormat !== 'itemized'; // scope-grouped is the default
    const hasRates = rc.standardRate || rc.serviceCallMin || rc.zip;

    const rateContext = hasRates ? `
THIS CONTRACTOR'S RATES — quote using THESE, not generic averages:
${rc.businessName ? `- Business: ${rc.businessName}` : ''}
${rc.zip ? `- Market: ZIP ${rc.zip}. Price for THIS regional market (labor and materials vary widely by region — use local rates, not national averages).` : ''}
${rc.standardRate ? `- Standard labor rate: $${rc.standardRate}/hr` : ''}
${rc.specialtyRate ? `- Specialty/skilled labor rate: $${rc.specialtyRate}/hr (use for electrical, HVAC diagnosis, finish carpentry, anything requiring a licensed or skilled hand)` : ''}
${rc.serviceCallMin ? `- Service call minimum: $${rc.serviceCallMin} (the floor for showing up — no estimate should total less than this)` : ''}
${rc.roundTo ? `- Round each line total to the nearest $${rc.roundTo} for clean, professional numbers.` : ''}
`.trim() : '';

    const formatRule = scopeGrouped
      ? `OUTPUT FORMAT — SCOPE-GROUPED (important): Do NOT list every material and labor task as a separate line. Instead, bundle related work into a few named scopes the way a real contractor writes a quote. Each line item is a SCOPE with a clear name (e.g. "Interior Drywall & Wall Repairs", "Front Gutter Repair", "Exterior Door Prep & Paint") and a single bundled price covering all labor and materials for that scope. Put the breakdown of what's included in the description field as short sub-points. Aim for 3-6 scopes total. Set category to "labor" for labor-led scopes, "materials" for material-led ones.`
      : `OUTPUT FORMAT — ITEMIZED: Break out individual materials and labor as separate line items. 5-10 items.`;

    const prompt = `You are estimating a job for a contractor. Generate a realistic, ready-to-send estimate.

${rateContext ? rateContext + '\n\n' : ''}JOB:
${jobDescription}

${formatRule}

Before finalizing: verify each price is sensible for the scope${rc.zip ? ` and the ${rc.zip} market` : ''}, and that the total reflects the real work described. If photos/notes point in different directions, trust the overall described intent.

SUMMARY RULE: project_summary must describe ONLY the work being done — scope, location, and materials. It is a line on a formal estimate, not a note to the client. Never include personal or relationship remarks about the customer ("repeat client", "great to work with you again", "as we discussed", "loyal customer"), pleasantries, or sales language. State the job, nothing else.

Respond with raw JSON only — no markdown, no backticks, no preamble.
Schema:
{"project_summary":"one clear sentence describing only the work — scope, location, materials; no remarks about the client","line_items":[{"category":"labor","description":"scope name — short detail of what's included","quantity":1,"unit":"job","unit_cost":0.00}],"notes":"any caveats, assumptions, or exclusions"}`;

    const response = await anthropic.messages.create({
      model: ESTIMATE_MODEL,
      // 1200 truncated real estimates; a cut-off response fails in JSON.parse
      // below and surfaces as the same unhelpful "busy moment".
      max_tokens: 4000,
      messages: [{ role: 'user', content: prompt }],
    });

    const raw = response.content
      .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
      .map((b) => b.text).join('');

    const estimate = JSON.parse(raw.replace(/```json|```/g, '').trim());
    return NextResponse.json({ estimate });
  } catch (err) {
    console.error('Generate estimate error:', err);
    const { message, retryable } = describeFailure(err);
    return NextResponse.json({ error: message, retryable }, { status: 500 });
  }
}

/**
 * Turn a failure into something a contractor can act on.
 *
 * The old handler returned the raw SDK message, and the client hid anything
 * technical behind "Sturdy hit a busy moment. Tap Generate again." Well meant —
 * a Builder should never read a stack trace — but it collapsed every distinct
 * fault into one sentence that says "retry". A rejected API key and a retired
 * model id both retry forever, and the only way to tell them apart was reading
 * Vercel's logs. That cost three rounds of guessing to diagnose once.
 *
 * So the server classifies, and says plainly whether retrying can help. The
 * detail stays in the log; the Builder gets a verdict.
 */
function describeFailure(err: unknown): { message: string; retryable: boolean } {
  // Duck-typed rather than `instanceof Anthropic.APIError`: the SDK's error
  // classes are not always the same object across bundling and test mocks, and
  // a failing instanceof here would throw inside the error handler itself.
  const raw = (err as { status?: unknown } | null)?.status;
  const status = typeof raw === 'number' ? raw : undefined;

  // 401/403: bad or missing ANTHROPIC_API_KEY. 400: usually a model id the API
  // no longer accepts. Neither improves by pressing the button again.
  if (status === 401 || status === 403) {
    return { message: 'Sturdy cannot reach its AI service — the API key is being rejected. This needs fixing in settings; retrying will not help.', retryable: false };
  }
  if (status === 400) {
    return { message: 'Sturdy sent a request its AI service refused. This is a configuration problem, not a busy moment — retrying will not help.', retryable: false };
  }
  if (status === 429 || status === 529 || (status !== undefined && status >= 500)) {
    return { message: 'The AI service is busy. Tap Generate again — your photos and voice note are saved.', retryable: true };
  }
  if (err instanceof SyntaxError) {
    return { message: 'Sturdy could not read the estimate it generated. Try again.', retryable: true };
  }
  return { message: 'Something went wrong generating the estimate. Try again.', retryable: true };
}
