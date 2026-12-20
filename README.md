# NeoMaus 🐭

A local-first desktop AI-agent chat app. Phase 1: monorepo skeleton, chat UI,
one streaming agent engine behind a Driver interface, and SQLite persistence.
Inspired by OpenMausBot, rebuilt from scratch in plain JavaScript.

## What Phase 1 includes

- **Monorepo** — pnpm workspaces: `app/` (React + Vite), `server/` (Node harness), `desktop/` (Electron scaffold), `packages/shared/`
- **Chat UI** — dark, chat-first: bot sidebar, threads, streaming replies, composer with attachments placeholder, empty states
- **Harness server** — Express + WebSocket on `127.0.0.1:8799` (localhost only)
- **One engine, behind a contract** — `server/src/contracts.js` defines the Driver interface; Gemini (free-tier friendly) and any OpenAI-compatible endpoint stream real tokens, a `mock` driver needs no key
- **Persistence** — SQLite (`node:sqlite`) in `~/.neomaus/neomaus.db`: `bots`, `threads`, `messages`, seeded with a default bot

No tools, schedules, or approvals yet — those land in later phases.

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
  src/db.js          SQLite in ~/.neomaus/
  test/e2e.js        end-to-end smoke test
desktop/             Electron shell scaffold (packaged in Phase 4)
packages/shared/     Shared constants
```

## Roadmap

- **Phase 2** — per-bot config, tools, permission broker (inline approve/reject), write-only credential vault, per-bot memory
- **Phase 3** — natural-language schedules, webhook receiver, first connected app, run log
- **Phase 4** — multi-agent handoff, parallel sessions, Electron packaging, polish

## License

[Apache-2.0](LICENSE)
