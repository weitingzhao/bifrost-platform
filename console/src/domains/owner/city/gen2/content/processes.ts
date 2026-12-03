import type { Place } from '@bifrost/ui/city/places'
import type { Panel } from '@bifrost/ui/city/content'
import { processKey, processRoom, type ProcessWorks } from '@bifrost/ui/city/units/processRoom'
import type { DomainHoldings } from './domainOwns'
import { roomIdOf } from './counters'

export const PROCESS_SOURCE = '/api/v1/delivery/pipelines'
export type PipelineInventory = { reachability: string; generated_at: string; detail?: string; pipelines: { name: string; kind?: string; repos?: string[] }[] }
export type PipelineRead = { data?: PipelineInventory; error?: unknown }

// The code owning the pipeline reader and CI watcher, matched to the map's package identities.
// The API owns the kind classification; there is no name-based classifier in City.
const BINDINGS = {
  delivery: { package: 'api/internal/delivery', kind: 'deliver', look: 'shipping' },
  verification: { package: 'api/internal/unitwatch', kind: 'ci', look: 'inspection' },
} as const

export function processWorks(id: string, read: PipelineRead): ProcessWorks | undefined {
  const binding = BINDINGS[id as keyof typeof BINDINGS]
  if (!binding || read.error || read.data?.reachability !== 'ok' || !Array.isArray(read.data.pipelines)) return undefined
  return {
    kind: binding.look, source: PROCESS_SOURCE,
    items: read.data.pipelines.filter(p => p.kind === binding.kind).map(p => ({ id: p.name, inputs: p.repos ?? null })),
  }
}

/** Add inventory rooms to the owning building without removing any of its packages or request counters. */
export function withProcesses(buildings: Place[], holdings: DomainHoldings | undefined, read: PipelineRead): Place[] {
  if (!holdings) return buildings
  const binding = BINDINGS[holdings.id as keyof typeof BINDINGS], works = processWorks(holdings.id, read)
  if (!binding || !works?.items.length) return buildings
  const owner = holdings.buildings?.find(b => b.packages.includes(binding.package))
  return buildings.map(b => {
    if (b.id !== owner?.id) return b
    // If its existing rooms fill the sheet, leave the default exterior; the district card still lists all pipelines.
    const used = b.children.reduce((n, r) => n + (r.shape === '8x8' ? 4 : r.shape === '4x8' ? 2 : 1), 0)
    const available = Math.min(16 - used, 16 - b.children.length)
    if (available < 1) return b
    const show = works.items.length <= available ? works.items : works.items.slice(0, available - 1)
    const rooms: Place[] = show.map(item => ({
      id: `pipeline-${roomIdOf(item.id)}`, kind: 'room', shape: '4x4', label: item.id, dashboard: null, children: [],
      question: `Installed ${binding.kind} pipeline ${item.id}. Inputs: ${item.inputs === null ? 'not reported' : item.inputs.join(', ') || 'none declared'}. Execution state not read. Source: ${PROCESS_SOURCE} at ${read.data!.generated_at}.`,
      picture: { key: processKey({ ...works, items: [item] }), w: 4, d: 4, make: () => processRoom(works.kind, item) },
    }))
    if (show.length < works.items.length) rooms.push({
      id: 'pipeline-overflow', kind: 'room', shape: '4x4', label: `Other · ${works.items.length - show.length}`, dashboard: null, children: [],
      question: `Installed pipelines beyond this room budget: ${works.items.slice(show.length).map(p => p.id).join(', ')}. All inputs are listed on the Installed pipelines card.`,
    })
    return { ...b, processes: works, children: [...b.children, ...rooms] }
  })
}

/** The source, every item and every input stay inspectable, including inventory that exceeds the drawing budget. */
export function processPanel(id: string, read: PipelineRead): Panel[] {
  if (!(id in BINDINGS)) return []
  const works = processWorks(id, read)
  return [{ id: 'installed-pipelines', title: 'Installed pipelines', dock: 'right', cards: works ? [
    { kind: 'note', text: `${works.kind === 'inspection' ? 'One inspection gantry per CI pipeline' : 'One loading dock per delivery pipeline'}; one crate per declared input repository. Inventory only; execution state not read.` },
    { kind: 'table', head: [{ label: 'Pipeline' }, { label: 'Repository inputs' }], rows: works.items.map(p => ({ key: p.id, cells: [p.id, p.inputs === null ? 'not reported' : p.inputs.join(', ') || 'none declared'] })) },
    { kind: 'note', text: `Source: ${works.source} · ${read.data!.generated_at}` },
  ] : [{ kind: 'note', tone: 'unknown', text: `Pipeline inventory not read: ${read.error instanceof Error ? read.error.message : read.error ? String(read.error) : read.data?.detail || 'reading'}. Default buildings retained.` }] }]
}
