import { StatusChip } from '@bifrost/ui'
import { conditionWords, judgementNone, judgementsFor, judgementView, useProdJudgements } from './ciAnswerCauses'
import { ReadFailed } from './ciReadState'

/**
 * Why the platform released PROD or is holding it for the repository on screen: its newest judgement of the PROD head-release loop
 * (2026-11-22, LAW-8: the reasons were in the ledger and nothing showed them). Not read is not none.
 */
export function ProdJudgement({ repo }: { repo: string }) {
  const read = useProdJudgements()
  if (read.isPending) return null
  if (read.data == null) return <ReadFailed title="Couldn't read the PROD release loop" sentence="Why PROD is held could not be read" error={read.error} onRetry={() => void read.refetch()} />
  // The repository on screen's own judgements (each records the repo it judged); older records without one are none's.
  const { mine, unattributed } = judgementsFor(read.data, repo)
  const last = mine[0]
  if (last == null) return <p className="m-0 text-xs text-[var(--muted-foreground)]" data-testid="ci-prod-judgement-none">{judgementNone(read.data, repo, unattributed)}</p>
  const { title, facts, word, failing, reasons, text, quiet } = judgementView(read.data, last)
  return (
    <section aria-label="PROD release" className={`min-w-0 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card-fill)] p-3 ${word === 'degraded' ? 'border-l-4 border-l-[var(--color-lamp-yellow)]' : ''}`} data-testid="ci-prod-judgement">
      <h3 className="m-0 mb-1 flex flex-wrap items-center gap-2 text-[13px] font-semibold [overflow-wrap:anywhere]"><StatusChip status={word} /><span>{title}</span></h3>
      {quiet
        ? <details className="text-xs text-[var(--muted-foreground)]"><summary className="flex min-h-10 cursor-pointer items-center">When it was judged</summary><p className="m-0">{facts}</p></details>
        : <p className="m-0 mb-1 text-xs text-[var(--muted-foreground)]">{facts}</p>}
      {failing.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
          {failing.map(c => (
            <li key={c} className="min-w-0 [overflow-wrap:anywhere]" data-testid={`ci-prod-failing-${c}`} title={c}>{conditionWords(c)}{reasons[c] ? `: ${reasons[c]}` : ''}</li>
          ))}
        </ul>
      )}
      {text && <p className="m-0 text-xs [overflow-wrap:anywhere]">{text}</p>}
    </section>
  )
}
