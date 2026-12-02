import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lawBrief, lawLine, loadLawBrief } from './lawBrief.js'

// Origin: 2026-12-02, agents of every line kept losing the 道 and 法 from view:
// nothing put them in a session's prompt, only get_laws when an agent thought
// to call it. The server's instructions now carry the register in brief, read
// from the register at start: one line a law in register order, DAO-2 and
// CORE-1 item by item; a repealed law is left out (its control); an unread
// register falls back to a pointer to get_laws.
test('the law brief lists the register in order and falls back when it cannot be read', async () => {
  const rows = [
    { code: 'LAW-5', text: '权限内的事自己做。 一、每条线是自己领域的主人。主人是 Agent。', status: '已批' },
    { code: 'CORE-1', text: '六类硬边界（根本法）。下面六类事是 Owner 的： 1. 交易和钱：不碰实盘。 2. 口令和 Secret。', status: '已批' },
    { code: 'LAW-4', text: '旧法。 一、不再用。', status: '已废' },
    { code: 'DAO-1', text: '道：为了什么。 一、交付业务。', status: '已批' },
  ]
  const b = lawBrief(rows)
  const at = (s: string) => b.indexOf(s)
  assert.ok(at('DAO-1') < at('CORE-1') && at('CORE-1') < at('LAW-5'), b)
  assert.match(b, /- LAW-5 权限内的事自己做：每条线是自己领域的主人/)
  assert.match(b, /\n {4}1\. 交易和钱：不碰实盘/)
  assert.ok(!b.includes('LAW-4'), 'a repealed law is listed')
  assert.match(b, /get_laws/)
  assert.equal(lawLine({ code: 'LAW-13', text: '成熟度决定取舍。' }), 'LAW-13 成熟度决定取舍')

  assert.match(await loadLawBrief(async () => { throw new Error('down') }), /could not be read/)
  assert.match(await loadLawBrief(() => new Promise(() => {}), 10), /could not be read/)
  assert.match(await loadLawBrief(async () => ({ laws: rows })), /LAW-5/)
})
