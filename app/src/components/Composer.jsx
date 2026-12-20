import { useRef, useState } from 'react'

export default function Composer({ onSend, disabled, streaming }) {
  const [text, setText] = useState('')
  const taRef = useRef(null)

  const submit = () => {
    if (!text.trim() || disabled || streaming) return
    onSend(text.trim())
    setText('')
    taRef.current?.focus()
  }

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <div className="composer-wrap">
      <div className="composer">
        <button className="icon-btn attachments" disabled title="Attachments arrive in Phase 2">
          📎
        </button>
        <textarea
          ref={taRef}
          rows={1}
          placeholder={disabled ? 'Pick a thread first' : streaming ? 'Neo is thinking…' : 'Message Neo…'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button className="send-btn" onClick={submit} disabled={!text.trim() || disabled || streaming} title="Send">
          ↑
        </button>
      </div>
      <div className="composer-hint">Enter to send · Shift+Enter for a new line</div>
    </div>
  )
}
