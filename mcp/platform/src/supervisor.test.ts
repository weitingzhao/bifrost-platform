import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LIST_CHANGED, MCP_CODE, Notices, Relay, buildServer, serverArgs, serverBundle, startCommit, wantedCommit, type Git, renews } from './supervisor.js'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

// Origin: 2026-12-02, sessions kept the MCP tools of their first hour: a
// server that left to reload came back without the client reading its tools
// again, and a session opened before the reload code never left. The
// supervisor moves to origin/main only when main changed the MCP code.
test('the supervisor moves to main only when main changed the MCP code', () => {
  const git = (changed: string): Git => (args) => {
    if (args[0] === 'rev-parse') return B
    if (args[0] === 'log') return changed
    return ''
  }
  assert.equal(wantedCommit(git(B), A), B)
  assert.equal(wantedCommit(git(''), A), A)
  assert.equal(wantedCommit(git(''), undefined), B)
  assert.equal(wantedCommit(git(''), B), B)
})

// Origin: 2026-12-09 (m_01M9F7CXKW), a fix of what get_brief draws landed under
// console/ and no session ran it: the supervisor looked at mcp/platform alone.
test('a change of the Console code get_brief loads moves the supervisor too', () => {
  let asked: string[] = []
  const git: Git = (args) => (args[0] === 'rev-parse' ? B : ((asked = args), ''))
  wantedCommit(git, A)
  assert.deepEqual(asked.slice(asked.indexOf('--') + 1), MCP_CODE)
  const tool = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'briefTool.ts'), 'utf8')
  assert.match(tool, /console\/src\/pages\/brief/, 'where get_brief loads its modules from')
})

// The relay replays the client's initialize to a new server, swallows that
// server's answer to it, and is idle only with no call open.
test('the relay replays initialize and knows when no call is open', () => {
  const r = new Relay()
  r.fromClient(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } }))
  assert.equal(r.fromChild(JSON.stringify({ jsonrpc: '2.0', id: 0, result: {} })), true)
  r.fromClient(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))
  r.fromClient(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'whoami' } }))
  assert.equal(r.idle(Date.now() + 60_000), false)
  const replay = r.replay()
  assert.equal(replay.length, 2)
  const init = JSON.parse(replay[0]) as { id: string; method: string; params: unknown }
  assert.equal(init.method, 'initialize')
  assert.deepEqual(init.params, { protocolVersion: '2025-06-18' })
  assert.equal(r.fromChild(JSON.stringify({ jsonrpc: '2.0', id: init.id, result: {} })), false, 'the replayed answer is not the client\'s')
  assert.equal(r.fromChild(JSON.stringify({ jsonrpc: '2.0', id: 7, result: {} })), true)
  assert.equal(r.idle(Date.now() + 60_000), true)
  assert.deepEqual(LIST_CHANGED.map(l => (JSON.parse(l) as { method: string }).method), ['notifications/tools/list_changed', 'notifications/prompts/list_changed'])
})

// Origin: 事故 2026-12-05, a dozen sessions opened while main had new MCP
// code; every server waited on one worktree add before answering initialize,
// and the client gave up after 30 s. A server starts from a ready copy and
// moves later; only with no ready copy does it prepare first.
test('a server starts from the newest ready copy on want\'s line', () => {
  const root = mkdtempSync(join(tmpdir(), 'mcp-start-'))
  const C = 'c'.repeat(40)
  const D = 'd'.repeat(40)
  const ready = (sha: string, at: number, modules = true) => {
    const dir = join(root, sha.slice(0, 12), 'mcp', 'platform')
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'src', 'index.ts'), '')
    if (modules) mkdirSync(join(dir, 'node_modules'))
    utimesSync(join(root, sha.slice(0, 12)), at, at)
  }
  const full: Record<string, string> = { [A.slice(0, 12)]: A, [B.slice(0, 12)]: B, [C.slice(0, 12)]: C, [D.slice(0, 12)]: D }
  const git: Git = (args) => {
    if (args[0] === 'rev-parse') return full[args[3].slice(0, 12)] ?? ''
    if (args[0] === 'merge-base' && args[2] === D) throw new Error('not an ancestor')
    return ''
  }
  const want = 'e'.repeat(40)
  assert.equal(startCommit(git, want, root), want, 'no ready copy: prepare want')
  ready(A, 1000)
  ready(B, 2000)
  ready(C, 3000, false)
  ready(D, 4000)
  assert.equal(startCommit(git, want, root), B, 'newest complete copy on want\'s line; C half-made, D off the line')
  ready(want, 500)
  assert.equal(startCommit(git, want, root), want, 'want ready: want')
})

// Origin: 事故 2026-12-05, twenty sessions reconnecting at once on a loaded machine: every child compiled the
// server under tsx at start and initialize went past the client's 30 s. A runtime copy carries the server
// prebuilt and the child runs it under plain node; a copy whose build fails still runs, from the sources.
test('a runtime copy runs its server prebuilt, and from the sources when the build fails', () => {
  const modules = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules')
  const copy = (index: string): string => {
    const dir = mkdtempSync(join(tmpdir(), 'mcp-bundle-'))
    const pkg = join(dir, 'mcp', 'platform')
    mkdirSync(join(pkg, 'src'), { recursive: true })
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ type: 'module' }))
    symlinkSync(modules, join(pkg, 'node_modules'))
    writeFileSync(join(pkg, 'src', 'two.ts'), 'export const two: number = 2\n')
    writeFileSync(join(pkg, 'src', 'index.ts'), index)
    return dir
  }

  const good = copy("import { two } from './two.js'\nimport { z } from 'zod'\nconsole.log(z.number().parse(two) + 1)\n")
  assert.equal(buildServer(good), true)
  assert.deepEqual(serverArgs(good), [serverBundle(good)])
  assert.equal(execFileSync(process.execPath, serverArgs(good), { encoding: 'utf8' }).trim(), '3')
  assert.equal(buildServer(good), true)

  const bad = copy('export const = ;\n')
  assert.equal(buildServer(bad), false)
  assert.equal(existsSync(serverBundle(bad)), false)
  const args = serverArgs(bad)
  assert.equal(args[0], '--import')
  assert.match(args[2], /src[/\\]index\.ts$/)
})

// 2026-12-08, handover to sdk-widget-shell: in shared mode an open session kept its old tools after the server moved
// to new code, because nothing could tell it list_changed. The supervisor now holds the client's GET stream.
test('Notices: an open GET stream is told list_changed; a stream without the key or from a page is refused', async () => {
  const { createServer, get } = await import('node:http')
  const notices = new Notices('k1')
  const srv = createServer((req, res) => notices.open(req, res))
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  const open = (headers: Record<string, string>) =>
    new Promise<import('node:http').IncomingMessage>(r => get({ host: '127.0.0.1', port, headers }, r))
  try {
    assert.equal((await open({})).statusCode, 401)
    assert.equal((await open({ authorization: 'Bearer k1', origin: 'http://evil.example' })).statusCode, 403)
    const res = await open({ authorization: 'Bearer k1' })
    assert.equal(res.statusCode, 200)
    assert.match(String(res.headers['content-type']), /text\/event-stream/)
    let got = ''
    res.on('data', (c: Buffer) => { got += c.toString() })
    await new Promise(r => setTimeout(r, 50))
    assert.equal(notices.listChanged(), 1)
    await new Promise(r => setTimeout(r, 50))
    assert.match(got, /event: message\ndata: \{"jsonrpc":"2.0","method":"notifications\/tools\/list_changed"\}/)
    res.destroy()
    await new Promise(r => setTimeout(r, 50))
    assert.equal(notices.listChanged(), 0)
  } finally {
    srv.closeAllConnections()
    srv.close()
  }
})

// 2026-12-10 (m_01M9BDBFEE): the supervisor ran its own code of 12-08 for a day after main and the checkout had newer.
test('the shared supervisor renews itself when its own code changed and no call is open', () => {
  assert.equal(renews('a', 'a', [{ n: 0 }]), false, 'the same code')
  assert.equal(renews('a', 'b', [{ n: 0 }, { n: 1 }]), false, 'a call is open')
  assert.equal(renews('a', '', []), false, 'a checkout halfway through a change of files')
  assert.equal(renews('a', 'b', [{ n: 0 }]), true)
})
