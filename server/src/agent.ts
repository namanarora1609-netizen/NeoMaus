// ---------------------------------------------------------------------------
// Agent run loop — streams a driver reply and lets the model call tools.
// Risky tool calls pause on the permission broker: an inline approval card
// (Approve / Reject / Edit) is shown in the chat and the run resumes on the
// decision. A denial feeds a "user denied" result back to the model instead of
// crashing the run.
// ---------------------------------------------------------------------------
import { queries, db, logActivity, type Bot, type Thread, type Message, type ToolCall } from './db.ts'
import { getDriver, type Driver } from './contracts.ts'
import { getTool, type ToolDef } from './tools.ts'
import { TOOL_MODES, WS_EVENTS } from '@neomaus/shared'

const TOOL_CALL_RE = /⟦TOOL⟧\s*(\{.*?\})\s*(?=\n|$)/g
const MAX_TOOL_ROUNDS = 6

let broadcastFn: (event: unknown) => void = () => {}
export function setBroadcaster(fn: (event: unknown) => void) {
  broadcastFn = fn
}
function broadcast(event: unknown) {
  broadcastFn(event)
}

// ---- Permission broker ------------------------------------------------------
// toolCallId -> resolve(decision); decisions come from POST /api/tool-calls/:id/decision
const pendingApprovals = new Map<number, (decision: string) => void>()

export function decideToolCall(toolCallId: number, decision: string, editedArgs?: unknown) {
  const row = queries.getToolCall.get(toolCallId)
  if (!row || row.status !== 'pending') return null
  if (editedArgs !== undefined) queries.updateToolCallArgs.run(toolCallId, JSON.stringify(editedArgs))
  const waiter = pendingApprovals.get(toolCallId)
  if (waiter) {
    pendingApprovals.delete(toolCallId)
    waiter(decision)
  } else {
    // Approval arrived for a run that is gone (restart) — just record it.
    queries.updateToolCallStatus.run(decision === 'denied' ? 'denied' : 'approved', 'stale decision', toolCallId)
  }
  return queries.getToolCall.get(toolCallId)
}

// ---- Inter-agent handoff bus -----------------------------------------------
// A bot delegates a question to another bot: request/response, no streaming,
// no tools on the target side (so handoffs can never recurse through tools).
export async function delegateToBot(target: Bot, question: string, depth = 1): Promise<string> {
  if (depth >= 3) throw new Error('handoff depth limit reached')
  const driver = getDriver(target.engine)
  const system = `${target.system_prompt || ''}${memoryBlock(target.id)}`.trim() || null
  const model = target.model || driver.defaultModel
  let reply = ''
  for await (const token of driver.stream({
    system,
    messages: [{ role: 'user' as const, content: `[Delegated question from another bot] ${question}` }],
    model,
    signal: new AbortController().signal,
    meta: { bot: target } as any,
  })) {
    reply += token
  }
  const { visible } = extractToolCalls(reply)
  const answer = (visible || reply).slice(0, 4000)
  logActivity(target.id, null, 'handoff', 'Answered a delegated question from another bot', question.slice(0, 200))
  return answer || '(no answer)'
}

// ---- Run registry: abortable, parallel-safe ---------------------------------
// The harness server owns every run. Closing/deleting one chat aborts only the
// runs on that thread; every other running bot keeps streaming.
const activeRuns = new Map<number, AbortController>() // threadId -> AbortController

export function abortThreadRuns(threadId: number | string) {
  const id = Number(threadId)
  const controller = activeRuns.get(id)
  if (controller) controller.abort()
  // Settle approval cards waiting on this thread so no run hangs forever.
  for (const [toolCallId, resolve] of [...pendingApprovals]) {
    const row = queries.getToolCall.get(toolCallId)
    if (row && row.thread_id === id) {
      pendingApprovals.delete(toolCallId)
      resolve('denied')
      queries.updateToolCallStatus.run('denied', 'chat closed', toolCallId)
    }
  }
}

export function runningThreadIds() {
  return [...activeRuns.keys()]
}

// ---- Per-bot tool availability ---------------------------------------------
export function availableTools(bot: Bot, driver: Driver) {
  const declared = driver.tools ?? []
  const perms = JSON.parse(bot.tool_permissions || '{}')
  return declared.filter((id: string) => getTool(id) && perms[id] !== TOOL_MODES.OFF)
}

function permissionFor(bot: Bot, toolId: string) {
  const perms = JSON.parse(bot.tool_permissions || '{}')
  return perms[toolId] ?? (getTool(toolId)?.risky ? TOOL_MODES.ASK : TOOL_MODES.AUTO)
}

function memoryBlock(botId: number) {
  const rows = queries.listMemories.all(botId, 12)
  if (!rows.length) return ''
  return `\n\n## Long-term memory (recall with memory_recall)\n${rows.map((r) => `• ${r.content}`).join('\n')}`
}

function toolInstructions(tools: string[]) {
  if (!tools.length) return ''
  const lines = tools
    .map((id) => {
      const t = getTool(id)
      return `- ${id}: ${t.description} args example: ${JSON.stringify(t.argsExample)}`
    })
    .join('\n')
  return (
    `\n\n## Tools\nYou can call tools. Available tools:\n${lines}\n\n` +
    `To call one, end your reply with exactly one line:\n` +
    `⟦TOOL⟧ {"tool":"<tool id>","args":{...}}\n` +
    `Then stop — the tool result will arrive as a "[Tool result]" message and you can continue. ` +
    `Only call a tool when it genuinely helps. Never invent tool output.`
  )
}

// Parse ⟦TOOL⟧ lines out of a streamed reply. Returns { visible, calls }.
function extractToolCalls(text: string) {
  const calls: { tool: string; args: Record<string, unknown> }[] = []
  for (const match of text.matchAll(TOOL_CALL_RE)) {
    try {
      const parsed = JSON.parse(match[1])
      if (parsed && typeof parsed.tool === 'string') {
        calls.push({ tool: parsed.tool, args: parsed.args ?? {} })
        continue
      }
    } catch {
      /* malformed JSON — leave the line visible so the user can see the bad call */
    }
  }
  const visible = text.replace(TOOL_CALL_RE, '').replace(/\n{3,}/g, '\n\n').trim()
  return { visible, calls }
}

// ---- Main loop ---------------------------------------------------------------
export async function runAgent(thread: Thread, assistantMessage: Message, { source: _source = 'chat', depth = 0 } = {}): Promise<void> {
  const controller = new AbortController()
  activeRuns.set(thread.id, controller)
  try {
    await runAgentInner(thread, assistantMessage, { depth, signal: controller.signal })
    return
  } finally {
    activeRuns.delete(thread.id)
  }
}

async function runAgentInner(thread: Thread, assistantMessage: Message, { depth = 0, signal }: { depth?: number; signal?: AbortSignal } = {}) {
  const bot = queries.getBot.get(thread.bot_id)
  if (!bot) return fail(thread.id, assistantMessage.id, new Error('bot not found'))
  const history = queries.listMessages.all(thread.id)
  const messages = history
    .filter((m) => m.id < assistantMessage.id && m.content.trim() !== '')
    .map((m) => ({ role: m.role, content: m.content }))

  let driver: Driver
  try {
    driver = getDriver(bot.engine)
  } catch (err) {
    return fail(thread.id, assistantMessage.id, err as Error)
  }

  const tools = availableTools(bot, driver)
  const system = `${bot.system_prompt || ''}${toolInstructions(tools)}${memoryBlock(bot.id)}`.trim() || null
  const model = bot.model || driver.defaultModel

  let full = ''
  let sinceFlush = 0
  const flush = () => {
    if (sinceFlush >= 16) {
      sinceFlush = 0
      broadcast({ type: WS_EVENTS.TOKEN, threadId: thread.id, messageId: assistantMessage.id, text: '' })
    }
  }

  // CLI drivers surface their own tool use as informational cards.
  const logToolCard = (tool: string, args?: unknown, output = '') => {
    try {
      const r = queries.insertToolCall.run(thread.id, bot.id, assistantMessage.id, String(tool).slice(0, 80), JSON.stringify(args ?? {}), 'done')
      queries.updateToolCallStatus.run('done', String(output ?? '').slice(0, 2000), Number(r.lastInsertRowid))
      broadcast({ type: WS_EVENTS.TOOL, threadId: thread.id, call: queries.getToolCall.get(Number(r.lastInsertRowid)) })
      logActivity(bot.id, thread.id, 'tool', `${tool} (via CLI)`, JSON.stringify(args ?? {}))
    } catch {
      /* non-fatal */
    }
  }

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let roundText = ''
      if (signal?.aborted) return full
      for await (const token of driver.stream({ system, messages, model, signal: signal as AbortSignal, meta: { thread, bot, assistantMessage, logTool: logToolCard } as any })) {
        roundText += token
        full += token
        sinceFlush += token.length
        broadcast({ type: WS_EVENTS.TOKEN, threadId: thread.id, messageId: assistantMessage.id, text: token })
      }
      flush()

      const { calls } = extractToolCalls(roundText)
      if (!calls.length || signal?.aborted) break // plain reply — run finished

      // Hide the raw ⟦TOOL⟧ markers in the UI; cards carry the details instead.
      const visibleSoFar = extractToolCalls(full).visible
      broadcast({ type: WS_EVENTS.REPLACE, threadId: thread.id, messageId: assistantMessage.id, content: visibleSoFar })
      full = visibleSoFar
      queries.updateMessage.run(visibleSoFar, assistantMessage.id)

      for (const call of calls) {
        const result = await executeCall({ thread, bot, assistantMessage, call, tools, depth, signal })
        messages.push({ role: 'user', content: `[Tool result — ${call.tool}]\n${result}` })
      }
      full += '\n'
    }

    const finalContent = extractToolCalls(full).visible
    queries.updateMessage.run(finalContent, assistantMessage.id)
    broadcast({ type: WS_EVENTS.DONE, threadId: thread.id, messageId: assistantMessage.id, content: finalContent })
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return
    fail(thread.id, assistantMessage.id, err)
  }
}

// Gate + run one tool call; returns the result text to feed back to the model.
async function executeCall({ thread, bot, assistantMessage, call, tools, depth = 0, signal }: {
  thread: Thread; bot: Bot; assistantMessage: Message
  call: { tool: string; args: Record<string, unknown> }; tools: string[]; depth?: number; signal?: AbortSignal
}) {
  if (!tools.includes(call.tool)) {
    return `Tool "${call.tool}" is not available to this bot. Available: ${tools.join(', ') || '(none)'}.`
  }
  const needsApproval = permissionFor(bot, call.tool) === TOOL_MODES.ASK
  const record = queries.insertToolCall.run(
    thread.id, bot.id, assistantMessage.id, call.tool, JSON.stringify(call.args ?? {}), needsApproval ? 'pending' : 'approved'
  )
  const toolCallId = record.lastInsertRowid
  const emit = (status: string, result: unknown) =>
    broadcast({
      type: WS_EVENTS.TOOL,
      threadId: thread.id,
      toolCall: { id: toolCallId, tool: call.tool, args: call.args ?? {}, status, result, needsApproval },
    })

  if (needsApproval) {
    emit('pending', null)
    // Pause the run until the user answers the approval card.
    const decision = await new Promise<string>((resolve) => {
      pendingApprovals.set(Number(toolCallId), resolve)
      // Safety valve: never pause for more than 24h.
      setTimeout(() => {
        if (pendingApprovals.has(Number(toolCallId))) {
          pendingApprovals.delete(Number(toolCallId))
          resolve('denied')
        }
      }, 24 * 60 * 60 * 1000)
    })
    queries.updateToolCallStatus.run(decision === 'denied' ? 'denied' : 'approved', decision, Number(toolCallId))
    if (decision === 'denied') {
      queries.updateToolCallStatus.run('denied', 'user denied', Number(toolCallId))
      emit('denied', 'user denied')
      return 'The user DENIED this action. Do not retry it; continue without it and explain briefly if needed.'
    }
    const fresh = queries.getToolCall.get(Number(toolCallId))
    try { call.args = JSON.parse(fresh!.args_json) } catch { /* keep original args */ }
  }

  emit('approved', null)
  try {
    const output = await getTool(call.tool)!.run(call.args ?? {}, { bot, signal, threadId: thread.id, depth, excludeBotId: bot.id } as any)
    queries.updateToolCallStatus.run('done', String(output ?? ''), Number(toolCallId))
    emit('done', output)
    return output || '(no output)'
  } catch (err) {
    const message = (err as Error)?.message || String(err)
    queries.updateToolCallStatus.run('failed', message, Number(toolCallId))
    emit('failed', message)
    return `Tool error: ${message}`
  }
}

function fail(threadId: number, messageId: number, err: unknown): void {
  if ((err as Error)?.name === 'AbortError') return // run was cancelled — chat was closed
  const message = (err as Error)?.message || String(err)
  queries.updateMessage.run(`⚠️ ${message}`, messageId)
  broadcast({ type: WS_EVENTS.ERROR, threadId, messageId, error: message })
}

import { setDelegator } from './tools.ts'
setDelegator((target: unknown, question: string, depth: number) => delegateToBot(target as Bot, question, depth))

// Memory helpers used by the REST API.
export const memoryApi = {
  list: (botId: number, limit = 50) => db.prepare('SELECT * FROM memories WHERE bot_id = ? ORDER BY id DESC LIMIT ?').all(botId, limit),
  remove: (botId: number, id: number) => queries.deleteMemory.run(id, botId),
}
