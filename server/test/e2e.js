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

// ---- Phase 3: natural-language schedules ----
const parsed = await post('/schedules/parse', { text: 'run this every day at 9am' }).then((r) => r.json())
assert(parsed.kind === 'cron' && parsed.spec === '0 9 * * *', `NL schedule parse: "${parsed.spec}"`)

const badParse = await post('/schedules/parse', { text: 'gibberish' })
assert(badParse.status === 422, 'unparseable schedule text returns 422')

const sched = await post(`/bots/${bot.id}/schedules`, { name: 'e2e ping', kind: 'interval', spec: '3', prompt: 'Schedule test: just say pong.', threadId: thread.id }).then((r) => r.json())
assert(sched.id > 0 && sched.next_run_at, 'interval schedule created with a next run time')

const badSched = await post(`/bots/${bot.id}/schedules`, { kind: 'cron', spec: '0 9 * *', prompt: 'nope' })
assert(badSched.status === 400, 'invalid cron spec rejected')

// Let the tick loop fire it (3s interval, 1s tick).
await sleep(11000)
const msgs3 = await get(`/threads/${thread.id}/messages`)
const schedMsg = msgs3.find((m) => m.role === 'user' && m.content.includes('[Scheduled run · e2e ping]'))
assert(schedMsg, 'scheduled run posted into the thread')
assert(msgs3.some((m) => m.role === 'assistant' && m.content.length > 0), 'scheduled run produced a streamed reply')

const activity = await get(`/bots/${bot.id}/activity`)
assert(activity.some((a) => a.kind === 'schedule' && a.summary.includes('e2e ping')), 'activity log records the scheduled run')

const disabled = await fetch(`${BASE}/api/schedules/${sched.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) })
assert(disabled.status === 200, 'schedule can be paused')
await fetch(`${BASE}/api/schedules/${sched.id}`, { method: 'DELETE' })

// ---- Phase 3: webhook receiver (isolated listener on :8800) ----
const hook = await post(`/bots/${bot.id}/hooks`, { name: 'e2e hook' }).then((r) => r.json())
assert(hook.secret && hook.secret.startsWith('whk_'), 'hook secret returned once at creation')
const hooksList = await get(`/bots/${bot.id}/hooks`)
assert(!JSON.stringify(hooksList).includes(hook.secret), 'secret never appears in subsequent API reads')

const wb = 'http://127.0.0.1:8800'
const wbHealth = await fetch(`${wb}/health`).then((r) => r.json())
assert(wbHealth.ok === true, 'webhook /health responds')

const noAuth = await fetch(`${wb}/hooks/${hook.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'nope' }) })
assert(noAuth.status === 401, 'hook without bearer secret is rejected')

const badAuth = await fetch(`${wb}/hooks/${hook.id}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer whk_wrong' }, body: JSON.stringify({ prompt: 'nope' }) })
assert(badAuth.status === 401, 'hook with wrong secret is rejected')

const notFound = await fetch(`${wb}/api/bots`)
assert(notFound.status === 404, 'webhook listener never exposes the main API')

const hookHit = await fetch(`${wb}/hooks/${hook.id}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${hook.secret}` }, body: JSON.stringify({ prompt: 'Webhook test: say hello.' }) })
assert(hookHit.status === 202, `webhook accepted the run (${hookHit.status})`)
const hookPayload = await hookHit.json()
assert(hookPayload.threadId > 0, 'webhook response names the target thread')
await sleep(2500)
const msgs4 = await get(`/threads/${hookPayload.threadId}/messages`)
assert(msgs4.some((m) => m.role === 'user' && m.content.includes('[Webhook · e2e hook]')), 'webhook prompt landed in the thread')
assert(msgs4.some((m) => m.role === 'assistant' && m.content.length > 0), 'webhook-triggered run replied')

const activity2 = await get(`/bots/${bot.id}/activity`)
assert(activity2.some((a) => a.kind === 'webhook'), 'activity log records the webhook hit')

const rotated = await fetch(`${BASE}/api/hooks/${hook.id}/rotate`, { method: 'POST' }).then((r) => r.json())
assert(rotated.secret && rotated.secret !== hook.secret, 'secret rotates to a fresh value')
const oldAuth = await fetch(`${wb}/hooks/${hook.id}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${hook.secret}` }, body: JSON.stringify({ prompt: 'stale' }) })
assert(oldAuth.status === 401, 'old secret stops working after rotation')
await fetch(`${BASE}/api/hooks/${hook.id}`, { method: 'DELETE' })

// ---- Phase 3: connected app (GitHub) exposed through the tool registry ----
const tools3 = await get(`/bots/${bot.id}/tools`)
const ghTool = tools3.find((t) => t.id === 'github_list_issues')
assert(ghTool && ghTool.label.includes('GitHub'), 'GitHub integration tool registered')
const integrations = await get('/integrations')
assert(integrations.some((i) => i.id === 'github' && i.tools.length >= 2), 'integrations endpoint lists the GitHub app')

// ---- Phase 4: inter-agent handoff ----
const coderName = `coder-${Date.now()}`
const coderBot = await post('/bots', { name: coderName, avatar: '🦉', system_prompt: 'You are a terse coding helper.', engine: 'mock', tool_permissions: {} }).then((r) => r.json())
assert(coderBot.id > 0, 'second bot created for handoff')

const handoffThread = await post('/threads', { botId: bot.id }).then((r) => r.json())
await post(`/threads/${handoffThread.id}/messages`, { text: `ask ${coderName} to introduce himself in one sentence` })
await sleep(3000)
const hCalls = await get(`/threads/${handoffThread.id}/tool-calls`)
const ask = hCalls.find((c) => c.tool === 'ask_bot')
assert(ask && ask.status === 'done', 'ask_bot handoff ran automatically (no approval needed)')
assert(ask.result.includes(`answer from @${coderName}`), `handoff reply captured: ${ask.result.slice(0, 50)}`)
const hMsgs = await get(`/threads/${handoffThread.id}/messages`)
assert(hMsgs.some((m) => m.role === 'assistant' && m.content.length > 0), 'delegating bot answers using the reply')
assert(ask.result.includes(coderName), 'handoff is visible in the thread ("asked @coder")')
const hActivity = await get(`/bots/${coderBot.id}/activity`)
assert(hActivity.some((a) => a.kind === 'handoff'), 'handoff logged in the answering bot\'s activity')

await post(`/threads/${handoffThread.id}/messages`, { text: 'ask ' + bot.name + ' to introduce himself' })
await sleep(2000)
const selfCalls = (await get(`/threads/${handoffThread.id}/tool-calls`)).filter((c) => c.tool === 'ask_bot')
const selfCall = selfCalls.at(-1)
assert(selfCall && selfCall.status === 'failed' && selfCall.result.includes('cannot ask itself'), 'a bot cannot hand off to itself (fails gracefully)')

// ---- Phase 4: parallel runs don't block each other ----
const tA = await post('/threads', { botId: bot.id }).then((r) => r.json())
const tB = await post('/threads', { botId: coderBot.id }).then((r) => r.json())
await Promise.all([
  post(`/threads/${tA.id}/messages`, { text: 'Hello Neo, are you there?' }),
  post(`/threads/${tB.id}/messages`, { text: 'Parallel ping from the other bot.' }),
])
await sleep(3000)
const msgsA = await get(`/threads/${tA.id}/messages`)
const msgsB = await get(`/threads/${tB.id}/messages`)
assert(msgsA.some((m) => m.role === 'assistant' && m.content.length > 10), 'run A completed')
assert(msgsB.some((m) => m.role === 'assistant' && m.content.length > 10), 'run B completed while A was streaming')
assert(msgsA.every((m) => !m.content.includes('Parallel ping')) && msgsB.every((m) => !m.content.includes('Hello Neo')), 'no cross-talk between parallel threads')

// ---- Phase 4: closing a chat aborts its run but never kills another ----
const tC = await post('/threads', { botId: bot.id }).then((r) => r.json())
const del = await post(`/threads/${tC.id}/messages`, { text: 'Hello Neo, are you there?' })
assert(del.ok, 'run started on thread C')
const delRes = await fetch(`${BASE}/api/threads/${tC.id}`, { method: 'DELETE' })
assert(delRes.status === 200, 'closing a chat (thread delete) returns ok')
const gone = await fetch(`${BASE}/api/threads/${tC.id}/messages`)
assert(gone.status === 404, 'deleted chat and its messages are gone')
const msgsB2 = await get(`/threads/${tB.id}/messages`)
await post(`/threads/${tB.id}/messages`, { text: 'Still there after a chat was closed?' })
await sleep(2500)
const msgsB3 = await get(`/threads/${tB.id}/messages`)
assert(msgsB3.length > msgsB2.length, 'other bots keep running after a chat is closed')
await fetch(`${BASE}/api/threads/${tB.id}`, { method: 'DELETE' })
await fetch(`${BASE}/api/threads/${tA.id}`, { method: 'DELETE' })

// ---- Phase 4: served UI (production packaging path) ----
const rootPage = await fetch(`${BASE}/`)
if (rootPage.status === 200) {
  const html = await rootPage.text()
  assert(html.includes('id="root"'), 'built UI is served by the harness server (desktop packaging path)')
} else {
  console.log('ok - (app/dist not built; static serving skipped)')
}

// ---- Phase 5: CLI drivers (gemini-cli, opencode, claude-code) ----
const STUBS = '/tmp/neomaus-cli-stubs'
const drivers5 = await get('/drivers')
const engineIds = drivers5.map((d) => d.id)
assert(['gemini-cli', 'opencode', 'claude-code'].every((e) => engineIds.includes(e)), 'all three CLI engines registered')
const cliMeta = drivers5.find((d) => d.id === 'claude-code')
assert(cliMeta.cli && cliMeta.cli.installHint.includes('claude-code'), 'CLI driver exposes install hint + detection metadata')

const claudeBot = await post('/bots', { name: `claudey-${Date.now()}`, engine: 'claude-code', cli_options: { bin: `${STUBS}/fake-claude.sh`, cwd: '/tmp', approval_mode: 'plan' } }).then((r) => r.json())
const t5a = await post('/threads', { botId: claudeBot.id }).then((r) => r.json())
await post(`/threads/${t5a.id}/messages`, { text: 'read the demo file' })
await sleep(3500)
const msgs5 = await get(`/threads/${t5a.id}/messages`)
assert(msgs5.some((m) => m.role === 'assistant' && m.content.includes('Hello from fake claude')), 'claude-code streams stream-json output into the thread')
const calls5 = await get(`/threads/${t5a.id}/tool-calls`)
assert(calls5.some((c) => c.tool === 'Read' && c.status === 'done'), 'CLI tool_use surfaces as an informational tool card')
const act5 = await get(`/bots/${claudeBot.id}/activity`)
assert(act5.some((a) => a.kind === 'cli'), 'CLI stderr lands in the activity log')

const gemBot = await post('/bots', { name: `gemmy-${Date.now()}`, engine: 'gemini-cli', cli_options: { bin: `${STUBS}/fake-gemini.sh` } }).then((r) => r.json())
const t5b = await post('/threads', { botId: gemBot.id }).then((r) => r.json())
await post(`/threads/${t5b.id}/messages`, { text: 'say hi' })
await sleep(2500)
const msgs5b = await get(`/threads/${t5b.id}/messages`)
assert(msgs5b.some((m) => m.role === 'assistant' && m.content.includes('gemini stub says hi')), 'gemini-cli streams plain-text output into the thread')

const openBot = await post('/bots', { name: `oppy-${Date.now()}`, engine: 'opencode', cli_options: { bin: '/nonexistent/opencode-fake' } }).then((r) => r.json())
const t5c = await post('/threads', { botId: openBot.id }).then((r) => r.json())
await post(`/threads/${t5c.id}/messages`, { text: 'anything' })
await sleep(1500)
const msgs5c = await get(`/threads/${t5c.id}/messages`)
assert(msgs5c.some((m) => m.role === 'assistant' && String(m.content).startsWith('⚠️')), 'missing CLI binary fails recoverably (⚠️ message, no crash)')
assert((await get('/health')).ok === true, 'server healthy after CLI failure')

console.log('\nE2E PASS ✅')
ws.close()
process.exit(0)
