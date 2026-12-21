// ---------------------------------------------------------------------------
// Tool registry — what an agent can DO. Every tool is host-executed, declared
// per driver (driver.tools) and gated per bot via tool_permissions.
// Tools marked risky:true always go through the permission broker unless the
// bot's mode for them is "auto".
// ---------------------------------------------------------------------------
import { exec } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Driver } from './contracts.ts'
import { queries } from './db.ts'
import { getSecret } from './credentials.ts'
import { integrationToolMap } from './integrations/index.ts'

export const WORKSPACE_DIR =
  process.env.NEOMAUS_WORKSPACE || path.join(process.env.NEOMAUS_DATA_DIR || `${process.env.HOME}/.neomaus`, 'workspace')

const MAX_OUTPUT = 4000

function clip(text: unknown) {
  const s = String(text ?? '')
  return s.length > MAX_OUTPUT ? `${s.slice(0, MAX_OUTPUT)}\n…(truncated)` : s
}

// Keep file tools inside the workspace dir.
function safeJoin(relative: unknown) {
  const target = path.resolve(WORKSPACE_DIR, String(relative ?? ''))
  if (!target.startsWith(path.resolve(WORKSPACE_DIR) + path.sep) && target !== path.resolve(WORKSPACE_DIR)) {
    throw new Error(`path escapes the workspace (${WORKSPACE_DIR})`)
  }
  return target
}

// Outbound requests must not reach private/internal networks.
function assertPublicUrl(raw: unknown) {
  let url
  try {
    url = new URL(String(raw ?? ''))
  } catch {
    throw new Error('invalid URL')
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('only http/https URLs are allowed')
  const host = url.hostname.toLowerCase()
  const blocked =
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === '[::1]' ||
    host === '0.0.0.0'
  if (blocked) throw new Error(`requests to private addresses are blocked (${host})`)
  return url
}

// Inter-agent handoff (Phase 4): the delegate function lives in agent.js and is
// injected here to avoid a circular import. agent.js owns the request/response
// bus; this tool is just the model-facing surface.
let delegateToBotFn: ((bot: unknown, question: string, depth: number) => Promise<string>) | null = null
export function setDelegator(fn: (bot: unknown, question: string, depth: number) => Promise<string>) {
  delegateToBotFn = fn
}

export interface ToolDef {
  label: string
  description: string
  risky: boolean
  argsExample?: Record<string, unknown>
  run: (args: Record<string, unknown>, ctx: Record<string, unknown>) => Promise<unknown> | unknown
}

export const toolRegistry = {
  ask_bot: {
    label: 'Ask another bot',
    description: 'Delegate a question to another bot by name; its reply comes back to you. Use for expertise you lack.',
    risky: false,
    argsExample: { bot: 'coder', question: 'How do I reverse a string in JavaScript?' },
    async run({ bot: name, question }: { bot?: string; question?: string }, { depth = 0, excludeBotId }: { depth?: number; excludeBotId?: number } = {}) {
      if (depth >= 2) throw new Error('handoff depth limit reached (bots cannot chain more than one level)')
      const target = queries.getBotByName.get(String(name ?? '').trim())
      if (!target) {
        const names = queries.listBots.all().map((b: { name: string }) => b.name).join(', ')
        throw new Error(`no bot named "${name}". Available bots: ${names || '(none)'}`)
      }
      if (target.id === excludeBotId) throw new Error('a bot cannot ask itself — answer directly instead')
      if (!String(question ?? '').trim()) throw new Error('question is required')
      if (!delegateToBotFn) throw new Error('handoff bus is not ready')
      const reply = await delegateToBotFn(target, String(question).trim(), depth + 1)
      return `answer from @${target.name}: ${reply}`
    },
  },

  shell: {
    label: 'Shell',
    description: 'Run a shell command and return its output.',
    risky: true,
    argsExample: { command: 'ls -la' },
    async run({ command }: { command?: string }, { signal }: { signal?: AbortSignal } = {}) {
      if (!command || typeof command !== 'string') throw new Error('args.command (string) is required')
      await fs.mkdir(WORKSPACE_DIR, { recursive: true })
      return await new Promise((resolve, reject) => {
        exec(command, { cwd: WORKSPACE_DIR, timeout: 30_000, maxBuffer: 1_000_000, signal }, (err, stdout, stderr) => {
          if (err && !stdout && !stderr) return reject(new Error(clip(err.message)))
          const out = [stdout && `stdout:\n${clip(stdout)}`, stderr && `stderr:\n${clip(stderr)}`, (err as { killSignal?: number })?.killSignal ? 'timed out after 30s' : '']
            .filter(Boolean)
            .join('\n')
          resolve(out || '(no output)')
        })
      })
    },
  },
  file_read: {
    label: 'Read file',
    description: 'Read a text file from the bot workspace.',
    risky: false,
    argsExample: { path: 'notes.txt' },
    async run({ path: rel }: { path?: string }) {
      if (!rel) throw new Error('args.path is required')
      const text = await fs.readFile(safeJoin(rel), 'utf8')
      return clip(text)
    },
  },
  file_write: {
    label: 'Write file',
    description: 'Create or overwrite a text file in the bot workspace.',
    risky: true,
    argsExample: { path: 'notes.txt', content: 'hello' },
    async run({ path: rel, content }: { path?: string; content?: string }) {
      if (!rel) throw new Error('args.path is required')
      const target = safeJoin(rel)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, String(content ?? ''), 'utf8')
      return `wrote ${String(content ?? '').length} bytes to ${rel}`
    },
  },
  file_delete: {
    label: 'Delete file',
    description: 'Delete a file in the bot workspace.',
    risky: true,
    argsExample: { path: 'notes.txt' },
    async run({ path: rel }: { path?: string }) {
      if (!rel) throw new Error('args.path is required')
      await fs.unlink(safeJoin(rel))
      return `deleted ${rel}`
    },
  },
  web_fetch: {
    label: 'Web fetch',
    description: 'Fetch a public URL and return its text body.',
    risky: true,
    argsExample: { url: 'https://example.com' },
    async run({ url }: { url?: string }, { signal }: { signal?: AbortSignal } = {}) {
      if (!url) throw new Error('args.url is required')
      assertPublicUrl(url)
      const res = await fetch(url, { signal, redirect: 'follow', headers: { 'user-agent': 'NeoMaus/0.2 (+local desktop agent)' } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const type = res.headers.get('content-type') || ''
      const body = await res.text()
      if (!type.includes('text') && !type.includes('json')) return `HTTP ${res.status} (${type}), ${body.length} bytes of non-text content`
      return clip(`HTTP ${res.status} (${type})\n\n${body}`)
    },
  },
  web_search: {
    label: 'Web search',
    description: 'Search the web (needs a serper.dev key as credential "serper_api_key" or env SERPER_API_KEY).',
    risky: true,
    argsExample: { query: 'node:sqlite docs' },
    async run({ query }: { query?: string }, { signal }: { signal?: AbortSignal } = {}) {
      if (!query) throw new Error('args.query is required')
      const key = await getSecret('serper_api_key', 'SERPER_API_KEY')
      if (!key) throw new Error('no search key: save credential "serper_api_key" (serper.dev) or set SERPER_API_KEY')
      const res = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key },
        body: JSON.stringify({ q: query }),
        signal,
      })
      if (!res.ok) throw new Error(`search API ${res.status}`)
      const { organic = [] } = await res.json()
      return organic
        .slice(0, 5)
        .map((r: any, i: number) => `${i + 1}. ${r.title}\n   ${r.link}\n   ${clip(r.snippet)}`)
        .join('\n') || 'no results'
    },
  },
  memory_save: {
    label: 'Save memory',
    description: 'Save a note into your long-term memory for this bot.',
    risky: false,
    argsExample: { note: 'Naman prefers short answers' },
    async run({ note }: { note?: string }, { bot }: { bot: { id: number } }) {
      const text = String(note ?? '').trim()
      if (!text) throw new Error('args.note is required')
      queries.insertMemory.run(bot.id, text.slice(0, 1000))
      return 'saved to long-term memory.'
    },
  },
  memory_recall: {
    label: 'Recall memory',
    description: 'Search your long-term memory for this bot.',
    risky: false,
    argsExample: { query: 'preferences' },
    async run({ query, bot }: { query?: string; bot: { id: number } }) {
      const rows = query
        ? queries.searchMemories.all(bot.id, `%${String(query).trim()}%`)
        : queries.listMemories.all(bot.id, 10)
      if (!rows.length) return 'memory is empty.'
      return rows.map((r) => `• ${r.content}`).join('\n')
    },
  },
}

// Connected-app tools (Phase 3) live in the same registry and are gated per
// bot exactly like the built-in ones.
Object.assign(toolRegistry, integrationToolMap())

export function listToolSummaries() {
  return Object.entries(toolRegistry).map(([id, t]) => ({
    id,
    label: t.label,
    description: t.description,
    risky: t.risky,
    argsExample: t.argsExample,
  }))
}

export function getTool(id: string) {
  return (toolRegistry as unknown as Record<string, ToolDef>)[id]
}
