import { KIND_OF } from '../blockRegistry'
import { cardWidget } from './card'
import { type Node, type NodeRow, read, widget } from './widget'

const NODE_HEADS = ['Load per CPU', 'Out-of-memory kills', 'CPU pressure', 'Memory pressure']
const NODE_COLUMNS: { metric: string; limit: number | null; text: (v: number) => string }[] = [
  { metric: 'compute_load_per_cpu_p99', limit: 1.5, text: v => `${v.toFixed(2)}×` },
  { metric: 'compute_oom_kills', limit: 0, text: v => String(Math.round(v)) },
  { metric: 'compute_cpu_pressure_p99', limit: null, text: v => `${(v * 100).toFixed(1)}%` },
  { metric: 'compute_memory_pressure_max', limit: null, text: v => `${(v * 100).toFixed(1)}%` },
]
function nodesOf(rows: readonly NodeRow[]): Node[] {
  const of = (m: string) => new Map(rows.filter(r => r.metric === m).map(r => [r.node, r.value]))
  return [...of('compute_cpu_pressure_p99').keys()].sort().map(node => ({
    node: node.replace(/^ubt-/, ''),
    cells: NODE_COLUMNS.map(c => { const all = of(c.metric), v = all.get(node); const max = Math.max(...all.values(), 1e-9); return v == null ? { text: '–', share: 0, out: false } : { text: c.text(v), share: v / max, out: c.limit != null && Math.round(v * 1000) / 1000 > c.limit } }),
  }))
}

/** The nodes' pressure, drawn node by node once the telemetry has answered. */
export default widget({ block: 'compute-pressure', make: (d, card) => {
  if (!card) return undefined
  const rows = read(d.nodes), w = cardWidget(card, KIND_OF.get('compute-pressure')!, 'compute')
  return rows?.length ? { ...w, draw: { as: 'sheet', heads: NODE_HEADS, nodes: nodesOf(rows) } } : w
} })
