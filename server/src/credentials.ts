// Write-only credential vault. Values are AES-256-GCM encrypted at rest with a
// machine key (~/.neomaus/secret.key). The REST API only ever exposes whether a
// credential is set — never its value.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { queries, DATA_DIR, type CredentialRow } from './db.ts'

const KEY_FILE = path.join(DATA_DIR, 'secret.key')

function loadKey() {
  try {
    const key = fs.readFileSync(KEY_FILE)
    if (key.length === 32) return key
  } catch {
    /* first run */
  }
  const key = crypto.randomBytes(32)
  fs.writeFileSync(KEY_FILE, key, { mode: 0o600 })
  return key
}

const KEY = loadKey()

function encrypt(plain: string) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv)
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()])
  return `${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${enc.toString('base64')}`
}

function decrypt(blob: string) {
  const [iv, tag, enc] = String(blob).split(':')
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(iv, 'base64'))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(enc, 'base64')), decipher.final()]).toString('utf8')
}

export function setCredential(name: string, value: string) {
  queries.upsertCredential.run(String(name).trim(), encrypt(value))
}

export function removeCredential(name: string) {
  queries.deleteCredential.run(String(name).trim())
}

/** Names + "is set" flag only — safe to return to the UI. */
export function listCredentials() {
  return queries.listCredentialNames.all().map((r) => ({ id: r.id, name: r.name, updatedAt: r.updated_at }))
}

/** Internal lookup for drivers/tools/integrations. Falls back to env vars. */
export async function getSecret(name: string, envVar?: string): Promise<string | null> {
  const row = queries.getCredential.get(String(name).trim())
  if (row) return decrypt(row.value)
  return envVar ? (process.env[envVar] || null) : null
}
