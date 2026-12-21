import { useEffect, useState } from 'react'
import { api } from '../api'

const KNOWN_KEYS = [
  { name: 'gemini_api_key', label: 'Gemini API key' },
  { name: 'openai_api_key', label: 'OpenAI API key' },
  { name: 'github_pat', label: 'GitHub personal access token' },
  { name: 'serper_api_key', label: 'Serper (web search) key' },
]

// Settings: theme, key status (values are write-only — the server never
// returns them), and server info.
export default function SettingsModal({ onClose, theme, onTheme }: { onClose: () => void; theme: string; onTheme: (t: string) => void }) {
  const [setKeys, setSetKeys] = useState<string[]>([])
  const [editing, setEditing] = useState<string | null>(null) // credential name being entered
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = () => api('/credentials').then((rows: any) => setSetKeys(rows.map((r: any) => r.name))).catch((e: any) => setError(e.message))
  useEffect(() => { load() }, [])

  const save = async (name: string) => {
    if (!value.trim()) return
    setBusy(true); setError('')
    try {
      await api(`/credentials/${name}`, { method: 'PUT', body: { value: value.trim() } })
      setValue(''); setEditing(null); await load()
    } catch (err) { setError((err as any).message) } finally { setBusy(false) }
  }
  const remove = async (name: string) => {
    setBusy(true); setError('')
    try { await api(`/credentials/${name}`, { method: 'DELETE' }); await load() } catch (err) { setError((err as any).message) } finally { setBusy(false) }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e: any) => e.stopPropagation()}>
        <header className="modal-head">
          <h2>⚙ Settings</h2>
          <button className="icon-btn" onClick={onClose}>✕</button>
        </header>
        <div className="modal-body">
          <div className="settings-section">
            <div className="settings-label">Appearance</div>
            <div className="theme-toggle">
              <button className={`theme-btn ${theme === 'dark' ? 'selected' : ''}`} onClick={() => onTheme('dark')}>🌙 Dark</button>
              <button className={`theme-btn ${theme === 'light' ? 'selected' : ''}`} onClick={() => onTheme('light')}>☀️ Light</button>
            </div>
          </div>

          <div className="settings-section">
            <div className="settings-label">API keys <span className="settings-hint">(write-only — values are never returned to the UI)</span></div>
            {KNOWN_KEYS.map((k) => (
              <div key={k.name} className="cred-row">
                <span className="cred-label">{k.label}</span>
                {setKeys.includes(k.name) ? (
                  <span className="cred-actions">
                    <span className="cred-badge set">set ✓</span>
                    <button className="ghost-btn small" onClick={() => { setEditing(k.name); setValue('') }}>Replace</button>
                    <button className="danger-btn small" disabled={busy} onClick={() => remove(k.name)}>Remove</button>
                  </span>
                ) : editing === k.name ? (
                  <span className="cred-actions">
                    <input type="password" autoFocus className="cred-input" placeholder="paste key…" value={value} onChange={(e: any) => setValue(e.target.value)} onKeyDown={(e: any) => e.key === 'Enter' && save(k.name)} />
                    <button className="primary-btn small" disabled={busy || !value.trim()} onClick={() => save(k.name)}>Save</button>
                    <button className="ghost-btn small" onClick={() => setEditing(null)}>Cancel</button>
                  </span>
                ) : (
                  <span className="cred-actions">
                    <span className="cred-badge">not set</span>
                    <button className="ghost-btn small" onClick={() => { setEditing(k.name); setValue('') }}>Add</button>
                  </span>
                )}
              </div>
            ))}
          </div>

          <div className="settings-section">
            <div className="settings-label">Server</div>
            <div className="settings-info">API · http://127.0.0.1:8799 — Webhooks · http://127.0.0.1:8800/health</div>
            <div className="settings-info">Data lives in ~/.neomaus (SQLite, local only).</div>
          </div>

          {error && <div className="form-error">⚠️ {error}</div>}
        </div>
      </div>
    </div>
  )
}
