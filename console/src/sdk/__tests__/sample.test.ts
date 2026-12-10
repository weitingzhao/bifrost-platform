// @vitest-environment node
import { cpSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { expect, it } from 'vitest'

/*
 * m_01M9GD1T3G (2026-12-10): the engine starts on its own, on a system that is made up. Its folder alone, put somewhere
 * else with what the sample names of packages and nothing more, makes a page.
 */
const SDK = join(__dirname, '..'), PACKAGES = resolve(createRequire(import.meta.url).resolve('react/package.json'), '../..')

it('the sample is a page with nothing in it of where it lies', async () => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'engine-')))
  try {
    cpSync(SDK, join(at, 'sdk'), { recursive: true, filter: f => !/__tests__|node_modules/.test(f) })
    symlinkSync(PACKAGES, join(at, 'node_modules'))
    const root = join(at, 'sdk/sample'), took: string[] = []
    await build({ root, configFile: join(root, 'vite.config.mjs'), logLevel: 'error', build: { write: false, rollupOptions: { plugins: [{ name: 'took', moduleParsed: m => { took.push(m.id.replace(/^\0/, '').split('?')[0]!) } }] } } })
    const packages = new Set(took.flatMap(f => f.match(/node_modules\/([^/]+)/)?.[1] ?? []))
    expect(took).toContain(join(at, 'sdk/ScopePage.tsx'))
    expect([...packages].sort()).toEqual(['lucide-react', 'react', 'react-dom', 'scheduler'])
    expect(took.filter(f => f.startsWith('/') && !f.startsWith(`${at}/`) && !f.includes('/node_modules/'))).toEqual([])
  } finally { rmSync(at, { recursive: true, force: true }) }
}, 60_000)
