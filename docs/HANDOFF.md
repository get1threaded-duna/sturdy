# Handoff — picking Sturdy up on another platform

Everything needed to continue this work from Claude Code CLI, another machine,
claude.ai, Cursor, or a fresh session. Nothing here lives only in chat history.

## 0. Resume here — live state, 2026-09-15

Everything below this section is durable reference. THIS section is the
short-lived "what was I in the middle of", and it is the only part that goes
stale. Fix it or delete it when the work below is done.

### Nothing is in flight

The domain swap is finished (§6b). Migrations `0010`–`0013` are applied. The
price book is seeded and corrected. `main` is at `ea809ca` and deployed.

### The one thing awaiting a verdict

**Redraft the Colleen shed door and read the notes.** PR #52 shipped minutes
before this was written and has not been seen in a live draft. What to check:

- The contingency should read like a warning about that job — "if the frame
  behind the siding turns out to be rotted, repairing it would add around
  $325" — and NOT name a task off the rate sheet.
- Prep & paint should appear **once**, in the builder-only section, not in both.
- A `⚠` line at the top of "Not priced · only you see this" means the prompt
  did not hold and `leakedTaskNames()` caught it. That is the backstop working,
  not a failure — but it means the prompt needs another pass.

### The open judgement call, which is the Builder's and not the code's

Invoice #798 billed the shed door as **two** tasks: rehang $175 + prep & paint
$175 = $350. The estimator prices the rehang alone and explains in
`considered_tasks` that paint was not requested. That reasoning is defensible
and it is now visible. **If the Builder would have quoted paint anyway**, the
model is reading "not requested" too strictly and the prompt should tell it
that restoring something to working order normally includes finishing it.
That is a one-line prompt change, and it should be made on the Builder's word
rather than guessed at.

### What shipped 2026-09-14/15

Four PRs, all merged and deployed. The thread: a $942.50 estimate for a job the
Builder invoiced at $175.

- **#49 Price by task, not by the hour.** The engine was built hourly-first with
  the price book bolted on as an override; #798 shows this business bills four
  task lines whose plain sum IS the total. Book price now always wins, one job
  minimum replaces two floors, $25 rounding and the whole-dollar backsolve are
  deleted. Migration `0012` (`line_items.at_customer_price`, `task_ref`).
- **#50 Stop claiming a markup that was not applied.** The total read
  "incl. 30% on labour" on a quote where nothing was marked up.
- **#51 Make leaving work out cost something.** `considered_tasks` is a required
  schema field. Migration `0013` (`estimates.scope_notes`, builder-only).
- **#52 Keep the price book out of the customer's quote.** Notes were naming
  rate-sheet entries and prices for work nobody was buying.

### Three lessons worth not relearning

1. **A prompt rule cannot enforce anything the output does not have to say.**
   #49 added "cover the whole job" and the very next draft ignored it. An
   omission cost the model nothing — silence and a decision produced identical
   JSON. #51 worked because it made the model write the decision down.
2. **A price off a paid invoice is a FINAL price, never a cost basis.** Every
   arithmetic bug this session was some version of multiplying one again.
3. **Check what is deployed before diagnosing behaviour.** Two rounds were spent
   on a draft produced by unmerged code and an unreseeded book. The tell is
   cheap: if "Rounded to the nearest booking increment" appears at all, the code
   is older than #49.

## 1. Get the code

```bash
git clone https://github.com/get1threaded-duna/forge-mvp.git
cd forge-mvp
npm install
```

Repo is `forge-mvp`; the product is branded **Sturdy** (package name `sturdy-app`).

## 2. Secrets you must supply

Create `.env.local` in the repo root — git-ignored, never commit it. Shape is in
`.env.example`:

| Variable | Where to get it |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | same page |
| `SUPABASE_SERVICE_ROLE_KEY` | same page (**Reveal**) — server-only, bypasses RLS |
| `ANTHROPIC_API_KEY` | console.anthropic.com |
| `GROQ_API_KEY` | console.groq.com (Whisper transcription) |
| `RESEND_API_KEY` | Resend → API Keys (Sending access). Without it lead notifications are simply off; intake still works |
| `RESEND_FROM` | e.g. `Sturdy <noreply@getsturdy.app>` — must be on a domain verified in Resend |
| `NEXT_PUBLIC_APP_URL` | `https://app.getsturdy.app` — the apex is the marketing Worker, see §6b. Email links are built from it; a relative link is useless in an inbox |
| `STRIPE_*` | Stripe dashboard — only needed for billing/Stage 5 |

Vercel holds its own copy under Project → Settings → Environment Variables.
Adding one there requires a redeploy to take effect.

**Vercel scopes each variable to Production / Preview / Development
independently.** A variable added for Production only is `undefined` in every PR
preview, and Supabase-backed pages (`/leads`, `/leads/[id]`, `/p/[slug]`,
`/billing`) return a bare "A server error occurred" there while production works
fine. Tick **Preview** on every Supabase and AI key. The clients now throw a
message naming the missing variable, so the Vercel function log identifies it.

## 3. Run it

```bash
npm run dev      # http://localhost:3000
npm test         # vitest unit suite
npm run build    # production build (the real CI gate)
npm run lint     # ~19 pre-existing errors in app/page.tsx — known, unrelated
```

Key routes: `/` (Builder estimate app) · `/login` (emailed code or link) ·
`/leads` (lead inbox) · `/leads/new` (Builder-created lead) ·
`/p/<builder-slug>` (client intake) · `/billing`.

## 4. Supabase

Project ref `iufrjvftpgbpmqihfbsx`. Migrations live in `supabase/migrations/` and
are **not** auto-applied.

- Applied so far: `0001_identity` → `0013_scope_notes` (all live). The price-book
  seed has been run, and the shed-door task corrected to $175.
- `supabase/seed/` holds tenant data, not schema. It is deliberately outside
  `migrations/`: `supabase db reset` must not invent one business's prices.
- `0006_builder_rates` added the Builder rate card to `builders`
  (`standard_rate_cents`, `specialty_rate_cents`, `service_call_min_cents`,
  `default_markup_pct`, `round_to_cents`, `zip`, `output_format`) and `lead_id`
  on `estimates`. **All rate columns are integer cents** — $145 is `14500`, not
  `1450`. Verify with `select standard_rate_cents, specialty_rate_cents,
  service_call_min_cents from builders;` before trusting a draft's numbers.
- Storage: private bucket **`lead-photos`** (no storage policies — service role only).
- To apply a new migration: Supabase dashboard → **SQL Editor** → New query →
  paste the file → **Run**. Run migrations in filename order, once each.
- CLI alternative: `brew install supabase/tap/supabase && supabase link
  --project-ref iufrjvftpgbpmqihfbsx && supabase db push`.

RLS keys on `builder_id` everywhere, resolved via the `current_builder_id()`
SECURITY DEFINER helper (a login → `profiles.builder_id` → `builders.id`).

## 5. Context an agent should load first

1. `CLAUDE.md` + `AGENTS.md` — repo instructions. **This Next.js (16.2.7) differs
   from most training data**: `params`/`cookies()` are async, middleware is
   `proxy.ts`. Read `node_modules/next/dist/docs/` before writing framework code.
2. The **`sturdy-client-portal` skill** — ground truth for the portal: all 10
   stages, the data model (§4), tiers (§5), build phases (§6). If that skill
   isn't installed on the new platform, the spec is what governs; port it over.

## 6. Where the work stands

Phase 1 = Stages 1–5 (the money loop).

| Stage | State |
|---|---|
| 1 · Photo intake | **Done, two doors.** `/p/[builderSlug]` + `POST /api/intake` for homeowners (anonymous, rate limited), and `/leads/new` + `POST /api/leads` for the Builder (session-scoped, no limit) — most contractor work arrives by phone or referral and never touches a form. Both call `lib/leads/create.ts`, so the rows are identical and cannot drift. Builder inbox at `/leads`. |
| 2 · AI analysis | **Done.** Intake schedules Claude vision after responding; the authenticated lead detail can retry. Results persist to `ai_analyses` (summary, structured_json, **confidence**, model version). Confidence below 0.65 or a model-recommended visit → `needs_visit`; no pricing is generated. `/leads/[id]` renders observations, likely scope, unknowns, safety flags, and next step. |
| 3 · Draft estimate | **Done, and grounded in the Builder's real prices** — see §6e and §6f. A Builder can override the site-visit gate per lead ("Draft anyway"); the gate stops the model volunteering a price, not the licensed human. Floors, rounding and markup are enforced in `applyRateCardFloor`, not asked of the model. `POST /api/leads/[id]/estimate` (Builder-auth only) turns the Stage 2 read into line items priced off the Builder's rate card, falling back to regional defaults when unset. Writes `estimates` + `line_items` (integer cents) with `status='draft'` and flips the lead to `estimated`. **Nothing auto-sends** — there is no send path in this code. A `needs_visit` lead is refused, not guessed at. Rendered on `/leads/[id]`. |
| 4 · Quote page | **Done.** Public `/p/[builderSlug]/j/[quoteSlug]`, no login, warm/light portal styling. Reads through `get_public_quote` (SECURITY DEFINER, migration `0008`) so the route holds no elevated credential; unknown/unsent/expired slugs are all a bare 404. `public_slug` is 16 CSPRNG bytes — the slug *is* the credential. Views are counted in `after()`. The Builder gate is `SendQuoteButton`: it confirms, then hands back a link to copy — Sturdy never messages a customer on a contractor's behalf. |
| 5 · Acceptance | **Done, minus the deposit.** Typed-name signature + timestamp + IP, photo consent captured at acceptance (spec Stage 5/8), and an "ask for changes" path so a customer who wants something different doesn't just go silent. `accept_quote` (migration `0009`) locks the row with `FOR UPDATE`, so a double-tap accepts once and creates one job; it flips the lead to `accepted` and inserts the `jobs` row that Stages 6–10 hang off. The acceptance hash is computed **server-side** from the quote as the DB returns it — a browser-supplied hash would defeat the point of recording one. The Builder sees opened-count, signature, consent, and any change request on `/leads/[id]`. |
| 5b · Stripe deposit | **Deliberately not built.** Needs Connect onboarding and a decision on how money is taken. Half-built payments are worse than none. |

Pilot gate: **10 real No Worries jobs end-to-end** before opening to other Builders.

Not built, and needed before a real invoice can leave Sturdy: **there is no
invoice anywhere in the schema** (`grep -rn invoice supabase/migrations/` returns
nothing), and **no sales tax handling at all**. No Worries works MD, DC and VA —
three jurisdictions — and two of the 40 invoices apply tax at 6.0% and 6.3%. An
invoice that cannot add tax is not a finished invoice. Both are Stage 6/7.

## 6a. Open work, in priority order

1. **Decide the prep-&-paint question** (§0). One line of prompt, but it needs
   the Builder's word, not a guess.
2. **Invoicing + sales tax** (Stage 6/7). Nothing in the schema — `grep -rn
   invoice supabase/migrations/` returns nothing — and no tax handling at all.
   No Worries works MD, DC and VA; two of the 40 invoices apply tax at 6.0% and
   6.3%. **Next invoice number is 799.** An invoice that cannot add tax is not a
   finished invoice, and this is now the largest missing piece of the money loop.
3. **Stripe deposit** (Stage 5b) — blocked on a Builder decision, not on code.
   5 of 40 past invoices carry a prior payment and the Builder's own notes say
   *"50% deposit required before scheduling."*
4. **Confirm the job minimum.** One floor now, read from
   `builders.service_call_min_cents`. The rate card says $145, but invoice #753
   was a complete job at $65 — so either the floor is wrong or #753 was an
   exception. `small_job_min_cents`, `small_job_max_hours` and `round_to_cents`
   still exist on the table and are still written by settings, but no longer
   shape any price.
5. **Price book UI + write-back.** 24 tasks were seeded by hand from invoices.
   There is no screen to add, edit or retire one, and an accepted quote does not
   feed its prices back. `builder_tasks.times_used` and `last_used_at` exist and
   `last_used_at` is maintained; `times_used` is never incremented.
6. **The legacy `/` route.** Still the old hourly engine with a margin slider and
   an ESTIMATE/INVOICE toggle — no price book, no floors, flat 30% on materials.
   It produced the $514 and $253 drafts that cost two rounds of diagnosis this
   session. Three options: point it at the same engine, keep patching it, or
   retire it for a marketing landing page. It also holds all ~19 lint errors.
7. **Branch hygiene — already done, and the trap that makes it look otherwise.**
   An earlier version of this document said "~35 stale branches, all merged or
   superseded". That was wrong twice over: there were never 35, and acting on
   the list would have destroyed live work.

   Audited 2026-09-15. The repository deletes head branches automatically on
   merge, so **nothing needed deleting** — every merged branch was already gone.
   What remains is 10 branches plus `main`, and none of them is safe to remove
   without a decision:

   - `feat/followup-ladder` — six commits, the newest 46 minutes old at audit
     time. **Active work from another session.**
   - `vercel-agent/fix-rate-card-build` — PR **#15 is still open**.
   - `claude/handoff-tick-app-url`, `vercel-agent/fix-rate-card-form-type`,
     `claude/scroll-landing-page-concepts-acq40w`,
     `claude/agent-tui-openrouter-rql6ux`,
     `claude/duna-founder-operating-doc-ddnap1`,
     `claude/llm-telemetry-migration-9evwhi`,
     `claude/opencode-install-script-yfj5md` — each carries unmerged commits
     that exist nowhere else. Mostly one-commit experiments, probably
     disposable, but deleting one loses the only copy. The Builder decides.
   - `claude/claude-md-documentation-jau2gk` — the designated working branch.

   **Three ways to get this audit wrong**, all of which happened:

   - `git branch -r` reads LOCAL remote-tracking refs, which go stale the
     moment a branch is deleted on the server. `git fetch --prune` first, and
     do not suppress its output — a silenced failure is what produced a delete
     list of eight branches that no longer existed. To be certain, ask GitHub:
     `GET /repos/:owner/:repo/branches`.
   - A squash-merged PR leaves its branch as a NON-ancestor of `main`, so
     `git branch --merged` reports nothing useful and every branch looks
     unmerged. That is almost certainly where "~35" came from. The real tests
     are the PR's `merged_at` and `git log origin/main..origin/<branch>`.
   - Deletion is refused in the Claude Code remote environment anyway — both
     `git push --delete` and `DELETE /git/refs/heads/...` return 403 *"Write
     access to this GitHub API path is not permitted through this proxy."* It
     has to be a human, or a session without that proxy.

## 6b. Hosts and domains

**Canonical host: `https://app.getsturdy.app`.** Reverted 2026-09-10.

The apex belongs to the MARKETING SITE, which is a Cloudflare Worker
(`sturdy1`). On 2026-08-13 the apex was repointed at Vercel on the reasoning
that a quote link texted to a homeowner should carry the shortest, most
trustworthy host — which was true, but the apex was already occupied. Both
hostnames ended up serving the app and the marketing site had nowhere to live.
Marketing owns the apex; the app takes the subdomain.

- `getsturdy.app` → Cloudflare Worker `sturdy1` (marketing). Cloudflare answers
  before Vercel ever sees the request, which is why the Worker silently wins any
  fight over the apex. If the apex serves the wrong thing, check Worker routes
  FIRST — DNS will look correct while the Worker overrides it.
- `app.getsturdy.app` → the Next.js app on Vercel. It previously held a 308
  redirect to the apex; that redirect must be removed before it can serve.
- `NEXT_PUBLIC_APP_URL` must match the canonical host. Only `lib/notify.ts`
  reads it (to build lead-notification links) — nothing else hardcodes a host.

**Old quote links are the hazard in any host change.** Links already texted to
customers point at `getsturdy.app/p/<builder>/j/<slug>`. Once the apex is the
marketing Worker, those 404 unless the Worker forwards them. The Worker should
redirect `/p/*` to `app.getsturdy.app/p/*` and keep doing so indefinitely: a
quote link that dies in a customer's text thread is the worst failure this
product has, and it fails silently — the Builder never learns the link broke.

**One host matters for auth.** Supabase session cookies are scoped to the host
that set them, so changing the canonical host invalidates every existing
session — expect to sign in again, and expect any Builder mid-session to be
bounced to `/login`. Signing in on one host and browsing another means every
server-rendered page (`/leads`, `/leads/[id]`, `/billing`) sees no session,
while `/` still renders because it is a Client Component. That asymmetry is the
tell. Supabase → Authentication → URL Configuration must list the canonical host
as Site URL and `<host>/auth/callback` as a redirect URL.

**Longer term** the split is worth removing: serve marketing from the Next app
at `/`, move the Builder estimate tool off the root, and retire the Worker. One
domain, one deploy, no shadowing. `claude/scroll-landing-page-concepts-acq40w`
holds two unmerged landing-page concepts if that route is taken.

## 6c. Auth

Passwordless. One email carries **both** a six-digit code and a link; either
signs you in.

- **The code is the primary path.** A magic link cannot complete a sign-in for
  an app launched from a phone's home screen: standalone web apps get a storage
  container separate from the browser, so the PKCE verifier is written in the
  app, the link opens in the browser, and the exchange has nothing to work with.
  No amount of clearing caches fixes that. A code is verified in the same
  context that requested it.
- **Requires `{{ .Token }}` in the Supabase Magic Link email template.** Without
  it the email carries only the link and the code box has nothing to accept.
- The link still works on desktop, and must be opened in the same browser that
  requested it, for the same PKCE reason.
- `/auth/callback` reports the real failure reason to `/login`, which renders
  it. Handles PKCE `code`, the `token_hash`/`type` format, and errors Supabase
  returns before the app is involved.
- **Sign out is `POST /auth/signout`.** POST only — a GET sign-out gets fetched
  by link prefetchers and mail scanners, logging Builders out at random.
- Supabase's built-in email sender is heavily rate limited ("email rate limit
  exceeded"). Custom SMTP through Resend (`smtp.resend.com:587`, username the
  literal `resend`, password an API key) is what makes auth usable.

## 6d. Email

Two consumers, one Resend key, and they are configured separately — rotating
the key means updating both or magic links start 500ing:

| Consumer | Where the key goes |
|---|---|
| Supabase magic links / codes | Supabase → Auth → Emails → SMTP → Password |
| Lead notification emails | Vercel env → `RESEND_API_KEY` |

`lib/notify.ts` emails the Builder when a lead arrives, addressed from
`profiles.email` (owners first). **It never throws** — it runs after the lead is
saved and the homeowner has their confirmation, so a provider outage costs a
notification, not a lead. It runs before analysis in the same `after()` block,
because knowing a lead exists is the time-critical half.

Builder-created leads deliberately send no notification.

## 6e. Pricing calibration

Stage 3's output is judged against jobs the Builder would actually quote. Prompt
changes are easy to make and hard to evaluate; without a number someone stands
behind, "better" is just a feeling.

| Reference job | No Worries charges | Sturdy drafts | Status |
|---|---|---|---|
| Mount one 40" TV on an **existing** wall bracket, dress power/HDMI to a nearby outlet | **$125 all-in** | **$125.00** | ✅ matches, verified 2026-08-17 |

The draft reaches it as 0.88 hr × $85 plus a small-job floor adjustment, landing
on the floor exactly. Materials, when the job needs any, are billed on top.

**How this was originally wrong**, because the failure mode will recur: the
first real draft came back at **$448.50 across five lines** — the task split
into lift / inspect / route / contingency, each separately priced. Two prompt
sentences caused it:

1. *"bundle into 3–6 named scopes"* acted as a floor, so a one-line job was
   split until it reached three.
2. Nothing tied labour to the rate card, so the model invented $50 and $125
   lump sums matching no hourly rate. **The rate card was decorative** — the
   same estimate would have appeared at any hourly rate.

Labour is now priced as hours × the Builder's rate (`quantity` in hours,
`unit` `"hr"`), which makes every number auditable against the card. If an
estimate ever looks wrong again, check the line *shape* first: too many lines,
or a labour line whose unit isn't hours, points at the prompt rather than the
rates.

**Everything after that came from putting rules in code rather than the
prompt.** The same job went $448.50 → $97 → $150.01 → $125.00, and each wrong
number had a distinct, findable cause:

| Wrong | Why |
|---|---|
| $448.50 | "3–6 scopes" split a one-line job; labour was invented lump sums |
| $97 | The $145 minimum existed only as a sentence in the prompt, and was ignored |
| $150.01 | Solving the markup backwards left a stray cent, and a flat minimum priced small work as a truck roll |
| **$125.00** | Two floors, materials excluded, whole dollars — all arithmetic |

The rule of thumb this produced: **anything the Builder would call a policy —
minimums, rounding, markup — belongs in `applyRateCardFloor`, not in the
prompt.** The model decides how long work takes and what parts it needs. It
does not decide what anything is worth.

### The shed door, and the second half of that rule (2026-09-14/15)

The table above stops at $125 because the TV mount was a job with no book entry.
The shed door was the harder case, and it ran $942.50 → $514 → $203.00 → $175.00
against an invoice the customer paid at $175.

| Wrong | Why |
|---|---|
| $942.50 | Priced a replacement door nobody asked for — a SCOPE error, not arithmetic |
| $514 | Legacy `/` route: no price book, no floors, flat 30% on materials |
| $253 / $203 | The book price was marked up 30%, rounded to a $25 increment, then backsolved past its own target to a whole dollar |
| **$175.00** | The book price, billed as written |

What the arithmetic fixes did NOT catch, and what #51 was built for: the same
invoice billed that door as **two** tasks, rehang $175 + prep & paint $175. Four
drafts in a row priced one and stopped, including the one drafted immediately
after a prompt bullet was added telling it to cover the whole job.

So the rule has a second half:

> Policy belongs in code. And **a prompt cannot enforce anything the output does
> not have to state** — an omission the schema never asks about costs the model
> nothing, because silence and a considered decision produce identical JSON.

`considered_tasks` is the shape of that fix: the model must name every book task
it left out and say why, so a wrong call becomes a sentence on the Builder's
screen instead of a gap between $175 and $350.

The corollary, learned the same night: **a price taken off a paid invoice is a
FINAL price, not a cost basis.** Every arithmetic bug in this session was some
version of multiplying one a second time.

## 6f. The invoice corpus, and what it proved

2026-08-18. The Builder exported 40 invoices (#747–#793, Jan 2025 → Mar 2026,
$10,108.50) plus PDFs of ten, including #794–798 at current rates. This settled
more design questions than every previous calibration round combined.

**The CSV export is invoice-level only** — 22 columns, no line items, one row per
invoice. Invoice Maker (the Builder's tool for two years, and the app that
inspired Sturdy) does not export itemisation. **The PDFs are the line-item
source**; a decoder for their subset-font text is worth rebuilding if more are
imported — the text is glyph-encoded and needs the ToUnicode CMaps.

What the corpus establishes:

| | |
|---|---|
| Median invoice | **$227.50** |
| Mean | $252.71 |
| Range | $55 – $910 |
| Under $100 | 4 of 40 |
| Heart of the business | **$150 – $500** |

Anything the estimator produces above $500 is an outlier needing justification,
not a routine output. For scale: the AI once quoted a shed door at **$942.50** —
more than the largest invoice this business has ever sent.

**The Builder does not price by the hour.** Every line is `1 × [task price]`. The
"(per hour)" suffix on some descriptions is a leftover label; quantity is always
1. This came from mirroring self-set TaskRabbit rates on historically closed
jobs, plus ChatGPT for gauging — so a task price book is not a new model for
them, it is the one they already think in. That is why `builder_tasks` (`0011`)
exists and why the estimator matches against it before falling back to
hours × rate.

**Their past prices are already AI-assisted.** They priced by describing jobs to
ChatGPT and sending what they judged right. So the corpus records *AI suggestion
→ human correction → customer paid*. The correction is the product: Sturdy is
automating the filter, not the generation. Calibration target is therefore **what
they SENT**, not what a model first proposes.

**Two kinds of price, confirmed with the Builder directly:**

* *Fixed* — travels between customers. Light fixture $75, gutter repair $125,
  storage door rehang $150, door frame/jamb repair $325. The estimator copies
  these and `applyPriceBook` enforces the copy in code.
* *Comparable* — sized to one job, never copied. The $300 closet paint was sized
  to that closet; painting scales with area.

**The punchlist rule.** The $575 drywall job was mostly nail and anchor holes,
priced *generously* **because** it was a punchlist — many small items in one
visit means repeated setup, moving around a house, and drying time. A punchlist
prices **above** the sum of its parts. No model guesses this; it is in the prompt
and in that comparable's `scope_note` because the Builder said it.

**The door ladder**, which is the sharpest calibration reference available:

```
$175   rehang, align, reinforce, hardware        (#798)
$175   prep & paint: clean, sand, prime, 2 coats (#798)
$325   frame/jamb repair, PVC trim, materials    (#796)
$400   full pre-hung replacement, 2 workers      (#787, 2025)
```

The first rung read `$150` until the #798 PDF was checked against the seed; it
is $175. The prep & paint rung is on the same invoice as the rehang, and that
pairing is the more important fact: the shed door job the Builder actually
billed was **two tasks, $350**, not one. Every draft that has gone wrong on
this job picked one task and stopped.

**#798 is the shape of a real invoice for this business** and is worth reading
as a specification:

```
Interior Dry Wall & Wall Repairs   1   $575.00
Front Gutter Repair                1   $125.00
Exterior Storage Door              1   $175.00
Exterior Door Prep & Paint         1   $175.00
                           Total       $1,050.00
```

Four task lines, quantity 1 each, round numbers, and the total is their plain
sum. No hours. No rate. No separate materials line — "replace hardware as
needed" is inside the $175. No markup line. No rounding. No tax.

Also learned: **next invoice number is 799** (the sequence has gaps — 748, 749,
752, 754, 763, 791, 792 — so an importer must not assume contiguity); several
rows marked `Paid` still show `TotalDue` equal to `TotalAmount`, so trust
`Status`, not `TotalDue`; and materials are billed as small consumables ($25–$40)
or client-supplied, never as a large pass-through purchase. Whether the Builder
is supplying materials is a per-job fact **a photo cannot reveal** — so the
estimator must never invent materials the read cannot see.

Still unconfirmed: whether the 2026 floor is really $125, given #753 was a
complete job at **$65** and three more sit at $55–$67. Those are 2025 prices and
rates have risen since, so the question stands rather than being decided.

## 7. Known issues / decisions in flight

- **Structured outputs accept a narrow slice of JSON Schema.** Size and range
  keywords — `minLength`, `maxLength`, `pattern`, `minimum`, `maximum`,
  `multipleOf`, `minItems`, `maxItems`, `uniqueItems` — are **rejected with a
  400** when a schema is passed raw to `output_config.format`. The SDK only
  strips them when you build the schema through its helpers, and these schemas
  are hand-written. Bounds are enforced at runtime instead (`parseLeadAnalysis`,
  `parseDraft`). `__tests__/lib/output-schemas.test.ts` guards both schemas —
  a bad one would otherwise pass tests and build, then fail in production on the
  first click.
- **`e2e` CI job now passes** (first green run on PR #23, after three earlier
  attempts died on GitHub Actions capacity failures). The Playwright suite is
  guarding something again — treat a red `e2e` as a real signal from here on.
- **`npm audit` reports 6 vulnerabilities, deliberately unfixed.** Several are
  high-severity Next.js advisories affecting `<= 16.3.0-preview.10` (middleware/
  proxy bypass, SSRF in rewrites, cache confusion, Server Action DoS); 16.2.7 is
  in range. Plus `dompurify` (moderate) and `js-yaml`/`brace-expansion` (high,
  dev tree). `npm audit fix --force` would bump Next underneath a codebase whose
  premise is that this Next differs from training data — do the upgrade
  deliberately, on its own branch, after reading the migration notes.
- **Draft resume is now send-aware.** `sturdy_draft` is cleared when a PDF is
  generated, so a finished quote no longer comes back as "Resume last estimate".
  The estimate stays in React state (re-send / convert to invoice still work);
  only the resume pointer is retired. Editing after a send makes it live again.
- **Storage-key rename** `forge_*` → `sturdy_*` shipped. Devices with existing
  data will read empty (rate card, drafts, quote count). A one-time migration
  reading old keys → writing new ones is ~10 lines if wanted.
- **Lead notification shipped** — see §6d. Still no SMS; email is the only
  channel, so "photo → quote < 4h" depends on the Builder seeing an inbox.
- The legacy Builder estimate flow (`app/page.tsx`) still does not send its
  locally collected photos to the model. Stage 2 analyzes Client Portal lead
  photos; connecting legacy estimate photos is a separate cleanup.
- **Anonymous intake writes use the service role** by necessity (no session
  exists), so validation in `lib/leads/create.ts` (`clean`, `decodePhotos`) is
  load-bearing and covered by `__tests__/lib/lead-create.test.ts`. The Builder
  path takes ownership from the session and never from the request body.
- **`/leads/new` partly closes the legacy-photo gap above**: a Builder can now
  put their own site photos through Stage 2 and Stage 3. `app/page.tsx` still
  doesn't send its photos to the model — that path remains separate.

## 8. Conventions that will bite you

- **Two design languages on purpose.** Builder-facing surfaces (`app/page.tsx`,
  `/leads`) use the dark inline-styled Sturdy chrome. Client-facing portal
  surfaces use Inter + CSS custom properties, warm/light, per the skill's
  build-conventions. Don't cross-contaminate.
- Money is **integer cents** in the DB; the legacy app uses float dollars and
  converts at the persistence boundary (`lib/estimates/store.ts`).
- RLS on every table, deny-by-default, written in the same migration as the table.
- Forward-only migrations. Never edit an applied one — add a new file.
- Service role never in a `NEXT_PUBLIC_` var and never imported client-side.

## 9. Working agreement

Ask before: applying migrations to production Supabase, deleting data, or
changing the tier/pricing model.
