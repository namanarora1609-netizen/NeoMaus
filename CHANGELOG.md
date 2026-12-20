# NeoMaus changelog

## Phase 4 — handoff, packaging, polish
- `ask_bot` tool: a bot delegates a question to another bot over an internal request/response bus and answers with the reply; the handoff is visible in the thread ("asked @coder") and in the run log. Self-handoffs and multi-level loops are blocked, failures degrade gracefully.
- Parallel sessions: runs are server-owned and abortable per thread; multiple bots stream concurrently with no cross-talk; closing a chat aborts only its own runs (pending approvals settle as "chat closed").
- Electron packaging: `electron-builder.yml` for mac dmg / Windows NSIS / Linux deb+rpm with the local server embedded (`ELECTRON_RUN_AS_NODE`); `pnpm dev:desktop` / `pnpm dist`; window smoke test (`NEOMAUS_SMOKE=1` → `SMOKE OK`) verified loading the served UI.
- Polish: first-run onboarding (AI access → key into write-only vault → first bot), settings page (dark/light theme, key status, server info), recoverable error messages with retry + connection banner, README quickstart with screenshots.

## Phase 3 — schedules, webhooks, connected apps
- Scheduler: natural-language prompts parse to cron ("run this every day at 9am" → `0 9 * * *`) or intervals, manual editor per bot, jobs persist in SQLite (atomic claim, restart-safe), runs post results back into the bot's thread.
- Webhook receiver: isolated listener on 127.0.0.1:8800 exposing only `/health` and `POST /hooks/:id` with `Bearer whk_…` secrets (SHA-256 hashed, shown once, rotatable). Never exposes the main API.
- GitHub integration: `github_list_issues` / `github_get_repo` behind a one-module-per-app integrations interface; PAT via the write-only vault or env, public repos work tokenless.
- Run log: activity view of scheduled runs, webhook hits, tool calls and handoffs per bot.

## Phase 2 — tools, permission broker, memory
- Host-executed tools: shell, file read/write/delete (workspace-sandboxed), web fetch/search (private-network blocked); declared per driver, gated per bot (off/ask/auto).
- Permission broker: risky actions pause the run and surface inline Approve / Reject / Edit cards; denials feed back as "user denied" without crashing the run.
- Per-bot config UI + API: name, avatar, personality, engine/model, tool permissions, full CRUD.
- Credential vault: AES-256-GCM at rest, write-only API (UI sees only "set / not set").
- Per-bot long-term memory saved/recalled via tools and injected into the system prompt each turn.

## Phase 1 — local-first agent chat
- React + Vite chat UI (dark, quiet, chat-first), streaming replies over WebSocket, mock + Gemini + OpenAI drivers behind one contract, SQLite persistence in `~/.neomaus`, threads and bots CRUD, Express harness on 127.0.0.1:8799, Electron scaffold.
