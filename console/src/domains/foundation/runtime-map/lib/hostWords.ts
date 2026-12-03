import type { MatrixResponse, TopologyNode } from '@/api/matrixTypes'
import type { GapOverview } from './gapAnalysis'
import type { RoleView } from '@/domains/foundation/runtime-map/contracts'

/*
 * Work → Hosts in plain words: the topology readout's deployment phase and migration track, the move to the target
 * stack as a sentence, which probes were not read, and a name for each host that two hosts do not share. The values
 * are the readouts'; only their wording is here.
 */

const PHASE_WORDS: Record<string, string> = {
  compose: 'Docker Compose',
  k3s_partial: 'K3s, part of the system moved',
  k3s: 'K3s',
}

/** The deployment phase the topology readout names, in words; a phase not listed reads as sent. */
export const phaseWords = (phase: string | undefined | null): string => (phase ? PHASE_WORDS[phase] ?? phase : 'not read')

/** The view a host list opens on: Compose only while the readout says the system runs on Compose, else K3s. */
export const defaultRoleView = (phase: string | undefined | null): RoleView => (phase === 'compose' ? 'compose' : 'k3s')

/** A migration track id ("trade_ib_client_migration_rollout") as words ("Trade IB client migration rollout"). */
export function trackWords(track: string | undefined | null): string {
  if (!track) return 'none'
  const words = track.split(/[_-]+/).filter(Boolean).map(w => (/^(ib|api|ui|ci|k3s|gpu|nas)$/i.test(w) ? w.toUpperCase() : w.toLowerCase()))
  const s = words.join(' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** The move to the target stack as one sentence: how many components are live of all that are planned. */
export function moveSentence(g: GapOverview): string {
  const left = g.plannedComponents + g.failComponents
  const unread = g.unknownComponents ?? 0
  return `Move to the target stack: ${g.liveComponents} of ${g.totalComponents} components live (${g.overallCompletionPct}%), ${left} still to go${g.failComponents > 0 ? `, ${g.failComponents} failing` : ''}${unread > 0 ? `, ${unread} not read` : ''}`
}

/** The probes the matrix could not read (neither ok, failing nor degraded), by id. */
export const unreadProbes = (m: MatrixResponse): string[] =>
  m.targets.filter(t => t.reachability !== 'ok' && t.reachability !== 'fail' && t.reachability !== 'degraded').map(t => t.id).sort()

/** Each host's shown name: its label, and where two hosts share one, the label with its address (or id) beside it. */
export function hostNames(nodes: readonly Pick<TopologyNode, 'id' | 'label' | 'host'>[]): Map<string, string> {
  const count = new Map<string, number>()
  for (const n of nodes) count.set(n.label, (count.get(n.label) ?? 0) + 1)
  return new Map(nodes.map(n => [n.id, (count.get(n.label) ?? 0) > 1 ? `${n.label} (${n.host || n.id})` : n.label]))
}

/**
 * What a host's components are, in words: "all 3 live", or "1 live · 2 planned · 1 not read" (counts of zero left
 * out). Planned is the topology's (not built yet); not read is a built component whose probe gave no answer.
 */
export function partsText(g: { liveCount: number; plannedCount: number; failCount: number; degradedCount: number; unknownCount?: number; totalCount: number }): string {
  if (g.totalCount > 0 && g.liveCount === g.totalCount) return `all ${g.totalCount} live`
  return [
    g.liveCount > 0 && `${g.liveCount} live`, g.failCount > 0 && `${g.failCount} failing`, g.degradedCount > 0 && `${g.degradedCount} degraded`,
    g.plannedCount > 0 && `${g.plannedCount} planned`, (g.unknownCount ?? 0) > 0 && `${g.unknownCount} not read`,
  ].filter(Boolean).join(' · ')
}
