import { useQuery } from '@tanstack/react-query'
import type { PageAnswerCause } from '@bifrost/ui'
import { fetchOpenRegressions } from '@/api/regressions'
import { fetchProdJudgements, type ProdJudgement, type ProdJudgements } from '@/api/prodJudgements'
import { operatorInstant } from '@/lib/shell/operatorClock'

/*
 * Work > CI: the two reads that hang under the pipeline — known regressions on main and the PROD release loop's newest
 * judgement — and their words. On a desk each is a card; on a phone each is one cause row of the page's answer
 * (failing and degraded rows lead the list, so they are never folded). One read, one key, shared by both forms.
 */

export const useOpenRegressions = (repo: string, enabled = true) => useQuery({
  queryKey: ['ci', 'open-regressions', repo],
  queryFn: ({ signal }) => fetchOpenRegressions(repo, signal),
  refetchInterval: 60_000,
  enabled: enabled && repo !== '',
})

export const useProdJudgements = (enabled = true) => useQuery({ queryKey: ['ci', 'prod-judgements'], queryFn: ({ signal }) => fetchProdJudgements(signal), refetchInterval: 60_000, enabled })

/** The judgement's title, its line of facts, and its word: released is ok; held is a wait, not a fault (degraded). */
export function judgementView(data: ProdJudgements, last: ProdJudgement) {
  const r = last.record
  const title = last.result === 'released' ? `PROD released${r.run ? ` (${r.run})` : ''}` : `PROD ${r.verdict ?? last.result}`
  const facts = `${operatorInstant(last.at)} · loop ${data.mode}${r.from ? ` · PROD ${r.from.slice(0, 8)}` : ''}${r.to ? ` → ${r.to.slice(0, 8)}` : ''}${r.commits != null ? ` · ${r.commits} commits` : ''}`
  return { title, facts, word: last.result === 'released' ? 'ok' as const : 'degraded' as const, failing: r.failing ?? [], reasons: r.reasons ?? {}, text: r.text }
}

/** Known regressions as one cause row: failing with the list, unknown when unread, ok when none is open. */
export function regressionCause(read: ReturnType<typeof useOpenRegressions>): PageAnswerCause | null {
  if (read.isPending) return null
  if (read.data == null) return { key: 'regressions', status: 'unknown', text: 'Known regressions on main could not be read' }
  if (read.data.length === 0) return { key: 'regressions', status: 'ok', text: <span data-testid="ci-regressions-none">No known regressions open on main</span> }
  return {
    key: 'regressions', status: 'failing',
    text: <span>{`Known regressions on main: ${read.data.length} — `}{read.data.map((r, i) => (
      <span key={r.introduced} data-testid={`ci-regression-${r.introduced.slice(0, 8)}`}>{i > 0 ? '; ' : ''}<code>{r.introduced.slice(0, 8)}</code>{` ${r.impact}`}</span>
    ))}</span>,
  }
}

/** The PROD release loop as one cause row, with every fact its card shows. */
export function judgementCause(read: ReturnType<typeof useProdJudgements>): PageAnswerCause | null {
  if (read.isPending) return null
  if (read.data == null) return { key: 'prod', status: 'unknown', text: 'Why PROD is held could not be read' }
  const last = read.data.judgements[0]
  if (last == null) return { key: 'prod', text: <span data-testid="ci-prod-judgement-none">{`PROD release loop (${read.data.mode}): no judgement in the window the platform reads`}</span> }
  const v = judgementView(read.data, last)
  return {
    key: 'prod', status: v.word,
    text: <span data-testid="ci-prod-judgement">{`${v.title} · ${v.facts}`}{v.failing.map(c => (
      <span key={c} data-testid={`ci-prod-failing-${c}`}>{' · '}<code>{c}</code>{v.reasons[c] ? ` ${v.reasons[c]}` : ''}</span>
    ))}{v.text ? ` · ${v.text}` : ''}</span>,
  }
}
