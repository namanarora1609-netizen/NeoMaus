import { useEffect, useMemo, useRef, useState } from 'react'
import { api, connectStream } from './api'
import type { BotUI, ThreadUI, MsgUI, ToolCallUI, DriverUI, TimelineItem } from './types'
import Sidebar from './components/Sidebar.tsx'
import Composer from './components/Composer.tsx'
import BotConfigModal from './components/BotConfigModal.tsx'
import CredentialsModal from './components/CredentialsModal.tsx'
import ActivityModal from './components/ActivityModal.tsx'
import ToolCard from './components/ToolCard.tsx'
import Onboarding from './components/Onboarding.tsx'
import SettingsModal from './components/SettingsModal.tsx'

export default function App() {
  const [bots, setBots] = useState<BotUI[]>([])
  const [activeBotId, setActiveBotId] = useState<number | null>(null)
  const [threads, setThreads] = useState<ThreadUI[]>([])
  const [activeThreadId, setActiveThreadId] = useState<number | null>(null)
  const [messages, setMessages] = useState<MsgUI[]>([])
  const [toolCalls, setToolCalls] = useState<ToolCallUI[]>([])
  const [drivers, setDrivers] = useState<DriverUI[]>([])
  const [streamingId, setStreamingId] = useState<number | null>(null)
  const [configBot, setConfigBot] = useState<BotUI | null>(null) // bot object, or {name:''} for a new bot
  const [showCredentials, setShowCredentials] = useState(false)
  const [showActivity, setShowActivity] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [apiError, setApiError] = useState('')
  const [theme, setTheme] = useState(() => localStorage.getItem('neomaus-theme') || 'dark')
  const lastUserTextRef = useRef<string | null>(null)
  const closeStreamRef = useRef<(() => void) | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  // Dark / light theme
  useEffect(() => {
    document.body.classList.toggle('light', theme === 'light')
    localStorage.setItem('neomaus-theme', theme)
  }, [theme])

  const activeBot = bots.find((b) => b.id === activeBotId) ?? null

  // Initial load
  useEffect(() => {
    api('/bots').then((data: any) => {
      setBots(data)
      if (data.length) setActiveBotId((cur) => cur ?? data[0].id)
    }).catch((err: any) => setApiError(`Could not reach the NeoMaus server — ${(err as any).message}`))
    api('/drivers').then(setDrivers).catch(() => {})
  }, [])

  // Threads for the active bot
  useEffect(() => {
    if (!activeBotId) return
    api(`/threads?botId=${activeBotId}`).then((data: any) => {
      setThreads(data)
      setActiveThreadId((cur: any) => (data.some((t: any) => t.id === cur) ? cur : data[0]?.id ?? null))
    })
  }, [activeBotId])

  // Messages + historical tool calls for the active thread
  useEffect(() => {
    if (!activeThreadId) {
      setMessages([]); setToolCalls([])
      return
    }
    api(`/threads/${activeThreadId}/messages`).then(setMessages)
    api(`/threads/${activeThreadId}/tool-calls`).then(setToolCalls).catch(() => {})
  }, [activeThreadId])

  // WebSocket stream (single connection, shared by all bots)
  useEffect(() => {
    closeStreamRef.current = connectStream((event) => {
      if (event.threadId !== activeThreadId) return
      if (event.type === 'token') {
        setStreamingId(event.messageId)
        setMessages((prev: any) => {
          const next = [...prev]
          const i = next.findIndex((m) => m.id === event.messageId)
          if (i === -1) next.push({ id: event.messageId, role: 'assistant', content: event.text, created_at: new Date().toISOString() })
          else next[i] = { ...next[i], content: next[i].content + event.text }
          return next
        })
      } else if (event.type === 'replace') {
        setMessages((prev: any) => {
          const next = [...prev]
          const i = next.findIndex((m) => m.id === event.messageId)
          if (i !== -1) next[i] = { ...next[i], content: event.content }
          return next
        })
      } else if (event.type === 'tool') {
        setToolCalls((prev) => {
          const i = prev.findIndex((c) => c.id === event.toolCall.id)
          if (i === -1) return [...prev, event.toolCall]
          const next = [...prev]
          next[i] = { ...next[i], ...event.toolCall }
          return next
        })
      } else if (event.type === 'done') {
        setStreamingId(null)
        setMessages((prev: any) => {
          const i = prev.findIndex((m: any) => m.id === event.messageId)
          if (i === -1) return [...prev, { id: event.messageId, role: 'assistant', content: event.content, created_at: new Date().toISOString() }]
          const next = [...prev]
          next[i] = { ...next[i], content: event.content }
          return next
        })
      } else if (event.type === 'error') {
        setStreamingId(null)
        setMessages((prev: any) => {
          const i = prev.findIndex((m: any) => m.id === event.messageId)
          if (i === -1) return [...prev, { id: event.messageId, role: 'assistant', content: `⚠️ ${event.error}`, created_at: new Date().toISOString() }]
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
  }, [messages, toolCalls])

  // Timeline ordered by creation time. DB stamps are "YYYY-MM-DD HH:MM:SS" (UTC);
  // client-created items carry ISO stamps, so normalize before comparing.
  const timeline = useMemo(() => {
    const norm = (t: any) => (t ? t.replace(' ', 'T') : null)
    const items: any[] = [
      ...messages.map((m) => ({ kind: 'msg', id: m.id, seq: norm(m.created_at), msg: m })),
      ...toolCalls.map((c) => ({ kind: 'tool', id: `tool-${c.id}`, seq: norm(c.created_at), call: c })),
    ]
    items.sort((a, b) => {
      if (a.seq && b.seq) {
        if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1
        return a.kind === 'msg' ? -1 : b.kind === 'msg' ? 1 : 0
      }
      if (!a.seq && !b.seq) return 0
      return a.seq ? -1 : 1
    })
    return items
  }, [messages, toolCalls])

  const sendMessage = async (text: string) => {
    if (!activeThreadId || !text.trim()) return
    const now = new Date().toISOString()
    const optimistic = { id: `tmp-${Date.now()}`, role: 'user', content: text, created_at: now }
    setMessages((prev: any) => [...prev, optimistic])
    lastUserTextRef.current = text
    try {
      const { assistantMessageId } = await api(`/threads/${activeThreadId}/messages`, { method: 'POST', body: { text } })
      setStreamingId(assistantMessageId)
      setMessages((prev: any) => [...prev, { id: assistantMessageId, role: 'assistant', content: '', created_at: new Date().toISOString() }])
    } catch (err) {
      setMessages((prev: any) => [...prev, { id: `err-${Date.now()}`, role: 'assistant', content: `⚠️ ${(err as any).message}`, created_at: new Date().toISOString() }])
    }
  }

  const newThread = async () => {
    if (!activeBotId) return
    const t = await api('/threads', { method: 'POST', body: { botId: activeBotId } })
    setThreads((prev) => [t, ...prev])
    setActiveThreadId(t.id)
    setMessages([]); setToolCalls([])
  }

  const saveBot = (saved: any) => {
    setBots((prev) => (prev.some((b) => b.id === saved.id) ? prev.map((b) => (b.id === saved.id ? saved : b)) : [...prev, saved]))
    setActiveBotId((cur) => cur ?? saved.id)
    setConfigBot(null)
  }
  const deleteBot = (id: any) => {
    setBots((prev) => prev.filter((b) => b.id !== id))
    setConfigBot(null)
    if (activeBotId === id) {
      const remaining = bots.filter((b) => b.id !== id)
      setActiveBotId(remaining[0]?.id ?? null)
    }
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
        onEditBot={setConfigBot}
        onNewBot={() => setConfigBot({ id: undefined as any, name: '', avatar: '🤖', system_prompt: '', engine: drivers[0]?.id ?? 'mock', model: '', tool_permissions: {} as any, cli_options: {} as any })}
        onOpenCredentials={() => setShowCredentials(true)}
        onOpenSettings={() => setShowSettings(true)}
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
              <div className="header-actions">
                <button className="ghost-btn small" onClick={() => setShowActivity(true)} title="Runs, webhooks and tool calls">📊 Activity</button>
                <button className="ghost-btn small" onClick={() => setConfigBot(activeBot)} title="Configure this bot">⚙ Configure</button>
                <button className="ghost-btn small" onClick={() => setShowSettings(true)} title="Theme, API keys and server info">⚙ Settings</button>
              </div>
            </header>

            {apiError && (
              <div className="error-banner">
                <span>⚠️ {apiError}</span>
                <span className="banner-actions">
                  <button className="ghost-btn small" onClick={() => { setApiError(''); api('/bots').then((d: any) => setBots(d)).catch((e: any) => setApiError(e.message)) }}>Retry</button>
                  <button className="icon-btn" onClick={() => setApiError('')}>✕</button>
                </span>
              </div>
            )}
            <div className="thread">
              {timeline.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-logo">{activeBot.avatar}</div>
                  <h1>Hey, I&apos;m {activeBot.name}.</h1>
                  <p>What should we figure out together?</p>
                </div>
              ) : (
                timeline.map((item) =>
                  item.kind === 'msg' ? (
                    <div key={item.id} className={`msg ${item.msg.role}${item.msg.id === streamingId ? ' streaming' : ''}${String(item.msg.content).startsWith('⚠️') ? ' errored' : ''}`}>
                      <div className="msg-content">
                        {item.msg.content || (item.msg.role === 'assistant' && item.msg.id === streamingId ? '▍' : '')}
                      </div>
                      {String(item.msg.content).startsWith('⚠️') && lastUserTextRef.current && (
                        <div className="msg-recover">
                          <button className="ghost-btn small" onClick={() => sendMessage(lastUserTextRef.current ?? '')}>↻ Retry last message</button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <ToolCard key={item.id} call={item.call} />
                  )
                )
              )}
              <div ref={bottomRef} />
            </div>

            <Composer onSend={sendMessage} disabled={!activeThreadId} streaming={streamingId !== null} />
          </>
        ) : (
          <div className="empty-state">
            <div className="empty-logo">🐭</div>
            <h1>NeoMaus</h1>
            <p>Create a bot on the left to start chatting.</p>
          </div>
        )}
      </main>

      {!localStorage.getItem('neomaus-onboarded') && (
        <Onboarding
          onDone={(bot) => { setBots([bot]); setActiveBotId(bot.id) }}
          onSkip={() => localStorage.setItem('neomaus-onboarded', '1')}
        />
      )}

      {showSettings && (
        <SettingsModal theme={theme} onTheme={setTheme} onClose={() => setShowSettings(false)} />
      )}

      {configBot && (
        <BotConfigModal
          bot={configBot.id ? configBot : null}
          drivers={drivers}
          onClose={() => setConfigBot(null)}
          onSaved={saveBot}
          onDeleted={deleteBot}
        />
      )}
      {showCredentials && <CredentialsModal onClose={() => setShowCredentials(false)} />}
      {showActivity && activeBot && <ActivityModal bot={activeBot} onClose={() => setShowActivity(false)} />}
    </div>
  )
}
