// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

// 2026-12-02: the Loop frame became the default; ?frame=classic still switches a browser back and is remembered.
describe('default frame', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); window.history.replaceState({}, '', '/'); localStorage.removeItem('bifrost.console.frame') })
  it('is Loop for a browser that never chose, and classic once it asks for classic', async () => {
    vi.stubEnv('VITE_CONSOLE_DEFAULT_FRAME', '')
    vi.resetModules()
    const { loopFrameOn } = await import('@/lib/shell/loopFrame')
    localStorage.removeItem('bifrost.console.frame')
    expect(loopFrameOn()).toBe(true)
    window.history.replaceState({}, '', '/?frame=classic')
    expect(loopFrameOn()).toBe(false)
    window.history.replaceState({}, '', '/')
    expect(loopFrameOn()).toBe(false)
  })
})
