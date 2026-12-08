import { describe, expect, it } from 'vitest'
import { checkFocus } from '../../../../../mcp/platform/src/bridgeFocus'
import { resolveTokenFrom } from '../../../../../mcp/platform/src/tokenResolve'

describe('MCP focus bridge (TD-225)', () => {
  it('an unknown or misspelled focus throws instead of registering every tool', () => {
    expect(() => checkFocus('promethues')).toThrow(/unknown MCP_BRIDGE_FOCUS/)
    expect(() => checkFocus('Local ')).toThrow(/unknown MCP_BRIDGE_FOCUS/)
  })

  // Foundation D32 (2026-12-08): the slices are gone; a session still started with one exits, not full.
  it('a retired slice is an unknown focus', () => {
    for (const f of ['kubernetes', 'redis', 'postgres']) expect(() => checkFocus(f)).toThrow(/unknown MCP_BRIDGE_FOCUS/)
  })

  it('an empty focus and the bridges pass', () => {
    for (const f of ['', 'prometheus', 'local', 'approve']) expect(() => checkFocus(f)).not.toThrow()
  })

  it('a pinned bridge reads only its pinned key, never an inherited operator or admin token', () => {
    const fallback = (key: string) => (key === 'PLATFORM_VIEWER_TOKEN' ? 'dotenv-viewer' : 'dotenv-other')
    const pinned = {
      PLATFORM_TOKEN_ENV_KEY: 'PLATFORM_VIEWER_TOKEN',
      PLATFORM_OPERATOR_TOKEN: 'fixture-operator',
      PLATFORM_ADMIN_TOKEN: 'fixture-admin',
    }
    expect(resolveTokenFrom(pinned, fallback)).toBe('dotenv-viewer')
    expect(resolveTokenFrom({ ...pinned, PLATFORM_VIEWER_TOKEN: 'fixture-viewer' }, fallback)).toBe(
      'fixture-viewer',
    )
    expect(resolveTokenFrom({ PLATFORM_OPERATOR_TOKEN: 'fixture-operator' }, fallback)).toBe('fixture-operator')
    expect(resolveTokenFrom({}, fallback)).toBe('dotenv-other')
  })
})
