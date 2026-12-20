// Tiny fake OpenAI-compatible SSE endpoint to verify the real driver code path.
// Usage: node test/fake-llm.js  (listens on 127.0.0.1:8798)
import http from 'node:http'

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const words = 'Real driver path verified: streaming from an OpenAI-compatible endpoint works.'.split(/(?<= )/)
  let i = 0
  const t = setInterval(() => {
    if (i >= words.length) {
      res.write('data: [DONE]\n\n')
      res.end()
      clearInterval(t)
      return
    }
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: words[i++] } }] })}\n\n`)
  }, 15)
  req.on('close', () => clearInterval(t))
})
server.listen(8798, '127.0.0.1', () => console.log('fake llm on 8798'))
