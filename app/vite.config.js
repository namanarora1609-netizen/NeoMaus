import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dev server proxies /api and /ws to the harness server on 127.0.0.1:8799,
// so the browser only ever talks to the Vite origin.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8799',
      '/ws': { target: 'ws://127.0.0.1:8799', ws: true },
    },
  },
})
