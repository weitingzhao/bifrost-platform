import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { registerRuntimeTools } from './registerRuntime.js'
import type { Reg } from './toolRegistry.js'

// Origin: 2026-12-08, 12-audit/I23 and 5-approvals/I48: a merge could not
// clear an item's wait, because put_ledger_entry refused wait: null, though
// the platform's merge clears any field sent as null (ledger putEntry). The
// schema now takes null for wait and handed_to. Control: a wait that is not
// an object is still refused.
test('put_ledger_entry takes wait: null so a merge clears it', () => {
  const schemas: Record<string, Record<string, z.ZodTypeAny>> = {}
  const reg = ((name: string, _d: string, schema: Record<string, z.ZodTypeAny>) => { schemas[name] = schema }) as unknown as Reg
  registerRuntimeTools(reg)
  const put = z.object(schemas.put_ledger_entry)
  assert.equal(put.safeParse({ id: '5-approvals/I48', merge: true, wait: null }).success, true)
  assert.equal(put.safeParse({ id: '5-approvals/I48', merge: true, handed_to: null }).success, true)
  assert.equal(put.safeParse({ id: '5-approvals/I48', merge: true, wait: 'x' }).success, false)
})
