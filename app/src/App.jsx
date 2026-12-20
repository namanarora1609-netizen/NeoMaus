import { useEffect, useMemo, useRef, useState } from 'react'
import { api, connectStream } from './api.js'
import Sidebar from './components/Sidebar.jsx'
import Composer from './components/Composer.jsx'

export default function App() {
  const [bots, setBots] = useState([])
  const [activeBotId, setActiveBotId] = useState(null)
  const [threads, setThreads] = useState([])
  const [activeThreadId, setActiveThreadId] = useState(null)
  const [messages, setMessages] = useState([])
  const [drivers, setDrivers] = useState([])
  const [streamingId, setStreamingId] = useState(null)
  const closeStreamRef = useRef(null)
  const bottomRef = useRef(null)

  const activeBot = bots.find((b) => b.id === activeBotId) ?? null

  // Initial load
  useEffect(() => {
    api('/bots').then((data) => {
      setBots(data)
      if (data.length) setActiveBotId((cur) => cur ?? data[0].id)
    })
    api('/drivers').then(setDrivers).catch(() => {})
  }, [])

  // Threads for the active bot
  useEffect(() => {
    if (!activeBotId) return
    api(`/threads?botId=${activeBotId}`).then((data) => {
      setThreads(data)
      setActiveThreadId((cur) => (data.some((t) => t.id === cur) ? cur : data[0]?.id ?? null))
    })
  }, [activeBotId])

  // Messages for the active thread
  useEffect(() => {
    if (!activeThreadId) return setMessages([])
    api(`/threads/${activeThreadId}/messages`).then(setMessages)
  }, [activeThreadId])

  // WebSocket stream (single connection, shared by all bots)
  useEffect(() => {
    closeStreamRef.current = connectStream((event) => {
      if (event.threadId !== activeThreadId) return
      if (event.type === 'token') {
        setStreamingId(event.messageId)
        setMessages((prev) => {
          const next = [...prev]
          const i = next.findIndex((m) => m.id === event.messageId)
          if (i === -1) next.push({ id: event.messageId, role: 'assistant', content: event.text })
          else next[i] = { ...next[i], content: next[i].content + event.text }
          return next
        })
      } else if (event.type === 'done') {
        setStreamingId(null)
        setMessages((prev) => {
          const i = prev.findIndex((m) => m.id === event.messageId)
          if (i === -1) return [...prev, { id: event.messageId, role: 'assistant', content: event.content }]
          const next = [...prev]
          next[i] = { ...next[i], content: event.content }
          return next
        })
      } else if (event.type === 'error') {
        setStreamingId(null)
        setMessages((prev) => {
          const i = prev.findIndex((m) => m.id === event.messageId)
          if (i === -1) return [...prev, { id: event.messageId, role: 'assistant', content: `⚠️ ${event.error}` }]
          const next = [...prev]
          next[i] = { ...next[i], content: `⚠️ ${event.error}` }
          return next
        })
      }
    })
    return () => closeStreamRef.current?.()
  }, [activeThreadId])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages])

  const sendMessage = async (text) => {
    if (!activeThreadId || !text.trim()) return
    const optimistic = { id: `tmp-${Date.now()}`, role: 'user', content: text }
    setMessages((prev) => [...prev, optimistic])
    try {
      const { assistantMessageId } = await api(`/threads/${activeThreadId}/messages`, {
        method: 'POST',
        body: { text },
      })
      setStreamingId(assistantMessageId)
      setMessages((prev) => [...prev, { id: assistantMessageId, role: 'assistant', content: '' }])
    } catch (err) {
      setMessages((prev) => [...prev, { id: `err-${Date.now()}`, role: 'assistant', content: `⚠️ ${err.message}` }])
    }
  }

  const newThread = async () => {
    if (!activeBotId) return
    const t = await api('/threads', { method: 'POST', body: { botId: activeBotId } })
    setThreads((prev) => [t, ...prev])
    setActiveThreadId(t.id)
    setMessages([])
  }

  const engineLabel = useMemo(() => {
    if (!activeBot) return ''
    const d = drivers.find((x) => x.id === activeBot.engine)
    return d ? `${d.label} · ${activeBot.model || d.defaultModel}` : activeBot.engine
  }, [activeBot, drivers])

  return (
    <div className="shell">
      <Sidebar
        bots={bots}
        activeBotId={activeBotId}
        onSelect={setActiveBotId}
        threads={threads}
        activeThreadId={activeThreadId}
        onSelectThread={setActiveThreadId}
        onNewThread={newThread}
      />
      <main className="chat">
        {activeBot ? (
          <>
            <header className="chat-header">
              <div className="chat-title">
                <span className="avatar">{activeBot.avatar}</span>
                <div>
                  <div className="bot-name">{activeBot.name}</div>
                  <div className="engine-chip">{engineLabel}</div>
                </div>
              </div>
            </header>

            <div className="thread">
              {messages.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-logo">{activeBot.avatar}</div>
                  <h1>Hey, I&apos;m {activeBot.name}.</h1>
                  <p>What should we figure out together?</p>
                </div>
              ) : (
                messages.map((m) => (
                  <div key={m.id} className={`msg ${m.role}${m.id === streamingId ? ' streaming' : ''}`}>
                    <div className="msg-content">
                      {m.content || (m.role === 'assistant' && m.id === streamingId ? '▍' : '')}
                    </div>
                  </div>
                ))
              )}
              <div ref={bottomRef} />
            </div>

            <Composer onSend={sendMessage} disabled={!activeThreadId} streaming={streamingId !== null} />
          </>
        ) : (
          <div className="empty-state">
            <div className="empty-logo">🐭</div>
            <h1>NeoMaus</h1>
            <p>Pick a bot on the left to start chatting.</p>
          </div>
        )}
      </main>
    </div>
  )
}
