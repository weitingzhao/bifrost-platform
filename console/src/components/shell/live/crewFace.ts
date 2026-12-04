import { Briefcase, Globe, User, Wrench, type LucideIcon } from 'lucide-react'
import { modelName, MODEL_VENDOR_LABEL, type AgentRing } from '@bifrost/ui'
import type { Person } from '@/pages/shell/crew/crewModel'
import type { FrameTone } from '@bifrost/ui'
import { modelTier, type ModelTier } from './modelTier'

/**
 * What a Crew row draws of a person (AgentTile and SignalBars, bifrost-ui 0.103): the domain's hue, the role's icon,
 * the state ring from the live turn, the model's rung. Nothing here is measured: the tile's fill (token use) is left
 * out until the platform reads it, so the tile is a flat tint.
 */

/**
 * A domain's hue on the OKLCH wheel, the same for a domain wherever it is drawn; no domain is neutral. Hues below
 * HUE_FLOOR (red and amber) are left out: next to the state ring a red or amber tint reads as fail or warn.
 */
export const HUE_FLOOR = 95

/** No domain: the empty id, none, and outside (the No domain group) take no hue, so they draw a neutral tile. */
const NEUTRAL = new Set(['', 'none', 'outside'])
export function domainHue(domainId: string | null | undefined): number | undefined {
  const d = (domainId ?? '').trim()
  if (NEUTRAL.has(d)) return undefined
  let h = 0
  for (const c of d) h = (h * 31 + c.codePointAt(0)!) >>> 0
  // The golden angle spreads neighbouring ids apart on the wheel.
  return HUE_FLOOR + Math.floor((h * 137.508) % (360 - HUE_FLOOR))
}

/** The role: the Owner a person, a department lead a briefcase, one brought in for a job a wrench, outside a globe. */
export function roleIcon(p: Pick<Person, 'kind' | 'standing' | 'harness'>): LucideIcon {
  if ((p.harness ?? '').toLowerCase() === 'human') return User
  if (p.kind === 'outside') return Globe
  if (p.standing === 'task' || p.kind === 'temporary') return Wrench
  return Briefcase
}

/**
 * The hues of the domains in their order (the workforce's domain order): the golden ratio steps by position, so
 * neighbouring domains sit far apart; a hash alone bunches ids into one band. A domain not listed falls back to
 * domainHue.
 */
// The golden angle's share of the open band (1 - 1/φ), so the steps spread evenly over 95–360 rather than 0–360.
const GOLDEN_STEP = (360 - HUE_FLOOR) * 0.381966
export function domainHues(ids: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const id of ids) {
    const d = id.trim()
    if (NEUTRAL.has(d) || out.has(d)) continue
    out.set(d, HUE_FLOOR + Math.floor((out.size * GOLDEN_STEP) % (360 - HUE_FLOOR)))
  }
  return out
}

// unknown: the state was not read (a dashed grey ring, bifrost-ui 0.104.0), apart from asleep, which has none. Typed
// through string so the Console still builds against a pinned ui older than 0.104.0, where the ring is simply unstyled.
const UNKNOWN_RING = 'unknown' as string as AgentRing
const RING: Partial<Record<FrameTone, AgentRing>> = { run: 'run', warn: 'warn', fail: 'fail', ok: 'ok', unknown: UNKNOWN_RING }
export const ringOf = (tone: FrameTone | undefined): AgentRing => (tone && RING[tone]) || 'none'

export type Face = { hue?: number; icon: LucideIcon; unknown: boolean; label: string; tier: ModelTier | null }

/** The face of a person: a human has no model; an agent whose model was never reported is drawn unknown. */
export function faceOf(p: Person, hues?: ReadonlyMap<string, number>): Face {
  const human = (p.harness ?? '').toLowerCase() === 'human'
  const model = p.live?.model ?? ''
  const tier = human ? null : modelTier(model)
  const label = human ? p.name : model ? `${p.name} · ${modelName(model)}${tier ? ` (${MODEL_VENDOR_LABEL[tier.vendor]})` : ''}` : `${p.name} · model not known`
  return { hue: hues?.get(p.domainId) ?? domainHue(p.domainId), icon: roleIcon(p), unknown: !human && !model, label, tier }
}
