import { useEffect, useState } from 'react'
import { api } from '../api'

// Write-only credential vault: the API only ever says whether a key is set.
import type { CredentialUI } from '../types'

export default function CredentialsModal({ onClose }: { onClose: () => void }) {
  const [creds, setCreds] = useState<CredentialUI[]>([])
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [error, setError] = useState('')

  const load = () => api('/credentials').then(setCreds).catch((e: any) => setError(e.message))
  useEffect(() => { load() }, [])

  const save = async () => {
    setError('')
    try {
      await api('/credentials', { method: 'PUT', body: { name: name.trim(), value } })
      setName(''); setValue('')
      load()
    } catch (err) { setError((err as any).message) }
  }

  const remove = async (n: any) => {
    await api(`/credentials/${encodeURIComponent(n)}`, { method: 'DELETE' })
    load()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e: any) => e.stopPropagation()}>
        <header className="modal-head">
          <h2>🔑 Credentials</h2>
          <button className="icon-btn" onClick={onClose}>✕</button>
        </header>
        <div className="modal-body">
          <p className="hint">
            Keys are stored encrypted in the local vault and are never displayed again — the app only shows whether a key is set.
          </p>
          <div className="cred-list">
            {creds.length === 0 && <div className="hint">No credentials saved yet.</div>}
            {creds.map((c) => (
              <div key={c.id} className="cred-row">
                <span className="cred-name">{c.name}</span>
                <span className="cred-set">✔ set</span>
                <button className="icon-btn" onClick={() => remove(c.name)} title="Remove">🗑</button>
              </div>
            ))}
          </div>
          <div className="cred-form">
            <input placeholder="key name, e.g. gemini_api_key" value={name} onChange={(e: any) => setName(e.target.value)} />
            <input type="password" placeholder="secret value (stored, never shown)" value={value} onChange={(e: any) => setValue(e.target.value)} />
            <button className="primary-btn" onClick={save} disabled={!name.trim() || !value}>Save</button>
          </div>
          {error && <div className="form-error">⚠️ {error}</div>}
        </div>
      </div>
    </div>
  )
}
