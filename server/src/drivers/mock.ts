import type { StreamArgs, ChatMessage } from '../contracts.ts'
// Mock driver: streams a canned reply without any API key.
// Lets you run the whole app end to end for development and tests.
// It also plays along with the tool protocol so the tools + permission
// broker + memory pipeline can be verified without a real model.
const ALL_TOOLS = ['shell', 'file_read', 'file_write', 'file_delete', 'web_fetch', 'web_search', 'memory_save', 'memory_recall', 'github_list_issues', 'github_get_repo', 'ask_bot']

// Pick a plausible tool call for a request, so demos/tests work offline.
function decideCall(text: string, toolResultSeen: boolean) {
  const t = text.toLowerCase()
  if (toolResultSeen) return null // we already produced a result; just answer
  if (/(run|execute).*(shell|command)|echo hello/.test(t)) {
    return { tool: 'shell', args: { command: 'echo hello from neomaus shell' } }
  }
  if (/write|create .*(file)|save (a )?file/.test(t)) {
    return { tool: 'file_write', args: { path: 'demo.txt', content: 'NeoMaus wrote this file via an approved tool call.' } }
  }
  if (/delete .*(file)/.test(t)) {
    return { tool: 'file_delete', args: { path: 'demo.txt' } }
  }
  if (/fetch|open the url|read .*(page|url)/.test(t)) {
    return { tool: 'web_fetch', args: { url: 'https://example.com' } }
  }
  if (/search the web|search online/.test(t)) {
    return { tool: 'web_search', args: { query: 'neomaus desktop agent' } }
  }
  if (/remember (that )?/.test(t)) {
    const note = text.replace(/^.*?remember (that )?/i, '').trim()
    return { tool: 'memory_save', args: { note: note || text } }
  }
  if (/(what do you (remember|know)|recall|my memories)/.test(t)) {
    return { tool: 'memory_recall', args: { query: '' } }
  }
  const handoff = t.match(/ask (?:the bot |@)?([\w.-]+) (?:to |about )?(.+)?/)
  if (handoff && !['me', 'user', 'the'].includes(handoff[1])) {
    return {
      tool: 'ask_bot',
      args: { bot: handoff[1], question: (handoff[2] || 'Introduce yourself in one short sentence.').trim() },
    }
  }
  if (/(list|show).*(issues)|github issues/.test(t)) {
    return { tool: 'github_list_issues', args: { owner: 'namanarora1609-netizen', repo: 'NeoMaus', state: 'open' } }
  }
  if (/github (repo|repository) (info|details)|stars of/.test(t)) {
    return { tool: 'github_get_repo', args: { owner: 'namanarora1609-netizen', repo: 'NeoMaus' } }
  }
  if (/read (the )?file|show (me )?(the )?file/.test(t)) {
    return { tool: 'file_read', args: { path: 'demo.txt' } }
  }
  return null
}

function replyFor(text: string, toolResultSeen: boolean) {
  const call = decideCall(text, toolResultSeen)
  if (call) return `On it — using the ${call.tool} tool.\n⟦TOOL⟧ ${JSON.stringify(call)}`

  if (/^\[Tool result — (.+?)\]/.test(text)) {
    if (/DENIED/i.test(text)) {
      return "Understood - that action was denied, so I skipped it. I won't retry without being asked again."
    }
    const body = text.replace(/^\[Tool result — .+?\]\n?/, '')
    const first = body.split('\n').find((l) => l.trim() && !l.startsWith('stdout:') && !l.startsWith('stderr:')) ?? ''
    const preview = first.length > 140 ? `${first.slice(0, 140)}…` : first
    return `Done — the tool ran and returned: ${preview || '(no output)'}. Anything else you'd like me to do?`
  }
  return (
    `Hey! I'm Neo running on the mock driver, so this reply is local only. ` +
    `You said: "${text}". ` +
    `Set GEMINI_API_KEY or OPENAI_API_KEY in .env to talk to a real model.`
  )
}

export const mockDriver = {
  id: 'mock',
  label: 'Mock (no API key needed)',
  defaultModel: 'mock-1',
  tools: ALL_TOOLS,
  async listModels() {
    return ['mock-1']
  },
  async *stream({ messages }: StreamArgs) {
    const lastUser = [...messages].reverse().find((m: ChatMessage) => m.role === 'user')
    const toolResultSeen = /^\[Tool result/.test(lastUser?.content ?? '')
    const reply = replyFor(lastUser?.content ?? '', toolResultSeen)
    for (const chunk of reply.match(/\S+\s*|\s+/g) ?? []) {
      await new Promise((r) => setTimeout(r, 15))
      yield chunk
    }
  },
}
