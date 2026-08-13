# Handoff — picking Sturdy up on another platform

Everything needed to continue this work from Claude Code CLI, another machine,
claude.ai, Cursor, or a fresh session. Nothing here lives only in chat history.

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

Key routes: `/` (Builder estimate app) · `/login` (magic link) · `/leads` (lead
inbox) · `/p/<builder-slug>` (client intake) · `/billing`.

## 4. Supabase

Project ref `iufrjvftpgbpmqihfbsx`. Migrations live in `supabase/migrations/` and
are **not** auto-applied.

- Applied so far: `0001_identity` → `0006_builder_rates` (all live).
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
| 1 · Photo intake | **Done.** `/p/[builderSlug]` + `POST /api/intake`; verified live (lead + client + 3 photos persisted). Builder inbox at `/leads`. |
| 2 · AI analysis | **Done.** Intake schedules Claude vision after responding; the authenticated lead detail can retry. Results persist to `ai_analyses` (summary, structured_json, **confidence**, model version). Confidence below 0.65 or a model-recommended visit → `needs_visit`; no pricing is generated. `/leads/[id]` renders observations, likely scope, unknowns, safety flags, and next step. |
| 3 · Draft estimate | **Merged to `main` (PR #23); migration `0006` applied. Never exercised end-to-end** — tests and builds pass, but the AI path has not produced a single real draft. The only test lead read at 45% confidence, so it routed to `needs_visit` and was correctly refused. Submitting a lead with clearer photos through `/p/<slug>` is the outstanding proof. `POST /api/leads/[id]/estimate` (Builder-auth only) turns the Stage 2 read into line items priced off the Builder's rate card, falling back to regional defaults when unset. Writes `estimates` + `line_items` (integer cents) with `status='draft'` and flips the lead to `estimated`. **Nothing auto-sends** — there is no send path in this code. A `needs_visit` lead is refused, not guessed at. Rendered on `/leads/[id]`. |
| 4 · Quote page | Not started. Public `/p/[slug]/j/[quoteSlug]` via unguessable `public_slug`; needs a SECURITY DEFINER RPC (deliberately not in `0005`). |
| 5 · Acceptance + deposit | Not started. E-signature, `acceptance_meta`, photo consent, Stripe deposit ≤30%. |

Pilot gate: **10 real No Worries jobs end-to-end** before opening to other Builders.

## 6a. Open work, in priority order

1. **Exercise Stage 3 for real.** Nothing has ever produced a draft estimate.
   Submit a lead through `/p/<slug>` with photos good enough to clear the 0.65
   confidence gate — good light, the whole work area, something for scale — then
   draft from `/leads/[id]`. Until that happens Stage 3 is unproven, and Stage 4
   builds directly on its output.
2. **Stage 4**, the public quote page — see §6.

Everything through Stage 3 is on `main`. The rate card is correct as of
2026-08-13 ($85 standard / $95 specialty / $145 service-call minimum / 30%
markup / $25 rounding).

## 6b. Hosts and domains

**Canonical host: `https://getsturdy.app`.** Decided 2026-08-13. Quote links go
out by text and email, so the shortest, most trustworthy host wins; `app.` reads
as internal tooling to a homeowner.

- `getsturdy.app` → the Next.js app on Vercel. Nameservers are Cloudflare's, so
  the apex A record lives in Cloudflare, **DNS only** (grey cloud).
- `app.getsturdy.app` → 308 redirect to the apex, set in Vercel. Kept only so
  older links survive.
- A Cloudflare Worker (`sturdy1`) previously held the apex and shadowed Vercel —
  Cloudflare answers before Vercel ever sees the request. If the apex starts
  serving something that isn't the app, check the Worker's routes first.
- `NEXT_PUBLIC_APP_URL` must match the canonical host; email links are built
  from it.

**One host matters for auth.** Supabase session cookies are scoped to the host
that set them. Signing in on one host and browsing another means every
server-rendered page (`/leads`, `/leads/[id]`, `/billing`) sees no session and
bounces to `/login`, while `/` still renders because it is a Client Component.
Supabase → Authentication → URL Configuration must list the canonical host as
Site URL and `<host>/auth/callback` as a redirect URL.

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
- **No lead notification.** A homeowner submits and nothing alerts the Builder;
  they must open `/leads`. Email-first (Resend/Postmark) is the cheap fix and
  needs a provider key. Matters because "photo → quote < 4h" is a pilot metric.
- The legacy Builder estimate flow (`app/page.tsx`) still does not send its
  locally collected photos to the model. Stage 2 analyzes Client Portal lead
  photos; connecting legacy estimate photos is a separate cleanup.
- **Anonymous intake writes use the service role** by necessity (no session
  exists), so validation in `app/api/intake/route.ts` is load-bearing.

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
