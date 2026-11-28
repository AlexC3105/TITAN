// Renders TITAN's PNG app icons from the project's own SVG sources with headless
// Chrome (no image library needed). Run after changing public/icon.svg or
// public/icon-maskable.svg:  node scripts/icons/render.mjs
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const pub = path.join(root, 'public')
const OUT = [
  { src: 'icon.svg', file: 'icon-192.png', size: 192 },
  { src: 'icon.svg', file: 'icon-512.png', size: 512 },
  { src: 'icon-maskable.svg', file: 'icon-maskable-192.png', size: 192 },
  { src: 'icon-maskable.svg', file: 'icon-maskable-512.png', size: 512 },
  { src: 'icon-maskable.svg', file: 'apple-touch-icon.png', size: 180 },
]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const chrome = process.env.CHROME_PATH ?? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p))
const port = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })
const proc = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'titan-icons-'))}`, '--no-first-run', '--disable-background-networking', 'about:blank'], { stdio: 'ignore' })
let ws
for (let i = 0; i < 100 && !ws; i++) {
  try {
    const u = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl
    if (u) ws = new WebSocket(u)
  } catch {}
  if (!ws) await sleep(100)
}
await new Promise((r) => ws.addEventListener('open', r))
let id = 0
const pending = new Map()
ws.addEventListener('message', (m) => { const x = JSON.parse(m.data); if (pending.has(x.id)) { pending.get(x.id)(x); pending.delete(x.id) } })
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
await send('Page.enable')
await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
for (const o of OUT) {
  const svg = fs.readFileSync(path.join(pub, o.src), 'utf8')
  await send('Emulation.setDeviceMetricsOverride', { width: o.size, height: o.size, deviceScaleFactor: 1, mobile: false })
  const html = `<html><body style="margin:0;background:transparent"><img style="display:block;width:${o.size}px;height:${o.size}px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body></html>`
  await send('Page.navigate', { url: `data:text/html;base64,${Buffer.from(html).toString('base64')}` })
  await sleep(400)
  const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: o.size, height: o.size, scale: 1 } })
  fs.writeFileSync(path.join(pub, o.file), Buffer.from(r.result.data, 'base64'))
  console.log(`public/${o.file} ${o.size}x${o.size}`)
}
ws.close()
proc.kill()
