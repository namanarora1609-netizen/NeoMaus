import type { StreamArgs, ChatMessage } from '../contracts.ts'
// Google Gemini driver — streams via the generativelanguage REST API (SSE).
// Works with the Gemini free tier; key comes from GEMINI_API_KEY.
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta'

export const geminiDriver = {
  id: 'gemini',
  label: 'Google Gemini',
  defaultModel: 'gemini-2.0-flash',
  tools: ['shell', 'file_read', 'file_write', 'file_delete', 'web_fetch', 'web_search', 'memory_save', 'memory_recall'],
  async listModels() {
    return ['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-2.5-pro']
  },
  async *stream({ system, messages, model, signal }: StreamArgs) {
    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) throw new Error('GEMINI_API_KEY is not set (add it to .env)')

    const contents = messages.map((m: ChatMessage) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }))
    const body: { contents: unknown; systemInstruction?: { parts: { text: string }[] } } = { contents }
    if (system) body.systemInstruction = { parts: [{ text: system }] }

    const res = await fetch(
      `${API_BASE}/models/${encodeURIComponent(model || this.defaultModel)}:streamGenerateContent?alt=sse&key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      }
    )
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`Gemini API ${res.status}: ${detail.slice(0, 300)}`)
    }

    // Parse SSE: lines of "data: {json}"
    let buffer = ''
    for await (const chunk of res.body!) {
      buffer += new TextDecoder().decode(chunk)
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (!payload || payload === '[DONE]') continue
        try {
          const json = JSON.parse(payload)
          for (const part of json.candidates?.[0]?.content?.parts ?? []) {
            if (part.text) yield part.text
          }
        } catch {
          // partial JSON — keep buffering
        }
      }
    }
  },
}
