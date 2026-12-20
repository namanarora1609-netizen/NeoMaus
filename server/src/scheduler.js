// ---------------------------------------------------------------------------
// Scheduler (Phase 3) — SQLite-persisted jobs that survive restarts.
// Two kinds: "interval" (spec = seconds) and "cron" (spec = 5-field expr,
// evaluated in the machine's local time). Due runs post a user message into
// the bot's thread and start a normal agent run, so results land in chat.
// ---------------------------------------------------------------------------
import { queries, db, logActivity } from './db.js'
import { runAgent } from './agent.js'

const FIELD_RANGES = [
  [0, 59], // minute
  [0, 23], // hour
  [1, 31], // day of month
  [1, 12], // month
  [0, 7], // day of week (7 == 0 == Sunday)
]

function parseCronField(field, index) {
  const [lo, hi] = FIELD_RANGES[index]
  const set = new Set()
  for (const part of String(field).split(',')) {
    const [range, stepStr] = part.split('/')
    const step = stepStr !== undefined ? Number(stepStr) : 1
    if (!Number.isInteger(step) || step < 1) return null
    let a = lo
    let b = hi
    if (range !== '*') {
      const seg = range.split('-')
      a = Number(seg[0])
      b = seg[1] !== undefined ? Number(seg[1]) : a
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < lo || b > hi || a > b) return null
    }
    for (let v = a; v <= b; v += step) set.add(index === 4 && v === 7 ? 0 : v)
  }
  return set
}

function cronMatches(fields, date) {
  const values = [date.getMinutes(), date.getHours(), date.getDate(), date.getMonth() + 1, date.getDay()]
  return fields.every((set, i) => !set || set.has(values[i]) || (i === 4 && set.has(7) && values[i] === 0))
}

export function parseCron(spec) {
  const fields = String(spec ?? '').trim().split(/\s+/)
  if (fields.length !== 5) return null
  const parsed = fields.map(parseCronField)
  return parsed.every((f) => f !== null && f.size + (f.size === 0 ? 1 : 0) > 0) ? parsed : null
}

/** Next due Date after `from` (exclusive), local time. null when it never fires. */
export function computeNextRun(kind, spec, from = new Date()) {
  if (kind === 'interval') {
    const secs = Number(spec)
    if (!Number.isFinite(secs) || secs < 1) return null
    return new Date(from.getTime() + secs * 1000)
  }
  const fields = parseCron(spec)
  if (!fields) return null
  const d = new Date(from)
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() + 1)
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (cronMatches(fields, d)) return new Date(d)
    d.setMinutes(d.getMinutes() + 1)
  }
  return null
}

// ---- Firing ---------------------------------------------------------------
export function fireSchedule(schedule) {
  const bot = queries.getBot.get(schedule.bot_id)
  if (!bot) return

  let threadId = schedule.thread_id
  if (!threadId || !queries.getThread.get(threadId)) {
    const t = queries.insertThread.run(schedule.bot_id, `Scheduled · ${schedule.name}`)
    threadId = Number(t.lastInsertRowid)
    queries.updateScheduleThread.run(threadId, schedule.id)
  }
  const thread = queries.getThread.get(threadId)

  queries.insertMessage.run(threadId, 'user', `[Scheduled run · ${schedule.name}]\n${schedule.prompt}`)
  const assistant = queries.insertMessage.run(threadId, 'assistant', '')
  logActivity(schedule.bot_id, threadId, 'schedule', `Schedule "${schedule.name}" fired`, schedule.prompt)

  // Fire-and-forget: results stream into the thread over WebSocket.
  runAgent(thread, queries.getMessage.get(assistant.lastInsertRowid), { source: 'schedule' })
}

// Atomic claim: only the process that flips next_run_at gets to fire, so a
// stray second instance can never double-fire a schedule.
const claimSchedule = db.prepare(
  'UPDATE schedules SET last_run_at=?, next_run_at=? WHERE id=? AND next_run_at=?'
)

function tickOnce() {
  const now = Date.now()
  for (const s of queries.listAllSchedules.all()) {
    if (!s.enabled) continue
    if (!s.next_run_at) {
      const next = computeNextRun(s.kind, s.spec)
      if (!next) {
        logActivity(s.bot_id, null, 'schedule', `Schedule "${s.name}" disabled: invalid spec "${s.spec}"`)
        queries.setScheduleEnabled.run(0, s.id)
        continue
      }
      queries.setScheduleRun.run(null, next.toISOString(), s.id)
      continue
    }
    if (new Date(s.next_run_at).getTime() > now) continue
    const next = computeNextRun(s.kind, s.spec, new Date())
    if (!next) {
      queries.setScheduleEnabled.run(0, s.id)
      logActivity(s.bot_id, s.thread_id, 'schedule', `Schedule "${s.name}" disabled: invalid spec "${s.spec}"`)
      continue
    }
    const claimed = claimSchedule.run(new Date().toISOString(), next.toISOString(), s.id, s.next_run_at)
    if (!claimed.changes) continue
    try {
      fireSchedule(s)
    } catch (err) {
      logActivity(s.bot_id, s.thread_id, 'schedule', `Schedule "${s.name}" failed`, err?.message || String(err))
    }
  }
}

/** Start the 1s tick loop; also repairs next_run_at for rows added while offline. */
export function startScheduler() {
  for (const s of queries.listAllSchedules.all()) {
    if (s.enabled && !s.next_run_at) {
      const next = computeNextRun(s.kind, s.spec)
      if (next) queries.setScheduleRun.run(null, next.toISOString(), s.id)
    }
  }
  const timer = setInterval(tickOnce, 1000)
  timer.unref?.()
  return timer
}
