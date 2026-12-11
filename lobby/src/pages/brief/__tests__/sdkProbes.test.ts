import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PROBE_META, PROBE_SINCE } from '../sdkProbes'
import { GRID_READINGS } from '../sdkGrid'
import { SDK_RULE_LIST } from '../sdkRulesBlock'

// Origin: 2026-12-08, the Owner on the SDK page's layer cards: a probe must be shown to exist and to be right before
// what it measured is believed. The page says which test proves each probe; this keeps those words true: every probe
// the page reads names a test, and the test is in the repository under that name.
const PLATFORM = fileURLToPath(new URL('../../../../../', import.meta.url))

describe('the SDK probes and their tests', () => {
  const probes = [...new Set([...GRID_READINGS, ...SDK_RULE_LIST.flatMap(r => (r.reading ? [r.reading] : []))])]

  it('every probe the SDK page reads names a test and how much it sees', () => {
    expect(probes.filter(r => !PROBE_META[r])).toEqual([])
    expect(probes.filter(r => r.startsWith('law_scan_ui_') && !PROBE_SINCE[r])).toEqual([])
  })

  it('each named test is in the repository', () => {
    const missing = probes.flatMap(r => {
      const [file, name] = PROBE_META[r]!.test.split('::')
      const text = readFileSync(PLATFORM + file!, 'utf8')
      const found = file!.endsWith('.py') ? new RegExp(`def ${name}\\(`).test(text) : new RegExp(`func ${name}\\(`).test(text)
      return found ? [] : [`${r}: ${file}::${name}`]
    })
    expect(missing).toEqual([])
  })
})
