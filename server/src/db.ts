// Local persistence: SQLite (node:sqlite) stored in ~/.neomaus/neomaus.db
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { DATA_DIR_NAME } from '@neomaus/shared'

const DATA_DIR = process.env.NEOMAUS_DATA_DIR || path.join(os.homedir(), DATA_DIR_NAME)
fs.mkdirSync(DATA_DIR, { recursive: true })

// ---- Row types (the DB layer's public shape) ----
export interface Bot { id: number; name: string; avatar: string; system_prompt: string; engine: string; model: string; tool_permissions: string; cli_options: string; created_at: string }
export interface Thread { id: number; bot_id: number; title: string; created_at: string }
export interface Message { id: number; thread_id: number; role: 'user' | 'assistant'; content: string; created_at: string }
export interface ToolCall { id: number; thread_id: number; bot_id: number; message_id: number; tool: string; args_json: string; status: string; result: string | null; decided_at: string | null }
export interface MemoryRow { id: number; bot_id: number; content: string; created_at: string }
export interface CredentialRow { id: number; name: string; value: string; updated_at: string }
export interface ActivityRow { id: number; bot_id: number; thread_id: number | null; kind: string; summary: string; detail: string | null; created_at: string }
export interface Schedule { id: number; bot_id: number; thread_id: number | null; name: string; kind: 'interval' | 'cron'; spec: string; prompt: string; enabled: number; last_run_at: string | null; next_run_at: string | null }
export interface Hook { id: string; name: string; secret_hash: string; bot_id: number; prompt: string; enabled: number; created_at: string }

export const db = new DatabaseSync(path.join(DATA_DIR, 'neomaus.db'))
db.exec('PRAGMA journal_mode = WAL;')
db.exec('PRAGMA foreign_keys = ON;')

db.exec(`
CREATE TABLE IF NOT EXISTS bots (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  avatar        TEXT NOT NULL DEFAULT '🤖',
  system_prompt TEXT NOT NULL DEFAULT '',
  engine        TEXT NOT NULL DEFAULT 'mock',
  model         TEXT NOT NULL DEFAULT '',
  tool_permissions TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS threads (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id     INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  title      TEXT NOT NULL DEFAULT 'New chat',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id  INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tool_calls (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id  INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  bot_id     INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  message_id INTEGER,
  tool       TEXT NOT NULL,
  args_json  TEXT NOT NULL DEFAULT '{}',
  status     TEXT NOT NULL DEFAULT 'pending',
  result     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT
);
CREATE TABLE IF NOT EXISTS memories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id     INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS schedules (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id     INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  thread_id  INTEGER REFERENCES threads(id) ON DELETE SET NULL,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('cron','interval')),
  spec       TEXT NOT NULL,
  prompt     TEXT NOT NULL,
  enabled    INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  next_run_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS webhook_hooks (
  id          TEXT PRIMARY KEY,
  bot_id      INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  name        TEXT NOT NULL DEFAULT 'hook',
  secret_hash TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1,
  hit_count   INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS activity (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id     INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  thread_id  INTEGER,
  kind       TEXT NOT NULL,
  summary    TEXT NOT NULL,
  detail     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS credentials (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`)

// Lightweight migration for databases created before tool_permissions existed.
try {
  db.exec("ALTER TABLE bots ADD COLUMN tool_permissions TEXT NOT NULL DEFAULT '{}'")
} catch {
  /* column already present */
}

// Phase 5: per-CLI configuration (bin override, cwd, approval mode, extra args, env).
try {
  db.exec("ALTER TABLE bots ADD COLUMN cli_options TEXT NOT NULL DEFAULT '{}'")
} catch {
  /* column already present */
}

// Seed one default bot (and its first thread) on a fresh install.
export function seedDefaultBot(engine: string) {
  const row = db.prepare('SELECT id FROM bots LIMIT 1').get()
  if (row) return
  const bot = db
    .prepare(
      `INSERT INTO bots (name, avatar, system_prompt, engine, model, tool_permissions)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run('Neo', '🐭', 'You are Neo, a friendly, sharp desktop AI assistant. Be concise and helpful.', engine, '', '{}')
  db.prepare('INSERT INTO threads (bot_id, title) VALUES (?, ?)').run(bot.lastInsertRowid, 'First chat')
}

// Typed wrappers around node:sqlite prepared statements.
type RunResult = { changes: number | bigint; lastInsertRowid: number | bigint }
function typed<T>(s: StatementSync) {
  return s as unknown as { all(...args: unknown[]): T[]; get(...args: unknown[]): T | undefined; run(...args: unknown[]): RunResult }
}

export const queries = {
  listBots: typed<Bot>(db.prepare('SELECT * FROM bots ORDER BY id')),
  getBot: typed<Bot>(db.prepare('SELECT * FROM bots WHERE id = ?')),
  getBotByName: typed<Bot>(db.prepare('SELECT * FROM bots WHERE lower(name) = lower(?) ORDER BY id LIMIT 1')),
  insertBot: db.prepare(
    'INSERT INTO bots (name, avatar, system_prompt, engine, model, tool_permissions, cli_options) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ),
  updateBot: db.prepare(
    'UPDATE bots SET name=?, avatar=?, system_prompt=?, engine=?, model=?, tool_permissions=?, cli_options=? WHERE id=?'
  ),
  deleteBot: db.prepare('DELETE FROM bots WHERE id = ?'),

  listThreads: typed<Thread>(db.prepare('SELECT * FROM threads WHERE bot_id = ? ORDER BY id DESC')),
  getThread: typed<Thread>(db.prepare('SELECT * FROM threads WHERE id = ?')),
  insertThread: db.prepare('INSERT INTO threads (bot_id, title) VALUES (?, ?)'),

  listMessages: typed<Message>(db.prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY id')),
  insertMessage: db.prepare('INSERT INTO messages (thread_id, role, content) VALUES (?, ?, ?)'),
  updateMessage: db.prepare('UPDATE messages SET content=? WHERE id=?'),
  getMessage: typed<Message>(db.prepare('SELECT * FROM messages WHERE id = ?')),

  // Tool calls (permission broker audit trail + UI cards)
  insertToolCall: db.prepare(
    'INSERT INTO tool_calls (thread_id, bot_id, message_id, tool, args_json, status) VALUES (?, ?, ?, ?, ?, ?)'
  ),
  getToolCall: typed<ToolCall>(db.prepare('SELECT * FROM tool_calls WHERE id = ?')),
  listToolCalls: typed<ToolCall>(db.prepare('SELECT * FROM tool_calls WHERE thread_id = ? ORDER BY id')),
  updateToolCallStatus: db.prepare("UPDATE tool_calls SET status=?, result=?, decided_at=strftime('%Y-%m-%d %H:%M:%S','now') WHERE id=?"),
  updateToolCallArgs: db.prepare('UPDATE tool_calls SET args_json=? WHERE id=?'),
  expirePendingToolCalls: db.prepare("UPDATE tool_calls SET status='denied', result='interrupted (server restart)' WHERE status='pending'"),

  // Per-bot long-term memory
  insertMemory: db.prepare('INSERT INTO memories (bot_id, content) VALUES (?, ?)'),
  listMemories: typed<MemoryRow>(db.prepare('SELECT * FROM memories WHERE bot_id = ? ORDER BY id DESC LIMIT ?')),
  searchMemories: typed<MemoryRow>(db.prepare(
    "SELECT * FROM memories WHERE bot_id = ? AND content LIKE ? COLLATE NOCASE ORDER BY id DESC LIMIT 10"
  )),
  deleteMemory: db.prepare('DELETE FROM memories WHERE id = ? AND bot_id = ?'),

  // Write-only credential vault (values are AES-256-GCM encrypted at rest)
  listCredentialNames: db.prepare('SELECT id, name, updated_at FROM credentials ORDER BY name') as unknown as { all(...args: unknown[]): CredentialRow[] },
  getCredential: db.prepare('SELECT * FROM credentials WHERE name = ?') as unknown as { get(...args: unknown[]): CredentialRow | undefined },
  upsertCredential: db.prepare(
    `INSERT INTO credentials (name, value) VALUES (?, ?)
     ON CONFLICT(name) DO UPDATE SET value=excluded.value, updated_at=datetime('now')`
  ),
  deleteCredential: db.prepare('DELETE FROM credentials WHERE name = ?'),

  // Schedules (Phase 3) — persisted jobs that survive restarts
  listSchedules: typed<Schedule>(db.prepare('SELECT * FROM schedules WHERE bot_id = ? ORDER BY id')),
  listAllSchedules: typed<Schedule>(db.prepare('SELECT * FROM schedules ORDER BY id')),
  getSchedule: typed<Schedule>(db.prepare('SELECT * FROM schedules WHERE id = ?')),
  insertSchedule: db.prepare(
    'INSERT INTO schedules (bot_id, thread_id, name, kind, spec, prompt, next_run_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ),
  updateScheduleThread: db.prepare('UPDATE schedules SET thread_id=? WHERE id=?'),
  setScheduleRun: db.prepare('UPDATE schedules SET last_run_at=?, next_run_at=? WHERE id=?'),
  patchSchedule: db.prepare('UPDATE schedules SET name=?, kind=?, spec=?, prompt=?, enabled=? WHERE id=?'),
  setScheduleEnabled: db.prepare('UPDATE schedules SET enabled=? WHERE id=?'),
  deleteSchedule: db.prepare('DELETE FROM schedules WHERE id = ?'),

  // Webhook hooks (Phase 3) — secret stored as SHA-256 hash only
  insertHook: db.prepare('INSERT INTO webhook_hooks (id, bot_id, name, secret_hash) VALUES (?, ?, ?, ?)'),
  listHooks: typed<Hook>(db.prepare('SELECT id, bot_id, name, enabled, hit_count, last_used_at, created_at FROM webhook_hooks WHERE bot_id = ? ORDER BY id')),
  listAllHooks: typed<Hook>(db.prepare('SELECT id, bot_id, name, enabled, hit_count, last_used_at, created_at FROM webhook_hooks ORDER BY id')),
  getHook: typed<Hook>(db.prepare('SELECT * FROM webhook_hooks WHERE id = ?')),
  touchHook: db.prepare("UPDATE webhook_hooks SET hit_count=hit_count+1, last_used_at=strftime('%Y-%m-%d %H:%M:%S','now') WHERE id = ?"),
  rotateHookSecret: db.prepare('UPDATE webhook_hooks SET secret_hash=? WHERE id = ?'),
  setHookEnabled: db.prepare('UPDATE webhook_hooks SET enabled=? WHERE id = ?'),
  deleteHook: db.prepare('DELETE FROM webhook_hooks WHERE id = ?'),

  // Activity / run log (Phase 3)
  deleteThreadMessages: db.prepare('DELETE FROM messages WHERE thread_id = ?'),
  deleteThreadToolCalls: db.prepare('DELETE FROM tool_calls WHERE thread_id = ?'),
  deleteThread: db.prepare('DELETE FROM threads WHERE id = ?'),
  insertActivity: db.prepare('INSERT INTO activity (bot_id, thread_id, kind, summary, detail) VALUES (?, ?, ?, ?, ?)'),
  listActivity: typed<ActivityRow>(db.prepare('SELECT * FROM activity WHERE bot_id = ? ORDER BY id DESC LIMIT ?')),
}

// Any approval cards left pending across a restart can never be decided — close them out.
export function expireStaleApprovals() {
  db.exec("UPDATE tool_calls SET status='denied', result='interrupted (server restart)' WHERE status='pending'")
}

export { DATA_DIR }

/** Append one row to the per-bot activity / run log. */
export function logActivity(botId: number, threadId: number | null, kind: string, summary: string, detail: string | null = null) {
  try {
    queries.insertActivity.run(botId, threadId ?? null, kind, String(summary).slice(0, 500), detail ? String(detail).slice(0, 2000) : null)
  } catch {
    /* logging must never break a run */
  }
}
