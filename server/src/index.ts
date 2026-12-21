// NeoMaus harness server — REST + WebSocket on 127.0.0.1:8799 (localhost only).
import express from 'express'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { SERVER_HOST, SERVER_PORT_DEFAULT } from '@neomaus/shared'
import { queries, seedDefaultBot, expireStaleApprovals } from './db.ts'
import { registerDriver, getDriver, listDrivers  , type Driver } from './contracts.ts'
import { makeCliDrivers } from './cli-driver.ts'
import { mockDriver } from './drivers/mock.ts'
import { geminiDriver } from './drivers/gemini.ts'
import { openaiDriver } from './drivers/openai.ts'
import { runAgent, setBroadcaster, decideToolCall, memoryApi, availableTools, abortThreadRuns } from './agent.ts'
import { listToolSummaries, WORKSPACE_DIR } from './tools.ts'
import { listCredentials, setCredential, removeCredential } from './credentials.ts'
import { startScheduler, computeNextRun } from './scheduler.ts'
import { parseNaturalSchedule, looksLikeCron } from './nl_schedule.ts'
import { startWebhookReceiver, createHook, rotateHookSecret } from './webhooks.ts'
import { listIntegrations } from './integrations/index.ts'

registerDriver(mockDriver)
registerDriver(geminiDriver)
registerDriver(openaiDriver)
// Phase 5: external coding CLIs as engines (auto-detected on PATH).
for (const cliDriver of makeCliDrivers()) registerDriver(cliDriver)

// The seeded default bot uses the first engine with credentials available.
const forcedDriver: string | undefined = process.env.NEOMAUS_DRIVER
const defaultEngine = forcedDriver || (process.env.GEMINI_API_KEY ? 'gemini' : process.env.OPENAI_API_KEY ? 'openai' : 'mock')
seedDefaultBot(defaultEngine)
expireStaleApprovals() // approval cards can't survive a restart — close them out

const app = express()
app.use(express.json({ limit: '2mb' }))

app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'neomaus' }))
app.get('/api/drivers', (_req, res) => res.json(listDrivers()))
app.get('/api/tools', (_req, res) => res.json(listToolSummaries()))
app.get('/api/workspace', (_req, res) => res.json({ dir: WORKSPACE_DIR }))

// ---- Bots ----
const TOOL_MODES = ['off', 'ask', 'auto']
// Phase 5: per-CLI config (bin, cwd, approval mode, extra args, env).
function sanitizeCliOptions(raw: unknown) {
  if (raw === undefined || raw === null) return '{}'
  let src = raw
  if (typeof src === 'string') {
    try { src = JSON.parse(src) } catch { return '{}' }
  }
  if (typeof src !== 'object' || !src) return '{}'
  const source = src as Record<string, unknown>
  const clean: Record<string, unknown> = {}
  for (const key of ['bin', 'cwd', 'approval_mode', 'extra_args'] as const) {
    if (typeof source[key] === 'string' && (source[key] as string).trim()) (clean as Record<string, unknown>)[key] = (source[key] as string).trim().slice(0, 500)
  }
  if (source.env && typeof source.env === 'object') {
    (clean as Record<string, unknown>).env = {}
    for (const [k, v] of Object.entries(source.env as Record<string, unknown>)) {
      if (typeof v === 'string') (clean.env as Record<string, string>)[String(k).slice(0, 80)] = v.slice(0, 500)
    }
  }
  return JSON.stringify(clean)
}

function sanitizePermissions(raw: unknown) {
  const perms = typeof raw === 'object' && raw ? raw : {}
  const clean: Record<string, unknown> = {}
  for (const [tool, mode] of Object.entries(perms as Record<string, string>)) {
    if (listToolSummaries().some((t) => t.id === tool) && TOOL_MODES.includes(mode)) clean[tool] = mode
  }
  return JSON.stringify(clean)
}

app.get('/api/bots', (_req, res) => res.json(queries.listBots.all()))
app.post('/api/bots', (req, res) => {
  const { name, avatar, system_prompt, engine, model, tool_permissions } = req.body ?? {}
  if (!name) return res.status(400).json({ error: 'name is required' })
  if (engine && !listDrivers().some((d) => d.id === engine)) return res.status(400).json({ error: `unknown engine: ${engine}` })
  const r = queries.insertBot.run(
    name, avatar || '🤖', system_prompt || '', engine || 'mock', model || '', sanitizePermissions(tool_permissions),
    sanitizeCliOptions(req.body?.cli_options)
  )
  res.status(201).json(queries.getBot.get(r.lastInsertRowid))
})
app.patch('/api/bots/:id', (req, res) => {
  const bot = queries.getBot.get(req.params.id)
  if (!bot) return res.status(404).json({ error: 'bot not found' })
  const next = { ...bot, ...req.body }
  if (req.body?.engine && !listDrivers().some((d) => d.id === req.body.engine)) {
    return res.status(400).json({ error: `unknown engine: ${req.body.engine}` })
  }
  const perms = 'tool_permissions' in (req.body ?? {}) ? sanitizePermissions(req.body.tool_permissions) : bot.tool_permissions
  const cliOpts = 'cli_options' in (req.body ?? {}) ? sanitizeCliOptions(req.body.cli_options) : bot.cli_options
  queries.updateBot.run(next.name, next.avatar, next.system_prompt, next.engine, next.model, perms, cliOpts, bot.id)
  res.json(queries.getBot.get(bot.id))
})
// Closing a chat: abort its runs first so nothing keeps writing or hanging.
app.delete('/api/threads/:id', (req, res) => {
  const thread = queries.getThread.get(req.params.id)
  if (!thread) return res.status(404).json({ error: 'thread not found' })
  abortThreadRuns(thread.id)
  queries.deleteThreadToolCalls.run(thread.id)
  queries.deleteThreadMessages.run(thread.id)
  queries.deleteThread.run(thread.id)
  res.json({ ok: true })
})

app.delete('/api/bots/:id', (req, res) => {
  queries.deleteBot.run(req.params.id)
  res.json({ ok: true })
})
// Tools available to one bot (driver-declared ∩ registry, minus "off" entries)
app.get('/api/bots/:id/tools', (req, res) => {
  const bot = queries.getBot.get(req.params.id)
  if (!bot) return res.status(404).json({ error: 'bot not found' })
  let driver
  try {
    driver = getDriver(bot.engine)
  } catch {
    driver = { tools: [] }
  }
  const perms = JSON.parse(bot.tool_permissions || '{}')
  res.json(
    listToolSummaries()
      .filter((t) => availableTools(bot, driver as Driver).includes(t.id))
      .map((t) => ({ ...t, mode: perms[t.id] ?? (t.risky ? 'ask' : 'auto') }))
  )
})

// ---- Threads & messages ----
app.get('/api/threads', (req, res) => {
  if (!req.query.botId) return res.status(400).json({ error: 'botId is required' })
  res.json(queries.listThreads.all(req.query.botId))
})
app.post('/api/threads', (req, res) => {
  const { botId, title } = req.body ?? {}
  const bot = queries.getBot.get(botId)
  if (!bot) return res.status(400).json({ error: 'botId is required' })
  const r = queries.insertThread.run(bot.id, title || 'New chat')
  res.status(201).json(queries.getThread.get(r.lastInsertRowid))
})
app.get('/api/threads/:id/messages', (req, res) => {
  if (!queries.getThread.get(req.params.id)) return res.status(404).json({ error: 'thread not found' })
  res.json(queries.listMessages.all(req.params.id))
})
app.get('/api/threads/:id/tool-calls', (req, res) => {
  if (!queries.getThread.get(req.params.id)) return res.status(404).json({ error: 'thread not found' })
  res.json(queries.listToolCalls.all(req.params.id))
})

// Post a user message and start a streamed agent run.
app.post('/api/threads/:id/messages', (req, res) => {
  const thread = queries.getThread.get(req.params.id)
  if (!thread) return res.status(404).json({ error: 'thread not found' })
  const text = (req.body?.text ?? '').trim()
  if (!text) return res.status(400).json({ error: 'text is required' })

  const user = queries.insertMessage.run(thread.id, 'user', text)
  const assistant = queries.insertMessage.run(thread.id, 'assistant', '')
  runAgent(thread, queries.getMessage.get(Number(assistant.lastInsertRowid))!)
  res.status(201).json({ userMessageId: user.lastInsertRowid, assistantMessageId: assistant.lastInsertRowid })
})

// ---- Permission broker: approve / reject / edit a pending tool call ----
app.post('/api/tool-calls/:id/decision', (req, res) => {
  const { decision, args } = req.body ?? {}
  if (!['approved', 'denied', 'edited'].includes(decision)) {
    return res.status(400).json({ error: 'decision must be approved | denied | edited' })
  }
  const record = queries.getToolCall.get(req.params.id)
  if (!record) return res.status(404).json({ error: 'tool call not found' })
  const updated = decideToolCall(Number(req.params.id), decision, decision === 'edited' ? args : undefined)
  if (!updated) return res.status(409).json({ error: 'tool call is not pending' })
  res.json({ ok: true, toolCall: updated })
})

// ---- Per-bot long-term memory ----
app.get('/api/bots/:id/memories', (req, res) => {
  const bot = queries.getBot.get(req.params.id)
  if (!bot) return res.status(404).json({ error: 'bot not found' })
  res.json(memoryApi.list(bot.id))
})
app.delete('/api/bots/:id/memories/:memoryId', (req, res) => {
  const bot = queries.getBot.get(req.params.id)
  if (!bot) return res.status(404).json({ error: 'bot not found' })
  memoryApi.remove(bot.id, Number(req.params.memoryId))
  res.json({ ok: true })
})

// ---- Credentials (write-only vault: the API never returns a value) ----
app.get('/api/credentials', (_req, res) => res.json(listCredentials()))
app.put('/api/credentials', (req, res) => {
  const { name, value } = req.body ?? {}
  if (!name || typeof value !== 'string' || value === '') return res.status(400).json({ error: 'name and value are required' })
  setCredential(name, value)
  res.status(201).json(listCredentials())
})
app.delete('/api/credentials/:name', (req, res) => {
  removeCredential(req.params.name)
  res.json({ ok: true })
})

// ---- WebSocket for streaming ----
// ---- Static UI (packaged desktop app / production) ----
// In dev the Vite dev server (5173) talks to this API; when app/dist exists
// (electron-builder build) the same server serves the built UI.
const DIST_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../app/dist')
if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  app.use(express.static(DIST_DIR))
  app.get(/^\/(?!api\/|ws\b).*/, (_req, res) => res.sendFile(path.join(DIST_DIR, 'index.html')))
  console.log('serving built UI from', DIST_DIR)
}

const server = http.createServer(app)
const wss = new WebSocketServer({ server, path: '/ws' })
setBroadcaster((data: unknown) => {
  const raw = JSON.stringify(data)
  for (const client of wss.clients) if (client.readyState === 1) client.send(raw)
})

// ---- Phase 3: schedules -----------------------------------------------------
app.get('/api/integrations', (_req, res) => res.json(listIntegrations()))

// Natural language -> cron/interval ("run this every day at 9am" -> 0 9 * * *)
app.post('/api/schedules/parse', (req, res) => {
  const parsed = parseNaturalSchedule(req.body?.text)
  if (!parsed) return res.status(422).json({ error: 'could not parse that into a schedule' })
  res.json(parsed)
})

app.get('/api/bots/:id/schedules', (req, res) => {
  const bot = queries.getBot.get(req.params.id)
  if (!bot) return res.status(404).json({ error: 'bot not found' })
  res.json(queries.listSchedules.all(bot.id))
})

app.post('/api/bots/:id/schedules', (req, res) => {
  const bot = queries.getBot.get(req.params.id)
  if (!bot) return res.status(404).json({ error: 'bot not found' })
  const { name, kind, spec, prompt } = req.body ?? {}
  let threadId = null
  if (req.body?.threadId) {
    const t = queries.getThread.get(req.body.threadId)
    if (!t || t.bot_id !== bot.id) return res.status(400).json({ error: 'threadId does not belong to this bot' })
    threadId = t.id
  }
  if (!['cron', 'interval'].includes(kind)) return res.status(400).json({ error: 'kind must be cron | interval' })
  if (kind === 'cron' && !looksLikeCron(spec)) return res.status(400).json({ error: `invalid cron expression: ${spec}` })
  if (kind === 'interval' && !(Number(spec) >= 1)) return res.status(400).json({ error: 'interval spec must be seconds >= 1' })
  if (!prompt?.trim()) return res.status(400).json({ error: 'prompt is required' })
  const next = computeNextRun(kind, spec)
  if (!next) return res.status(400).json({ error: `schedule never fires with spec: ${spec}` })
  const r = queries.insertSchedule.run(bot.id, threadId, name?.trim() || (kind === 'cron' ? `cron ${spec}` : `every ${spec}s`), kind, String(spec), prompt.trim(), next.toISOString())
  res.status(201).json(queries.getSchedule.get(r.lastInsertRowid))
})

app.patch('/api/schedules/:id', (req, res) => {
  const s = queries.getSchedule.get(req.params.id)
  if (!s) return res.status(404).json({ error: 'schedule not found' })
  if (typeof req.body?.enabled === 'boolean') queries.setScheduleEnabled.run(req.body.enabled ? 1 : 0, s.id)
  const next = { ...s, ...req.body }
  if (req.body?.kind !== undefined || req.body?.spec !== undefined) {
    if (!['cron', 'interval'].includes(next.kind)) return res.status(400).json({ error: 'kind must be cron | interval' })
    const n = computeNextRun(next.kind, next.spec)
    if (!n) return res.status(400).json({ error: `schedule never fires with spec: ${next.spec}` })
    queries.patchSchedule.run(next.name, next.kind, next.spec, next.prompt, queries.getSchedule.get(s.id)!.enabled, s.id)
    queries.setScheduleRun.run(null, n.toISOString(), s.id)
  } else if (req.body?.prompt !== undefined || req.body?.name !== undefined) {
    queries.patchSchedule.run(next.name, next.kind, next.spec, next.prompt, queries.getSchedule.get(s.id)!.enabled, s.id)
  }
  res.json(queries.getSchedule.get(s.id))
})

app.delete('/api/schedules/:id', (req, res) => {
  queries.deleteSchedule.run(req.params.id)
  res.json({ ok: true })
})

// ---- Phase 3: webhook hooks (secrets are shown once, stored as SHA-256 only) ----
app.get('/api/bots/:id/hooks', (req, res) => {
  const bot = queries.getBot.get(req.params.id)
  if (!bot) return res.status(404).json({ error: 'bot not found' })
  res.json(queries.listHooks.all(bot.id))
})

app.post('/api/bots/:id/hooks', (req, res) => {
  const bot = queries.getBot.get(req.params.id)
  if (!bot) return res.status(404).json({ error: 'bot not found' })
  const { id, secret } = createHook(bot.id, req.body?.name?.trim() || 'hook')
  res.status(201).json({ ...queries.getHook.get(id), secret, url: `http://127.0.0.1:${process.env.OMB_WEBHOOK_PORT || 8800}/hooks/${id}` })
})

app.post('/api/hooks/:id/rotate', (req, res) => {
  const result = rotateHookSecret(req.params.id)
  if (!result) return res.status(404).json({ error: 'hook not found' })
  res.json({ ...queries.getHook.get(result.id), secret: result.secret })
})

app.delete('/api/hooks/:id', (req, res) => {
  queries.deleteHook.run(req.params.id)
  res.json({ ok: true })
})

// ---- Phase 3: activity / run log ----
app.get('/api/bots/:id/activity', (req, res) => {
  const bot = queries.getBot.get(req.params.id)
  if (!bot) return res.status(404).json({ error: 'bot not found' })
  res.json(queries.listActivity.all(bot.id, Math.min(Number(req.query.limit) || 100, 500)))
})

const port = Number(process.env.NEOMAUS_PORT || SERVER_PORT_DEFAULT)
server.listen(port, SERVER_HOST, () => {
  console.log(`NeoMaus harness server → http://${SERVER_HOST}:${port} (drivers: ${listDrivers().map((d) => d.id).join(', ')})`)
})

// Phase 3 background services: persisted scheduler + isolated webhook receiver.
startScheduler()
startWebhookReceiver()
