import { authedFetch } from '@/api/client'
import type { Family } from '@/pages/brief/cards/cardTypes'

/*
 * Each user's widget sizes on the brief (BRIEF-SPEC 5d): the band the user picked for a block on a page, kept by the
 * Lobby itself (bifrost-sdk/serve) so another device signed in as the same user draws it the same. A page is the preset
 * id, or b:<block ids> for a page that names its blocks. The registry's family is the default; "default" takes a choice
 * back.
 */

export type SizeMap = Record<string, Record<string, Family>>
export type BriefSizes = { sizes: SizeMap; version: number }

export const SIZES_PATH = '/own/sizes'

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

/** The viewer's sizes. */
export async function fetchBriefSizes(signal?: AbortSignal): Promise<BriefSizes> {
  return sizesOf(await (await authedFetch('Widget size', SIZES_PATH, signal ? { signal } : {})).json())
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
