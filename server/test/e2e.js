// End-to-end smoke test against a running server (mock driver).
// Usage: node test/e2e.js   (expects the harness server on 127.0.0.1:8799)
import { WebSocket } from 'ws'

const BASE = 'http://127.0.0.1:8799'
const assert = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg) ; console.log('ok -', msg) }

const health = await fetch(`${BASE}/api/health`).then((r) => r.json())
assert(health.ok === true, 'health endpoint responds')

const bots = await fetch(`${BASE}/api/bots`).then((r) => r.json())
assert(bots.length >= 1, 'a default bot is seeded')
const bot = bots[0]

const thread = await fetch(`${BASE}/api/threads`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ botId: bot.id }),
}).then((r) => r.json())
assert(thread.id > 0, 'thread can be created')

const ws = new WebSocket('ws://127.0.0.1:8799/ws')
const events = []
await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
ws.on('message', (raw) => events.push(JSON.parse(raw)))

const post = await fetch(`${BASE}/api/threads/${thread.id}/messages`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ text: 'Hello Neo, are you there?' }),
}).then((r) => r.json())
assert(post.assistantMessageId > 0, 'posting a message starts an agent run')

await new Promise((r) => setTimeout(r, 2500))
ws.close()
const tokens = events.filter((e) => e.type === 'token' && e.threadId === thread.id)
const done = events.find((e) => e.type === 'done' && e.threadId === thread.id)
assert(tokens.length > 1, `reply streams over WebSocket (${tokens.length} token events)`)
assert(done && done.content.length > 20, 'final done event carries the full reply')

const stored = await fetch(`${BASE}/api/threads/${thread.id}/messages`).then((r) => r.json())
assert(stored.length >= 2, 'user + assistant messages persisted to SQLite')
assert(stored.at(-1).content === done.content, 'streamed content matches stored content')
console.log('\nE2E PASS ✅')
process.exit(0)
