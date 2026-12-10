import { mapWidget } from './mapWidget'

/** What the fixes did: each number that was short and moved, and whether it got to its aim. */
export default mapWidget('map-fixes', (w, c) => {
  const vs = c.verdicts ?? []
  if (!vs.length) return w
  const met = vs.filter(v => v.verdict === 'met').length
  return { ...w, unit: `${met} of ${vs.length} came true`, count: { n: met, of: vs.length }, ...(met < vs.length ? { tone: met / vs.length >= 0.8 ? 'warn' as const : 'bad' as const } : {}), verdicts: vs, draw: { as: 'verdicts', verdicts: vs } }
})
