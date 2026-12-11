/*
 * The summary pages drawn in a real browser, at every width a window is given: nothing in the bar, a tab or a card's
 * head lies on another thing, no name is cut, nothing runs out of the window, and Trust moves nothing. And every widget,
 * at five widths of its own on one window, at a glance, as a card and whole: nothing leaves its box, lies on another
 * thing, is smaller than 13 px or scrolls sideways but a table. And every widget in two themes far apart: no colour stays.
 *   npx tsx scripts/page-layout.mts http://127.0.0.1:5190/lobby   a Lobby that is running (npm run dev)
 *   npx tsx scripts/page-layout.mts ../../bifrost-engine       the built one with its saved readings, through this engine
 * Given an engine, the Lobby's copy of its reads must be the engine's own too.
 * It exits 0 when nothing is wrong, 1 when something is, and 2 when it could not look (no browser, no page, too long).
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { savedLobby } from './saved-lobby.mts'

let chrome: ChildProcess | undefined, saved: Awaited<ReturnType<typeof savedLobby>> | null = null
const failed = (why: unknown): never => { console.error('not looked at:', why); chrome?.kill('SIGKILL'); saved?.end(); process.exit(2) }
process.on('uncaughtException', failed); process.on('unhandledRejection', failed)
setTimeout(() => failed('it took more than twenty minutes'), 1_200_000).unref()

const to = process.argv[2] ?? 'http://127.0.0.1:5190/lobby'
if (!to.startsWith('http')) saved = await savedLobby(to, 9100 + Math.floor(Math.random() * 90) * 3)
const base = saved?.base ?? to, CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const WIDTHS = [390, 601, 640, 700, 768, 820, 900, 933, 1000, 1050, 1100, 1150, 1200, 1280, 1440]
const WAYS = ['summary', 'balanced', 'widgets']
const PAGES = ['brief?lead=now', 'brief?lead=health', 'brief?lead=build', 'brief?lead=debt', 'brief?lead=history', 'brief?lead=all', 'brief?preset=ci&lead=now', 'brief?preset=compute&lead=health', 'brief?preset=sdk&lead=all', 'brief?lead=health&w=market-data-freshness']

/** In the page: what is wrong with how it is drawn. */
function wrong(): string[] {
  type Box = { l: number; t: number; r: number; b: number }
  const meet = (a: Box, b: Box): Box => ({ l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) })
  const boxOf = (x: { getBoundingClientRect(): DOMRect }): Box => { const q = x.getBoundingClientRect(); return { l: q.left, t: q.top, r: q.right, b: q.bottom } }
  const words = (e: Element) => [...e.childNodes].filter(n => n.nodeType === 3 && n.textContent!.trim())
  // What of it is seen: its words, or itself when it is a mark, within whatever clips it.
  const seen = (e: Element): Box => {
    let box = boxOf(e)
    if (!e.matches('svg, input, .lf-dot, .kind-dot, .tr')) {
      const range = document.createRange(), all = words(e).map(n => { range.selectNodeContents(n); return boxOf(range) })
      // A font's own box can be taller than the line it is set in (another font in CI than on the Mac): its line counts.
      const line = range.getClientRects()[0], over = Math.max(0, ((line?.height ?? 0) - parseFloat(getComputedStyle(e).lineHeight)) / 2 || 0)
      box = { l: Math.min(...all.map(x => x.l)), t: Math.min(...all.map(x => x.t)) + over, r: Math.max(...all.map(x => x.r)), b: Math.max(...all.map(x => x.b)) - over }
    }
    for (let p: Element | null = e; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (s.overflowX !== 'visible') box = meet(box, boxOf(p)); if (s.position === 'fixed') break }
    return box
  }
  const shown = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest('.sr-only, details:not([open]) > :not(summary)')
  const drawn = (e: Element) => e.matches('svg, input, .lf-dot, .kind-dot, .tr') || (!e.closest('svg, .tr') && words(e).length > 0)
  const name = (e: Element) => `${e.tagName.toLowerCase()}${e.classList.length ? `.${[...e.classList].join('.')}` : ''} "${(e.textContent ?? '').trim().slice(0, 20)}"`
  const out: string[] = []
  const apart = (where: string, all: Element[]) => {
    const xs = all.filter(e => drawn(e) && shown(e)).map(e => ({ e, box: seen(e) })).filter(x => x.box.r - x.box.l > 1 && x.box.b - x.box.t > 1)
    xs.forEach((x, i) => { for (const y of xs.slice(i + 1)) { if (x.e.contains(y.e) || y.e.contains(x.e)) continue; const m = meet(x.box, y.box); if (m.r - m.l > 1 && m.b - m.t > 3) out.push(`${where}: ${name(x.e)} lies on ${name(y.e)}`) } })
  }
  const inside = (e: Element) => [...e.querySelectorAll('*')]
  for (const e of document.querySelectorAll('.tb')) apart('top bar', inside(e))
  for (const e of document.querySelectorAll('.lf-tab')) apart('tab', inside(e))
  for (const [where, at] of [['first row', '.lf-top'], ['filters', '.lf-filters'], ['line', '.lf-line'], ['summary', ':is(.lf-panel, .lf-verdict)']] as const) for (const e of document.querySelectorAll(at)) apart(where, inside(e).filter(x => !x.closest('.lf-tex')))
  for (const e of document.querySelectorAll('.tb-where:not(:has(h1:not(.sr-only))), .lf-classes, .lf-it:is([data-part=dom], [data-part=cls]) > button > span')) if (e.scrollWidth > e.clientWidth + 1) out.push(`${name(e)} is cut`)
  for (const e of document.querySelectorAll<HTMLElement>('.wd')) {
    apart(`card ${e.dataset.widget}`, [...inside(e.querySelector('header')!), ...(e.closest('.lf-cell') ?? e).querySelectorAll('.tr')])
    const h = e.querySelector('h3')!
    if (h.scrollWidth > h.clientWidth + 1) out.push(`card ${e.dataset.widget}: its name is cut`)
  }
  for (const e of document.querySelectorAll('.tb-in > *, .tb-right > *')) if (e.getBoundingClientRect().right > innerWidth + 0.5) out.push(`top bar: ${name(e)} runs out of the window`)
  if (document.documentElement.scrollWidth > innerWidth) out.push('the page is wider than the window')
  return out
}
/** The widths a widget is drawn at, whatever the window's. */
const ROOMS = [260, 340, 460, 700, 1400]
/** In the page: what of a widget leaves its box, lies on another thing, is too small to read or scrolls. */
function unfit(): string[] {
  const out: string[] = [], seen = new Set<string>()
  const say = (id: string, what: string, e: Element) => { const x = `${id}: ${e.tagName.toLowerCase()}${e.getAttribute('class') ? `.${e.getAttribute('class')!.split(' ')[0]}` : ''} "${(e.textContent ?? '').trim().slice(0, 24)}" ${what}`; if (!seen.has(x)) { seen.add(x); out.push(x) } }
  for (const wd of document.querySelectorAll<HTMLElement>('.wd')) {
    const id = wd.dataset.widget!, box = wd.getBoundingClientRect()
    const words: { e: Element; r: DOMRect }[] = []
    for (const e of wd.querySelectorAll<HTMLElement | SVGElement>('*')) {
      if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest('defs, .sr-only, .brief-name-said, details:not([open]) > :not(summary)')) continue
      const r = e.getBoundingClientRect(), s = getComputedStyle(e)
      if (r.width < 1 || r.height < 1) continue
      let held: Element | null = null
      for (let p = e.parentElement; p && p !== wd; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') { held = p; break }
      if (!held && (r.right > box.right + 0.5 || r.left < box.left - 0.5)) say(id, `leaves its box by ${Math.round(Math.max(r.right - box.right, box.left - r.left))} px`, e)
      if (/auto|scroll/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1 && !e.querySelector('table')) say(id, `scrolls sideways by ${e.scrollWidth - e.clientWidth} px`, e)
      const own = [...e.childNodes].filter(n => n.nodeType === 3 && n.textContent!.trim())
      if (!own.length || e.tagName === 'title') continue
      const svg = e.closest('svg'), scale = svg && svg.viewBox.baseVal.width ? svg.getBoundingClientRect().width / svg.viewBox.baseVal.width : 1
      if (parseFloat(s.fontSize) * scale < 12.9) say(id, `is ${Math.round(parseFloat(s.fontSize) * scale * 10) / 10} px`, e)
      if (svg && held === svg) { const b = svg.getBoundingClientRect(); if (r.right > b.right + 1 || r.left < b.left - 1) say(id, 'is cut', e) }
      if (held && !svg) continue  // What holds it cuts it.
      const range = document.createRange(); range.selectNodeContents(e)
      // Text its own box cuts off ends at the box.
      words.push({ e, r: svg || s.overflowX !== 'visible' ? r : range.getBoundingClientRect() })
    }
    words.forEach((a, i) => { for (const b of words.slice(i + 1)) { if (a.e.contains(b.e) || b.e.contains(a.e)) continue; const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top); if (w > 1 && h > 4) say(id, `lies on "${(b.e.textContent ?? '').trim().slice(0, 24)}"`, a.e) } })
  }
  return out
}
/** In the page: where everything that is not Trust's stands. The bar's own wrapper is as wide as what is in it. */
const boxes = () => [...document.querySelectorAll('main *, .tb *')].filter(e => !e.closest('.tr, .tr-pop') && !e.matches('.tb-right')).map(e => { const r = e.getBoundingClientRect(); return `${e.tagName}.${e.getAttribute('class') ?? ''} ${[r.left, r.top + scrollY, r.width, r.height].map(n => Math.round(n * 2) / 2).join(' ')}` })

const port = 9400 + Math.floor(Math.random() * 400), home = mkdtempSync(join(tmpdir(), 'page-layout-'))
chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${home}`, '--no-first-run', ...(process.env.CHROME_FLAGS?.split(' ') ?? []), 'about:blank'], { stdio: 'ignore' })
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
let target: { webSocketDebuggerUrl: string } | undefined
for (let i = 0; i < 60 && !target; i++) { await sleep(250); target = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()).then((xs: { type: string; webSocketDebuggerUrl: string }[]) => xs.find(x => x.type === 'page')).catch(() => undefined) }
if (!target) throw new Error('Chrome did not start')
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r })
let id = 0; const waiting = new Map<number, (v: { result?: { value?: unknown } }) => void>()
ws.onmessage = e => { const m = JSON.parse(String(e.data)); waiting.get(m.id)?.(m.result ?? {}) }
const send = (method: string, params = {}) => new Promise<{ result?: { value?: unknown } }>((r, no) => { const late = setTimeout(() => no(new Error(`${method}: no answer in 30 s`)), 30_000); waiting.set(++id, v => { clearTimeout(late); r(v) }); ws.send(JSON.stringify({ id, method, params })) })
// esbuild names the functions inside one with a helper the page does not have.
const ask = async <T,>(f: () => T): Promise<T> => JSON.parse(String((await send('Runtime.evaluate', { expression: `JSON.stringify((()=>{const __name=f=>f;return (${f})()})())`, returnByValue: true })).result?.value)) as T
const open = async (hash: string, ms: number) => { await send('Runtime.evaluate', { expression: `location.hash=${JSON.stringify(hash)}` }); await sleep(ms) }
const size = (width: number) => send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 })

const found: string[] = []
// The names the engine reads by, which the Lobby keeps a copy of. Said at once: the pages may take longer than there is.
if (!to.startsWith('http')) {
  const reads = (file: string | URL) => (JSON.parse(readFileSync(file, 'utf8')) as { reads: Record<string, string> }).reads
  const theirs = reads(join(to, 'src/connections/bifrost/read-paths.json')), ours = reads(new URL('../src/pages/brief/engineReads.json', import.meta.url))
  const off = [...new Set([...Object.keys(theirs), ...Object.keys(ours)])].filter(k => theirs[k] !== ours[k])
  if (off.length) { found.push(`engineReads.json is not the engine's own src/connections/bifrost/read-paths.json: copy it (${off.join(', ')})`); console.log(found.at(-1)) }
}
await send('Page.enable')  // Without it the script below is taken and never run.
if (saved) await send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const D = Date, off = D.now() - ${saved.takenAt}; window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(D.now() - off) } static now() { return D.now() - off } } }` })
await send('Page.navigate', { url: `${base}/#brief` }); await size(1440); await sleep(6000)
for (const p of PAGES) await open(p, 1500)
if (saved && Math.abs(await ask(() => Date.now()) - saved.takenAt) > 300_000) failed('the page does not read the time the readings were saved')
if (!await ask(() => document.querySelectorAll('.wd').length)) failed(`no widget is drawn at ${base}`)
for (const way of WAYS) {
  await open(PAGES[0]!, 600); await send('Runtime.evaluate', { expression: `document.querySelector('.lf-way [data-way=${way}]').click()` })
  if (await ask(() => document.querySelector('.lf')?.getAttribute('data-way')) !== way) failed(`${way} cannot be chosen at ${base}`)
  for (const w of WIDTHS) { await size(w); for (const p of PAGES) { await open(p, saved ? 400 : 1200); for (const x of await ask(wrong)) found.push(`${way} ${w} #${p}  ${x}`) } }
  for (const w of [390, 1440]) {
    await size(w)
    for (const p of PAGES) {
      await open(p, saved ? 900 : 2000); const a = await ask(boxes)
      await send('Runtime.evaluate', { expression: `document.head.insertAdjacentHTML('beforeend','<style id=no-trust>.tr{display:none!important}</style>')` }); await sleep(300)
      const b = await ask(boxes); await send('Runtime.evaluate', { expression: `document.getElementById('no-trust').remove()` })
      const i = a.findIndex((x, n) => x !== b[n]); if (i >= 0) found.push(`${way} ${w} #${p}  Trust moves ${a[i]} (to ${b[i]})`)
    }
  }
}
await size(1440)
const run = (expression: string) => send('Runtime.evaluate', { expression })
for (const says of ['glance', 'card', 'whole']) {
  for (const kind of ['now', 'health', 'build', 'debt', 'history']) {
    await open(`brief?lead=${kind}`, 900); await run(`document.querySelector('.lf-way [data-way=${says === 'glance' ? 'summary' : 'widgets'}]').click()`); await sleep(400)
    await run(`document.querySelector('.lf-rest')?.click()`); await sleep(300)
    if (says === 'whole') {
      await run(`for (const b of document.querySelectorAll('.wd-open[aria-expanded=false]')) b.click()`)
      for (let i = 0; i < 40; i++) { await sleep(500); if (!await ask(() => [...document.querySelectorAll('.wd-detail')].some(e => /Reading every row|Reading /.test(e.textContent ?? '')))) break }
      await run(`for (const w of document.querySelectorAll('.wd')) w.dataset.says = 'whole'`)
    }
    for (const w of ROOMS) {
      await run(`document.getElementById('room')?.remove(); document.head.insertAdjacentHTML('beforeend', '<style id=room>.lf-widgets { display: block !important } .lf .lf-cell { width: ${w}px !important; max-width: none !important; margin: 0 0 16px !important }</style>')`); await sleep(350)
      for (const x of await ask(unfit)) found.push(`${says} at ${w}  ${x}`)
    }
    await run(`document.getElementById('room')?.remove()`)
  }
}
/** Two themes of one mode, so that a colour of the Console's own that nothing maps stays: in each, every role is a colour
 *  no other has. */
const theme = (n: number) => `:root{${['ground', 'panel', 'text', 'accent', 'good', 'warn', 'bad', 'sub', 'dim', 'line', 'fill', 'mark', 'raised', 'doing', 'waiting', 'one', 'two', 'three', 'shadow', 'glow'].map((r, i) => `--th-${r}:hsl(${(i * 17 + n * 160) % 360} 80% ${n ? 70 : 30}%)`).join(';')};--th-corner:1;--th-font:inherit}`
/** In the page: each thing drawn, and the colours it is drawn in. */
function drawnIn(): [string, Record<string, string>][] {
  return [...document.querySelectorAll<HTMLElement | SVGElement>('.lf, .lf *, .tb, .tb *')].map(e => {
    const s = getComputedStyle(e), svg = e instanceof SVGElement, c: Record<string, string> = {}
    const put = (k: string, v: string, on = true) => { if (on && v && v !== 'none' && !v.startsWith('url(') && !/^rgba?\(.*, 0\)$|\/ 0\)$|^transparent$/.test(v)) c[k] = v }
    const words = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim()), box = e.getBoundingClientRect()
    if (box.width < 1 || box.height < 1 || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest('defs, mask, clipPath, .sr-only')) return ['', c]
    put('color', s.color, words && !(svg && e.closest('svg')))
    put('background', s.backgroundColor); if (/gradient/.test(s.backgroundImage)) put('gradient', s.backgroundImage)
    for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) put(`border${side}`, s[`border${side}Color`], parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none')
    if (svg && e.matches('path, rect, circle, ellipse, line, polyline, polygon, text, tspan')) { put('fill', s.fill, parseFloat(s.fillOpacity) > 0 && (e.tagName !== 'line')); put('stroke', s.stroke, parseFloat(s.strokeWidth) > 0) }
    put('shadow', s.boxShadow)
    const wd = e.closest('[data-widget]')?.getAttribute('data-widget')
    return [`${wd ? `${wd}: ` : ''}${e.tagName.toLowerCase()}${e.getAttribute('class') ? `.${e.getAttribute('class')!.split(' ').join('.')}` : ''} "${(e.textContent ?? '').trim().slice(0, 16)}"`, c]
  })
}
const root = `document.documentElement`
await run(`${root}.dataset.theme = 'test'; document.head.insertAdjacentHTML('beforeend', '<style id=still>*,*::before,*::after{transition:none!important;animation:none!important}</style><style id=hue></style>')`)
for (const way of WAYS) {
  for (const kind of ['now', 'health', 'build', 'debt', 'history', 'all']) {
    await open(`brief?lead=${kind}`, 900); await run(`document.querySelector('.lf-way [data-way=${way}]').click()`); await sleep(300)
    await run(`document.querySelector('.lf-rest')?.click(); ${way === 'widgets' && kind !== 'all' ? `for (const b of document.querySelectorAll('.wd-open[aria-expanded=false]')) b.click()` : ''}`); await sleep(1500)
    // The page puts its own theme on as it opens (sdk/themes.ts).
    const look = async (n: number) => { await run(`${root}.dataset.theme = 'test'; document.getElementById('hue').textContent = ${JSON.stringify(theme(n))}`); await sleep(150); return ask(drawnIn) }
    const a = await look(0), b = await look(1)
    a.forEach(([who, c], i) => { const [same, d] = b[i] ?? ['', {}]; if (who && who === same) for (const k of Object.keys(c)) if (c[k] === d[k]) found.push(`colour  ${way} ${kind}  ${who} ${k} ${c[k]} stays in two themes`) })
  }
}
await run(`delete ${root}.dataset.theme; document.getElementById('hue').remove(); document.getElementById('still').remove()`)
ws.close(); chrome.kill('SIGTERM'); saved?.end(); await sleep(500); rmSync(home, { recursive: true, force: true, maxRetries: 3 })
console.log(found.length ? found.join('\n') : `${PAGES.length} pages, ${WAYS.length} ways, ${WIDTHS.length} widths, and every widget at ${ROOMS.length}: nothing lies on another, is cut or moves, and no colour stays in two themes`)
process.exit(found.length ? 1 : 0)
