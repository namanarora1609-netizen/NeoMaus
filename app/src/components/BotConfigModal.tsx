import { useEffect, useState } from 'react'
import { api } from '../api'
import type { BotUI, DriverUI, ScheduleUI, ParsedScheduleUI, HookUI, MemoryUI } from '../types'

const EMPTY = { name: '', avatar: '🤖', system_prompt: '', engine: 'mock', model: '', tool_permissions: {}, cli_options: {} }

function SchedulesSection({ bot }: { bot: any }) {
  const [schedules, setSchedules] = useState<any[]>([])
  const [nlText, setNlText] = useState('')
  const [prompt, setPrompt] = useState('')
  const [parsed, setParsed] = useState<any>(null)
  const [error, setError] = useState('')

  const load = () => api(`/bots/${bot!.id}/schedules`).then(setSchedules).catch((e: any) => setError(e.message))
  useEffect(() => { load() }, [bot!.id])

  // Live preview of the natural-language parse while typing.
  useEffect(() => {
    if (!nlText.trim()) { setParsed(null); return }
    const t = setTimeout(() => {
      api('/schedules/parse', { method: 'POST', body: { text: nlText } })
        .then(setParsed).catch(() => setParsed(null))
    }, 300)
    return () => clearTimeout(t)
  }, [nlText])

  const add = async () => {
    setError('')
    if (!parsed) return setError('Type something like “every day at 9am” or “every 30 seconds”.')
    if (!prompt.trim()) return setError('Add the prompt the bot should run.')
    try {
      await api(`/bots/${bot!.id}/schedules`, { method: 'POST', body: { name: nlText.trim(), kind: parsed.kind, spec: parsed.spec, prompt: prompt.trim() } })
      setNlText(''); setPrompt(''); setParsed(null)
      load()
    } catch (err) { setError((err as any).message) }
  }

  const toggle = async (s: any) => {
    await api(`/schedules/${s.id}`, { method: 'PATCH', body: { enabled: !s.enabled } })
    load()
  }
  const remove = async (s: any) => {
    await api(`/schedules/${s.id}`, { method: 'DELETE' })
    load()
  }

  return (
    <div className="field">
      <span>Schedules</span>
      <div className="sched-list">
        {schedules.length === 0 && <div className="hint">No schedules yet.</div>}
        {schedules.map((s) => (
          <div key={s.id} className={`sched-row ${s.enabled ? '' : 'off'}`}>
            <div className="sched-info">
              <div className="sched-name">{s.name}</div>
              <div className="sched-meta">{s.kind === 'cron' ? `cron ${s.spec}` : `every ${s.spec}s`} · next: {s.next_run_at ? new Date(s.next_run_at.replace(' ', 'T')).toLocaleString() : '—'}</div>
            </div>
            <div className="sched-actions">
              <button className="mode-btn" onClick={() => toggle(s)}>{s.enabled ? 'Pause' : 'Resume'}</button>
              <button className="icon-btn" onClick={() => remove(s)} title="Delete schedule">🗑</button>
            </div>
          </div>
        ))}
      </div>
      <div className="sched-form">
        <input placeholder='e.g. "every day at 9am" or "every 30 seconds"' value={nlText} onChange={(e) => setNlText(e.target.value)} />
        {parsed && <div className="hint parse-ok">✓ parsed as {parsed.label} ({parsed.kind === 'cron' ? parsed.spec : `${parsed.spec}s interval`})</div>}
        <input placeholder="prompt to run, e.g. “check my TODO and summarize”" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        <button className="primary-btn" onClick={add} disabled={!parsed || !prompt.trim()}>Add schedule</button>
      </div>
      {error && <div className="form-error">⚠️ {error}</div>}
    </div>
  )
}

function HooksSection({ bot }: { bot: any }) {
  const [hooks, setHooks] = useState<any[]>([])
  const [name, setName] = useState('')
  const [freshSecret, setFreshSecret] = useState<string | null>(null) // shown exactly once
  const [error, setError] = useState('')

  const load = () => api(`/bots/${bot!.id}/hooks`).then(setHooks).catch((e: any) => setError(e.message))
  useEffect(() => { load() }, [bot!.id])

  const create = async () => {
    setError('')
    try {
      const h = await api(`/bots/${bot!.id}/hooks`, { method: 'POST', body: { name: name.trim() || 'hook' } })
      setName('')
      setFreshSecret(h)
      load()
    } catch (err) { setError((err as any).message) }
  }
  const rotate = async (h: any) => {
    const r = await api(`/hooks/${h.id}/rotate`, { method: 'POST' })
    setFreshSecret(r)
    load()
  }
  const remove = async (h: any) => {
    await api(`/hooks/${h.id}`, { method: 'DELETE' })
    load()
  }

  return (
    <div className="field">
      <span>Webhooks</span>
      <div className="hint">POST to the hook URL with <code>Authorization: Bearer &lt;secret&gt;</code> and <code>{'{"prompt": "..."}'}</code> to kick off a run in this bot&apos;s thread.</div>
      <div className="sched-list">
        {hooks.length === 0 && <div className="hint">No hooks yet.</div>}
        {hooks.map((h) => (
          <div key={h.id} className="sched-row">
            <div className="sched-info">
              <div className="sched-name">{h.name}</div>
              <div className="sched-meta">/hooks/{h.id.slice(0, 8)}… · {h.hit_count} hits · last: {h.last_used_at ? h.last_used_at.replace(' ', ' ') : 'never'}</div>
            </div>
            <div className="sched-actions">
              <button className="mode-btn" onClick={() => rotate(h)}>Rotate</button>
              <button className="icon-btn" onClick={() => remove(h)} title="Delete hook">🗑</button>
            </div>
          </div>
        ))}
      </div>
      {freshSecret && (
        <div className="secret-reveal">
          <div className="hint">⚠️ Copy the secret now — it is shown only this once:</div>
          <code className="secret-code">{(freshSecret as any).secret}</code>
          <div className="hint">POST {(freshSecret as any).url}</div>
          <button className="ghost-btn small" onClick={() => setFreshSecret(null)}>Done, I saved it</button>
        </div>
      )}
      <div className="sched-form">
        <input placeholder="hook name, e.g. github-alerts" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="primary-btn" onClick={create}>Create webhook</button>
      </div>
      {error && <div className="form-error">⚠️ {error}</div>}
    </div>
  )
}

export default function BotConfigModal({ bot, drivers, onClose, onSaved, onDeleted }: { bot: BotUI | null; drivers: DriverUI[]; onClose: () => void; onSaved: (bot: BotUI) => void; onDeleted: (id: number) => void }) {
  const editing = Boolean(bot?.id)
  const [form, setForm] = useState<Record<string, any>>(EMPTY)
  const [tools, setTools] = useState<any[]>([])
  const [memories, setMemories] = useState<any[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (editing) {
      setForm({
        name: bot!.name, avatar: bot!.avatar, system_prompt: bot!.system_prompt,
        engine: bot!.engine, model: bot!.model, tool_permissions: JSON.parse(bot!.tool_permissions || '{}'),
        cli_options: (() => { try { return JSON.parse(bot!.cli_options || '{}') } catch { return {} } })(),
      })
      api(`/bots/${bot!.id}/tools`).then(setTools).catch(() => {})
      api(`/bots/${bot!.id}/memories`).then(setMemories).catch(() => {})
    }
  }, [bot])

  const set = (key: string) => (e: any) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const setCli = (key: string) => (e: any) =>
    setForm((f) => ({ ...f, cli_options: { ...f.cli_options, [key]: e.target.value } }))
  const setPerm = (toolId: string, mode: string) =>
    setForm((f) => ({ ...f, tool_permissions: { ...f.tool_permissions, [toolId]: mode } }))

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      const saved = editing
        ? await api(`/bots/${bot!.id}`, { method: 'PATCH', body: form })
        : await api('/bots', { method: 'POST', body: form })
      onSaved(saved)
    } catch (err) {
      setError((err as any).message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!confirm(`Delete bot "${bot!.name}" and all its threads?`)) return
    await api(`/bots/${bot!.id}`, { method: 'DELETE' })
    onDeleted(bot!.id)
  }

  const forget = async (id: number) => {
    await api(`/bots/${bot!.id}/memories/${id}`, { method: 'DELETE' })
    setMemories((prev) => prev.filter((m) => m.id !== id))
  }

  const selectedDriver = drivers.find((d) => d.id === form.engine)

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h2>{editing ? `Configure ${bot!.name}` : 'New bot'}</h2>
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
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}{d.cli ? (d.cli.detected ? ' — ✓ detected' : ' — not installed') : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Model</span>
              <input value={form.model} onChange={set('model')}
                placeholder={selectedDriver ? selectedDriver.defaultModel : 'default'} />
            </label>
          </div>

            {selectedDriver?.cli && (
              <div className="cli-section">
                <div className="field-hint">
                  {selectedDriver.cli.detected
                    ? `✓ ${selectedDriver.cli.bin} found on PATH`
                    : `⚠️ ${selectedDriver.cli.bin} not installed — install: ${selectedDriver.cli.installHint} (or set a custom binary path below)`}
                </div>
                <div className="field-row">
                  <label className="field">
                    <span>Binary path (override)</span>
                    <input value={(form.cli_options as any).bin || ''} onChange={setCli('bin')} placeholder={`/usr/local/bin/${selectedDriver.cli.bin}`} />
                  </label>
                  <label className="field">
                    <span>Working directory (cwd)</span>
                    <input value={(form.cli_options as any).cwd || ''} onChange={setCli('cwd')} placeholder="~/projects/my-app" />
                  </label>
                </div>
                <div className="field-row">
                  <label className="field">
                    <span>Approval mode</span>
                    <select value={(form.cli_options as any).approval_mode || 'safe'} onChange={setCli('approval_mode')}>
                      <option value="safe">Safe — plan/ask, minimal edits</option>
                      <option value="acceptEdits">Accept edits</option>
                      <option value="auto">Auto — run tools without asking</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Extra CLI flags</span>
                    <input value={(form.cli_options as any).extra_args || ''} onChange={setCli('extra_args')} placeholder="--max-turns 20" />
                  </label>
                </div>
                <p className="field-hint">CLI tools run under the CLI's own approvals; its tool use shows here as cards and its stderr goes to the activity log.</p>
              </div>
            )}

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

          {editing && <SchedulesSection key={`sched-${bot!.id}`} bot={bot} />}
          {editing && <HooksSection key={`hooks-${bot!.id}`} bot={bot} />}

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
