@AGENTS.md

# Sturdy (forge-mvp)

Voice-to-quote for contractors. A tradesperson on a job site snaps a few photos,
describes the work out loud, and gets back a clean, branded PDF estimate (or
invoice) in under ~90 seconds. Today the whole Builder-facing product is a single
mobile-first Next.js page backed by two AI API routes; a Supabase + Stripe backend
and a homeowner-facing **Client Portal** are being introduced (see "Migration in
progress" below).

> **Naming:** the product is branded **Sturdy** in all UI copy. The repo, package,
> and every `localStorage` key are still named **`forge`** (`forge_onboarded`,
> `forge_draft`, `forge_ratecard`, `forge_quote_count`). Don't "fix" this mismatch —
> renaming the keys would wipe every existing user's saved rate card and drafts.

## Stack

- **Next.js 16.2.7** (App Router) — see the AGENTS.md warning above; this is a newer
  Next than your training data (`params`/`cookies()` are async, etc.). Read
  `node_modules/next/dist/docs/` before writing framework code. (Note: `node_modules`
  is usually not installed in a fresh clone — run `npm install` first if missing.)
- **React 19.2.4**
- **TypeScript** (strict mode, `noEmit`, `@/*` path alias → repo root)
- **Tailwind CSS v4** via `@tailwindcss/postcss` — but see the styling note below: the
  legacy Builder page is almost entirely inline-styled, Tailwind is barely used.
- **ESLint 9** flat config (`eslint.config.mjs`, extends `eslint-config-next`)
- **jsPDF** — client-side PDF generation
- **Supabase** (`@supabase/supabase-js`, `@supabase/ssr`) — Postgres + Auth + Storage +
  RLS. Being wired in; see "Migration in progress".
- AI: **Anthropic SDK** (estimates) + **OpenAI SDK pointed at Groq** (transcription)

## Commands

```bash
npm install        # first, if node_modules is missing
npm run dev        # dev server → http://localhost:3000
npm run build      # production build
npm start          # serve production build
npm run lint       # eslint
```

There is **no test suite** and no test runner configured. "Verify" means
`npm run build` passes and `npm run lint` is clean.

## Environment variables

Live in `.env*` (git-ignored; `.env.example` is the committed template). Copy it to
`.env.local` and fill in. Server-only keys must never reach the client:

- `ANTHROPIC_API_KEY` — `app/api/generate-estimate/route.ts`
- `GROQ_API_KEY` — `app/api/transcribe/route.ts` (OpenAI SDK, `baseURL` → Groq)
- `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` — browser + server clients
- `SUPABASE_SERVICE_ROLE_KEY` — **server-only, bypasses RLS**; AI write routes only

## Architecture

App Router under `app/`. The legacy Builder UI has no database — its state is all
`localStorage`. The new portal/backend surfaces use Supabase.

```
app/
  layout.tsx                     Root layout: metadata, viewport, Google Fonts
  page.tsx                       THE LEGACY BUILDER APP (~1300 lines, one client component)
  globals.css                    Tailwind import + near-unused default tokens
  p/[builderSlug]/page.tsx       Client Portal intake (Stage 1) — PLACEHOLDER for Phase 1
  api/
    transcribe/route.ts          POST audio → Groq Whisper → { text }
    generate-estimate/route.ts   POST job + rate card → Claude → { estimate }
lib/
  supabase/
    server.ts                    Anon client bound to request cookies (RLS as the Builder)
    client.ts                    Browser anon client
    service.ts                   Service-role client (bypasses RLS; server AI writes only)
supabase/
  migrations/
    0001_foundation.sql          Portal data model (spec §4) + RLS
public/onboard/                  Onboarding demo images (hvac-motor, wiring, floor-drain)
```

### `app/page.tsx` — the legacy Builder UI

One `'use client'` component (`Home`) that renders **several distinct screens** by
early-returning based on state, in this order:

1. **Loading** — `onboarded === null`
2. **Returning-user flash** — animated splash showing lifetime quote count
3. **Onboarding** — splash + 4 feature slides (skippable)
4. **AI thinking screen** — replaces a spinner while `isGenerating`
5. **Estimate view** — review, edit, markup slider, estimate/invoice toggle, Send→PDF
6. **Capture view** (default) — photos, voice note, text notes, Generate; also hosts
   the **Settings / "My Rates"** full-screen overlay

Key in-file structures (all near the top of `page.tsx`):
- `C` — color tokens; `F` — font families; `SPRING` / `DUR` — motion curves & durations
- `Hx` / `haptic` — the "Sturdy Haptic Language": named `navigator.vibrate` patterns
  where each pattern has a defined meaning (soft/progress/success/confirm/momentum/tick)
- `PressButton` / `PressLabel` — press-feedback wrappers (scale + haptic + iOS
  `touch-action: manipulation` to kill the zoom bubble). **Use these for tappable UI**,
  not raw `<button>`/`<label>`.
- `GlobalStyles` — injected `<style>` block with all `@keyframes`

### The two AI flows

**Transcription:** `startRecording()` uses `MediaRecorder` (picks a mime type Whisper
can decode — webm/opus on Android/Chrome, mp4/aac on iOS Safari), POSTs the blob to
`/api/transcribe`. There's explicit guarding against Whisper's known
hallucination-on-silence ("Thank you", "you", ".", etc.) and tiny/empty blobs.

**Estimate generation:** `handleGenerate()` POSTs `{ transcript, textNotes, rateCard }`
to `/api/generate-estimate`. The route builds a prompt injecting the contractor's rate
card and calls **`claude-sonnet-4-5`**, expecting **raw JSON** back matching
`EstimateResult` (`{ project_summary, line_items, notes }`). The route strips code
fences and `JSON.parse`s. Errors are sanitized before display — a Builder must never
see raw JSON or technical error dumps.

> **Photos are captured but not yet sent to the model.** The UI collects up to 4
> photos and they gate the submit button, but `handleGenerate` only sends
> `transcript` + `textNotes`. Wiring vision here is Client Portal Stage 2 — the
> whole portal loop depends on it (spec §7 calls it load-bearing).

## Migration in progress — Supabase + Client Portal

The product is growing a homeowner-facing **Client Portal** (photo intake → AI
analysis → Builder-approved quote → digital acceptance + Stripe deposit → scheduling →
content → knowledge base). It ships **inside** Sturdy on a Supabase + Stripe backend,
white-labeled per Builder via magic link. The authoritative spec, data model, phases,
and conventions live in the **`sturdy-client-portal` skill** — read it before any
portal work; it governs table/column names and RLS patterns.

- **Supabase project:** `iufrjvftpgbpmqihfbsx.supabase.co` (linked to this repo).
- **Data model:** `supabase/migrations/0001_foundation.sql` defines the Phase 1 tables
  (`builders`, `clients`, `leads`, `lead_photos`, `ai_analyses`, `estimates`,
  `line_items`, `quotes`, `jobs`, `job_outcomes`). Apply migrations from the Supabase
  dashboard/CLI — they are not auto-applied.
- **RLS:** every table carries `builder_id`; a Builder's auth user id *is* `builders.id`,
  so the uniform policy is `builder_id = auth.uid()`. Money is stored as integer cents.
- **Convention divergence:** portal code follows the skill's `build-conventions`
  (Inter, CSS custom properties, **no hardcoded hex**) — do **not** copy `page.tsx`'s
  inline-`C`-token dark-theme house style into new portal surfaces.
- **Phase 1 = Stages 1–5** (the money loop). Not yet built: Builder auth, the vision
  seam, intake/quote/acceptance UI, Stripe.

## Data model & persistence

**Legacy Builder app:** no backend — everything is `localStorage`, keys prefixed `forge_`:

- `forge_onboarded` — `"true"` once onboarding is done/skipped
- `forge_quote_count` — lifetime PDFs generated (drives the returning-user flash)
- `forge_ratecard` — the **rate card** (the "Sturdy brain"): business name, phone,
  email, ZIP, logo (data URL), signature (data URL), standard/specialty rates,
  service-call minimum, default markup, rounding, output format. (Migrates to the
  `builders` table.)
- `forge_draft` — auto-saved current estimate (`{ estimate, markup, customerName }`),
  restorable via the "Resume last estimate" chip. (Migrates to `estimates` +
  `line_items`.)

The rate card is sent to the model on every generation so quotes reflect the
contractor's real prices and market, not generic averages.

**Portal:** persisted in Supabase per the migration above.

## Conventions & house style

- **Legacy app = inline styles, not Tailwind.** `page.tsx` styles everything with inline
  `style={{}}` objects driven by the `C`/`F`/`SPRING`/`DUR` tokens. Match that *within
  the legacy app*. New portal code follows the skill's build-conventions instead.
- **The contractor is the brand.** On the generated PDF, the *contractor's* business
  name/logo is the header — Sturdy appears only in a small footer. Estimates/invoices
  never show markup %, never mention AI, and `project_summary` describes only the work
  (no pleasantries or remarks about the customer — enforced in the prompt).
- **Builder-approval gate is non-negotiable.** No AI estimate reaches a client without
  the Builder approving it (spec §3 Stage 3) — a liability shield. Never design an
  auto-send flow.
- **Voice is authored for "the Builder."** User-facing copy addresses a working
  tradesperson; keep errors plain and reassuring, never technical. Homeowner-facing
  portal copy is plain and warm, zero AI jargon.
- **Haptics & motion are intentional.** Reuse the named `Hx.*` patterns and `SPRING`
  curves rather than inventing one-off vibrations or easing.
- **Mobile-first, iOS-aware.** Fixed bottom bars float above the keyboard via
  `visualViewport` math (`kbH`); `viewport` locks zoom. Test changes at phone width.

## Git / workflow

- Develop on a feature branch off the default branch; don't push elsewhere without
  explicit permission, and don't open a PR unless asked.
- `.claude/settings.json` enables the `understand-anything` marketplace plugin.
