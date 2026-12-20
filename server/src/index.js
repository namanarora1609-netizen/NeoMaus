// NeoMaus harness server — REST + WebSocket on 127.0.0.1:8799 (localhost only).
import express from 'express'
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { SERVER_HOST, SERVER_PORT_DEFAULT, WS_EVENTS } from '@neomaus/shared'
import { queries, seedDefaultBot } from './db.js'
import { registerDriver, getDriver, listDrivers } from './contracts.js'
import { mockDriver } from './drivers/mock.js'
import { geminiDriver } from './drivers/gemini.js'
import { openaiDriver } from './drivers/openai.js'

registerDriver(mockDriver)
registerDriver(geminiDriver)
registerDriver(openaiDriver)

// The seeded default bot uses the first engine with credentials available.
const forcedDriver = process.env.NEOMAUS_DRIVER
const defaultEngine = forcedDriver || (process.env.GEMINI_API_KEY ? 'gemini' : process.env.OPENAI_API_KEY ? 'openai' : 'mock')
seedDefaultBot(defaultEngine)

const app = express()
app.use(express.json({ limit: '2mb' }))

app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'neomaus' }))
app.get('/api/drivers', (_req, res) => res.json(listDrivers()))

// ---- Bots ----
app.get('/api/bots', (_req, res) => res.json(queries.listBots.all()))
app.post('/api/bots', (req, res) => {
  const { name, avatar, system_prompt, engine, model } = req.body ?? {}
  if (!name) return res.status(400).json({ error: 'name is required' })
  const r = queries.insertBot.run(name, avatar || '🤖', system_prompt || '', engine || 'mock', model || '')
  res.status(201).json(queries.getBot.get(r.lastInsertRowid))
})
app.patch('/api/bots/:id', (req, res) => {
  const bot = queries.getBot.get(req.params.id)
  if (!bot) return res.status(404).json({ error: 'bot not found' })
  const next = { ...bot, ...req.body }
  queries.updateBot.run(next.name, next.avatar, next.system_prompt, next.engine, next.model, bot.id)
  res.json(queries.getBot.get(bot.id))
})
app.delete('/api/bots/:id', (req, res) => {
  queries.deleteBot.run(req.params.id)
  res.json({ ok: true })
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

// ---- Agent run: stream tokens from the bot's driver into the thread ----
function runAgent(thread, assistantMessage) {
  const bot = queries.getBot.get(thread.bot_id)
  const history = queries.listMessages.all(thread.id)
  const messages = history
    .filter((m) => m.id < assistantMessage.id && m.content.trim() !== '')
    .map((m) => ({ role: m.role, content: m.content }))

  let driver
  try {
    driver = getDriver(bot.engine)
  } catch (err) {
    return fail(thread.id, assistantMessage.id, err)
  }

  const controller = new AbortController()
  const model = bot.model || driver.defaultModel
  ;(async () => {
    let full = ''
    let sinceFlush = 0
    for await (const token of driver.stream({
      system: bot.system_prompt || null,
      messages,
      model,
      signal: controller.signal,
    })) {
      full += token
      sinceFlush += token.length
      if (sinceFlush >= 16) {
        sinceFlush = 0
        broadcast({ type: WS_EVENTS.TOKEN, threadId: thread.id, messageId: assistantMessage.id, text: token })
      }
    }
    if (sinceFlush > 0) broadcast({ type: WS_EVENTS.TOKEN, threadId: thread.id, messageId: assistantMessage.id, text: '' })
    queries.updateMessage.run(full, assistantMessage.id)
    broadcast({ type: WS_EVENTS.DONE, threadId: thread.id, messageId: assistantMessage.id, content: full })
  })().catch((err) => {
    if (err.name === 'AbortError') return
    fail(thread.id, assistantMessage.id, err)
  })
}

function fail(threadId, messageId, err) {
  const message = err?.message || String(err)
  queries.updateMessage.run(`⚠️ ${message}`, messageId)
  broadcast({ type: WS_EVENTS.ERROR, threadId, messageId, error: message })
}

// ---- WebSocket for streaming ----
const server = http.createServer(app)
const wss = new WebSocketServer({ server, path: '/ws' })
function broadcast(data) {
  const raw = JSON.stringify(data)
  for (const client of wss.clients) if (client.readyState === 1) client.send(raw)
}

const port = Number(process.env.NEOMAUS_PORT || SERVER_PORT_DEFAULT)
server.listen(port, SERVER_HOST, () => {
  console.log(`NeoMaus harness server → http://${SERVER_HOST}:${port} (drivers: ${listDrivers().map((d) => d.id).join(', ')})`)
})
