// Local persistence: SQLite (node:sqlite) stored in ~/.neomaus/neomaus.db
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { DATA_DIR_NAME } from '@neomaus/shared'

const DATA_DIR = process.env.NEOMAUS_DATA_DIR || path.join(os.homedir(), DATA_DIR_NAME)
fs.mkdirSync(DATA_DIR, { recursive: true })

export const db = new DatabaseSync(path.join(DATA_DIR, 'neomaus.db'))
db.exec('PRAGMA journal_mode = WAL;')

db.exec(`
CREATE TABLE IF NOT EXISTS bots (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  avatar        TEXT NOT NULL DEFAULT '🤖',
  system_prompt TEXT NOT NULL DEFAULT '',
  engine        TEXT NOT NULL DEFAULT 'mock',
  model         TEXT NOT NULL DEFAULT '',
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
`)

// Seed one default bot (and its first thread) on a fresh install.
export function seedDefaultBot(engine) {
  const row = db.prepare('SELECT id FROM bots LIMIT 1').get()
  if (row) return
  const bot = db
    .prepare(
      `INSERT INTO bots (name, avatar, system_prompt, engine, model)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run('Neo', '🐭', 'You are Neo, a friendly, sharp desktop AI assistant. Be concise and helpful.', engine, '')
  db.prepare('INSERT INTO threads (bot_id, title) VALUES (?, ?)').run(bot.lastInsertRowid, 'First chat')
}

export const queries = {
  listBots: db.prepare('SELECT * FROM bots ORDER BY id'),
  getBot: db.prepare('SELECT * FROM bots WHERE id = ?'),
  insertBot: db.prepare('INSERT INTO bots (name, avatar, system_prompt, engine, model) VALUES (?, ?, ?, ?, ?)'),
  updateBot: db.prepare('UPDATE bots SET name=?, avatar=?, system_prompt=?, engine=?, model=? WHERE id=?'),
  deleteBot: db.prepare('DELETE FROM bots WHERE id = ?'),

  listThreads: db.prepare('SELECT * FROM threads WHERE bot_id = ? ORDER BY id DESC'),
  getThread: db.prepare('SELECT * FROM threads WHERE id = ?'),
  insertThread: db.prepare('INSERT INTO threads (bot_id, title) VALUES (?, ?)'),

  listMessages: db.prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY id'),
  insertMessage: db.prepare('INSERT INTO messages (thread_id, role, content) VALUES (?, ?, ?)'),
  updateMessage: db.prepare('UPDATE messages SET content=? WHERE id=?'),
  getMessage: db.prepare('SELECT * FROM messages WHERE id = ?'),
}

export { DATA_DIR }
