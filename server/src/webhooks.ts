// ---------------------------------------------------------------------------
// Webhook receiver (Phase 3) — a separate, minimal HTTP listener on
// 127.0.0.1:8800 (or OMB_WEBHOOK_PORT). It exposes ONLY:
//   GET  /health
//   POST /hooks/<hookId>   with `Authorization: Bearer <secret>`
// It never mounts the app's broader API. The hook secret is generated once at
// creation (and on rotation) and shown to the user exactly once; only its
// SHA-256 hash is stored.
// ---------------------------------------------------------------------------
import http from 'node:http'
import crypto from 'node:crypto'
import { queries, logActivity } from './db.ts'
import { runAgent } from './agent.ts'
import { SERVER_HOST } from '@neomaus/shared'

export function hashSecret(secret: string) {
  return crypto.createHash('sha256').update(secret).digest('hex')
}

function newSecret() {
  return `whk_${crypto.randomBytes(24).toString('base64url')}`
}

export function createHook(botId: number, name: string) {
  const id = crypto.randomUUID()
  const secret = newSecret()
  queries.insertHook.run(id, botId, name, hashSecret(secret))
  return { id, secret }
}

export function rotateHookSecret(hookId: string) {
  const hook = queries.getHook.get(hookId)
  if (!hook) return null
  const secret = newSecret()
  queries.rotateHookSecret.run(hashSecret(secret), hookId)
  return { id: hookId, secret }
}

function safeEqual(a: string, b: string) {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb)
}

function readBody(req: import('node:http').IncomingMessage) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk: Buffer) => {
      data += chunk
      if (data.length > 512 * 1024) {
        reject(new Error('body too large'))
        req.destroy()
      }
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

// Verify auth, then kick off a bot run with the prompt from the payload.
async function handleHook(hookId: number | string, req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) {
  const hook = queries.getHook.get(hookId)
  const send = (status: number, payload: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(payload))
  }
  if (!hook || !hook.enabled) return send(404, { error: 'not found' })

  const auth = String(req.headers.authorization || '')
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!token || !safeEqual(hashSecret(token), hook.secret_hash)) {
    return send(401, { error: 'invalid or missing bearer secret' })
  }

  let body: Record<string, unknown> = {}
  try {
    const raw = await readBody(req)
    body = raw ? (JSON.parse(String(raw)) as Record<string, unknown>) : {}
  } catch {
    return send(400, { error: 'body must be JSON' })
  }
  const prompt = String(body.prompt ?? '').trim()
  if (!prompt) return send(400, { error: 'prompt is required' })

  const bot = queries.getBot.get(hook.bot_id)
  if (!bot) return send(404, { error: 'hook bot no longer exists' })

  let threadId = Number(body.threadId) || null
  const threadRow = threadId ? queries.getThread.get(threadId) : undefined
  if (!threadId || !threadRow || threadRow.bot_id !== hook.bot_id) {
    const latest = queries.listThreads.all(hook.bot_id)[0]
    threadId = latest
      ? latest.id
      : Number(queries.insertThread.run(hook.bot_id, `Webhook · ${hook.name}`).lastInsertRowid)
  }

  queries.insertMessage.run(threadId, 'user', `[Webhook · ${hook.name}]\n${prompt}`)
  const assistant = queries.insertMessage.run(threadId, 'assistant', '')
  queries.touchHook.run(hookId)
  logActivity(hook.bot_id, threadId, 'webhook', `Webhook "${hook.name}" triggered a run`, prompt)

  // Fire-and-forget, same as chat: output streams into the thread.
  runAgent(queries.getThread.get(threadId)!, queries.getMessage.get(Number(assistant.lastInsertRowid))!, { source: 'webhook' })
  send(202, { ok: true, threadId })
}

export function startWebhookReceiver() {
  const port = Number(process.env.OMB_WEBHOOK_PORT || 8800)
  const server = http.createServer((req, res) => {
    let url
    try {
      url = new URL(req.url ?? '/', `http://${SERVER_HOST}`)
    } catch {
      res.writeHead(400); res.end(); return
    }
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, service: 'neomaus-webhooks' }))
      return
    }
    const match = url.pathname.match(/^\/hooks\/([A-Za-z0-9-]+)$/)
    if (req.method === 'POST' && match) {
      handleHook(match[1], req, res).catch(() => {
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: 'internal error' }))
        }
      })
      return
    }
    // Everything else — including any attempt to reach the main API here — is a 404.
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'not found' }))
  })
  server.listen(port, SERVER_HOST, () => {
    console.log(`NeoMaus webhook receiver → http://${SERVER_HOST}:${port}/health (hooks only, nothing else)`)
  })
  return server
}
