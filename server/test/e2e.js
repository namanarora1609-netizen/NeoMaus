// End-to-end smoke test against a running server (mock driver).
// Phase 1: health, threads, streaming. Phase 2: tools, permission broker,
// memory, credentials. Usage: node test/e2e.js  (server on 127.0.0.1:8799)
import { WebSocket } from 'ws'

const BASE = 'http://127.0.0.1:8799'
const assert = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const post = (path, body) => fetch(`${BASE}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const put = (path, body) => fetch(`${BASE}/api${path}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const get = (path) => fetch(`${BASE}/api${path}`).then((r) => r.json())

const health = await get('/health')
assert(health.ok === true, 'health endpoint responds')

const bots = await get('/bots')
assert(bots.length >= 1, 'a default bot is seeded')
const bot = bots[0]

const thread = await post('/threads', { botId: bot.id }).then((r) => r.json())
assert(thread.id > 0, 'thread can be created')

// ---- Phase 1: plain streaming ----
const ws = new WebSocket('ws://127.0.0.1:8799/ws')
const events = []
await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
ws.on('message', (raw) => events.push(JSON.parse(raw)))

await post(`/threads/${thread.id}/messages`, { text: 'Hello Neo, are you there?' })
await sleep(1500)
let tokens = events.filter((e) => e.type === 'token' && e.threadId === thread.id)
let done = events.find((e) => e.type === 'done' && e.threadId === thread.id)
assert(tokens.length > 1, `reply streams over WebSocket (${tokens.length} token events)`)
assert(done && done.content.length > 20, 'final done event carries the full reply')

const stored = await get(`/threads/${thread.id}/messages`)
assert(stored.length >= 2, 'user + assistant messages persisted to SQLite')
assert(stored.at(-1).content === done.content, 'streamed content matches stored content')

// ---- Phase 2: tools + permission broker (approve path) ----
const tools = await get(`/bots/${bot.id}/tools`)
assert(tools.some((t) => t.id === 'shell'), 'tool list exposes shell')

const toolEvents = []
ws.on('message', (raw) => { const e = JSON.parse(raw); if (e.type === 'tool') toolEvents.push(e) })

await post(`/threads/${thread.id}/messages`, { text: 'run the shell command echo hello from neomaus shell' })
await sleep(2000)
let calls = await get(`/threads/${thread.id}/tool-calls`)
let pending = calls.filter((c) => c.tool === 'shell' && c.status === 'pending')
assert(pending.length === 1, 'shell call pauses on the permission broker (approval card pending)')

const decision = await post(`/tool-calls/${pending[0].id}/decision`, { decision: 'approved' }).then((r) => r.json())
assert(decision.ok === true, 'approval decision accepted')
await sleep(2500)
calls = await get(`/threads/${thread.id}/tool-calls`)
const approved = calls.find((c) => c.id === pending[0].id)
assert(approved.status === 'done' && approved.result.includes('hello from neomaus shell'), `shell executed on approval: ${approved.result.slice(0, 40)}`)
done = events.filter((e) => e.type === 'done' && e.threadId === thread.id).at(-1)
assert(done.content.includes('hello from neomaus shell'), 'tool result streamed back into the chat reply')
const toolBroadcast = toolEvents.find((e) => e.toolCall.id === pending[0].id && e.toolCall.status === 'done')
assert(toolBroadcast && toolBroadcast.toolCall.result.includes('hello from neomaus shell'), 'tool result broadcast over WebSocket')
assert(!done.content.includes('⟦TOOL⟧'), 'raw tool markers stripped from the visible reply')

// ---- Phase 2: denial path (run must not crash; "user denied" fed back) ----
await post(`/threads/${thread.id}/messages`, { text: 'run the shell command echo should-not-run' })
await sleep(2000)
calls = await get(`/threads/${thread.id}/tool-calls`)
pending = calls.filter((c) => c.status === 'pending')
assert(pending.length === 1, 'second shell call also waits for approval')
await post(`/tool-calls/${pending[0].id}/decision`, { decision: 'denied' })
await sleep(2500)
calls = await get(`/threads/${thread.id}/tool-calls`)
const denied = calls.find((c) => c.id === pending[0].id)
assert(denied.status === 'denied' && denied.result === 'user denied', 'denial recorded as user denied')
done = events.filter((e) => e.type === 'done' && e.threadId === thread.id).at(-1)
assert(done && !done.content.startsWith('⚠️'), 'run survives a denial and finishes normally')
assert(!done.content.includes('should-not-run'), 'denied command never executed')

// ---- Phase 2: memory ----
await post(`/threads/${thread.id}/messages`, { text: 'remember that naman prefers short answers and chai' })
await sleep(3000)
const memories = await get(`/bots/${bot.id}/memories`)
assert(memories.some((m) => m.content.includes('chai')), 'memory_save stored a note')

// ---- Phase 2: credentials are write-only ----
await put('/credentials', { name: 'test_key', value: 'super-secret-value-123' })
const creds = await get('/credentials')
const testCred = creds.find((c) => c.name === 'test_key')
assert(testCred && 'name' in testCred, 'credential listed by name')
assert(!JSON.stringify(creds).includes('super-secret-value-123'), 'credential value never exposed via the API')

await fetch(`${BASE}/api/credentials/test_key`, { method: 'DELETE' })

console.log('\nE2E PASS ✅')
ws.close()
process.exit(0)
