// Browser acceptance check. TEST-ONLY harness; not part of the application.
//
// Builds nothing: run `npm run build` first. Starts the built app with the local
// API (scripts/e2e/serve.ts) and drives a headless Chrome over the DevTools
// protocol with a throwaway profile.
//
//   node scripts/e2e/browser-check.mjs            fixture mode: recorded upstreams, external hosts blocked (deterministic, CI)
//   node scripts/e2e/browser-check.mjs --live     live mode: real public sources and tiles (acceptance evidence)
//
// CHROME_PATH may point to a Chrome or Chromium binary. TITAN_E2E_OUT, if set,
// receives screenshots and a JSON report (keep it outside the repository).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const LIVE = process.argv.includes('--live')
const OUT = process.env.TITAN_E2E_OUT ? path.resolve(process.env.TITAN_E2E_OUT) : null
const AXE = fs.readFileSync(path.join(root, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8')
const ALLOWED_EXTERNAL = new Set(['tiles.openfreemap.org', 'basemap.nationalmap.gov', 'opengeo.ncep.noaa.gov'])
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) {
  console.error('dist/ not found. Run "npm run build" first.')
  process.exit(1)
}
if (OUT) fs.mkdirSync(OUT, { recursive: true })

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)
  const found = candidates.find((p) => fs.existsSync(p))
  if (!found) throw new Error('No Chrome found. Set CHROME_PATH.')
  return found
}

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })
}

async function startApp(mode) {
  const port = await freePort()
  // TITAN_E2E_SERVER_SANDBOX (macOS, optional): a sandbox-exec profile for the app server, the only process that could
  // reach Ollama. Used to prove the checks need no local inference. Chrome itself cannot run inside sandbox-exec.
  const sandbox = process.env.TITAN_E2E_SERVER_SANDBOX
  const cmd = sandbox ? ['sandbox-exec', ['-f', sandbox, process.execPath, 'scripts/e2e/serve.ts', '--port', String(port), '--mode', mode]] : [process.execPath, ['scripts/e2e/serve.ts', '--port', String(port), '--mode', mode]]
  const child = spawn(cmd[0], cmd[1], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => String(d).includes('ready') && resolve())
    child.once('exit', (code) => reject(new Error(`serve.ts exited ${code}`)))
  })
  return { base: `http://127.0.0.1:${port}`, stop: () => child.kill() }
}

// --- Minimal CDP client ---------------------------------------------------------

async function launchChrome() {
  const port = await freePort()
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'titan-e2e-profile-'))
  const proc = spawn(chromePath(), [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader', '--disable-background-networking', 'about:blank',
  ], { stdio: 'ignore' })
  let ws
  for (let i = 0; i < 300 && !ws; i++) {
    if (proc.exitCode !== null) throw new Error(`Chrome exited with code ${proc.exitCode} before DevTools was ready`)
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      const url = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl
      if (url) ws = new WebSocket(url)
    } catch {}
    if (!ws) await sleep(100)
  }
  if (!ws) {
    proc.kill()
    throw new Error('Chrome did not expose DevTools within 30 seconds')
  }
  await new Promise((r) => ws.addEventListener('open', r))
  let id = 0
  const pending = new Map()
  const events = []
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else events.push(msg)
  })
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  return { send, evaluate, events, close: () => { ws.close(); proc.kill() } }
}

// --- Checks ------------------------------------------------------------------------

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
}

const axeReport = []
async function axe(b, label) {
  await b.evaluate(AXE)
  // WCAG 2.0, 2.1 and 2.2 A and AA rules plus axe best practices. Automated checks cover only part of WCAG.
  const v = await b.evaluate(`axe.run(document, { resultTypes: ['violations'], runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }).then(r => r.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map(n => n.target.join(' ')) })))`)
  axeReport.push({ label, violations: v })
  return v ?? []
}

async function shot(b, name) {
  if (!OUT) return
  const r = await b.send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(path.join(OUT, `${LIVE ? 'live' : 'fixtures'}-${name}.png`), Buffer.from(r.result.data, 'base64'))
}

async function visit(b, url, waitMs) {
  await b.send('Page.navigate', { url })
  await sleep(waitMs)
}

// Real key presses through the DevTools protocol (not synthetic DOM events).
const KEYS = { Tab: 9, Enter: 13, ' ': 32, ArrowRight: 39, ArrowLeft: 37, Escape: 27 }
async function press(b, key, shift = false) {
  const base = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: KEYS[key], nativeVirtualKeyCode: KEYS[key], modifiers: shift ? 8 : 0 }
  // Keys that produce text need a keyDown with text (Space activates checkboxes and buttons on keyup after it).
  if (key === 'Enter' || key === ' ') await b.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: key === 'Enter' ? '\r' : ' ' })
  else await b.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  await sleep(60)
}
/** Press Tab until the focused element matches `test` (a JS expression over `el`). Returns the number of presses, or -1. */
async function tabTo(b, test, max = 80) {
  for (let i = 1; i <= max; i++) {
    await press(b, 'Tab')
    if (await b.evaluate(`(() => { const el = document.activeElement; return Boolean(el && el !== document.body && (${test})) })()`)) return i
  }
  return -1
}
const focusVisible = (b) => b.evaluate(`(() => { const el = document.activeElement; if (!el || el === document.body) return false; const s = getComputedStyle(el); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2) || s.boxShadow !== 'none' })()`)
const OVERFLOW = `(() => document.documentElement.scrollWidth > document.documentElement.clientWidth || [...document.querySelectorAll('main, main *')].some(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > document.documentElement.clientWidth + 1 && !e.closest('[data-map-canvas], .maplibregl-map, [role=region]') && getComputedStyle(e.parentElement).overflowX === 'visible' && getComputedStyle(e).position !== 'fixed' && !hiddenByAncestor(e) }))()`
const HIDDEN_FN = `window.hiddenByAncestor = (e) => { for (let p = e.parentElement; p; p = p.parentElement) { if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return true } return false }`

const text = (b) => b.evaluate('document.body.innerText')
const states = (b) => b.evaluate(`[...document.querySelectorAll('[data-state]')].map(e => e.dataset.state)`)
const health = (b) => b.evaluate(`document.querySelector('[data-health]')?.dataset.health ?? null`)
const setPrefs = (b, prefs) =>
  b.evaluate(`localStorage.setItem('titan.app', JSON.stringify({ state: ${JSON.stringify(prefs)}, version: 2 }))`)

const ROUTES = ['/', '/world', '/layers', '/impact', '/data-sources', '/settings', '/about']
const LAYERS = { storms: true, radar: true, airports: true, waterLevels: true, infrastructure: true }

async function main() {
  const app = await startApp(LIVE ? 'live' : 'fixtures')
  const b = await launchChrome()
  if (!LIVE) await b.send('Network.setBlockedURLs', { urls: [...ALLOWED_EXTERNAL].map((h) => `*://${h}/*`) })
  try {
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
    await visit(b, `${app.base}/`, 500)
    await setPrefs(b, { regionId: 'tampa-bay', layerVisibility: LAYERS, sidebarCollapsed: false, mapMode: 'compatibility' })

    // Every route: no misleading claims, axe recorded.
    let critical = 0
    for (const r of ROUTES) {
      await visit(b, `${app.base}${r}`, r === '/' ? 5000 : 2500)
      const t = await text(b)
      const violations = await axe(b, `desktop ${r}`)
      critical += violations.filter((v) => v.impact === 'critical').length
      await shot(b, `desktop${r === '/' ? '-dashboard' : r.replaceAll('/', '-')}`)
      check(`${r}: no "Systems nominal", no aircraft`, !/Systems nominal/i.test(t) && !/aircraft/i.test(t))
    }
    check('axe: no critical violations on any route', critical === 0, `critical=${critical}`)

    await visit(b, `${app.base}/impact`, 1500)
    check('Impact page shows no percentages', !/\d+\s?%/.test(await b.evaluate(`document.querySelector('main').innerText`)))
    await visit(b, `${app.base}/scenarios`, 1500)
    check('Former /scenarios route redirects to Impact', (await b.evaluate('location.pathname')) === '/impact')

    // Operational exposure assessments and What if scenarios.
    await visit(b, `${app.base}/impact`, 5000)
    const levels = await b.evaluate(`[...document.querySelectorAll('section[data-domain] header [data-level]')].map(e => e.dataset.level)`)
    check('Impact: three domain assessments with a level each', levels.length === 3 && levels.every((l) => ['unknown', 'low', 'elevated', 'high'].includes(l)), levels.join(','))
    const it3 = await b.evaluate(`document.querySelector('main').innerText`)
    check('Impact: levels shown as words, with rule-set version and no percentages', /TITAN-OI \d+\.\d+\.\d+/.test(it3) && /\b(Unknown|Low|Elevated|High)\b/.test(it3) && !/\d+\s?%/.test(it3))
    check('Impact: every assessment states its data completeness', (await b.evaluate(`document.querySelectorAll('section[data-domain] [data-completeness]').length`)) === 3)
    await shot(b, 'impact-current')
    const healthBefore = await health(b)
    const overviewBefore = await b.evaluate(`[...document.querySelectorAll('section[data-domain] header [data-level]')].map(e => e.dataset.level).join(',')`)
    await b.evaluate(`[...document.querySelectorAll('[role=tab]')].find(t => t.textContent.includes('What if')).click()`)
    await sleep(300)
    await b.evaluate(`(() => { const s = document.querySelector('select[aria-label="Alert type"]'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'Hurricane Warning'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await sleep(200)
    await b.evaluate(`[...document.querySelectorAll('button')].find(x => x.textContent === 'Add assumption').click()`)
    await sleep(200)
    await b.evaluate(`[...document.querySelectorAll('button')].find(x => x.textContent === 'Run scenario').click()`)
    await sleep(800)
    const wt3 = await b.evaluate(`document.querySelector('main').innerText`)
    const weatherChange = await b.evaluate(`[...document.querySelectorAll('tr[data-change]')][0]?.innerText ?? ''`)
    check('What if: hypothetical warning raises weather to High against the baseline', /High/.test(weatherChange) && /W-WARN/.test(weatherChange) && /Hypothetical/.test(wt3), weatherChange.replace(/\s+/g, ' '))
    check('What if: hypothetical results are labelled and carry no percentages', (await b.evaluate(`document.querySelectorAll('[data-mode=hypothetical]').length`)) >= 3 && !/\d+\s?%/.test(wt3))
    await shot(b, 'impact-whatif')
    check('What if: header health unchanged by the scenario', (await health(b)) === healthBefore, `${healthBefore}`)
    await b.evaluate(`[...document.querySelectorAll('[role=tab]')].find(t => t.textContent.includes('Current')).click()`)
    await sleep(300)
    const overviewAfter = await b.evaluate(`[...document.querySelectorAll('section[data-domain] header [data-level]')].map(e => e.dataset.level).join(',')`)
    check('What if: current assessments unchanged by the scenario', overviewAfter === overviewBefore, `${overviewBefore} -> ${overviewAfter}`)
    check('What if: no hypothetical label leaks into current assessments', (await b.evaluate(`document.querySelectorAll('[data-mode=hypothetical]').length`)) === 0)
    await b.evaluate(`[...document.querySelectorAll('[role=tab]')].find(t => t.textContent.includes('What if')).click()`)
    await sleep(200)
    await b.evaluate(`[...document.querySelectorAll('button')].find(x => x.textContent === 'Clear scenario').click()`)
    await sleep(300)
    check('What if: Clear scenario removes assumptions and results', (await b.evaluate(`document.querySelectorAll('tr[data-change]').length`)) === 0)

    // Optional local assistant.
    await visit(b, `${app.base}/impact`, 4000)
    check('Assistant: present and off by default', (await b.evaluate(`Boolean(document.querySelector('[data-assistant]')) && document.querySelector('input[aria-label="Use local AI"]').checked === false`)))
    const levelsBeforeAi = await b.evaluate(`[...document.querySelectorAll('section[data-domain] header [data-level]')].map(e => e.dataset.level).join(',')`)
    const healthBeforeAi = await health(b)
    await b.evaluate(`[...document.querySelectorAll('button')].find(x => x.textContent === 'Generate briefing').click()`)
    await sleep(500)
    check('Assistant: without AI, a deterministic summary is produced and labelled', (await b.evaluate(`document.querySelector('[data-briefing]')?.dataset.briefing`)) === 'fallback' && /Deterministic summary \(no model\)/.test(await b.evaluate(`document.querySelector('[data-briefing]').innerText`)))
    await b.evaluate(`document.querySelector('input[aria-label="Use local AI"]').click()`)
    await sleep(1500)
    const aiStatus = await b.evaluate(`document.querySelector('[data-ai-status]')?.dataset.aiStatus`)
    check('Assistant: local model status shown after opting in', ['ready', 'unavailable'].includes(aiStatus), aiStatus)
    await b.evaluate(`[...document.querySelectorAll('button')].find(x => x.textContent === 'Generate briefing').click()`)
    for (let i = 0; i < 60 && (await b.evaluate(`[...document.querySelectorAll('button')].some(x => x.textContent === 'Generating…')`)); i++) await sleep(500)
    const briefing = await b.evaluate(`document.querySelector('[data-briefing]')?.innerText ?? ''`)
    const src = await b.evaluate(`document.querySelector('[data-briefing]')?.dataset.briefing`)
    if (LIVE) check('Assistant (live Ollama): briefing produced and labelled', (src === 'model' && /Model-assisted \(qwen3:8b\), validated/.test(briefing)) || (src === 'fallback' && /Deterministic summary/.test(briefing)), src)
    else check('Assistant (model double): model-assisted briefing, validated and labelled', src === 'model' && /Model-assisted \(qwen3:8b\), validated/.test(briefing))
    check('Assistant: no raw model output, ratings or directives on screen', !/[{}"]\s*snapshotId|requestType|evacuate|risk score|\d+\s?%/i.test(briefing))
    check('Assistant: assessments and header health unchanged', (await b.evaluate(`[...document.querySelectorAll('section[data-domain] header [data-level]')].map(e => e.dataset.level).join(',')`)) === levelsBeforeAi && (await health(b)) === healthBeforeAi)
    await shot(b, 'impact-assistant')

    // Dashboard data states and header health.
    await visit(b, `${app.base}/`, 6000)
    const s = await states(b)
    const allowed = LIVE ? ['live', 'forecast', 'cached', 'stale', 'unavailable'] : ['live', 'forecast', 'stale', 'cached']
    check('Dashboard: every feed badge shows an allowed, non-demo data state', s.length >= 6 && s.every((x) => allowed.includes(x)), s.join(','))
    check('Dashboard: forecast is labelled Forecast or Stale, never Live', !(await b.evaluate(`[...document.querySelectorAll('section')].filter(x => x.querySelector('h2')?.textContent === 'Forecast').some(x => x.querySelector('[data-state="live"]'))`)))
    const h = await health(b)
    check('Header health is derived (not a fixed string)', ['ok', 'degraded', 'checking', 'down'].includes(h), h)
    const dt = await text(b)
    check('Alerts are scoped to the four counties', /Hillsborough, Pinellas, Pasco and Manatee counties/.test(dt))
    check('Dashboard: operational exposure overview for all three domains', (await b.evaluate(`document.querySelectorAll('[data-overview] [data-level]').length`)) === 3)
    check('Sources and timestamps are shown', /Source: National Weather Service/.test(dt) && /Observed /.test(dt))

    // Map: compatibility renderer.
    await visit(b, `${app.base}/world`, 6000)
    const wt = await text(b)
    if (LIVE) {
      const loaded = await b.evaluate(`[...document.querySelectorAll('img')].filter(i => i.src.includes('basemap.nationalmap.gov') && i.complete && i.naturalWidth > 0).length`)
      check('Live: USGS basemap tiles render without a key', loaded > 0, `tiles=${loaded}`)
      const radar = await b.evaluate(`[...document.querySelectorAll('img')].filter(i => i.src.includes('opengeo.ncep.noaa.gov') && i.complete && i.naturalWidth > 0).length`)
      check('Live: radar overlay tiles load from NOAA', radar > 0, `tiles=${radar}`)
    } else {
      check('Blocked basemap: honest notice, overlays still drawn', /Basemap tiles could not be loaded/.test(wt) && /KTPA VFR/.test(wt))
    }
    check('Map attribution is visible', /USGS The National Map/.test(wt) && /NOAA/.test(wt))
    await shot(b, 'world-compatibility')

    // Map: interactive (MapLibre + OpenFreeMap).
    await setPrefs(b, { regionId: 'tampa-bay', layerVisibility: LAYERS, sidebarCollapsed: false, mapMode: 'interactive' })
    await visit(b, `${app.base}/world`, LIVE ? 12000 : 8000)
    const it = await text(b)
    const canvas = await b.evaluate(`Boolean(document.querySelector('.maplibregl-canvas'))`)
    if (LIVE) {
      check('Live: OpenFreeMap basemap loads without a key', canvas && !/OpenFreeMap basemap could not be loaded/.test(it))
      const attrib = await b.evaluate(`document.querySelector('.maplibregl-ctrl-attrib-inner')?.innerText ?? ''`)
      check('Live: OpenFreeMap and OpenStreetMap attribution is visible without interaction', /OpenFreeMap/.test(attrib) && /OpenStreetMap/.test(attrib), attrib.replace(/\s+/g, ' ').slice(0, 120))
    } else {
      check('Blocked OpenFreeMap: honest notice, markers still drawn', canvas && /OpenFreeMap basemap could not be loaded/.test(it) && /KTPA VFR/.test(it))
    }
    await shot(b, 'world-interactive')
    await setPrefs(b, { regionId: 'tampa-bay', layerVisibility: LAYERS, sidebarCollapsed: false, mapMode: 'compatibility' })

    // Demonstration mode.
    await visit(b, `${app.base}/settings`, 1500)
    await b.evaluate(`[...document.querySelectorAll('input[type=checkbox]')].find(i => i.closest('section')?.textContent.includes('Demonstration'))?.click()`)
    await sleep(500)
    await b.evaluate(`history.pushState({}, '', '/'); dispatchEvent(new PopStateEvent('popstate'))`)
    await sleep(3000)
    const ds = await states(b)
    const banner = await b.evaluate(`document.querySelector('[role=alert]')?.textContent ?? ''`)
    check('Demo mode: global banner and only historical or unavailable states', /Demonstration mode/.test(banner) && ds.length > 0 && ds.every((x) => x === 'historical' || x === 'unavailable'), ds.join(','))
    check('Demo mode: header says demonstration', (await health(b)) === 'demo')
    check('Demo mode: exposure assessments are labelled Demonstration sample', (await b.evaluate(`[...document.querySelectorAll('[data-overview] [data-mode]')].map(e => e.dataset.mode)`)).every((m) => m === 'demonstration'))
    await b.evaluate(`history.pushState({}, '', '/impact'); dispatchEvent(new PopStateEvent('popstate'))`)
    await sleep(1500)
    await b.evaluate(`[...document.querySelectorAll('button')].find(x => x.textContent === 'Generate briefing')?.click()`)
    await sleep(700)
    check('Demo mode: assistant briefing states demonstration data', /Demonstration mode: recorded samples, not current conditions/.test(await b.evaluate(`document.querySelector('[data-briefing]')?.innerText ?? ''`)))
    await b.evaluate(`history.pushState({}, '', '/'); dispatchEvent(new PopStateEvent('popstate'))`)
    await sleep(1500)
    await axe(b, 'desktop / demonstration')
    check('Demo mode: feed health never says Responding for samples', !/\b(Healthy|Responding)\b/.test(await b.evaluate(`[...document.querySelectorAll('section')].find(x => x.querySelector('h2')?.textContent === 'Feed health')?.innerText ?? ''`)))
    await shot(b, 'demo-dashboard')
    await visit(b, `${app.base}/`, 3000)
    check('Demo mode is not persisted across reloads', !(await b.evaluate(`Boolean(document.querySelector('[role=alert]'))`)))

    // Offline after the service worker has cached the shell.
    await b.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await visit(b, `${app.base}/`, 4000)
    const ot = await text(b)
    check('Offline: shell loads and feeds say Offline, never Refreshing', /Offline/.test(ot) && !/\bRefreshing\b/.test(ot) && (await health(b)) === 'offline')
    await shot(b, 'offline')
    // Offline with the interactive map selected: either the cached map library or the compatibility map, never a blank or broken map.
    await setPrefs(b, { regionId: 'tampa-bay', layerVisibility: LAYERS, sidebarCollapsed: false, mapMode: 'interactive' })
    await visit(b, `${app.base}/world`, 5000)
    const offlineMap = await b.evaluate(`document.querySelector('.maplibregl-canvas') ? 'interactive (cached)' : document.querySelector('[aria-roledescription=map]') ? 'compatibility' : 'none'`)
    check('Offline: interactive map selected still shows a working map and the plotted items list', offlineMap !== 'none' && (await b.evaluate(`Boolean(document.querySelector('[data-map-footer]'))`)), offlineMap)
    await setPrefs(b, { regionId: 'tampa-bay', layerVisibility: LAYERS, sidebarCollapsed: false, mapMode: 'compatibility' })
    await b.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })

    // Mobile.
    await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
    let mobileCritical = 0
    for (const r of ['/', '/world', '/data-sources']) {
      await visit(b, `${app.base}${r}`, 3000)
      mobileCritical += (await axe(b, `mobile ${r}`)).filter((v) => v.impact === 'critical').length
      await shot(b, `mobile${r === '/' ? '-dashboard' : r.replaceAll('/', '-')}`)
    }
    check('Mobile: no horizontal overflow', !(await b.evaluate('document.documentElement.scrollWidth > window.innerWidth')))
    check('Mobile: every screen is reachable from the bottom navigation', (await b.evaluate(`document.querySelectorAll('nav.fixed a').length`)) === ROUTES.length)
    check('Mobile axe: no critical violations', mobileCritical === 0)

    // Responsive layout at representative widths. No page-level horizontal scrolling and no clipped content.
    const overflowAt = []
    for (const w of [320, 390, 768, 1024, 1440]) {
      await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 800 ? 844 : 1000, deviceScaleFactor: 1, mobile: w < 800 })
      for (const r of ROUTES) {
        await visit(b, `${app.base}${r}`, r === '/' || r === '/world' ? 2500 : 1200)
        await b.evaluate(HIDDEN_FN)
        if (await b.evaluate(OVERFLOW)) overflowAt.push(`${w}${r}`)
      }
    }
    check('Responsive: no horizontal overflow on any route at 320, 390, 768, 1024 and 1440 px', overflowAt.length === 0, overflowAt.join(' ') || 'none')

    // Map controls, the basemap notice and attribution never overlap; the legend is outside the map.
    const overlapAt = []
    for (const w of [320, 1440]) {
      await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 800 ? 844 : 1000, deviceScaleFactor: 1, mobile: w < 800 })
      for (const r of ['/world', '/']) {
        await visit(b, `${app.base}${r}`, 3000)
        const o = await b.evaluate(`(() => {
          const map = document.querySelector('[aria-roledescription=map], .maplibregl-map')?.closest('.relative')
          if (!map) return 'no map'
          const els = [...map.querySelectorAll('button[aria-label^="Zoom"], .maplibregl-ctrl-group, [role=status], .maplibregl-ctrl-attrib, div.pointer-events-none.absolute.bottom-1')].map(e => e.closest('.flex.flex-col.absolute, .maplibregl-ctrl-group, [role=status], .maplibregl-ctrl-attrib, div.pointer-events-none.absolute.bottom-1') ?? e)
          const uniq = [...new Set(els)].map(e => e.getBoundingClientRect()).filter(r => r.width > 0)
          for (let i = 0; i < uniq.length; i++) for (let j = i + 1; j < uniq.length; j++) { const a = uniq[i], c = uniq[j]; if (a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom) return 'overlap' }
          const legend = document.querySelector('[data-map-footer]')
          return legend && !map.contains(legend) ? 'ok' : 'legend inside map'
        })()`)
        if (o !== 'ok') overlapAt.push(`${w}${r}:${o}`)
      }
    }
    check('Map: controls, notices and attribution do not overlap, legend outside the map (320 and 1440 px)', overlapAt.length === 0, overlapAt.join(' ') || 'none')
    await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
    await visit(b, `${app.base}/world`, 3000)
    const legendCollapsed = await b.evaluate(`[...document.querySelectorAll('[data-map-footer] button')].find(x => x.textContent.includes('Legend'))?.getAttribute('aria-expanded')`)
    check('Mobile map: legend collapsed by default, with an expandable control', legendCollapsed === 'false')
    await shot(b, 'mobile-world')
    await visit(b, `${app.base}/impact`, 3000)
    await b.evaluate(`[...document.querySelectorAll('[role=tab]')].find(t => t.textContent.includes('What if')).click()`)
    await sleep(300)
    await shot(b, 'mobile-scenario-builder')
    await b.evaluate(`[...document.querySelectorAll('button')].find(x => x.textContent === 'Add assumption').click()`)
    await sleep(150)
    await b.evaluate(`[...document.querySelectorAll('button')].find(x => x.textContent === 'Run scenario').click()`)
    await sleep(600)
    await b.evaluate(HIDDEN_FN)
    check('Mobile scenario: comparison shown as stacked cards without overflow', (await b.evaluate(`document.querySelectorAll('[data-change-cards] li').length`)) === 3 && !(await b.evaluate(OVERFLOW)))
    const mobileScenarioAxe = await axe(b, 'mobile /impact what-if result')
    await shot(b, 'mobile-scenario-result')
    await visit(b, `${app.base}/impact`, 3000)
    await b.evaluate(`document.querySelector('input[aria-label="Use local AI"]').click()`)
    await sleep(1200)
    await b.evaluate(`[...document.querySelectorAll('button')].find(x => x.textContent === 'Generate briefing').click()`)
    for (let i = 0; i < 40 && !(await b.evaluate(`Boolean(document.querySelector('[data-briefing]'))`)); i++) await sleep(250)
    await b.evaluate(`document.querySelector('[data-assistant]').scrollIntoView()`)
    await b.evaluate(HIDDEN_FN)
    check('Mobile assistant: briefing readable without overflow', (await b.evaluate(`Boolean(document.querySelector('[data-briefing]'))`)) && !(await b.evaluate(OVERFLOW)))
    const mobileBriefingAxe = await axe(b, 'mobile /impact briefing')
    await shot(b, 'mobile-assistant')

    // Complete keyboard workflows with real key presses.
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
    await visit(b, `${app.base}/`, 3000)
    await press(b, 'Tab')
    const skip = await b.evaluate(`document.activeElement?.textContent`)
    await press(b, 'Enter')
    check('Keyboard: first Tab reaches "Skip to main content", Enter moves focus to the main region', skip === 'Skip to main content' && (await b.evaluate(`document.activeElement?.id`)) === 'main')
    const navSteps = await tabTo(b, `el.matches('aside nav a[href="/impact"]')`)
    // From main, the sidebar is before it in DOM order: start again from the top for navigation.
    await visit(b, `${app.base}/`, 2500)
    const toImpact = await tabTo(b, `el.matches('aside nav a[href="/impact"]')`)
    const ring = await focusVisible(b)
    await press(b, 'Enter')
    await sleep(1500)
    check('Keyboard: dashboard navigation reaches Impact with a visible focus indicator', toImpact > 0 && ring && (await b.evaluate('location.pathname')) === '/impact', `tabs=${toImpact} (from main ${navSteps})`)

    // Assessment evidence: the overview tile jumps to the domain card, Limitations opens with Enter.
    const tileTabs = await tabTo(b, `el.matches('a[href="#assessment-coastal"]')`)
    await press(b, 'Enter')
    await sleep(300)
    const limTabs = await tabTo(b, `el.tagName === 'SUMMARY' && el.closest('#assessment-coastal')`)
    await press(b, 'Enter')
    await sleep(200)
    check('Keyboard: evidence inspection (overview link to the coastal card, Limitations opened with Enter)', tileTabs > 0 && limTabs > 0 && (await b.evaluate(`document.querySelector('#assessment-coastal details').open`)), `tabs=${tileTabs}+${limTabs}`)

    // Assistant: enable with Space, generate with Enter.
    const aiTabs = await tabTo(b, `el.matches('input[aria-label="Use local AI"]')`)
    await press(b, ' ')
    await sleep(1500)
    const genTabs = await tabTo(b, `el.textContent === 'Generate briefing'`)
    await press(b, 'Enter')
    for (let i = 0; i < 40 && !(await b.evaluate(`Boolean(document.querySelector('[data-briefing]'))`)); i++) await sleep(250)
    const aiState = await b.evaluate(`document.querySelector('[data-ai-state]')?.dataset.aiState`)
    check('Keyboard: assistant enabled with Space and briefing generated with Enter', aiTabs > 0 && genTabs > 0 && aiState !== 'off' && (await b.evaluate(`Boolean(document.querySelector('[data-briefing]'))`)) && (await b.evaluate(`document.activeElement?.textContent === 'Generate briefing'`)), `tabs=${aiTabs}+${genTabs} state=${aiState}`)
    const briefingAxe = await axe(b, 'desktop /impact briefing')

    // Scenario: tabs with arrow keys, add, run and clear with the keyboard only.
    await visit(b, `${app.base}/impact`, 2500)
    const tabTabs = await tabTo(b, `el.getAttribute('role') === 'tab' && el.getAttribute('aria-selected') === 'true'`)
    await press(b, 'ArrowRight')
    await sleep(300)
    const whatIfSelected = await b.evaluate(`document.activeElement?.textContent === 'What if scenario' && document.activeElement.getAttribute('aria-selected') === 'true'`)
    const optgroups = await b.evaluate(`document.querySelectorAll('select[aria-label="Alert type"] optgroup').length`)
    const addTabs = await tabTo(b, `el.textContent === 'Add assumption'`)
    await press(b, 'Enter')
    await sleep(200)
    const runTabs = await tabTo(b, `el.textContent === 'Run scenario'`)
    await press(b, 'Enter')
    await sleep(700)
    const rows = await b.evaluate(`document.querySelectorAll('tr[data-change]').length`)
    const announced = await b.evaluate(`[...document.querySelectorAll('[role=status]')].some(e => /Hypothetical scenario run/.test(e.textContent))`)
    check('Keyboard: What if tab selected with ArrowRight, alert types grouped, scenario added and run with Enter and announced', tabTabs > 0 && whatIfSelected && optgroups >= 4 && addTabs > 0 && runTabs > 0 && rows === 3 && announced, `optgroups=${optgroups}`)
    const scenarioAxe = await axe(b, 'desktop /impact what-if result')
    await shot(b, 'impact-whatif-keyboard')
    const clearTabs = await tabTo(b, `el.textContent === 'Clear scenario'`)
    await press(b, 'Enter')
    await sleep(300)
    check('Keyboard: scenario reset with Enter removes results and is announced', clearTabs > 0 && (await b.evaluate(`document.querySelectorAll('tr[data-change]').length`)) === 0 && (await b.evaluate(`[...document.querySelectorAll('[role=status]')].some(e => /Scenario cleared/.test(e.textContent))`)))

    // Map inspection: the plotted items list centres either renderer on an item.
    for (const mode of ['compatibility', 'interactive']) {
      await setPrefs(b, { regionId: 'tampa-bay', layerVisibility: LAYERS, sidebarCollapsed: false, mapMode: mode })
      await visit(b, `${app.base}/world`, mode === 'interactive' ? 6000 : 3000)
      const listTabs = await tabTo(b, `el.matches('[data-map-footer] button[aria-controls]') && /Plotted items/.test(el.textContent)`)
      await press(b, 'Enter')
      await sleep(200)
      const showTabs = await tabTo(b, `el.dataset.mapItem === 'airport-KTPA'`)
      await press(b, 'Enter')
      await sleep(mode === 'interactive' ? 1500 : 500)
      const focused = await b.evaluate(`document.querySelectorAll('[data-focused]').length`)
      const said = await b.evaluate(`[...document.querySelectorAll('[role=status]')].some(e => /Map centred on KTPA/.test(e.textContent))`)
      const panTarget = mode === 'compatibility' ? await b.evaluate(`document.querySelector('[aria-roledescription=map]')?.tabIndex === 0`) : await b.evaluate(`Boolean(document.querySelector('.maplibregl-canvas[tabindex="0"]'))`)
      check(`Keyboard map (${mode}): plotted items list opened, "Show on map" highlights the item and announces it, map is focusable for panning`, listTabs > 0 && showTabs > 0 && focused >= 1 && said && panTarget, `tabs=${listTabs}+${showTabs} focused=${focused}`)
      if (mode === 'interactive') {
        // Compare with the storms in the plotted items list: there may be none in live data.
        const storms = await b.evaluate(`document.querySelectorAll('[data-map-item^="storm-"]').length`)
        const stormKeyboard = await b.evaluate(`(() => { const m = [...document.querySelectorAll('.maplibregl-marker[role=button]')]; return m.length === ${storms} && m.every(e => e.tabIndex === 0 && e.getAttribute('aria-label')) })()`)
        check('Interactive map: every storm marker is a keyboard focusable button with a name', stormKeyboard, `storms=${storms}`)
      }
      await shot(b, `world-items-${mode}`)
    }
    await setPrefs(b, { regionId: 'tampa-bay', layerVisibility: LAYERS, sidebarCollapsed: false, mapMode: 'compatibility' })

    const stateSerious = [...mobileScenarioAxe, ...mobileBriefingAxe, ...briefingAxe, ...scenarioAxe].filter((v) => v.impact === 'serious' || v.impact === 'critical')
    check('axe: no critical or serious violations in scenario and briefing states', stateSerious.length === 0, stateSerious.map((v) => v.id).join(',') || 'none')

    // Network: only self and the allowlisted map hosts; never a personal deployment.
    const hosts = [...new Set(b.events.filter((e) => e.method === 'Network.requestWillBeSent').map((e) => { try { return new URL(e.params.request.url).host } catch { return '' } }))]
    const external = hosts.filter((h) => h && !h.startsWith('127.0.0.1'))
    check('Browser contacts only the allowlisted map and radar hosts', external.every((h) => ALLOWED_EXTERNAL.has(h)), external.join(',') || 'none')
    check('No request to any hosted backend service', !hosts.some((h) => /\.(workers\.dev|vercel\.app|netlify\.app|herokuapp\.com|amazonaws\.com)$/.test(h)))
    check('Browser never contacts the Ollama port', !hosts.some((h) => h.endsWith(':11434')))
  } finally {
    b.close()
    app.stop()
  }

  // Every upstream failing: honest unavailability.
  const failing = await startApp('failing')
  const c = await launchChrome()
  await c.send('Network.setBlockedURLs', { urls: [...ALLOWED_EXTERNAL].map((h) => `*://${h}/*`) })
  try {
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
    await visit(c, `${failing.base}/`, 6000)
    const t = await text(c)
    const s = await states(c)
    check('All sources failing: every badge Unavailable, nothing labelled Live', s.length > 0 && s.every((x) => x === 'unavailable'), s.join(','))
    check('All sources failing: header reports feeds unavailable', (await health(c)) === 'down')
    check('All sources failing: panels explain, nothing substituted', /No substitute data is shown/.test(t) && !/aircraft|Coastal Flood Advisory/i.test(t))
    check('All sources failing: every exposure assessment is Unknown, never Low', (await c.evaluate(`[...document.querySelectorAll('[data-overview] [data-level]')].map(e => e.dataset.level)`)).every((l) => l === 'unknown'))
    await axe(c, 'desktop / all sources failing')
    await shot(c, 'all-sources-failing')
    await visit(c, `${failing.base}/impact`, 3000)
    await c.evaluate(`document.querySelector('input[aria-label="Use local AI"]').click()`)
    await sleep(1500)
    check('Assistant unavailable: honest status, deterministic summary instead', (await c.evaluate(`document.querySelector('[data-ai-status]')?.dataset.aiStatus`)) === 'unavailable')
    await c.evaluate(`[...document.querySelectorAll('button')].find(x => x.textContent === 'Generate briefing').click()`)
    await sleep(800)
    check('Assistant unavailable: briefing labelled as deterministic, levels Unknown', (await c.evaluate(`document.querySelector('[data-briefing]')?.dataset.briefing`)) === 'fallback' && /Unknown/.test(await c.evaluate(`document.querySelector('[data-briefing]')?.innerText ?? ''`)))
  } finally {
    c.close()
    failing.stop()
  }

  // Cancellation: a model double that never answers until the request is aborted.
  const slow = await startApp('slow-ai')
  const k = await launchChrome()
  await k.send('Network.setBlockedURLs', { urls: [...ALLOWED_EXTERNAL].map((h) => `*://${h}/*`) })
  try {
    await k.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
    await visit(k, `${slow.base}/impact`, 4000)
    await tabTo(k, `el.matches('input[aria-label="Use local AI"]')`)
    await press(k, ' ')
    await sleep(1500)
    await tabTo(k, `el.textContent === 'Generate briefing'`)
    await press(k, 'Enter')
    await sleep(800)
    const generating = await k.evaluate(`Boolean(document.querySelector('[data-briefing-state=generating]'))`)
    const onCancel = await k.evaluate(`document.activeElement?.textContent === 'Cancel'`)
    await shot(k, 'assistant-generating')
    await press(k, 'Enter')
    await sleep(800)
    const cancelled = await k.evaluate(`Boolean(document.querySelector('[data-briefing-state=cancelled]')) && !document.querySelector('[data-briefing]')`)
    const back = await k.evaluate(`document.activeElement?.textContent === 'Generate briefing'`)
    check('Keyboard: briefing in progress is shown, focus moves to Cancel, Enter cancels, focus returns to Generate', generating && onCancel && cancelled && back, `generating=${generating} cancelFocus=${onCancel} cancelled=${cancelled} back=${back}`)
    await shot(k, 'assistant-cancelled')

    // Fresh profile that has never loaded the interactive map: offline, it falls back to the compatibility map.
    const mapCached = await k.evaluate(`caches.has('titan-map-library').then(async (h) => h && (await (await caches.open('titan-map-library')).keys()).length > 0)`)
    // DevTools offline emulation does not cover requests made by the service worker itself, so stop the server instead:
    // the app shell then comes only from the precache and the map library cannot be fetched at all.
    await setPrefs(k, { regionId: 'tampa-bay', layerVisibility: LAYERS, sidebarCollapsed: false, mapMode: 'interactive' })
    slow.stop()
    await sleep(500)
    await k.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await visit(k, `${slow.base}/world`, 5000)
    const fallbackMap = await k.evaluate(`Boolean(document.querySelector('[aria-roledescription=map]')) && !document.querySelector('.maplibregl-canvas')`)
    check('Offline before the map library was ever cached: the compatibility map is shown instead', !mapCached && fallbackMap, `library cached before=${mapCached}`)
    await k.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  } finally {
    k.close()
    slow.stop()
  }

  const seriousAll = axeReport.flatMap((a) => a.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${a.label}:${v.id}`))
  check('axe: no critical or serious violations in any tested state', seriousAll.length === 0, seriousAll.join(' ') || 'none')

  const failed = results.filter((r) => !r.ok)
  if (OUT) fs.writeFileSync(path.join(OUT, `${LIVE ? 'live' : 'fixtures'}-report.json`), JSON.stringify({ mode: LIVE ? 'live' : 'fixtures', results, axe: axeReport }, null, 2))
  const serious = axeReport.flatMap((a) => a.violations.filter((v) => v.impact === 'serious').map((v) => `${a.label}:${v.id}(${v.nodes})`))
  const moderate = axeReport.flatMap((a) => a.violations.filter((v) => v.impact === 'moderate' || v.impact === 'minor').map((v) => `${a.label}:${v.id}(${v.nodes})`))
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. axe serious: ${serious.length ? serious.join(' ') : 'none'}. axe moderate or minor (reported): ${moderate.length ? moderate.join(' ') : 'none'}`)
  process.exit(failed.length ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
