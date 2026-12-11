import { afterEach, expect, it, vi } from 'vitest'

// 2026-12-10: the hourly check (CronJob lobby-check) was refused by the Lobby's own store, HTTP 403: its token is a
// reporter's, which the platform tells by external_work and not by propose.
vi.stubEnv('PLATFORM_API', 'http://platform')
const { default: pack } = await import('../../../../lobby/system')
const as = async (is: object | null, code = 200) => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(is), { status: code }))
  return pack.who({ authorization: 'Bearer x' })
}
afterEach(() => { vi.unstubAllGlobals() })

it('a reporter keeps what the check found, and changes nothing', async () => {
  expect(await as({ name: 'law-laws', role: 'reporter', actor: 'thread:x', may: ['read', 'external_work'] })).toEqual({ id: 'thread:x', check: true, write: false })
})
it('a seat and a session change widgets; one with no actor, or a collector, or who may only read, does not', async () => {
  expect(await as({ name: 'seat:ui', role: 'reporter', actor: 'seat:ui', may: ['read', 'propose'] })).toMatchObject({ check: true, write: true })
  expect(await as({ name: 'op', role: 'operator', actor: 'thread:x', may: ['read', 'propose'] })).toMatchObject({ check: true, write: true })
  expect(await as({ name: 'ADMIN', role: 'admin', actor_error: 'no session', may: ['read', 'propose'] })).toEqual({ id: 'token:ADMIN', check: true, write: false })
  expect(await as({ name: 'col', role: 'reporter', actor: 'thread:x', may: ['external_work', 'read_own', 'heartbeat'] })).toMatchObject({ check: false, write: false })
  expect(await as({ name: 'eye', role: 'viewer', actor: 'thread:x', may: ['read'] })).toMatchObject({ check: false, write: false })
})
it('a token the platform does not know is nobody, and a platform that does not answer is not nobody', async () => {
  expect(await as(null, 401)).toBeNull()
  await expect(as(null, 502)).rejects.toThrow('HTTP 502')
})
