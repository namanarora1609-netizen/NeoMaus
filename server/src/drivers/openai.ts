import type { StreamArgs } from '../contracts.ts'
// OpenAI-compatible driver — works with OpenAI, OpenRouter, Groq, Ollama,
// llama.cpp or any endpoint speaking /chat/completions with stream:true.
// Key from OPENAI_API_KEY, base URL from OPENAI_BASE_URL.
export const openaiDriver = {
  id: 'openai',
  label: 'OpenAI-compatible',
  defaultModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  tools: ['shell', 'file_read', 'file_write', 'file_delete', 'web_fetch', 'web_search', 'memory_save', 'memory_recall'],
  async listModels() {
    return []
  },
  async *stream({ system, messages, model, signal }: StreamArgs) {
    const apiKey = process.env.OPENAI_API_KEY
    if (!apiKey) throw new Error('OPENAI_API_KEY is not set (add it to .env)')
    const base = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '')

    const body = {
      model: model || this.defaultModel,
      messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages],
      stream: true,
    }
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal,
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`OpenAI-compatible API ${res.status}: ${detail.slice(0, 300)}`)
    }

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
          const text = json.choices?.[0]?.delta?.content
          if (text) yield text
        } catch {
          // partial JSON — keep buffering
        }
      }
    }
  },
}
