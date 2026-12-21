// NeoMaus Electron shell (Phase 4).
// - Dev mode: expects the harness server running separately (`pnpm dev:server`)
//   and loads Vite (VITE_DEV_SERVER_URL) or the built UI if present.
// - Packaged mode: spawns the embedded server as a child process using
//   Electron's own Node runtime (ELECTRON_RUN_AS_NODE=1), then loads
//   http://127.0.0.1:8799 — one bundled backend, localhost-only.
// - NEOMAUS_SMOKE=1 runs a headless smoke test: open the window, screenshot,
//   print "SMOKE OK", exit.
import { app, BrowserWindow } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const DEV_URL = process.env.VITE_DEV_SERVER_URL || ''
const API_PORT = process.env.NEOMAUS_PORT || '8799'
const API_URL = `http://127.0.0.1:${API_PORT}`
const SMOKE = process.env.NEOMAUS_SMOKE === '1'

let serverProc = null

function startEmbeddedServer() {
  // extraResources layout from electron-builder.yml:
  //   <resources>/server/src/index.ts  (pruned server with its own node_modules)
  const serverEntry = path.join(process.resourcesPath, 'server', 'src', 'index.ts')
  if (!existsSync(serverEntry)) throw new Error(`embedded server missing at ${serverEntry}`)
  serverProc = spawn(process.execPath, ['--experimental-strip-types', serverEntry], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NEOMAUS_PORT: API_PORT },
    stdio: 'inherit',
  })
  serverProc.on('exit', (code) => console.log(`[neomaus] server exited (${code})`))
}

function waitForServer(url, tries = 60) {
  return new Promise((resolve, reject) => {
    const attempt = (n) => {
      http.get(url, (res) => { res.resume(); resolve() }).on('error', () => {
        if (n <= 0) return reject(new Error(`server did not come up at ${url}`))
        setTimeout(() => attempt(n - 1), 250)
      })
    }
    attempt(tries)
  })
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1120,
    height: 760,
    backgroundColor: '#0a0a0b',
    title: 'NeoMaus',
    autoHideMenuBar: true,
  })
  win.loadURL(DEV_URL || API_URL)
  if (SMOKE) {
    win.webContents.on('did-finish-load', async () => {
      try {
        await new Promise((r) => setTimeout(r, 1200)) // let the UI settle
        const image = await win.webContents.capturePage()
        const out = process.env.NEOMAUS_SMOKE_OUT || 'smoke.png'
        writeFileSync(out, image.toPNG())
        console.log(`SMOKE OK — window loaded, screenshot saved to ${out}`)
      } catch (err) {
        console.error('SMOKE FAIL', err)
        process.exitCode = 1
      } finally {
        app.quit()
      }
    })
  }
  return win
}

app.whenReady().then(async () => {
  try {
    if (!app.isPackaged && !DEV_URL) {
      // Dev without Vite running: try the built UI served by an external server.
      // If neither is up, waitForServer below fails with a clear message.
    }
    if (app.isPackaged) startEmbeddedServer()
    await waitForServer(`${DEV_URL || API_URL}`)
    createWindow()
  } catch (err) {
    console.error('[neomaus]', err.message)
    app.quit()
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (serverProc) serverProc.kill()
  if (process.platform !== 'darwin') app.quit()
})
