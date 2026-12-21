import type { BotUI, ThreadUI } from '../types'

export default function Sidebar({
  bots, activeBotId, onSelect, onEditBot, onNewBot, onOpenCredentials, onOpenSettings,
  threads, activeThreadId, onSelectThread, onNewThread,
}: {
  bots: BotUI[]; activeBotId: number | null
  onSelect: (id: number) => void; onEditBot: (bot: BotUI) => void; onNewBot: () => void
  onOpenCredentials: () => void; onOpenSettings: () => void
  threads: ThreadUI[]; activeThreadId: number | null
  onSelectThread: (id: number) => void; onNewThread: () => void
}) {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <span className="brand-mark">🐭</span>
        <span className="brand-name">NeoMaus</span>
      </div>

      <button className="new-thread-btn" onClick={onNewThread} title="Start a new thread with this bot">
        ＋ New chat
      </button>

      <div className="section-label row">
        <span>Bots</span>
        <button className="icon-btn small" onClick={onNewBot} title="Create a new bot">＋</button>
      </div>
      <nav className="bot-list">
        {bots.map((bot: BotUI) => (
          <div key={bot.id} className={`bot-item-wrap ${bot.id === activeBotId ? 'active' : ''}`}>
            <button className="bot-item" onClick={() => onSelect(bot.id)}>
              <span className="avatar">{bot.avatar}</span>
              <span className="bot-item-name">{bot.name}</span>
            </button>
            <button className="icon-btn small bot-edit" title={`Configure ${bot.name}`} onClick={() => onEditBot(bot)}>⚙</button>
          </div>
        ))}
        {bots.length === 0 && <div className="sidebar-empty">No bots yet.</div>}
      </nav>

      {threads.length > 1 && (
        <>
          <div className="section-label">Threads</div>
          <nav className="thread-list">
            {threads.map((t: ThreadUI) => (
              <button key={t.id} className={`thread-item ${t.id === activeThreadId ? 'active' : ''}`} onClick={() => onSelectThread(t.id)}>
                {t.title}
              </button>
            ))}
          </nav>
        </>
      )}

      <footer className="sidebar-footer">
        <div className="footer-buttons">
          <button className="ghost-btn small" onClick={onOpenCredentials}>🔑 Credentials</button>
          <button className="ghost-btn small" onClick={onOpenSettings}>⚙ Settings</button>
        </div>
        <span className="footer-note">Phase 4 · handoff, packaging &amp; polish</span>
      </footer>
    </aside>
  )
}
