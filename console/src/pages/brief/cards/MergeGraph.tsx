import { BAND, RAIL } from '@/components/lineage/lineagePalette'
import type { CardChart } from './cardTypes'

/**
 * The CI report's merges as a small git graph (CI line m_01M97QKVJ4): a lane a repository with a sub-lane a branch
 * beside it, as Work → Lineage draws them (its palette, rails and bands), and a row a commit, newest at the top; a narrow card leaves out the row's repository (its lane's colour and the hover say it). A
 * repository's commits on main are filled, a branch's hollow; a branch's rail bends into its repository's lane under its
 * oldest commit, where it forked. Reads only the card's own rows (ZONE-2: no /api/v1/lineage here).
 */
const ROW = 18
const LANE = 9
const PAD = 6

type Graph = Extract<CardChart, { kind: 'graph' }>

export function MergeGraph({ chart }: { chart: Graph }) {
  const { lanes, rows } = chart
  const width = PAD * 2 + Math.max(lanes.length - 1, 0) * LANE
  const height = rows.length * ROW
  const x = (i: number) => PAD + i * LANE
  const y = (r: number) => r * ROW + ROW / 2
  const span = lanes.map((_, i) => {
    const at = rows.flatMap((r, k) => (r.lane === i ? [k] : []))
    return at.length ? { first: at[0], last: at[at.length - 1] } : null
  })
  // A repository's own lane: the first lane of its group. Its rail runs across every row of the group, so the
  // branches beside it have something to fork from.
  const home = (g: number) => lanes.findIndex(l => l.group === g)
  const groupSpan = (g: number) => {
    const s = span.filter((v, i) => v && lanes[i].group === g) as { first: number; last: number }[]
    return s.length ? { first: Math.min(...s.map(v => v.first)), last: Math.max(...s.map(v => v.last)) } : null
  }
  // A merge's dot is not a state: chart series one, not a state colour (widget standard 0.122.0, rule 4).
  const hue = (_g: number) => 'var(--chart-1, #338ced)'
  return (
    <div className="card-graph">
      <div className="card-graph-body" style={{ gridTemplateColumns: `${width}px minmax(0, 1fr)` }}>
        <svg width={width} height={height} aria-hidden="true">
          {[...new Set(lanes.map(l => l.group))].map(g => {
            const ls = lanes.map((l, i) => [l, i] as const).filter(([l]) => l.group === g)
            return g % 2 ? <rect key={`b${g}`} x={x(ls[0][1]) - LANE / 2} y={0} width={ls.length * LANE} height={height} fill={BAND} /> : null
          })}
          {lanes.map((l, i) => {
            if (l.branch) {
              const s = span[i]
              if (!s) return null
              const to = x(home(l.group))
              const end = Math.min(s.last + 1, rows.length - 0.5)
              return <path key={l.key} d={`M${x(i)} ${y(s.first)} V${y(s.last)} Q${x(i)} ${y(end)} ${to} ${y(end)}`} fill="none" stroke={RAIL} strokeWidth={1.5}><title>{l.title}</title></path>
            }
            const s = groupSpan(l.group)
            return s ? <line key={l.key} x1={x(i)} x2={x(i)} y1={y(s.first)} y2={Math.min(y(s.last) + ROW / 2, height)} stroke={RAIL} strokeWidth={1.5}><title>{l.title}</title></line> : null
          })}
          {rows.map((r, k) => {
            const l = lanes[r.lane]
            return <circle key={k} cx={x(r.lane)} cy={y(k)} r={4} fill={l.branch ? 'var(--card)' : hue(l.group)} stroke={hue(l.group)} strokeWidth={l.branch ? 2 : 1}><title>{r.title}</title></circle>
          })}
        </svg>
        <ol className="card-graph-rows">
          {rows.map((r, k) => <li key={k} title={r.title} style={{ height: ROW }}><span>{r.text}</span><em><b className="card-graph-repo">{r.repo} · </b>{r.aside}</em></li>)}
        </ol>
      </div>
      {chart.more ? <a className="card-graph-more" href={chart.href}>+{chart.more} more in Work → Lineage</a> : null}
    </div>
  )
}
