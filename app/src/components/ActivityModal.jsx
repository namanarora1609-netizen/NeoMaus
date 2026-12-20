import { useEffect, useState } from 'react'
import { api } from '../api.js'

const KIND_ICONS = { tool: '🔧', schedule: '⏰', webhook: '🪝', message: '💬' }

// Run log: scheduled runs, webhook hits and tool calls for one bot.
export default function ActivityModal({ bot, onClose }) {
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')

  useEffect(() => {
    api(`/bots/${bot.id}/activity?limit=150`).then(setRows).catch((e) => setError(e.message))
  }, [bot.id])

  const fmt = (t) => {
    if (!t) return ''
    const d = new Date(t.replace(' ', 'T') + (t.includes('Z') || t.includes('+') ? '' : 'Z'))
    return Number.isNaN(d.getTime()) ? t : d.toLocaleString()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h2>📊 Activity — {bot.name}</h2>
          <button className="icon-btn" onClick={onClose}>✕</button>
        </header>
        <div className="modal-body">
          <div className="activity-list">
            {rows.length === 0 && !error && <div className="hint">Nothing logged yet. Schedules, webhooks and tool calls show up here.</div>}
            {rows.map((r) => (
              <div key={r.id} className="activity-row">
                <span className="activity-icon">{KIND_ICONS[r.kind] ?? '•'}</span>
                <div className="activity-info">
                  <div className="activity-summary">{r.summary}</div>
                  {r.detail && <div className="activity-detail">{r.detail}</div>}
                </div>
                <span className="activity-time">{fmt(r.created_at)}</span>
              </div>
            ))}
          </div>
          {error && <div className="form-error">⚠️ {error}</div>}
        </div>
      </div>
    </div>
  )
}
