import { useState } from 'react'
import { api } from '../api'

// First-run wizard: pick AI access, paste a key (write-only vault), name a bot.
const ACCESS = [
  { id: 'mock', label: 'Mock engine', hint: 'No key needed — runs fully on this machine. Great for trying NeoMaus out.' },
  { id: 'gemini', label: 'Google Gemini', hint: 'Paste your Gemini API key (aistudio.google.com). Stored encrypted, never shown again.' },
  { id: 'openai', label: 'OpenAI', hint: 'Paste your OpenAI API key. Stored encrypted, never shown again.' },
]
const AVATARS = ['🐭', '🤖', '🦉', '🐙', '🦊', '🐝']

export default function Onboarding({ onDone, onSkip }: { onDone: (bot: any) => void; onSkip: () => void }) {
  const [step, setStep] = useState(0)
  const [access, setAccess] = useState('mock')
  const [key, setKey] = useState('')
  const [name, setName] = useState('Neo')
  const [avatar, setAvatar] = useState('🐭')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const finish = async () => {
    setBusy(true); setError('')
    try {
      if (access !== 'mock' && key.trim()) {
        await api(`/credentials/${access}_api_key`, { method: 'PUT', body: { value: key.trim() } })
      }
      const bot = await api('/bots', {
        method: 'POST',
        body: { name: name.trim() || 'Neo', avatar, system_prompt: 'You are a helpful local-first assistant. Be concise and concrete.', engine: access, tool_permissions: {} },
      })
      localStorage.setItem('neomaus-onboarded', '1')
      onDone(bot)
    } catch (err) {
      setError((err as any).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="onboarding-backdrop">
      <div className="onboarding">
        <div className="onboarding-logo">🐭</div>
        <h1>Welcome to NeoMaus</h1>
        <p className="onboarding-sub">Your local-first AI agent team. Three quick steps.</p>

        {step === 0 && (
          <div className="onb-step">
            <div className="onb-title">1 · How should your bots think?</div>
            {ACCESS.map((a) => (
              <button key={a.id} className={`onb-option ${access === a.id ? 'selected' : ''}`} onClick={() => setAccess(a.id)}>
                <span className="onb-option-label">{a.label}</span>
                <span className="onb-option-hint">{a.hint}</span>
              </button>
            ))}
            <div className="onb-actions">
              <button className="ghost-btn" onClick={onSkip}>Skip setup</button>
              <button className="primary-btn" onClick={() => setStep(1)}>Continue</button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="onb-step">
            <div className="onb-title">2 · {access === 'mock' ? 'No key needed' : 'Paste your API key'}</div>
            {access === 'mock' ? (
              <p className="onb-hint">The mock engine streams friendly local replies — you can add a real key anytime in Settings.</p>
            ) : (
              <input type="password" autoFocus placeholder={`${access} API key`} value={key} onChange={(e: any) => setKey(e.target.value)} className="onb-input" />
            )}
            <div className="onb-actions">
              <button className="ghost-btn" onClick={() => setStep(0)}>Back</button>
              <button className="primary-btn" onClick={() => setStep(2)}>{access === 'mock' ? 'Continue' : 'Save key & continue'}</button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="onb-step">
            <div className="onb-title">3 · Name your first bot</div>
            <div className="onb-avatar-row">
              {AVATARS.map((a) => (
                <button key={a} className={`onb-avatar ${avatar === a ? 'selected' : ''}`} onClick={() => setAvatar(a)}>{a}</button>
              ))}
            </div>
            <input autoFocus className="onb-input" placeholder="Bot name" value={name} onChange={(e: any) => setName(e.target.value)} onKeyDown={(e: any) => e.key === 'Enter' && finish()} />
            <div className="onb-actions">
              <button className="ghost-btn" onClick={() => setStep(1)}>Back</button>
              <button className="primary-btn" disabled={busy} onClick={finish}>{busy ? 'Creating…' : 'Start chatting'}</button>
            </div>
          </div>
        )}

        {error && <div className="form-error">⚠️ {error}</div>}
      </div>
    </div>
  )
}
