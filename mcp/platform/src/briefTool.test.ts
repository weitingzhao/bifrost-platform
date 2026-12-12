import { test } from 'node:test'
import assert from 'node:assert/strict'
import { briefAddress, briefCodeDrift, briefPageUrl, briefText, briefView } from './briefTool.js'

// 2026-12-04, get_brief imports the Console's brief modules when called: a Console change that stops them resolving
// or assembling must turn this red, not every session's MCP start (foundation's condition for the import).

const answers: Record<string, unknown> = {
  '/health': { namespace: 'bifrost-platform-stg' },
  '/api/v1/mcp/tools': { tools: [{ name: 'get_brief', description: 'The brief as text.', implemented: true }, { name: 'get_laws', description: 'Laws.', implemented: true }], implemented_count: 2 },
}
function fakeGet(path: string): Promise<unknown> {
  if (path.startsWith('/api/v1/readings/evaluation')) {
    const q = new URLSearchParams(path.slice(path.indexOf('?') + 1))
    const names = (q.get('name') ?? '').split(',')
    const readings = [
      { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, value: 0.9, unit: 'ratio', status: 'ok', samples: 40, prev: 0.95, prev_status: 'ok', delta: -0.05 },
      { name: 'mcp_tool_calls', labels: { tool: 'get_laws', harness: 'claude', status: 'ok' }, value: 12, status: 'ok', samples: 12 },
    ].filter(r => names.includes(r.name))
    return Promise.resolve({ window: { from: '2026-11-27T06:00:00Z', to: '2026-12-04T06:00:00Z', days: 7 }, readings })
  }
  if (path in answers) return Promise.resolve(answers[path])
  return Promise.reject(new Error(`HTTP 404 ${path}`))
}

test('get_brief writes the address the page reads', () => {
  assert.equal(briefAddress({ b: 'ci-runs,services-tools', days: 1 }), '#brief?b=ci-runs,services-tools&days=1')
  assert.equal(briefAddress({}), '#brief')
  assert.equal(briefAddress({ b: 'line-plan', line: '3-4-verify-release-ci', words: true }), '#brief?b=line-plan&line=3-4-verify-release-ci&words=1')
  // I19: rules=1 asks the text face for each block's rules whole (console 8078942a3); left out, the address is unchanged.
  assert.equal(briefAddress({ preset: 'map', rules: true }), '#brief?preset=map&rules=1')
  // sdk-map-ui/I13 (m_01M9E330): whole=1 asks for every widget's rows under the cards.
  assert.equal(briefAddress({ preset: 'map', whole: true }), '#brief?preset=map&whole=1')
  assert.equal(briefAddress({ preset: 'map' }), '#brief?preset=map')
})

// Task m_01M979QGHS (CI line m_01M97D3T4H, 12-06): asked "CI 你怎么样了", get_brief answers with the CI report's six cards,
// which only a preset opens; b could not name it.
test('get_brief opens a preset', () => {
  assert.equal(briefAddress({ preset: 'ci' }), '#brief?preset=ci')
  assert.equal(briefAddress({ preset: 'plan', line: '10-cockpit' }), '#brief?preset=plan&line=10-cockpit')
})

// 2026-12-04, task m_01M91Y1ZVS56K5VS5BQSP76T27: section selection and a note beside a section
// must pass through get_brief to the same Console recipe.
test('get_brief passes part and an anchored note through to the Console text', async () => {
  const args = { b: 'line-plan,note-abc123def456@in-progress', line: '10-cockpit', part: 'needs-you,in-progress' }
  assert.equal(briefAddress(args), '#brief?b=line-plan,note-abc123def456@in-progress&line=10-cockpit&part=needs-you,in-progress')
  const text = await briefText(args, async p => p.startsWith('/api/v1/agentrt/ledger/lines/') ? {
    id: '10-cockpit', items: [
      { id: '10-cockpit/I1', title: 'In scope row', status: 'pending', work: ['LANE-ONE'] },
      { id: '10-cockpit/I2', title: 'Not selected row', status: 'unknown', work: ['LANE-TWO'] },
    ],
  } : fakeGet(p))
  assert.match(text, /In scope row/)
  assert.doesNotMatch(text, /Not selected row|— Done|— Not started/)
  assert.match(text, /Agent's note abc123def456 · not shown: notes not read: /)
  assert.equal(text.split('\n').at(-1), `page: ${briefAddress(args)}`)
})

// 2026-12-04, UI chief-of-staff line: a Codex session that had not read the Skill wrote http://ops.bifrost.lan/… by
// hand, since no tool answered the whole address; the page line now carries it, the platform's own console on STG.
test('get_brief answers the page as a whole https address', () => {
  const none = {}
  assert.equal(briefPageUrl('#brief?b=ci-runs', { namespace: 'bifrost-platform-prod', console_host: 'ops.bifrost.lan' }, none), 'https://ops.bifrost.lan/lobby/#brief?b=ci-runs')
  assert.equal(briefPageUrl('#brief?b=ci-runs', { namespace: 'bifrost-platform-stg', console_host: 'ops.bifrost.lan' }, none), 'https://stg.ops.bifrost.lan/lobby/#brief?b=ci-runs')
  assert.equal(briefPageUrl('#brief', { namespace: 'bifrost-platform-stg', console_host: 'ops.bifrost.lan' }, { PLATFORM_CONSOLE_URL: 'https://x.lan/' }), 'https://x.lan/lobby/#brief')
  assert.equal(briefPageUrl('#brief', null, none), '#brief')
})

// 2026-12-08, ledger sdk-widget-shell/I2: an agent reads the brief's numbers as fields, not by parsing the text face;
// the same reads give the same numbers in both.
test('get_brief format=json gives the same blocks as fields', async () => {
  const at = Date.parse('2026-12-04T19:00:00Z')
  const data = JSON.parse(await briefText({ b: 'ci-runs,services-tools', format: 'json' }, fakeGet, at)) as {
    head: string; page: string; blocks: { id: string; columns: string[]; rows: string[][]; source: string }[]
  }
  assert.match(data.head, /^Read Dec 4, 13:00 CT/)
  assert.deepEqual(data.blocks.map(b => b.id), ['ci-runs', 'services-tools'])
  const tools = data.blocks.find(b => b.id === 'services-tools')!
  assert.deepEqual(tools.rows.find(r => r[0] === 'get_laws')?.[1], '12')
  assert.ok(data.blocks.find(b => b.id === 'ci-runs')!.rows.flat().includes('90.0%'), 'the same reading as the text face')
  assert.ok(tools.source.length > 0)
  assert.equal(data.page, '#brief?b=ci-runs,services-tools')
})

test('get_brief assembles the Console blocks as text from platform reads', async () => {
  const text = await briefText({ b: 'ci-runs,services-tools' }, fakeGet, Date.parse('2026-12-04T19:00:00Z'))
  const lines = text.split('\n')
  // The head is one line since c3560ac00 (12-05): the blocks' names, then when it was read and the window.
  assert.match(lines[0], /^CI runs and success · MCP tools, most used first · read Dec 4, 13:00 CT · the last 7 whole days/)
  assert.ok(lines.some(l => l.startsWith('## ')), 'has block titles')
  assert.ok(lines.some(l => l.includes('90.0%')), 'carries the reading as the page shows it')
  assert.ok(lines.some(l => l.startsWith('get_laws | 12')), 'a tool row with its calls')
  assert.equal(lines.at(-1), 'page: #brief?b=ci-runs,services-tools')
})

test('a source that fails says why, never 0', async () => {
  const text = await briefText({ b: 'services-tools' }, p => (p === '/api/v1/mcp/tools' ? Promise.reject(new Error('HTTP 503')) : fakeGet(p)))
  assert.match(text, /MCP tools: HTTP 503/)
})

// 2026-12-04, UI chief-of-staff line: an agent's words go onto the brief page as a note by id; the tool stores the text
// as a brief artifact with the note media type and answers the id the address takes, and refuses an empty or long one.
test('put_brief_note stores the text and answers the address token', async () => {
  const { putBriefNote, NOTE_MEDIA } = await import('./briefTool.js')
  const put: { kind: string; content: string; media_type: string }[] = []
  const out = (await putBriefNote('  The cache node was down on Tuesday.  ', async i => { put.push(i); return { ok: true } })) as { note: string; b_token: string }
  assert.deepEqual(put, [{ kind: 'brief', content: JSON.stringify({ kind: 'brief-note', text: 'The cache node was down on Tuesday.' }), media_type: NOTE_MEDIA }])
  assert.match(out.note, /^[0-9a-f]{12}$/)
  assert.equal(out.b_token, `note-${out.note}`)
  assert.deepEqual(await putBriefNote('   ', async () => ({})), { error: 'empty note: put no note when there is nothing to say' })
  assert.match(String(((await putBriefNote('x'.repeat(4001), async () => ({}))) as { error: string }).error), /at most 4000/)
  // 2026-12-04, CI line: a note about one day sat on a seven-day page; the window it was written for is stored with it.
  const withDays: { content: string }[] = []
  await putBriefNote('Worse than Dec 2.', async i => { withDays.push(i); return {} }, 1)
  assert.equal(withDays[0].content, JSON.stringify({ kind: 'brief-note', text: 'Worse than Dec 2.', days: 1 }))
})

// 2026-12-04 PROD: a line's page explanation lived only in chat (owner_said 64343f32-982a-41c1-bd7c-3b50d2f7da09).
test('put_brief_note stores a line that the Console can read, and refuses invalid ids before storing', async () => {
  const { putBriefNote, BRIEF_MODULES } = await import('./briefTool.js')
  const { noteText } = await import(new URL('briefNotes.ts', BRIEF_MODULES).href)
  const stored: { content: string }[] = []
  const put = async (i: { content: string }) => { stored.push(i); return {} }
  await putBriefNote('  Waiting for the deploy.  ', put, undefined, '10-cockpit')
  assert.deepEqual(JSON.parse(stored[0].content), { kind: 'brief-note', text: 'Waiting for the deploy.', line: '10-cockpit' })
  assert.deepEqual(noteText(stored[0].content), { text: 'Waiting for the deploy.', line: '10-cockpit' })
  await putBriefNote('One day.', put, 1, '10-cockpit')
  assert.deepEqual(JSON.parse(stored[1].content), { kind: 'brief-note', text: 'One day.', days: 1, line: '10-cockpit' })
  for (const line of ['', 'a', 'UPPER', ' line', 'line ', 'line_id', 'line/id', 'line\n', '-line', 'x'.repeat(65), null, 10]) {
    const result = await putBriefNote('A note.', put, undefined, line as string) as { error: string }
    assert.match(result.error, /invalid line/)
  }
  assert.equal(stored.length, 2)
  for (const line of ['ab', 'x'.repeat(64)]) await putBriefNote('A note.', put, undefined, line)
  assert.equal(stored.length, 4)
})

// 2026-12-05, UI chief of staff: how often agents read each block (8-3-metrics/I18). A get_brief call names its read
// once, on its /health read, with the blocks it asked for; the rest of its reads carry no view header.
test('get_brief names its read once, with its blocks', async () => {
  const viewed: [string, string][] = []
  const plain: string[] = []
  await briefText({ b: 'ci-runs,services-tools' }, async p => { plain.push(p); return fakeGet(p) }, Date.parse('2026-12-04T19:00:00Z'), async (p, v) => { viewed.push([p, v]); return fakeGet(p) })
  assert.deepEqual(viewed, [['/health', 'page=brief; format=text; blocks=ci-runs,services-tools']])
  assert.ok(plain.length > 0, 'the other reads go without the header')
  assert.equal(briefView(['line-plan', 'line-plan', 'Bad']), 'page=brief; format=text; blocks=line-plan')
})

// 2026-12-05, a forwarded letter: the shared checkout was behind PROD's fe5fe596, get_brief read Handed out by the old
// rule and a seat took the page for not yet fixed. The text now says when the brief modules it ran are not PROD's.
// Controls: the same commit, or commits whose brief folder does not differ, say nothing.
test('get_brief says when the checkout brief modules are not what the platform runs', async () => {
  const prod = 'a'.repeat(40)
  const here = 'b'.repeat(40)
  const get = async (p: string) => {
    if (p === '/commit.json') return { commit: prod }
    throw new Error(`HTTP 404 ${p}`)
  }
  const git = (diff: string, has = true) => (args: string[]) => {
    if (args[0] === 'rev-parse') return here
    if (args[0] === 'cat-file') { if (!has) throw new Error('missing'); return '' }
    if (args[0] === 'diff') return diff
    throw new Error(args.join(' '))
  }
  const prodHealth = { namespace: 'bifrost-platform-prod' }
  assert.match(await briefCodeDrift(prodHealth, get, git('lobby/src/pages/brief/briefText.ts')) ?? '', /PROD's Lobby runs aaaaaaaaa, whose lobby\/src\/pages\/brief or lobby\/package.json differs/)
  assert.match(await briefCodeDrift(prodHealth, get, git('', false)) ?? '', /does not have/)
  assert.equal(await briefCodeDrift(prodHealth, get, git('')), undefined)
  assert.equal(await briefCodeDrift({ namespace: 'bifrost-platform-stg' }, async () => ({ commit: here }), git('x')), undefined)
  assert.equal(await briefCodeDrift({ namespace: 'other' }, get, git('x')), undefined)
  assert.equal(await briefCodeDrift(prodHealth, async () => { throw new Error('503') }, git('x')), undefined)
})

test('get_brief opens a summary page at a class, a domain and the widgets picked, as the Console says it', async () => {
  assert.equal(briefAddress({ lead: 'health' }), '#brief?lead=health')
  assert.equal(briefAddress({ at: 'compute', lead: 'debt', w: 'a,b' }).replace('%2C', ','), '#brief?at=compute&lead=debt&w=a,b')
  const dead = async () => { throw new Error('503') }
  const text = await briefText({ lead: 'now' }, dead)
  // The page's head comes first, as the page says it (pageText.ts); where it was read is said below it.
  assert.match(text.split('\n')[0]!, /^All · Now — /)
  assert.match(text, /^All domains, Now \(#brief\?lead=now\), \d+ not read: /m)
  const all = await briefText({}, dead)
  assert.match(all.split('\n')[0]!, /^All — /)
  assert.match(all, /^All domains, all classes \(#brief\)/m)
  assert.match(JSON.parse(await briefText({ lead: 'now', format: 'json' }, dead)).text, /^All · Now — /)
})

test('get_brief reads a page on its goal side, as the bar does (sdk-audit 12-11)', async () => {
  assert.equal(briefAddress({ at: 'ci', side: 'goal' }), '#brief?at=ci&side=goal')
  assert.equal(briefAddress({ side: 'widgets' }), '#brief')
  const dead = async () => { throw new Error('503') }
  const goal = await briefText({ at: 'ci', side: 'goal' }, dead), widgets = await briefText({ at: 'ci' }, dead)
  assert.match(goal, /^CI\/CD — Goal /m)
  assert.notEqual(goal, widgets)
})

// Task m_01M9GETJ3Y (12-10): agents read by the page's door. One address is written in one place (the engine's), so a
// read is asked of the engine by name; an engine that does not answer leaves the read unread, never 0 and never read
// another way.
test('get_brief reads through the engine, and an engine that is down reads as not read', async () => {
  const health = { namespace: 'bifrost-platform-prod', console_host: 'ops.example' }
  const plain: string[] = [], asked: string[] = []
  const get = async (p: string) => { plain.push(p); return p === '/health' ? health : Promise.reject(new Error(`HTTP 404 ${p}`)) }
  const run = (engine: (base: string, path: string) => Promise<unknown>) => briefText({ b: 'line-alive' }, get, undefined, undefined, () => { throw new Error('no git') }, engine)
  const down = await run(async (base, p) => { asked.push(base + p); throw new Error('engine: HTTP 502') })
  assert.deepEqual(asked, ['https://ops.example/engine/v1/catalog?read=workforce', 'https://ops.example/lobby/commit.json'])
  assert.match(down, /not read[^\n]*engine: HTTP 502/)
  assert.ok(!plain.some(p => p.includes('/catalog/workforce')), 'the platform is not asked in its place')
  const empty = await run(async () => ({ data: null, evidence: [{ outcome: 'failed', detail: 'HTTP 503' }] }))
  assert.match(empty, /not read[^\n]*HTTP 503/)
})

// sdk-audit m_01M9HZBTB7 (2026-12-11) B: get_brief w=compute-pressure rules=true whole=true left w out and answered 18
// blocks of Station and CI. A widget is answered as its page, or refused in one line; whole and rules are said left out.
test('get_brief with w and whole answers that widget, never another page', async () => {
  const text = await briefText({ w: 'compute-pressure', whole: true, rules: true }, fakeGet, Date.parse('2026-12-04T06:00:00Z'), undefined, () => '')
  assert.doesNotMatch(text, /part\(s\) of the address left out/)
  assert.match(text, /^whole and rules: a preset's, and not asked with w; left out here\.\n\n/)
  assert.doesNotMatch(text, /names no page/)
  assert.match(text, /compute-pressure/)
})

// A first reader (sdk-audit, 2026-12-11): w with days was told there is no such page, and preset=ci with days=1 answered
// seven days under an address that said one. A page's numbers are of their own days; that days was left out is said.
test('get_brief of a page says that days is left out, and its address does not say it', async () => {
  for (const args of [{ w: 'compute-pressure', days: 1 }, { preset: 'ci', days: 1 }]) {
    const text = await briefText(args, fakeGet, Date.parse('2026-12-04T06:00:00Z'), undefined, () => '')
    assert.match(text, /^days: each number of a page is of its own days; left out here\./)
    assert.doesNotMatch(text, /names no page/)
    assert.doesNotMatch(text, /page: \S*days=/)
  }
  const block = await briefText({ b: 'ci-runs', days: 1 }, fakeGet, Date.parse('2026-12-04T06:00:00Z'), undefined, () => '')
  assert.doesNotMatch(block, /^days:/)
})
