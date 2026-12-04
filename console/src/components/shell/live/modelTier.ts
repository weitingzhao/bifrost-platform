import { modelVendor, type ModelVendor } from '@bifrost/ui'

/**
 * A model id to what a Crew row shows of it: its rung on its own vendor's ladder, drawn as signal bars at
 * the row's end (rung lit of `of`, deeper colour higher up), and a short name for hover. Each vendor names its ladder
 * its own way and has as many rungs as it has, so a ladder is never stretched onto another's. A model
 * off the table keeps its short name with rung null (tier not known); no rung is guessed.
 *
 * Table version 2 (2026-12-03: rungs for signal bars; the tile's fill is kept for token use). Add a rung or a vendor here; nothing else reads the ladders.
 */
export const MODEL_TIER_TABLE_VERSION = 2

// Claude: lowest to highest.
const CLAUDE = ['haiku', 'sonnet', 'opus', 'fable'] as const
// OpenAI / Codex: a size suffix on the id, the bare id being the standard rung.
const OPENAI = ['nano', 'mini', '', 'max'] as const
const OPENAI_ALIAS: Record<string, (typeof OPENAI)[number]> = { pro: 'max' }

export interface ModelTier {
  vendor: ModelVendor
  /** A short name for the bars' hover and narrow labels; the full name is the library's modelName. */
  short: string
  /** 1-based rung on its vendor's ladder; null when the model is not on the table. */
  rung: number | null
  /** How many rungs its vendor's ladder has; null when the vendor has no ladder on the table. */
  of: number | null
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1)

export function modelTier(id: string | null | undefined): ModelTier | null {
  const s = (id ?? '').trim().toLowerCase()
  if (!s) return null
  const last = s.slice(s.lastIndexOf('/') + 1)
  const vendor = modelVendor(last)
  if (vendor === 'claude') {
    const family = /^claude-([a-z]+)/.exec(last)?.[1] ?? ''
    const rung = CLAUDE.indexOf(family as (typeof CLAUDE)[number])
    return { vendor, short: family ? cap(family) : 'Claude', rung: rung < 0 ? null : rung + 1, of: CLAUDE.length }
  }
  if (vendor === 'openai') {
    const m = /^gpt-(\d+(?:\.\d+)?)((?:-[a-z]+)*)$/.exec(last)
    if (!m) return { vendor, short: 'OpenAI', rung: null, of: OPENAI.length }
    const words = m[2].split('-').filter(w => w && w !== 'codex')
    const size = words.map(w => OPENAI_ALIAS[w] ?? w).find(w => (OPENAI as readonly string[]).includes(w)) ?? ''
    const known = words.every(w => (OPENAI as readonly string[]).includes(OPENAI_ALIAS[w] ?? w))
    return { vendor, short: `GPT-${m[1]}`, rung: known ? OPENAI.indexOf(size as (typeof OPENAI)[number]) + 1 : null, of: OPENAI.length }
  }
  if (vendor === 'qwen') return { vendor, short: 'Qwen', rung: null, of: null }
  if (vendor === 'deepseek') return { vendor, short: 'DeepSeek', rung: null, of: null }
  return { vendor, short: last.slice(0, 7), rung: null, of: null }
}
