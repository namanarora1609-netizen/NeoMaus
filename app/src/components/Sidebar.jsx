export default function Sidebar({ bots, activeBotId, onSelect, threads, activeThreadId, onSelectThread, onNewThread }) {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <span className="brand-mark">🐭</span>
        <span className="brand-name">NeoMaus</span>
      </div>

      <button className="new-thread-btn" onClick={onNewThread} title="Start a new thread with this bot">
        ＋ New chat
      </button>

      <div className="section-label">Bots</div>
      <nav className="bot-list">
        {bots.map((bot) => (
          <button
            key={bot.id}
            className={`bot-item ${bot.id === activeBotId ? 'active' : ''}`}
            onClick={() => onSelect(bot.id)}
          >
            <span className="avatar">{bot.avatar}</span>
            <span className="bot-item-name">{bot.name}</span>
          </button>
        ))}
        {bots.length === 0 && <div className="sidebar-empty">No bots yet.</div>}
      </nav>

      {threads.length > 1 && (
        <>
          <div className="section-label">Threads</div>
          <nav className="thread-list">
            {threads.map((t) => (
              <button
                key={t.id}
                className={`thread-item ${t.id === activeThreadId ? 'active' : ''}`}
                onClick={() => onSelectThread(t.id)}
              >
                {t.title}
              </button>
            ))}
          </nav>
        </>
      )}

      <footer className="sidebar-footer">Phase 1 · tools &amp; schedules arrive later</footer>
    </aside>
  )
}
