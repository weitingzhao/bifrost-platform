import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { HOST_OF } from '../plugged'

/*
 * The Lobby's side of standard 1 (SDK 1.0, B; sdk-audit m_01M9M6Z0NZ): the SDK it pins says standard 1, and what the Lobby
 * hands it (its Host) is all in that standard's contract. The SDK holds its side in its own tests (contract.test.ts).
 */
const require = createRequire(import.meta.url)
const contract = JSON.parse(readFileSync(require.resolve('bifrost-sdk/standard/contract-1.json'), 'utf8')) as { standard: number; types: Record<string, Record<string, unknown>> }
const pkg = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')) as { dependencies: Record<string, string> }

describe('the SDK the Lobby pins, standard 1', () => {
  it('is pinned to one version', () => expect(pkg.dependencies['bifrost-sdk']).toMatch(/\/bifrost-sdk\/\d+\.\d+\.\d+\/bifrost-sdk\.tgz$/))
  it('says standard 1', () => expect(contract.standard).toBe(1))
  it('knows every member of the Host the Lobby gives it', () => {
    expect(Object.keys(HOST_OF).filter(k => !(k in contract.types.Host!))).toEqual([])
  })
})
