import Anthropic from '@anthropic-ai/sdk';
import { createAdminClient } from '@/lib/supabase/admin';
import { applyPriceBook, formatPriceBook, getPriceBook, matchedTaskIds } from '@/lib/pricing/price-book';
import { markedUpUnitCostCents, parseBands, type MarkupBand } from '@/lib/pricing/materials';

// Stage 3 — draft estimate. Maps a lead's Stage 2 analysis into line items,
// grounded in the Builder's own rate card first and regional defaults second.
//
// Two rules from the spec are enforced here in code, not just in the prompt:
//
//  1. NOTHING AUTO-SENDS. The estimate is written with status 'draft'. Sending
//     is a separate, explicit Builder action (Stage 4). This is the liability
//     shield — there is no code path here that puts a number in front of a
//     client.
//  2. A lead the analysis routed to `needs_visit` is NOT drafted on its own.
//     Below the confidence threshold the AI does not get to volunteer a price.
//     Refusing is the correct outcome, not a failure.
//
//     The Builder can override this per lead. The gate constrains the model,
//     not the licensed human reading it — they can see the listed unknowns and
//     often already know the wall. An overridden draft says so in its notes.
//
// Security: like lib/lead-analysis.ts this runs under the service role (it needs
// to read across tables and write estimates), so it re-checks builder_id on every
// query rather than relying on RLS.

export { ESTIMATE_MODEL } from './model';
import { ESTIMATE_MODEL } from './model';

// Used only when the Builder hasn't set a rate card yet (spec's fallback path).
const FALLBACK_STANDARD_RATE_CENTS = 6500;
const FALLBACK_MARKUP_PCT = 30;

export type DraftLineItem = {
  category: 'labor' | 'materials';
  description: string;
  quantity: number;
  unit: string;
  /** What the customer pays per unit. On materials this includes the tiered markup. */
  unit_cost_cents: number;
  /** Name of the price-book task this line used, if any. See lib/pricing/price-book.ts. */
  task_ref?: string | null;
  /** What the Builder paid per unit. Materials only; see lib/pricing/materials.ts. */
  cost_cents?: number | null;
  /**
   * unit_cost_cents is the FINAL customer price — the labour margin does not
   * apply. True for price-book lines and for floor/rounding adjustments. See
   * migration 0012 and lib/pricing/total.ts.
   */
  at_customer_price?: boolean;
};

export type DraftEstimate = {
  estimateId: string;
  project_summary: string;
  notes: string;
  markup_pct: number;
  line_items: DraftLineItem[];
  subtotal_cents: number;
};

// Types, enums, required, additionalProperties only — structured outputs reject
// size/range keywords (maxItems, minLength, maxLength, minimum, ...) with a 400.
// parseDraft enforces the real bounds at runtime.
export const DRAFT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['project_summary', 'line_items', 'notes'],
  properties: {
    project_summary: { type: 'string' },
    notes: { type: 'string' },
    line_items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['category', 'description', 'quantity', 'unit', 'unit_cost', 'task_ref'],
        properties: {
          category: { type: 'string', enum: ['labor', 'materials'] },
          description: { type: 'string' },
          quantity: { type: 'number' },
          unit: { type: 'string' },
          // Dollars — models handle dollar amounts far more reliably than cents.
          // Converted to integer cents below, at the persistence boundary.
          unit_cost: { type: 'number' },
          // Name of the price-book task, when the line uses one. The price is
          // then set from the book in code, not from what the model wrote here.
          task_ref: { type: 'string' },
        },
      },
    },
  },
} as const;

type BuilderRates = {
  standard_rate_cents: number | null;
  specialty_rate_cents: number | null;
  service_call_min_cents: number | null;
  small_job_min_cents: number | null;
  small_job_max_hours: number | null;
  default_markup_pct: number | null;
  round_to_cents: number | null;
  materials_markup_bands: unknown;
  zip: string | null;
  output_format: string | null;
};

const dollars = (cents: number) => (cents / 100).toFixed(2);

// A marked-up integer subtotal usually cannot land exactly on a $25 boundary —
// with a 30% markup most multiples of 2500 are unreachable from any whole
// number of cents. Quotes are therefore lifted to the next whole DOLLAR, which
// can sit up to $1 above the increment. Treat that band as on-increment, or
// each press of Draft again would round up again and climb forever.
const ROUNDING_TOLERANCE_CENTS = 100;

/** Parse and clamp the model's output. Never trust it straight into the DB. */
export function parseDraft(value: unknown): {
  project_summary: string;
  notes: string;
  line_items: DraftLineItem[];
} {
  if (!value || typeof value !== 'object') throw new Error('Claude returned an invalid draft.');
  const raw = value as Record<string, unknown>;

  const items = Array.isArray(raw.line_items) ? raw.line_items : [];
  const line_items: DraftLineItem[] = [];
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue;
    const it = entry as Record<string, unknown>;
    const description = typeof it.description === 'string' ? it.description.trim() : '';
    if (!description) continue;
    const quantity = typeof it.quantity === 'number' && Number.isFinite(it.quantity)
      ? Math.max(0, it.quantity)
      : 0;
    const unitCost = typeof it.unit_cost === 'number' && Number.isFinite(it.unit_cost)
      ? Math.max(0, it.unit_cost)
      : 0;
    line_items.push({
      category: it.category === 'materials' ? 'materials' : 'labor',
      description: description.slice(0, 500),
      quantity,
      unit: (typeof it.unit === 'string' && it.unit.trim()) || 'job',
      unit_cost_cents: Math.round(unitCost * 100),
      task_ref: typeof it.task_ref === 'string' && it.task_ref.trim()
        ? it.task_ref.trim().slice(0, 200)
        : null,
    });
  }
  if (line_items.length === 0) throw new Error('Claude returned no usable line items.');

  return {
    project_summary: typeof raw.project_summary === 'string' ? raw.project_summary.trim() : '',
    notes: typeof raw.notes === 'string' ? raw.notes.trim() : '',
    line_items: line_items.slice(0, 20),
  };
}

/**
 * Move materials from cost to customer price, once.
 *
 * The model is told to quote materials at ACTUAL cost precisely so this can
 * happen here: markup is the Builder's policy, and policy belongs in code where
 * it can be tested, not in a prompt that can be reasoned past. The true cost is
 * kept on the line so the Builder can still see what they paid.
 *
 * Idempotent by construction — a line that already carries cost_cents has been
 * through this and is left alone, so re-running never marks up a markup.
 */
export function applyMaterialsMarkup(
  lineItems: DraftLineItem[],
  bands: MarkupBand[]
): DraftLineItem[] {
  return lineItems.map(item => {
    if (item.category !== 'materials' || item.cost_cents != null) return item;
    return {
      ...item,
      cost_cents: item.unit_cost_cents,
      unit_cost_cents: markedUpUnitCostCents(item.unit_cost_cents, bands),
    };
  });
}

/** The rate-card rules that are arithmetic rather than judgement. */
export type RateFloorRules = {
  serviceCallMinCents?: number | null;
  /** Floor for jobs at or under smallJobMaxHours of labour. */
  smallJobMinCents?: number | null;
  smallJobMaxHours?: number | null;
  roundToCents?: number | null;
  /**
   * Materials already carry their tiered markup in unit_cost_cents, so the
   * labour margin must not be applied over them a second time. False keeps the
   * pre-0010 behaviour, where one markup covered the whole subtotal.
   */
  materialsPreMarked?: boolean;
};

import { HOUR_UNITS } from '@/lib/pricing/units';

const DISPOSAL_PATTERN = /\b(haul[- ]?away|haul[- ]?off|hauling|disposal|dispose|debris|dump(?:ing| fee)?|clean[- ]?up)\b/i;

/**
 * Fold haul-away and cleanup into the work they belong to.
 *
 * A contractor's invoice does not bill disposal separately — carting the old
 * door away is part of replacing the door, and a customer reading "Haul away
 * and disposal … $58.50" hears a surcharge for something they assumed was
 * included. It reads as nickel-and-diming even when the total is fair.
 *
 * Merging is HOURS, not money: half an hour of hauling added to three hours of
 * work is three and a half hours at the same rate. Nothing is given away and
 * the rate on the line stays the rate on the rate card — inventing a blended
 * rate to preserve a lump sum would make the Builder's own quote unreadable
 * to them.
 *
 * Only merges into an hourly line at the same rate. A disposal line the model
 * priced as a lump, or a dump fee that is genuinely a pass-through cost, is
 * left alone rather than quietly rewritten.
 */
export function absorbDisposal(lineItems: DraftLineItem[]): DraftLineItem[] {
  const isHourly = (item: DraftLineItem) => HOUR_UNITS.has(item.unit.trim().toLowerCase());
  const isDisposal = (item: DraftLineItem) =>
    item.category === 'labor' && isHourly(item) && DISPOSAL_PATTERN.test(item.description);

  const disposal = lineItems.filter(isDisposal);
  if (disposal.length === 0) return lineItems;

  const remaining = lineItems.filter(item => !isDisposal(item));
  // Merge into the biggest piece of work — that is the scope the customer
  // thinks of as "the job", and where they already assume cleanup lives.
  const host = remaining
    .filter(item => item.category === 'labor' && isHourly(item))
    .sort((a, b) => b.quantity * b.unit_cost_cents - a.quantity * a.unit_cost_cents)[0];
  if (!host) return lineItems;

  const mergeable = disposal.filter(item => item.unit_cost_cents === host.unit_cost_cents);
  if (mergeable.length === 0) return lineItems;

  const extraHours = mergeable.reduce((sum, item) => sum + item.quantity, 0);
  const kept = lineItems.filter(item => !mergeable.includes(item));

  return kept.map(item =>
    item === host
      ? {
          ...item,
          quantity: Number((item.quantity + extraHours).toFixed(2)),
          description: DISPOSAL_PATTERN.test(item.description)
            ? item.description
            : `${item.description}, haul away and dispose of old materials`,
        }
      : item
  );
}

/**
 * Apply the floors and rounding from the Builder's rate card.
 *
 * These were previously only described to the model, which is the wrong place
 * for them: a prompt can be reasoned past, and a real draft came back at $97
 * against a $145 minimum. A contractor's floor is arithmetic.
 *
 * Three rules, in order:
 *
 *  1. WHICH FLOOR. A single minimum prices small work wrong — $145 is right for
 *     rolling a truck to a real job, not for hanging one TV on a bracket that
 *     is already in the wall. Labour at or under smallJobMaxHours gets the
 *     small-job floor instead.
 *  2. MATERIALS SIT OUTSIDE THE FLOOR. Parts are billed at cost on top of
 *     whichever minimum applies. A minimum covers a tradesperson's time; using
 *     cable clips to help reach it charges twice for the same trip.
 *  3. ROUNDING, applied last, to the grand total, and only ever upward —
 *     rounding a quote down gives away margin.
 *
 * The shortfall is one visible line rather than inflated hours somewhere else:
 * the Builder should see exactly why the total moved.
 */
export function applyRateCardFloor(
  lineItems: DraftLineItem[],
  markupPct: number,
  rules: RateFloorRules
): DraftLineItem[] {
  const valueOf = (item: DraftLineItem) => Math.round(item.quantity * item.unit_cost_cents);
  const subtotal = lineItems.reduce((sum, item) => sum + valueOf(item), 0);
  if (subtotal <= 0) return lineItems;

  const materialsSubtotal = lineItems
    .filter(item => item.category === 'materials')
    .reduce((sum, item) => sum + valueOf(item), 0);
  const laborSubtotal = subtotal - materialsSubtotal;

  // Only genuinely hourly lines count toward the threshold. The adjustment line
  // this function adds is priced per job, so re-running is a no-op.
  const laborHours = lineItems
    .filter(item => item.category === 'labor' && HOUR_UNITS.has(item.unit.trim().toLowerCase()))
    .reduce((sum, item) => sum + item.quantity, 0);

  const isSmallJob =
    rules.smallJobMinCents != null &&
    rules.smallJobMaxHours != null &&
    laborHours > 0 &&
    laborHours <= rules.smallJobMaxHours;
  const floor = isSmallJob ? rules.smallJobMinCents : rules.serviceCallMinCents;

  const multiplier = 1 + markupPct / 100;
  // Labour splits two ways. Hourly lines are cost and get the margin; a line
  // priced from the Builder's book is already what a customer paid for that
  // work, so it is added as it stands. Marking it up is how $150 became $203.
  const markedLabor = lineItems
    .filter(item => item.category !== 'materials' && !item.at_customer_price)
    .reduce((sum, item) => sum + valueOf(item), 0);
  const fixedLabor = lineItems
    .filter(item => item.category !== 'materials' && item.at_customer_price)
    .reduce((sum, item) => sum + valueOf(item), 0);

  const laborTotal = Math.round(markedLabor * multiplier) + fixedLabor;
  // Under the tiered scheme the materials lines are already at customer price;
  // multiplying again would charge the materials markup twice.
  const materialsTotal = rules.materialsPreMarked
    ? materialsSubtotal
    : Math.round(subtotal * multiplier) - Math.round(laborSubtotal * multiplier);
  const total = laborTotal + materialsTotal;

  let target = total;
  let reason = '';
  if (floor && laborTotal < floor) {
    target = floor + materialsTotal;
    reason = isSmallJob
      ? `Small job minimum ($${dollars(floor)}) — under ${rules.smallJobMaxHours} hr of labour`
      : `Service call minimum ($${dollars(floor)})`;
  }

  // Rounding applies only to honestly-priced work. A floor is already a
  // deliberate round number the Builder chose; rounding on top of it adjusts
  // the price twice and overshoots what they said they charge — $125 + $13 of
  // clips became $175 against a $25 increment.
  const roundTo = reason ? null : rules.roundToCents;
  if (roundTo && roundTo > 0) {
    // Absorb the cent or two the markup arithmetic can leave behind. Without
    // this, a total of $150.01 counts as "past $150" and rounds up to $175 — so
    // every press of Draft again would climb another increment.
    const overshoot = target % roundTo;
    if (overshoot > 0 && overshoot <= ROUNDING_TOLERANCE_CENTS) {
      target -= overshoot;
    } else if (overshoot > 0) {
      target = Math.ceil(target / roundTo) * roundTo;
      if (!reason) reason = 'Rounded to the nearest booking increment';
    }
  }
  // Land on a whole dollar, but ONLY where a rule already moved the price. A
  // floor plus marked-up materials lands on an arbitrary cent — $158.33 — and
  // no contractor hands anyone a quote like that. Lifting the TARGET is
  // cent-exact; the old code chased the same guarantee by walking the subtotal
  // upward until its marked-up value happened to be whole, overshooting by up
  // to several dollars.
  //
  // An honestly-priced job with no floor and no rounding configured is left
  // exactly as it is. Rounding it here would add a stray few cents of its own
  // making, which is the opposite of the point.
  if (target > total) target = Math.ceil(target / 100) * 100;

  if (target <= total) return lineItems;

  // The adjustment is the difference, full stop — it is computed FROM the total,
  // so it must not then be fed back through the markup that produced the total.
  //
  // This used to solve the markup backwards for a subtotal whose marked-up value
  // cleared the target, then climb until that value landed on a whole dollar.
  // Both steps overshoot: a $195 labour total rounding toward a $25 increment
  // targeted $200, and the whole-dollar hunt walked past it to $203.00 — with
  // the line still labelled "Rounded to the nearest booking increment" on a
  // total that was not on an increment. Flagging the line as already-at-customer
  // -price makes the total land exactly on target and deletes the search.
  const shortfall = target - total;
  if (shortfall <= 0) return lineItems;

  return [
    ...lineItems,
    {
      category: 'labor',
      description: reason || 'Minimum charge adjustment',
      quantity: 1,
      unit: 'job',
      unit_cost_cents: shortfall,
      at_customer_price: true,
    },
  ];
}

/**
 * Draft an estimate for one lead. Ownership is verified before anything is read
 * or written. Returns the persisted draft; never sends anything to a client.
 */
export async function draftEstimateForLead(
  leadId: string,
  builderId: string,
  options: { overrideVisitGate?: boolean } = {}
): Promise<DraftEstimate> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('Estimate drafting is not configured.');
  const supabase = createAdminClient();

  const { data: lead } = await supabase
    .from('leads')
    .select('id, builder_id, category, note, status')
    .eq('id', leadId)
    .eq('builder_id', builderId)
    .maybeSingle();
  if (!lead) throw new Error('Lead not found.');

  // Spec Stage 2/3: a low-confidence read routes to a site visit rather than a
  // guessed price. The gate exists so the MODEL never volunteers a number it
  // can't justify — not to overrule the licensed contractor reading it.
  //
  // A Builder may override per lead. That is a different act from the AI
  // guessing: they can see the unknowns listed above, they often already know
  // the wall, and nothing here sends. Photos of interior work almost never
  // resolve stud locations, wall type, or concealed wiring, so without an
  // override the gate is unreachable for entire trades and Stage 3 never runs.
  const overriding = lead.status === 'needs_visit' && options.overrideVisitGate === true;
  if (lead.status === 'needs_visit' && !overriding) {
    throw new Error('This job needs a site visit before it can be priced.');
  }

  const { data: analysis } = await supabase
    .from('ai_analyses')
    .select('summary, structured_json, confidence')
    .eq('lead_id', leadId)
    .eq('builder_id', builderId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!analysis) throw new Error('Analyze the photos before drafting an estimate.');

  const { data: builder } = await supabase
    .from('builders')
    .select(
      'standard_rate_cents, specialty_rate_cents, service_call_min_cents, small_job_min_cents, small_job_max_hours, default_markup_pct, round_to_cents, materials_markup_bands, zip, output_format'
    )
    .eq('id', builderId)
    .maybeSingle();
  const rates = (builder ?? {}) as Partial<BuilderRates>;

  const priceBook = await getPriceBook(builderId);
  const priceBookBlock = formatPriceBook(priceBook);

  const markupPct = rates.default_markup_pct ?? FALLBACK_MARKUP_PCT;
  const standardRate = rates.standard_rate_cents ?? FALLBACK_STANDARD_RATE_CENTS;

  // Rate-card block. When the Builder has set rates, the model quotes with THEIR
  // numbers; otherwise it prices to the region and we say so plainly.
  const rateLines = [
    `- Standard labor rate: $${dollars(standardRate)}/hr${rates.standard_rate_cents ? '' : ' (regional default — this Builder has not set rates)'}`,
    rates.specialty_rate_cents
      ? `- Specialty/licensed labor rate: $${dollars(rates.specialty_rate_cents)}/hr (electrical, HVAC diagnosis, finish carpentry, anything needing a licensed hand)`
      : '',
    rates.service_call_min_cents
      ? `- Service call minimum: $${dollars(rates.service_call_min_cents)}${
          rates.small_job_min_cents && rates.small_job_max_hours
            ? `, or $${dollars(rates.small_job_min_cents)} for jobs of ${rates.small_job_max_hours} hr labour or less`
            : ''
        }. These are FLOORS, applied automatically after you answer, and they cover labour only — materials are billed on top. Price the work honestly and do NOT pad toward them; padding produces a total above the minimum, which is worse than a short honest quote.`
      : '',
    rates.round_to_cents
      ? `- Round each line total to the nearest $${dollars(rates.round_to_cents)}.`
      : '',
    rates.zip ? `- Market: ZIP ${rates.zip}. Price for THIS regional market, not national averages.` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const structured = analysis.structured_json as Record<string, unknown> | null;
  const list = (key: string) =>
    Array.isArray(structured?.[key]) ? (structured[key] as string[]).join('; ') : 'none noted';

  // The line count must follow the job, not a template. Asking for "3-6 scopes"
  // made a one-hour TV mount come back as five lines — lift the TV, check the
  // anchors, dress the cables, a contingency — each carrying its own price, for
  // a total no homeowner would accept. A quote's shape is a pricing decision.
  const formatRule =
    rates.output_format === 'itemized'
      ? 'OUTPUT FORMAT — ITEMIZED: list materials and labor separately. Use as many lines as the job genuinely has and no more.'
      : 'OUTPUT FORMAT — SCOPE-GROUPED: write the job the way a contractor writes a quote — the FEWEST lines the work actually has. A job one person finishes in a single visit is normally ONE line. Split only where a customer would expect separate prices (different trades, different days, or optional work they might decline). Never split one continuous task into its steps: setup, the work itself, testing, and cleanup belong on the same line. Put what is included in the description.';

  const prompt = `You are drafting an estimate for a contractor, from photos their customer submitted and the field read below. This is a DRAFT the contractor will review and edit — never sent to anyone automatically.

JOB
Category: ${lead.category || 'Not provided'}
Homeowner note: ${lead.note || 'Not provided'}

FIELD READ (from the job photos)
Summary: ${analysis.summary || 'none'}
Visible conditions: ${list('observed_conditions')}
Likely scope: ${list('likely_scope')}
Unknowns to confirm on site: ${list('unknowns')}
Safety concerns: ${list('safety_concerns')}
Read confidence: ${analysis.confidence ?? 'unknown'}

${priceBookBlock ? `${priceBookBlock}

` : ''}THIS CONTRACTOR'S RATES — for work the price book above does not cover:
${rateLines}

${formatRule}

REMEDY RULE — READ THIS BEFORE PRICING ANYTHING
Decide WHAT WORK TO DO before deciding what it costs. This is where estimates go
wrong, not the arithmetic. A photo of a damaged item supports several remedies,
and the cheapest defensible one is almost always the right quote:

  repair / adjust / re-secure  <  replace the part  <  replace the whole unit

Price the LEAST INVASIVE remedy the field read actually supports. A warped door
gets rehung, reinforced and re-hardwared before it gets torn out and replaced. A
customer who called about a door that sticks did not ask for a new door, and a
quote that answers a question they didn't ask loses the job.

Choose a fuller remedy ONLY when the read states the item is beyond repair —
rot, structural failure, a safety defect, something missing outright. "Damaged",
"warped", "worn" and "old" are repairable until the read says otherwise.

When a bigger fix is genuinely plausible, price the smaller one and describe the
alternative in notes: what would trigger it, and roughly what it would add. That
gives the customer the choice and protects the contractor when the door comes
off and the frame is rotten — without quoting the worst case up front.

PRICING RULES
- LABOR IS HOURS x RATE. Estimate how long the work takes a competent tradesperson who does this for a living, then set quantity = hours, unit = "hr", and unit_cost = the hourly rate above. Never invent a lump sum. If a task takes 45 minutes, that is 0.75 hr — not a $50 charge.
- Be honest about duration. Mounting a TV on an existing bracket is under an hour. Judge against how long the job really takes, not how many steps you can name.
- Quote materials at actual cost. Do NOT pre-apply markup or margin — the contractor applies ${markupPct}% themselves afterward. Adding it here would double-count.
- Price only work the field read supports. Do not invent scope you cannot see.
- Add a contingency line ONLY when an unknown could plausibly move the price by more than about 20%. Routine work does not get one.
- task_ref: set it to the exact task name when a line uses one of this contractor's own prices. Leave it as an empty string otherwise. Never put a comparable job's name in it.
- A PUNCHLIST PRICES ABOVE THE SUM OF ITS PARTS. Several small repairs in one visit is not several small jobs — it is setup, moving around the house, and drying time between each. When the work is many minor items, price the visit generously rather than adding up the cheapest possible line for each. This contractor charged $575 for a drywall punchlist that was mostly nail holes, and was right to.
- Disposal, cleanup and haul-away are PART OF THE JOB, not a separate charge. Include the time in the labour hours and say so in the description. Never write a standalone "haul away" or "disposal" line — a customer reads it as a surcharge for something they assumed was included.
- Never pad a small job to reach the service call minimum. Price the work honestly; the minimum is a floor applied afterward, not a target.
- Sanity check before answering: would this contractor's customer accept this number for this job? A short, simple job must come out short and simple.

SUMMARY RULE: project_summary describes ONLY the work — scope, location, materials. It is a line on a formal estimate, not a note to the customer. No pleasantries, no remarks about the client, no sales language.

Put assumptions, exclusions, and anything needing on-site confirmation in notes.${
    overriding
      ? `

LOW-CONFIDENCE READ: the photos did not clearly establish this job, and the contractor has asked for a starting point anyway. Price the most likely reading of the work, state every assumption you priced on in notes, and include a contingency line for the unknowns above. Do not pretend to a certainty the photos don't support.`
      : ''
  }`;

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const startedAt = Date.now();
  const response = await anthropic.messages.create({
    model: ESTIMATE_MODEL,
    // A scope-grouped estimate with descriptions, notes and assumptions runs
    // well past 2000 tokens. Hitting the cap truncates the JSON mid-string and
    // the whole draft is lost to a parse error — the model did the work and we
    // threw it away. Headroom is far cheaper than a failed draft.
    max_tokens: 8000,
    messages: [{ role: 'user', content: prompt }],
    output_config: { format: { type: 'json_schema', schema: DRAFT_SCHEMA } },
  });

  // Truncation produces invalid JSON whose parse error ("Unterminated string in
  // JSON at position …") tells a Builder nothing. Name the real cause.
  if (response.stop_reason === 'max_tokens') {
    throw new Error('The estimate came back too long to read. Try again — if it keeps happening, shorten the job note.');
  }

  const text = response.content
    .filter((block): block is Anthropic.Messages.TextBlock => block.type === 'text')
    .map(block => block.text)
    .join('');

  console.log(`estimate-draft: ${Date.now() - startedAt}ms, model ${ESTIMATE_MODEL}`);

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Sturdy could not read the estimate it generated. Try again.');
  }
  const parsedDraft = parseDraft(parsed);
  // The minimum and rounding are the contractor's rules, applied in code rather
  // than asked of the model. See applyRateCardFloor.
  // Three transformations before the floor, in this order for a reason:
  //
  //  1. absorbDisposal folds haul-away hours into the labour they belong to.
  //  2. applyMaterialsMarkup moves materials from cost to customer price.
  //  3. applyPriceBook has the LAST word. A book price is already what the
  //     customer pays, so it must overwrite a marked-up materials line rather
  //     than be marked up again — the Builder's own number is the final answer,
  //     not an input to further arithmetic. It needs the markup to decide
  //     whether the hours on the line would out-bill the book price.
  //
  // Then the floor compares the real, final numbers.
  const bands = parseBands(rates.materials_markup_bands);
  const priced = applyPriceBook(
    applyMaterialsMarkup(absorbDisposal(parsedDraft.line_items), bands),
    priceBook,
    Number(markupPct)
  );
  const draft = {
    ...parsedDraft,
    line_items: applyRateCardFloor(priced, Number(markupPct), {
      serviceCallMinCents: rates.service_call_min_cents,
      smallJobMinCents: rates.small_job_min_cents,
      smallJobMaxHours: rates.small_job_max_hours,
      roundToCents: rates.round_to_cents,
      materialsPreMarked: true,
    }),
  };

  // Persist: estimate header first, then line items. On line-item failure roll the
  // header back by hand rather than leaving an empty estimate (no wrapping txn
  // over PostgREST — a single-RPC insert is the Phase 2 hardening).
  // Carry the override onto the estimate itself. Whoever reads this later —
  // including the Builder in three weeks — should see that it was priced past a
  // read that asked for a site visit, without having to reconstruct why.
  const notes = overriding
    ? `Priced from a low-confidence photo read at the contractor's request; a site visit was recommended. Confirm the assumptions below before sending.\n\n${draft.notes}`.trim()
    : draft.notes;

  const { data: estimate, error: estErr } = await supabase
    .from('estimates')
    .insert({
      builder_id: builderId,
      lead_id: leadId,
      project_summary: draft.project_summary,
      notes,
      markup_pct: markupPct,
      status: 'draft', // approval gate — never 'final' from here
    })
    .select('id')
    .single();
  if (estErr || !estimate) throw new Error('Could not save the draft estimate.');
  const estimateId = estimate.id as string;

  const { error: itemsErr } = await supabase.from('line_items').insert(
    draft.line_items.map((item, position) => ({
      estimate_id: estimateId,
      builder_id: builderId,
      category: item.category,
      description: item.description,
      quantity: item.quantity,
      unit: item.unit,
      unit_cost_cents: item.unit_cost_cents,
      cost_cents: item.cost_cents ?? null,
      at_customer_price: item.at_customer_price === true,
      task_ref: item.task_ref ?? null,
      position,
    }))
  );
  if (itemsErr) {
    await supabase.from('estimates').delete().eq('id', estimateId).eq('builder_id', builderId);
    throw new Error('Could not save the draft estimate.');
  }

  await supabase
    .from('leads')
    .update({ status: 'estimated' })
    .eq('id', leadId)
    .eq('builder_id', builderId);

  // Which prices are actually earning their place in the book. Never allowed to
  // fail a draft — the estimate is the work, the tally is bookkeeping.
  const usedIds = matchedTaskIds(draft.line_items, priceBook);
  if (usedIds.length > 0) {
    try {
      await supabase
        .from('builder_tasks')
        .update({ last_used_at: new Date().toISOString() })
        .in('id', usedIds)
        .eq('builder_id', builderId);
    } catch (error) {
      console.error('price-book usage update failed:', error);
    }
  }

  const subtotal_cents = draft.line_items.reduce(
    (sum, item) => sum + Math.round(item.quantity * item.unit_cost_cents),
    0
  );

  return {
    estimateId,
    project_summary: draft.project_summary,
    notes,
    markup_pct: Number(markupPct),
    line_items: draft.line_items,
    subtotal_cents,
  };
}
