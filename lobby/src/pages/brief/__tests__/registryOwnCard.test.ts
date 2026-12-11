// 2026-12-08, BRIEF-SPEC 5k (Owner: the alignment of every line to the widget standard is long work and must be
// seen): whether a block works its own card out is written in the registry from the code, never by hand, so the daily
// scan (scripts/ui-blocks/scan.py block_standard) reads it with the other clauses. To write it:
// WRITE_READS=1 npx vitest run src/pages/brief/__tests__/registryOwnCard.test.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { UI_BLOCKS } from '../blockRegistry'
import { isBlockId, isOwnCard } from '../blockModules'

const REGISTRY = fileURLToPath(new URL('../../../../ui-blocks.json', import.meta.url))

/** The registry's text with a block's own_card set, after its "name" line, the rest of the file as it was. */
export function withOwnCard(text: string, id: string, own: boolean): string {
  const at = text.indexOf(`"id": "${id}"`)
  const next = text.indexOf('"id": "', at + 1)
  const end = next < 0 ? text.length : next
  const was = text.slice(at, end).match(/\n([ \t]*)"own_card": (true|false),/)
  if (was) {
    const from = at + was.index!
    return `${text.slice(0, from)}\n${was[1]}"own_card": ${own},${text.slice(from + was[0].length)}`
  }
  const name = text.indexOf('"name": ', at)
  const eol = text.indexOf('\n', name)
  const indent = text.slice(text.lastIndexOf('\n', name) + 1, name)
  return `${text.slice(0, eol + 1)}${indent}"own_card": ${own},\n${text.slice(eol + 1)}`
}

describe('own card in the registry', () => {
  it('says for every brief block whether its code works its own card out', () => {
    let text = readFileSync(REGISTRY, 'utf8')
    const wrong: string[] = []
    for (const b of UI_BLOCKS.filter(b => b.product === 'brief' && isBlockId(b.id))) {
      const own = isOwnCard(b.id)
      if (b.own_card === own) continue
      wrong.push(b.id)
      text = withOwnCard(text, b.id, own)
    }
    if (process.env.WRITE_READS && wrong.length) writeFileSync(REGISTRY, text)
    expect(wrong, 'own_card differs from the code: WRITE_READS=1 npx vitest run src/pages/brief/__tests__/registryOwnCard.test.ts').toEqual([])
  })
})
