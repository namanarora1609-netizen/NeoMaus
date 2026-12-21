# NeoMaus 🐭

A local-first desktop AI-agent chat app. Phase 1: monorepo skeleton, chat UI,
one streaming agent engine behind a Driver interface, and SQLite persistence.
Inspired by OpenMausBot, rebuilt from scratch in plain JavaScript.

## What Phase 4 adds

- **Inter-agent handoff** — a bot can delegate a question to another bot (`ask_bot` tool, internal request/response bus). The handoff shows inline in the thread ("asked @coder 🤝"), the answer comes back into the delegating bot's reply, self-handoffs and loops are blocked, and answering bots log it in their activity.
- **Parallel sessions** — every agent run is owned by the harness server and abortable: multiple bots stream at the same time without cross-talk, and closing/deleting one chat aborts only its own runs (pending approval cards settle automatically) while every other bot keeps going.
- **Electron packaging** — `desktop/` shell + `electron-builder.yml` (mac dmg, Windows NSIS, Linux deb/rpm). The harness server ships inside the installer and is spawned with Electron's own Node runtime. Dev: `pnpm dev:server` + `pnpm dev:desktop`; production UI is served by the same server from `app/dist`. Smoke test: `NEOMAUS_SMOKE=1 xvfb-run electron . --no-sandbox` opens the window, screenshots it and prints `SMOKE OK`.
- **Polish** — first-run onboarding (choose AI access → paste key into the write-only vault → name your first bot), settings page (dark/light theme, key status, server info), recoverable error states with a retry button and a connection banner.

### Quickstart

```bash
pnpm install
pnpm dev          # API + webhooks + Vite UI (mock engine, no keys needed)
```

Open http://localhost:5173 (or http://127.0.0.1:8799 for the built UI). Pick the mock engine to try everything locally; add a Gemini/OpenAI key in Settings (write-only) when you want a real model.

| | |
|---|---|
| ![onboarding](docs/screenshots/11-onboarding.png) | ![handoff](docs/screenshots/13-handoff-electron.png) |
| ![approval](docs/screenshots/02-approval-card.png) | ![schedules](docs/screenshots/08-schedules-editor.png) |
| ![webhook secret](docs/screenshots/09-webhook-secret-reveal.png) | ![activity](docs/screenshots/10-activity-log.png) |
| ![settings](docs/screenshots/12-settings.png) | ![electron](docs/screenshots/14-electron-smoke.png) |

## What Phase 3 adds

- **Scheduler** — natural language ("run this every day at 9am") parses to cron with a live preview; intervals ("every 30 seconds") supported; manual editor per bot; jobs persist in SQLite and fire with an atomic claim (no double-runs); each run posts into the bot's thread and streams like chat.
- **Webhook receiver** — isolated listener on 127.0.0.1:8800 (or `OMB_WEBHOOK_PORT`) exposing ONLY `GET /health` and `POST /hooks/<id>` with `Authorization: Bearer <secret>`. Secrets are shown once at creation (rotatable); only a SHA-256 hash is stored; everything else 404s — the broader API is never exposed.
- **Connected app: GitHub** — `github_list_issues` / `github_get_repo` via a small integrations interface (`server/src/integrations/`); PAT from the write-only vault (`github_pat`) or env `GITHUB_TOKEN`; public repos work tokenless.
- **Run log** — `📊 Activity` in the chat header: scheduled runs, webhook hits, tool calls per bot.

### Phase 3 API additions

```
POST   /api/schedules/parse              { text } -> { kind, spec, label }
GET    /api/bots/:id/schedules
POST   /api/bots/:id/schedules           { name?, kind, spec, prompt, threadId? }
PATCH  /api/schedules/:id                { enabled?, name?, kind?, spec?, prompt? }
DELETE /api/schedules/:id
GET    /api/bots/:id/hooks               (secrets never returned again)
POST   /api/bots/:id/hooks               { name? } -> { id, url, secret }  # secret shown once
POST   /api/hooks/:id/rotate             -> fresh secret, old one stops working
DELETE /api/hooks/:id
GET    /api/bots/:id/activity?limit=100  # run log
GET    /api/integrations                 # connected apps + their tools
```

## What Phase 2 adds

- **Per-bot config** — name, avatar, personality/system prompt, engine + model, tool permissions. Bots CRUD in the sidebar (＋ to create, ⚙ to configure), plus a per-bot long-term memory viewer.
- **Tools** — the agent can call shell commands, file read/write/delete (sandboxed to `~/.neomaus/workspace`), web fetch/search, and memory save/recall. Tools are declared per driver and gated per bot (`auto` / `ask me` / `off`).
- **Permission broker** — every risky tool call (shell, file write/delete, any outbound request) pauses the run and shows an inline approval card in the chat: **Approve / Reject / Edit**. Reject feeds a `user denied` result back to the model; the run never crashes on a denial.
- **Credential vault** — keys are stored encrypted (AES-256-GCM) in `~/.neomaus/` and the UI/API only ever shows *whether* a key is set, never its value. Drivers fall back to the same names in the environment.
- **Memory** — bots can save and recall notes into SQLite; the top memories are injected into the system prompt on every turn.

Tool calls use a lightweight protocol: the model ends its reply with `⟦TOOL⟧ {"tool":"...","args":{...}}`, the harness parses it, brokers the permission, runs the tool and streams the result back into the same conversation.

### Phase 2 API additions

```
GET/POST/PATCH/DELETE /api/bots[...]        bot CRUD
GET                    /api/bots/:id/tools  tools available to a bot + current mode
GET/POST               /api/tool-calls/:id/decision   approve | denied | edited(+args)
GET/DELETE             /api/bots/:id/memories[...]    long-term memory
GET/PUT/DELETE         /api/credentials[...]          write-only vault (names + is-set flags only)
GET                    /api/tools, /api/workspace     registry + sandbox dir
```

Optional env: `SERPER_API_KEY` enables the `web_search` tool (also settable via the credential `serper_api_key`).

## What Phase 1 includes

- **Monorepo** — pnpm workspaces: `app/` (React + Vite), `server/` (Node harness), `desktop/` (Electron scaffold), `packages/shared/`
- **Chat UI** — dark, chat-first: bot sidebar, threads, streaming replies, composer with attachments placeholder, empty states
- **Harness server** — Express + WebSocket on `127.0.0.1:8799` (localhost only)
- **One engine, behind a contract** — `server/src/contracts.js` defines the Driver interface; Gemini (free-tier friendly) and any OpenAI-compatible endpoint stream real tokens, a `mock` driver needs no key
- **Persistence** — SQLite (`node:sqlite`) in `~/.neomaus/neomaus.db`: `bots`, `threads`, `messages`, seeded with a default bot

Phase 2 adds tools, the permission broker, per-bot config and memory — see below.

## Quickstart

```bash
pnpm install
cp .env.example .env          # add GEMINI_API_KEY or OPENAI_API_KEY (or skip → mock driver)
pnpm dev                      # harness server on 127.0.0.1:8799 + UI on http://127.0.0.1:5173
```

Open **http://127.0.0.1:5173**, pick the seeded "Neo" bot, send a message —
the reply streams token by token into the chat.

Without any API key the app runs end to end on the `mock` driver, so you can
verify everything locally first. Set `NEOMAUS_DRIVER=mock` to force it.

## Engine drivers

| Driver   | Key             | Notes                                        |
|----------|-----------------|----------------------------------------------|
| `gemini` | `GEMINI_API_KEY` | Google Gemini, works on the free tier        |
| `openai` | `OPENAI_API_KEY` | Any OpenAI-compatible `/chat/completions` (set `OPENAI_BASE_URL` for OpenRouter, Groq, Ollama…) |
| `mock`   | none            | Canned streamed replies, for dev and tests   |

Adding a new engine later is one file in `server/src/drivers/` + one
`registerDriver()` call — that's the whole point of the Driver contract.

## Verify

```bash
pnpm --filter @neomaus/server dev &   # start the harness server
pnpm --filter @neomaus/server test   # REST + WebSocket + SQLite e2e smoke test
pnpm --filter @neomaus/app build     # production build
```

## Layout

```
app/                 React + Vite chat UI (port 5173)
server/              Harness server (127.0.0.1:8799)
  src/contracts.js   Driver interface + registry
  src/drivers/       mock / gemini / openai adapters
  src/db.js          SQLite in ~/.neomaus/ (bots, threads, messages, tool_calls, memories, credentials)
  src/agent.js       agent run loop + permission broker
  src/tools.js       tool registry (shell, files, web, memory)
  src/credentials.js encrypted write-only vault
  test/e2e.js        end-to-end smoke test (incl. approval + denial + memory paths)
desktop/             Electron shell scaffold (packaged in Phase 4)
packages/shared/     Shared constants
```

## Roadmap

- ~~**Phase 2** — per-bot config, tools, permission broker (inline approve/reject), write-only credential vault, per-bot memory~~ ✅
- ~~**Phase 3** — schedules (natural language → cron), isolated webhook receiver, GitHub integration, run log~~ ✅
- ~~**Phase 4** — inter-agent handoff, parallel sessions, Electron packaging, onboarding/settings/dark mode polish~~ ✅
- **Phase 3** — natural-language schedules, webhook receiver, first connected app (GitHub), run log
- **Phase 4** — multi-agent handoff, parallel sessions, Electron packaging, polish

## License

[Apache-2.0](LICENSE)

## What Phase 5 adds — CLI drivers

Run external coding CLIs as bot engines. Three adapters ship out of the box:

| Engine | Binary | Install |
|---|---|---|
| `gemini-cli` | `gemini` | `npm i -g @google/gemini-cli` |
| `opencode` | `opencode` | `npm i -g opencode-ai@latest` |
| `claude-code` | `claude` | `npm i -g @anthropic-ai/claude-code` |

- The engine picker shows each CLI's detection status (✓ detected / not installed) with its install hint.
- Per-CLI config per bot: binary path override, working directory, approval mode (`safe` / `acceptEdits` / `auto`, mapped to e.g. `gemini --yolo` and `claude --permission-mode plan|bypassPermissions`), extra flags, and env vars.
- Output streams into the chat token by token; the CLIs' own tool use is surfaced as informational tool cards, and stderr goes to the activity log.
- Missing binaries fail recoverably (⚠️ message, no crash). Tests use stub binaries, so no real CLI is needed.

| Screenshot | Shows |
|---|---|
| `docs/screenshots/16-cli-engine-picker.png` | Engine picker with CLI drivers + per-CLI options |
| `docs/screenshots/15-cli-streaming-reply.png` | Streaming reply from a CLI bot with its tool card |

## TypeScript

The codebase is TypeScript: `server/src` and `packages/shared` are `.ts` compiled by `tsc -p server --noEmit` (strict), the React app is `.tsx` checked by `tsc -p app --noEmit`. Node 24+ runs the server directly via type stripping (`node server/src/index.ts`), so there is no build step for the backend and Electron keeps spawning `server/src/index.ts`. Key contracts are typed: the `Driver` interface (`server/src/contracts.ts`), tool definitions (`ToolDef` in `tools.ts`), DB row types (`Bot`, `Thread`, `Message`, `Schedule`, `Hook`... in `db.ts`), CLI options (`CliOptions`, `CliApp` in `cli-driver.ts`), and UI-side mirrors (`app/src/types.ts`). Run `pnpm typecheck` to verify both.
