// NeoMaus Electron shell — minimal Phase 1 scaffold.
// Full packaging (dmg / installer / deb / rpm) comes in Phase 4.
// To try it locally once Electron is added as a devDependency:
//   cd desktop && pnpm add -D electron && pnpm exec electron .
import { app, BrowserWindow } from 'electron'

const DEV_URL = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173'

function createWindow() {
  const win = new BrowserWindow({
    width: 1120,
    height: 760,
    backgroundColor: '#0a0a0b',
    title: 'NeoMaus',
    autoHideMenuBar: true,
  })
  win.loadURL(DEV_URL)
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
