import { authedFetch } from '@/api/client'
import { engineUnreachableText, readEngine } from '@/api/engine'
import { notServedText } from '@/api/engineGroupRead'
import { engineServes, type EngineLive } from '@/api/engineLive'
import type { Family } from '@/pages/brief/cards/cardTypes'

/*
 * Each user's widget sizes on the brief (BRIEF-SPEC 5d; platform briefsizes): the band the user picked for a block on a
 * page, kept on the platform so another device signed in as the same user draws it the same. A page is the preset id,
 * or b:<block ids> for a page that names its blocks. The registry's family is the default; "default" takes a choice
 * back. Read through the engine (agents?read=brief-sizes, which passes the viewer's own sign-in on: the map is the
 * viewer's); written to the platform.
 */

export type SizeMap = Record<string, Record<string, Family>>
export type BriefSizes = { sizes: SizeMap; version: number }

export const SIZES_PATH = '/api/v1/agentrt/brief/sizes'
export const ENGINE_SIZES_PATH = '/engine/v1/agents'
export const ENGINE_SIZES_READ = 'brief-sizes'
export const sizesOnEngine = (live: EngineLive | null | undefined): boolean => engineServes(live, ENGINE_SIZES_PATH, ENGINE_SIZES_READ)

const FAMILIES: readonly string[] = ['S', 'M', 'L', 'XL']

/** The map an answer carries; anything not a band is left out. */
export function sizesOf(body: unknown): BriefSizes {
  const b = (body ?? {}) as { sizes?: Record<string, Record<string, unknown>>; version?: number }
  const sizes: SizeMap = {}
  for (const [page, blocks] of Object.entries(b.sizes ?? {})) {
    for (const [block, size] of Object.entries(blocks ?? {})) {
      if (typeof size === 'string' && FAMILIES.includes(size)) (sizes[page] ??= {})[block] = size as Family
    }
  }
  return { sizes, version: typeof b.version === 'number' ? b.version : 0 }
}

/** The viewer's sizes through the engine; `viaEngine` false fails as not served (never a quiet read of the platform). */
export async function fetchBriefSizes(viaEngine: boolean, signal?: AbortSignal): Promise<BriefSizes> {
  if (!viaEngine) throw new Error(notServedText(ENGINE_SIZES_READ))
  const a = await readEngine<unknown>(ENGINE_SIZES_PATH, { query: { read: ENGINE_SIZES_READ }, ...(signal ? { signal } : {}) })
  if (!a.reached) throw new Error(engineUnreachableText(a))
  if (a.data == null) throw new Error('brief sizes (engine): ' + (a.evidence.map(e => e.detail ?? e.outcome).join('; ') || 'no data'))
  return sizesOf(a.data)
}

/** The page key a brief's sizes are kept under: its preset, else b:<its blocks>. */
export function sizePage(preset: string | null | undefined, blocks: readonly string[]): string {
  return preset ? preset : `b:${blocks.join(',')}`
}

/** Keep one choice; 'default' takes it back. Answers the map after it. */
export async function putBriefSize(page: string, block: string, size: Family | 'default'): Promise<BriefSizes> {
  const r = await authedFetch('Widget size', SIZES_PATH, { method: 'PUT', body: JSON.stringify({ page, block, size }) })
  return sizesOf(await r.json())
}
