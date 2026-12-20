// Mock driver: streams a canned reply without any API key.
// Lets you run the whole app end to end for development and tests.
export const mockDriver = {
  id: 'mock',
  label: 'Mock (no API key needed)',
  defaultModel: 'mock-1',
  async listModels() {
    return ['mock-1']
  },
  async *stream({ messages }) {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')
    const reply =
      `Hey! I'm Neo running on the mock driver, so this reply is local only. ` +
      `You said: "${lastUser ? lastUser.content : '(nothing)'}". ` +
      `Set GEMINI_API_KEY or OPENAI_API_KEY in .env to talk to a real model.`
    for (const chunk of reply.match(/\S+\s*|\s+/g)) {
      await new Promise((r) => setTimeout(r, 25))
      yield chunk
    }
  },
}
