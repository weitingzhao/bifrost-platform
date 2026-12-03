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

/**
 * The PROD loop's conditions in plain words (headrelease.ProdConditions; older records also name soaked, spaced and
 * in_hours). A name not listed here is shown as the platform sent it.
 */
const CONDITION_WORDS: Record<string, string> = {
  prod_settled: "PROD's last delivery has not settled",
  stg_settled: 'STG has not settled',
  differs_from_prod: 'PROD already runs this commit',
  ci_strict: 'CI is not green on this commit',
  policy_covers: 'the release policy does not cover it',
  no_open_release_card: 'a release card is still open',
  window_free: 'the release window is held',
  not_frozen: 'releases are frozen',
  soaked: 'STG has not soaked long enough',
  spaced: 'too soon after the last PROD delivery',
  in_hours: 'outside release hours',
}
export const conditionWords = (c: string): string => CONDITION_WORDS[c] ?? c

/**
 * The judgements of one repository, newest first, and how many in the window record no repository (older records):
 * those are attributed to none, never to the repository on screen.
 */
export function judgementsFor(data: ProdJudgements, repo: string): { mine: ProdJudgement[]; unattributed: number } {
  return { mine: data.judgements.filter(j => j.repo !== '' && j.repo === repo), unattributed: data.judgements.filter(j => j.repo === '').length }
}

/**
 * The judgement's title, its line of facts, and its word. Released is ok. When PROD already runs the candidate
 * (differs_from_prod failing: the platform's own readings count it as nothing held) there is nothing to release:
 * ok, not a wait. Any other hold is a wait, not a fault (degraded), its conditions said in plain words.
 */
export function judgementView(data: ProdJudgements, last: ProdJudgement) {
  const r = last.record
  const facts = `${operatorInstant(last.at)} · loop ${data.mode}${r.from ? ` · PROD ${r.from.slice(0, 8)}` : ''}${r.to ? ` → ${r.to.slice(0, 8)}` : ''}${r.commits != null ? ` · ${r.commits} commits` : ''}`
  const failing = r.failing ?? []
  if (last.result === 'released') return { title: `PROD released${r.run ? ` (${r.run})` : ''}`, facts, word: 'ok' as const, failing: [] as string[], reasons: r.reasons ?? {}, text: r.text, quiet: false }
  if (failing.includes('differs_from_prod')) {
    const at = (r.to ?? r.from)?.slice(0, 8)
    // Up to date says all there is; the loop's facts (when, PROD from → to, 0 commits) stay one tap away, not on the face.
    return { title: `PROD is up to date${at ? `: it already runs ${at}` : ''}; nothing to release`, facts, word: 'ok' as const, failing: [] as string[], reasons: {}, text: undefined, quiet: true }
  }
  const title = failing.length > 0 ? `PROD waits: ${failing.map(conditionWords).join('; ')}` : `PROD ${r.verdict ?? last.result}`
  return { title, facts, word: 'degraded' as const, failing, reasons: r.reasons ?? {}, text: r.text, quiet: false }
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

/**
 * What to say when the repository has no judgement of its own in the window: none at all, or only older judgements that
 * do not record their repository (attributed to none).
 */
export function judgementNone(data: ProdJudgements, repo: string, unattributed: number): string {
  return unattributed > 0
    ? `PROD release loop (${data.mode}): no judgement recorded for ${repo}; ${unattributed} older judgement${unattributed === 1 ? '' : 's'} in the window ${unattributed === 1 ? 'does' : 'do'} not record the repo`
    : `PROD release loop (${data.mode}): no judgement for ${repo} in the window the platform reads`
}

/** The PROD release loop for one repository as one cause row, with every fact its card shows. */
export function judgementCause(read: ReturnType<typeof useProdJudgements>, repo: string): PageAnswerCause | null {
  if (read.isPending) return null
  if (read.data == null) return { key: 'prod', status: 'unknown', text: 'Why PROD is held could not be read' }
  const { mine, unattributed } = judgementsFor(read.data, repo)
  const last = mine[0]
  if (last == null) return { key: 'prod', text: <span data-testid="ci-prod-judgement-none">{judgementNone(read.data, repo, unattributed)}</span> }
  const v = judgementView(read.data, last)
  return {
    key: 'prod', status: v.word,
    text: <span data-testid="ci-prod-judgement" title={v.quiet ? v.facts : undefined}>{v.quiet ? v.title : `${v.title} · ${v.facts}`}{v.failing.map(c => (
      <span key={c} data-testid={`ci-prod-failing-${c}`} title={c}>{` · ${conditionWords(c)}`}{v.reasons[c] ? `: ${v.reasons[c]}` : ''}</span>
    ))}{v.text ? ` · ${v.text}` : ''}</span>,
  }
}
