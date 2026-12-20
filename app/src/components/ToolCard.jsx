import { useState } from 'react'
import { api } from '../api.js'

const TOOL_ICONS = { shell: '⌨️', file_read: '📄', file_write: '✏️', file_delete: '🗑', web_fetch: '🌐', web_search: '🔍', memory_save: '🧠', memory_recall: '🧠', ask_bot: '🤝' }
const STATUS_LABEL = { pending: 'Needs your approval', approved: 'Running…', done: 'Done', denied: 'Denied', failed: 'Failed' }

function argsPreview(args) {
  try {
    const s = JSON.stringify(args, null, 0)
    return s.length > 200 ? `${s.slice(0, 200)}…` : s
  } catch {
    return String(args)
  }
}

export default function ToolCard({ call, onDecided }) {
  const [editing, setEditing] = useState(false)
  const [editedArgs, setEditedArgs] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const decide = async (decision) => {
    setBusy(true); setError('')
    try {
      const body = decision === 'edited' ? { decision: 'approved', args: JSON.parse(editedArgs) } : { decision }
      await api(`/tool-calls/${call.id}/decision`, { method: 'POST', body })
      setEditing(false)
      onDecided?.({ id: call.id, status: decision === 'edited' ? 'approved' : decision })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const args = call.args ?? safeParse(call.args_json)
  const status = call.status === 'pending' ? 'pending' : call.status
  const showApproval = status === 'pending'

  return (
    <div className={`tool-card ${status}`}>
      <div className="tool-card-head">
        <span className="tool-icon">{TOOL_ICONS[call.tool] ?? '🔧'}</span>
        <span className="tool-name">
          {call.tool === 'ask_bot' && args?.bot ? `asked @${args.bot}` : call.tool}
        </span>
        <span className={`tool-status ${status}`}>{STATUS_LABEL[status] ?? status}</span>
      </div>

      {!editing && (
        <pre className="tool-args">{argsPreview(args)}</pre>
      )}

      {call.result && <div className={`tool-result ${call.status === 'failed' || call.status === 'denied' ? 'bad' : ''}`}>{call.result}</div>}

      {error && <div className="form-error">⚠️ {error}</div>}

      {showApproval && !editing && (
        <div className="approval-actions">
          <button className="approve-btn" disabled={busy} onClick={() => decide('approved')}>Approve</button>
          <button className="danger-btn" disabled={busy} onClick={() => decide('denied')}>Reject</button>
          <button className="ghost-btn" disabled={busy} onClick={() => { setEditedArgs(JSON.stringify(args, null, 2)); setEditing(true) }}>Edit</button>
        </div>
      )}

      {showApproval && editing && (
        <div className="approval-edit">
          <textarea rows={4} value={editedArgs} onChange={(e) => setEditedArgs(e.target.value)} spellCheck={false} />
          <div className="approval-actions">
            <button className="approve-btn" disabled={busy} onClick={() => decide('edited')}>Save &amp; run</button>
            <button className="ghost-btn" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}

function safeParse(maybeJson) {
  try { return JSON.parse(maybeJson) } catch { return {} }
}
