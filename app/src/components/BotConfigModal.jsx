import { useEffect, useState } from 'react'
import { api } from '../api.js'

const EMPTY = { name: '', avatar: '🤖', system_prompt: '', engine: 'mock', model: '', tool_permissions: {} }

export default function BotConfigModal({ bot, drivers, onClose, onSaved, onDeleted }) {
  const editing = Boolean(bot?.id)
  const [form, setForm] = useState(EMPTY)
  const [tools, setTools] = useState([])
  const [memories, setMemories] = useState([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (editing) {
      setForm({
        name: bot.name, avatar: bot.avatar, system_prompt: bot.system_prompt,
        engine: bot.engine, model: bot.model, tool_permissions: JSON.parse(bot.tool_permissions || '{}'),
      })
      api(`/bots/${bot.id}/tools`).then(setTools).catch(() => {})
      api(`/bots/${bot.id}/memories`).then(setMemories).catch(() => {})
    }
  }, [bot])

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const setPerm = (toolId, mode) =>
    setForm((f) => ({ ...f, tool_permissions: { ...f.tool_permissions, [toolId]: mode } }))

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      const saved = editing
        ? await api(`/bots/${bot.id}`, { method: 'PATCH', body: form })
        : await api('/bots', { method: 'POST', body: form })
      onSaved(saved)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!confirm(`Delete bot "${bot.name}" and all its threads?`)) return
    await api(`/bots/${bot.id}`, { method: 'DELETE' })
    onDeleted(bot.id)
  }

  const forget = async (id) => {
    await api(`/bots/${bot.id}/memories/${id}`, { method: 'DELETE' })
    setMemories((prev) => prev.filter((m) => m.id !== id))
  }

  const selectedDriver = drivers.find((d) => d.id === form.engine)

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h2>{editing ? `Configure ${bot.name}` : 'New bot'}</h2>
          <button className="icon-btn" onClick={onClose}>✕</button>
        </header>

        <div className="modal-body">
          <label className="field">
            <span>Name</span>
            <input value={form.name} onChange={set('name')} placeholder="e.g. Neo" />
          </label>
          <label className="field">
            <span>Avatar (emoji)</span>
            <input value={form.avatar} onChange={set('avatar')} maxLength={4} />
          </label>
          <label className="field">
            <span>Personality / system prompt</span>
            <textarea rows={3} value={form.system_prompt} onChange={set('system_prompt')}
              placeholder="You are a sharp desktop assistant. Be concise." />
          </label>
          <div className="field-row">
            <label className="field">
              <span>Engine</span>
              <select value={form.engine} onChange={set('engine')}>
                {drivers.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Model</span>
              <input value={form.model} onChange={set('model')}
                placeholder={selectedDriver ? selectedDriver.defaultModel : 'default'} />
            </label>
          </div>

          <div className="field">
            <span>Tool permissions</span>
            {tools.length === 0 && <div className="hint">Save first (or pick an engine) to see available tools.</div>}
            <div className="perm-grid">
              {tools.map((t) => (
                <div key={t.id} className="perm-row">
                  <span className="perm-name" title={t.description}>{t.risky ? '⚠️ ' : ''}{t.label}</span>
                  <div className="perm-modes">
                    {['auto', 'ask', 'off'].map((mode) => (
                      <button key={mode}
                        className={`mode-btn ${(form.tool_permissions[t.id] ?? (t.risky ? 'ask' : 'auto')) === mode ? 'active' : ''}`}
                        onClick={() => setPerm(t.id, mode)}>
                        {mode === 'auto' ? 'Auto' : mode === 'ask' ? 'Ask me' : 'Off'}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {editing && (
            <div className="field">
              <span>Long-term memory ({memories.length})</span>
              <div className="memory-list">
                {memories.length === 0 && <div className="hint">Nothing memorized yet. Ask the bot to “remember …”.</div>}
                {memories.map((m) => (
                  <div key={m.id} className="memory-row">
                    <span>{m.content}</span>
                    <button className="icon-btn" onClick={() => forget(m.id)} title="Forget">🗑</button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && <div className="form-error">⚠️ {error}</div>}
        </div>

        <footer className="modal-foot">
          {editing && <button className="danger-btn" onClick={remove}>Delete bot</button>}
          <div className="spacer" />
          <button className="ghost-btn" onClick={onClose}>Cancel</button>
          <button className="primary-btn" onClick={save} disabled={saving || !form.name.trim()}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </footer>
      </div>
    </div>
  )
}
