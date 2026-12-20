// NeoMaus harness server — REST + WebSocket on 127.0.0.1:8799 (localhost only).
import express from 'express'
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { SERVER_HOST, SERVER_PORT_DEFAULT } from '@neomaus/shared'
import { queries, seedDefaultBot, expireStaleApprovals } from './db.js'
import { registerDriver, getDriver, listDrivers } from './contracts.js'
import { mockDriver } from './drivers/mock.js'
import { geminiDriver } from './drivers/gemini.js'
import { openaiDriver } from './drivers/openai.js'
import { runAgent, setBroadcaster, decideToolCall, memoryApi, availableTools } from './agent.js'
import { listToolSummaries, WORKSPACE_DIR } from './tools.js'
import { listCredentials, setCredential, removeCredential } from './credentials.js'

registerDriver(mockDriver)
registerDriver(geminiDriver)
registerDriver(openaiDriver)

// The seeded default bot uses the first engine with credentials available.
const forcedDriver = process.env.NEOMAUS_DRIVER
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
function sanitizePermissions(raw) {
  const perms = typeof raw === 'object' && raw ? raw : {}
  const clean = {}
  for (const [tool, mode] of Object.entries(perms)) {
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
    name, avatar || '🤖', system_prompt || '', engine || 'mock', model || '', sanitizePermissions(tool_permissions)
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
  queries.updateBot.run(next.name, next.avatar, next.system_prompt, next.engine, next.model, perms, bot.id)
  res.json(queries.getBot.get(bot.id))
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
      .filter((t) => availableTools(bot, driver).includes(t.id))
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
app.get('/api/threads/:id/messages', (req, res) => res.json(queries.listMessages.all(req.params.id)))
app.get('/api/threads/:id/tool-calls', (req, res) => res.json(queries.listToolCalls.all(req.params.id)))

// Post a user message and start a streamed agent run.
app.post('/api/threads/:id/messages', (req, res) => {
  const thread = queries.getThread.get(req.params.id)
  if (!thread) return res.status(404).json({ error: 'thread not found' })
  const text = (req.body?.text ?? '').trim()
  if (!text) return res.status(400).json({ error: 'text is required' })

  const user = queries.insertMessage.run(thread.id, 'user', text)
  const assistant = queries.insertMessage.run(thread.id, 'assistant', '')
  runAgent(thread, queries.getMessage.get(assistant.lastInsertRowid))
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
const server = http.createServer(app)
const wss = new WebSocketServer({ server, path: '/ws' })
setBroadcaster((data) => {
  const raw = JSON.stringify(data)
  for (const client of wss.clients) if (client.readyState === 1) client.send(raw)
})

const port = Number(process.env.NEOMAUS_PORT || SERVER_PORT_DEFAULT)
server.listen(port, SERVER_HOST, () => {
  console.log(`NeoMaus harness server → http://${SERVER_HOST}:${port} (drivers: ${listDrivers().map((d) => d.id).join(', ')})`)
})
