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

- Applied so far: `0001_identity` → `0005_portal` (all live).
- **`0006_builder_rates` is written but NOT yet applied** — Stage 3 needs it
  (Builder rate card on `builders`, `lead_id` on `estimates`). Until it runs,
  drafting an estimate fails and the draft panel stays empty.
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
| 3 · Draft estimate | **Built, needs migration `0006`.** `POST /api/leads/[id]/estimate` (Builder-auth only) turns the Stage 2 read into line items priced off the Builder's rate card, falling back to regional defaults when unset. Writes `estimates` + `line_items` (integer cents) with `status='draft'` and flips the lead to `estimated`. **Nothing auto-sends** — there is no send path in this code. A `needs_visit` lead is refused, not guessed at. Rendered on `/leads/[id]`. |
| 4 · Quote page | Not started. Public `/p/[slug]/j/[quoteSlug]` via unguessable `public_slug`; needs a SECURITY DEFINER RPC (deliberately not in `0005`). |
| 5 · Acceptance + deposit | Not started. E-signature, `acceptance_meta`, photo consent, Stripe deposit ≤30%. |

Pilot gate: **10 real No Worries jobs end-to-end** before opening to other Builders.

## 7. Known issues / decisions in flight

- **`e2e` CI job has never successfully run** (GitHub Actions capacity failures,
  3 attempts). Re-run it manually and confirm the Playwright suite is actually
  healthy — it's currently guarding nothing.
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
