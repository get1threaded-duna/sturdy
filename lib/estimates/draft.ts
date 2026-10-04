import Anthropic from '@anthropic-ai/sdk';
import { createAdminClient } from '@/lib/supabase/admin';
import { applyPriceBook, formatPriceBook, getPriceBook, leakedTaskNames, matchedTaskIds } from '@/lib/pricing/price-book';
import { markedUpUnitCostCents, parseBands, type MarkupBand } from '@/lib/pricing/materials';
import { estimateTotalCents } from '@/lib/pricing/total';
import { calculateDepositCents, DEFAULT_DEPOSIT_POLICY_CENTS } from '@/lib/deposit';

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
  requires_multiple_visits: boolean;
  deposit_percent: number;
  deposit_amount_cents: number;
};

// Types, enums, required, additionalProperties only — structured outputs reject
// size/range keywords (maxItems, minLength, maxLength, minimum, ...) with a 400.
// parseDraft enforces the real bounds at runtime.
export const DRAFT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['project_summary', 'line_items', 'notes', 'considered_tasks'],
  properties: {
    project_summary: { type: 'string' },
    notes: { type: 'string' },
    // Every price-book task that could plausibly apply to this job and was NOT
    // priced, with the reason. Required, so leaving work out costs the model a
    // sentence it has to justify. A job that genuinely needs one task returns
    // an empty array, and that is a claim rather than a silence.
    considered_tasks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['task_ref', 'reason'],
        properties: {
          task_ref: { type: 'string' },
          reason: { type: 'string' },
        },
      },
    },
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
  deposit_threshold_cents: number | null;
  deposit_percent: number | null;
};

export type DraftRateOverrides = Partial<BuilderRates>;

export type DraftEstimateOptions = {
  overrideVisitGate?: boolean;
  requiresMultipleVisits?: boolean;
  /** Per-request bridge for the legacy homepage rate card. Pricing logic stays here. */
  rateOverrides?: DraftRateOverrides;
};

const dollars = (cents: number) => (cents / 100).toFixed(2);

// A marked-up integer subtotal usually cannot land exactly on a $25 boundary —
// with a 30% markup most multiples of 2500 are unreachable from any whole
// number of cents. Quotes are therefore lifted to the next whole DOLLAR, which
// can sit up to $1 above the increment. Treat that band as on-increment, or
// each press of Draft again would round up again and climb forever.


/** A price-book task the estimator looked at and chose not to quote. */
export type ConsideredTask = { task_ref: string; reason: string };

/** Parse and clamp the model's output. Never trust it straight into the DB. */
export function parseDraft(value: unknown): {
  project_summary: string;
  notes: string;
  line_items: DraftLineItem[];
  considered_tasks: ConsideredTask[];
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

  // An exclusion with no reason is the silence this field exists to prevent,
  // so both halves must be present or the entry is dropped rather than shown
  // to the Builder as a bare task name.
  const considered: ConsideredTask[] = [];
  const rawConsidered = Array.isArray(raw.considered_tasks) ? raw.considered_tasks : [];
  for (const entry of rawConsidered) {
    if (!entry || typeof entry !== 'object') continue;
    const it = entry as Record<string, unknown>;
    const task_ref = typeof it.task_ref === 'string' ? it.task_ref.trim().slice(0, 200) : '';
    const reason = typeof it.reason === 'string' ? it.reason.trim().slice(0, 500) : '';
    if (!task_ref || !reason) continue;
    considered.push({ task_ref, reason });
  }

  return {
    project_summary: typeof raw.project_summary === 'string' ? raw.project_summary.trim() : '',
    notes: typeof raw.notes === 'string' ? raw.notes.trim() : '',
    line_items: line_items.slice(0, 20),
    considered_tasks: considered.slice(0, 12),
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
  /**
   * One minimum for rolling a truck, applied to hourly labour only. The
   * small-job second floor and the $25 booking increment are gone: both were
   * compensating for hourly pricing, and the Builder's invoices price by task.
   */
  jobMinCents?: number | null;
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
 * Apply the Builder's job minimum.
 *
 * It was previously only described to the model, which is the wrong place for
 * it: a prompt can be reasoned past, and a real draft came back at $97 against
 * a $145 minimum. A contractor's floor is arithmetic.
 *
 * WHAT THIS USED TO DO, and why most of it is gone. It carried two floors
 * (service-call and small-job), rounding to a $25 booking increment, and a
 * search that solved the markup backwards for a whole-dollar total. Invoice
 * #798 is four task lines — $575, $125, $175, $175 — totalling their plain
 * sum: $1,050. No increment, no adjustment line, nothing to round. The
 * machinery was compensating for hourly pricing, and hourly is now the
 * fallback rather than the default.
 *
 * Two rules remain:
 *
 *  1. ONE JOB MINIMUM, and it applies ONLY to hourly-priced labour. A book
 *     price is what the Builder charges for that task; lifting an $85 handle
 *     install to a $145 minimum would override his own price, which is the
 *     error this whole effort exists to stop. The minimum protects against the
 *     model guessing low on work it had to price from scratch — a book task
 *     needs no such protection.
 *  2. MATERIALS SIT OUTSIDE IT. Parts are billed on top of the minimum. A
 *     minimum covers a tradesperson's time; using cable clips to help reach it
 *     charges twice for the same trip.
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

  const multiplier = 1 + markupPct / 100;
  // Labour splits two ways. Hourly lines are cost and get the margin; a line
  // priced from the Builder's book is already what a customer paid for that
  // work, so it is added as it stands. Marking it up is how $175 became $203.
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

  // WHETHER the minimum engages turns on hourly work; WHAT it measures is the
  // whole labour total.
  //
  // It engages only when some labour was priced from scratch. A quote built
  // entirely from the book is already at the Builder's own prices — lifting an
  // $85 handle install to a $145 minimum would be this code overruling him,
  // which is the failure the price book exists to prevent.
  //
  // Once engaged it measures labour including book tasks and any adjustment
  // already added. Measuring only the hourly part would double-count on a mixed
  // quote ($85 task + $27 of hours billed as $145 + $85) and, because the
  // adjustment line is itself a final price, would never see its own work —
  // every redraft would staple on another minimum.
  const floor = rules.jobMinCents;

  let target = total;
  let reason = '';
  if (floor && markedLabor > 0 && laborTotal < floor) {
    target = floor + materialsTotal;
    reason = `Job minimum ($${dollars(floor)})`;
  }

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
  options: DraftEstimateOptions = {}
): Promise<DraftEstimate> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('Estimate drafting is not configured.');
  const supabase = createAdminClient();

  const { data: lead } = await supabase
    .from('leads')
    .select('id, builder_id, category, note, status, requires_multiple_visits')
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
      'standard_rate_cents, specialty_rate_cents, service_call_min_cents, small_job_min_cents, small_job_max_hours, default_markup_pct, round_to_cents, materials_markup_bands, zip, output_format, deposit_threshold_cents, deposit_percent'
    )
    .eq('id', builderId)
    .maybeSingle();
  const rates = {
    ...((builder ?? {}) as Partial<BuilderRates>),
    ...(options.rateOverrides ?? {}),
  } as Partial<BuilderRates>;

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
      ? `- Job minimum: $${dollars(rates.service_call_min_cents)}. This is a FLOOR on hourly work, applied automatically after you answer, and it covers labour only — materials are billed on top. It does NOT apply to price-book tasks, which are already this contractor's price. Price the work honestly and do NOT pad toward it; padding produces a total above the minimum, which is worse than a short honest quote.`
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
- PRICE BY TASK FIRST. This contractor's invoices are lists of named tasks at
  fixed prices, one line each, and the total is their plain sum. Invoice #798
  reads: drywall repairs $575, gutter repair $125, storage door $175, door prep
  and paint $175, total $1,050. There is no hourly rate anywhere on it. When the
  work matches a task in the price book above, that task IS the line: set
  task_ref, quantity 1, unit "job".
- COVER THE WHOLE JOB. This is the single most common failure, and it costs
  this contractor more than any mispriced line. One job usually needs SEVERAL
  tasks. The shed door on invoice #798 was a rehang AND a prep-and-paint — two
  lines, $350 together — on one door. Restoring something to working order
  normally means repairing it and then finishing it: a door that is rehung is
  often also bare wood that needs priming and painting; a wall that is patched
  is also a wall that needs sanding and paint.
- "THE CUSTOMER DID NOT ASK FOR IT" IS NOT A REASON TO LEAVE FINISHING WORK OUT.
  A homeowner asks for the problem solved, not for a list of trades. They say
  "the door won't close"; they do not say "rehang it, then prime and paint the
  bare wood". Deciding what solving it takes is the contractor's job, which is
  why they are being paid. This contractor quotes the finishing work, and the
  customer declines it if they do not want it — declining is their choice to
  make, and they cannot make it on a line nobody showed them.
  Exclude finishing ONLY when the read shows it is not needed: the surface is
  already painted and sound, or the item is not one that gets finished at all.
- ACCOUNT FOR EVERY TASK YOU DID NOT PRICE. Walk the price book above and find
  every task that could plausibly apply to this job. Price the ones the work
  needs. For each of the rest, put an entry in considered_tasks naming the task
  and saying in one sentence why it does not apply here — the photos show it is
  already done, the customer did not ask for it, the read does not support it.
  You may not leave a plausible task out of both lists. If the job genuinely
  needs one task and nothing else, return an empty considered_tasks array and
  stand behind it.
- HOURS ARE THE FALLBACK, not the default. Use them only for work no task in the
  book covers. Then set quantity = hours, unit = "hr", unit_cost = the hourly
  rate above, and be honest about duration: 45 minutes is 0.75 hr, and mounting
  a TV on an existing bracket is under an hour. If the book is empty, everything
  is hourly and that is expected.
- Quote materials at ACTUAL COST, meaning the till price the contractor pays —
  SALES TAX INCLUDED. In MD and VA a contractor improving real property is the
  consumer of the materials: they pay tax at the register and charge the
  customer none, so that tax is part of their cost and nothing recovers it
  later. A pre-tax figure quietly loses them the tax and their margin on it.
  Do NOT pre-apply markup or margin on top — the contractor applies ${markupPct}%
  themselves afterward, and adding it here would double-count. Most jobs need no
  materials line at all: small consumables are already inside the task price.
- Price only work the field read supports. Do not invent scope you cannot see.
- Add a contingency line ONLY when an unknown could plausibly move the price by more than about 20%. Routine work does not get one.
- task_ref: set it to the exact task name when a line uses one of this contractor's own prices. Leave it as an empty string otherwise. Never put a comparable job's name in it.
- A PUNCHLIST PRICES ABOVE THE SUM OF ITS PARTS. Several small repairs in one visit is not several small jobs — it is setup, moving around the house, and drying time between each. When the work is many minor items, price the visit generously rather than adding up the cheapest possible line for each. This contractor charged $575 for a drywall punchlist that was mostly nail holes, and was right to.
- Disposal, cleanup and haul-away are PART OF THE JOB, not a separate charge. Include the time in the labour hours and say so in the description. Never write a standalone "haul away" or "disposal" line — a customer reads it as a surcharge for something they assumed was included.
- Never pad a small job to reach the service call minimum. Price the work honestly; the minimum is a floor applied afterward, not a target.
- Sanity check before answering: would this contractor's customer accept this number for this job? A short, simple job must come out short and simple.

SUMMARY RULE: project_summary describes ONLY the work — scope, location, materials. It is a line on a formal estimate, not a note to the customer. No pleasantries, no remarks about the client, no sales language.

NOTES RULE — THE CUSTOMER READS THIS. notes is printed on the quote the
homeowner opens. Put assumptions, exclusions, and anything needing on-site
confirmation there, in the voice of a contractor writing to a client.

Two things must never appear in notes:

  1. THE PRICE BOOK AS A BOOK. Never name a task as a catalogue entry, and
     never reveal the pricing logic behind it. No "ceiling", no "comparable",
     no "task", no "price book", no reference to what this contractor charges
     for other jobs. A customer must not be able to read this quote and
     reconstruct the contractor's rate sheet.
  2. ANYTHING YOU PUT IN considered_tasks. Work you decided against is the
     contractor's reasoning, and it goes in that field alone. Naming a price
     for work the customer is NOT being charged for reads as a charge, and
     invites them to negotiate against a number that was never on offer.

A contingency IS allowed, and is good practice — say plainly what would change
the price and roughly what it would add: "If the frame behind the siding turns
out to be rotted, repairing it would add around $325." That is a warning about
this job. "Door Frame / Jamb Repair ($325)" is a line from a rate sheet, and
"priced similarly to the $400 pre-hung door ceiling" is internal pricing
policy. Write the first; never the second.${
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
  // The job minimum is the contractor's rule, applied in code rather than asked
  // of the model. See applyRateCardFloor.
  //
  // Three transformations before the floor, in this order for a reason:
  //
  //  1. absorbDisposal folds haul-away hours into the labour they belong to.
  //  2. applyMaterialsMarkup moves materials from cost to customer price.
  //  3. applyPriceBook has the LAST word and always wins. A book price is what
  //     the customer pays, so it overwrites whatever came before it — including
  //     a marked-up materials line — and is never an input to further
  //     arithmetic.
  //
  // Then the floor compares the real, final numbers.
  const bands = parseBands(rates.materials_markup_bands);
  const priced = applyPriceBook(
    applyMaterialsMarkup(absorbDisposal(parsedDraft.line_items), bands),
    priceBook
  );
  const draft = {
    ...parsedDraft,
    line_items: applyRateCardFloor(priced, Number(markupPct), {
      // service_call_min_cents is the one job minimum now. small_job_min_cents,
      // small_job_max_hours and round_to_cents stay on the rate card (forward-
      // only migrations, and the settings UI still writes them) but no longer
      // shape a price — the task model made both rules unnecessary.
      jobMinCents: rates.service_call_min_cents,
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

  // Work the estimator decided against, kept OUT of `notes` because notes go to
  // the homeowner and a price beside a task they are not being charged for
  // reads as a price. Only entries the book actually contains survive: a
  // hallucinated task name is not a scope decision, and showing one would send
  // the Builder looking for a price that does not exist.
  const bookNames = new Map(priceBook.map(t => [t.name.trim().toLowerCase(), t]));
  const excluded = draft.considered_tasks
    .map(c => ({ task: bookNames.get(c.task_ref.trim().toLowerCase()), reason: c.reason }))
    .filter((c): c is { task: (typeof priceBook)[number]; reason: string } => c.task != null);
  // A leak into `notes` is worth interrupting the Builder for: that text is
  // printed on the customer's quote, and once sent it cannot be recalled. The
  // warning goes first, above the exclusions, because it is the only line here
  // that needs acting on before pressing Send.
  const leaked = leakedTaskNames(notes, priceBook, draft.line_items.map(i => i.task_ref));
  const scopeRows = excluded.map(
    c => `${c.task.name} ($${dollars(c.task.price_cents)}) — ${c.reason}`
  );
  if (leaked.length > 0) {
    scopeRows.unshift(
      `⚠ The customer-facing notes name ${leaked.join(', ')} — work this quote does not charge for. Edit the notes before sending; a price the customer isn't buying invites them to negotiate against it.`
    );
  }
  const scope_notes = scopeRows.length ? scopeRows.join('\n') : null;

  const requiresMultipleVisits =
    options.requiresMultipleVisits ?? lead.requires_multiple_visits === true;
  const totalCents = estimateTotalCents(draft.line_items, Number(markupPct));
  const deposit = calculateDepositCents(totalCents, requiresMultipleVisits, {
    thresholdCents:
      rates.deposit_threshold_cents ?? DEFAULT_DEPOSIT_POLICY_CENTS.thresholdCents,
    percentage: rates.deposit_percent ?? DEFAULT_DEPOSIT_POLICY_CENTS.percentage,
  });

  const { data: estimate, error: estErr } = await supabase
    .from('estimates')
    .insert({
      builder_id: builderId,
      lead_id: leadId,
      project_summary: draft.project_summary,
      notes,
      scope_notes,
      markup_pct: markupPct,
      requires_multiple_visits: requiresMultipleVisits,
      deposit_threshold_cents: deposit.thresholdCents,
      deposit_percent: deposit.percentage,
      deposit_amount_cents: deposit.amountCents,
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
    .update({ status: 'estimated', requires_multiple_visits: requiresMultipleVisits })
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
    requires_multiple_visits: requiresMultipleVisits,
    deposit_percent: deposit.percentage,
    deposit_amount_cents: deposit.amountCents,
  };
}
