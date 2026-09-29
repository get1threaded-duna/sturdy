# agent-tui

A standalone terminal agent built with [`@openrouter/agent`](https://www.npmjs.com/package/@openrouter/agent). Scaffolded from the OpenRouter [`create-agent-tui`](https://github.com/OpenRouterTeam/skills/tree/main/skills/create-agent-tui) skill.

> Standalone tool. This lives under `tools/` and is **not** part of the forge-mvp Next.js app — it has its own `package.json` and dependencies.

## Setup

```bash
cd tools/agent-tui
npm install
cp .env.example .env   # then paste your OPENROUTER_API_KEY
npm start
```

Get an API key at https://openrouter.ai/settings/keys.

## What's included

- **Runner** (`src/agent.ts`) — `@openrouter/agent` inner loop with streaming, step/cost stop conditions, and retry with backoff on 429/5xx.
- **Tools** (`src/tools/`) — client-side `file_read`, `file_write`, `file_edit`, `glob`, `grep`, `list_dir`, `shell`, plus a `custom` skeleton; server-side `openrouter:web_search` and `openrouter:datetime`.
- **TUI** (`src/cli.ts`, `renderer.ts`, `loader.ts`, `terminal-bg.ts`) — block/bordered/plain input styles, grouped/emoji/minimal/hidden tool display, spinner/gradient/minimal loaders, adaptive background.
- **Session persistence** (`src/session.ts`) — append-only JSONL log in `.sessions/`.
- **Slash commands** (`src/commands.ts`) — `/model`, `/new`, `/help`, and more.
- **ASCII banner** (`src/banner.ts`) — shown on startup; edit the `LOGO` string to rebrand.

## Configuration

Defaults live in `src/config.ts`. Override via `agent.config.json` in this directory, or env vars (`AGENT_MODEL`, `AGENT_MAX_STEPS`, `AGENT_MAX_COST`, `AGENT_MAX_OUTPUT_TOKENS` — default 4096; unset, OpenRouter reserves the model's full output limit against your key's credit). CLI flags: `--model`, `--input`, `--tool-display`, `--loader-style`, `--banner`.

```bash
npm run typecheck   # tsc --noEmit
```
