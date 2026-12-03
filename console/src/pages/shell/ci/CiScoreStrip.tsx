import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SectionBand, StatusChip } from '@bifrost/ui'
import { fetchCiScorecard } from '@/api/ciScorecard'
import { formatInstant } from '@/pages/shell/releases/releaseView'
import { scoreRows } from './ciPageModel'
import { ReadFailed, ReadLoading, ReadStale } from './ciReadState'
import { errorText, scoreWord } from './ciStatusWords'

/*
 * Work > CI > Three-day scores: the platform's scorecard as a section. One card per repository (and one for CI itself),
 * one row per item: its name, its verdict written the same way for every outcome (the status word), and its number.
 * The scorecard gives one verdict per item over its window (window_days), not one per day, so there is no day column.
 * A row is a 40px target; pressing it opens the item's pass line under it. The verdicts and numbers are the platform's.
 *
 * The section's band and body are siblings, so the strip is placed directly among the page's other sections.
 */

export function CiScoreStrip() {
  const score = useQuery({ queryKey: ['ci', 'scorecard'], queryFn: ({ signal }) => fetchCiScorecard(signal), refetchInterval: 600_000 })
  const [open, setOpen] = useState('')
  const error = errorText(score.error)
  const data = score.data
  const rows = data ? scoreRows(data) : []
  return <>
    <SectionBand id="ci-scores" persistKey="console:work:ci" title="Three-day scores" className="mt-1 min-h-10 lg:mt-3"
      meta={data ? `${data.window_days} days · read ${formatInstant(data.generated_at)}` : undefined}
      note="The platform's scorecard: one verdict per item over the days it names (not one per day); it can be failing while the answer about right now is ok." />
    <section aria-label="Three-day scores" className="flex min-w-0 flex-col gap-3 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card-fill)] p-3 sm:p-4">
      {error != null && (data != null
        ? <ReadStale sentence={`The CI scorecard could not be read: ${error}. The scores shown are the last ones read.`} onRetry={() => void score.refetch()} />
        : <ReadFailed title="Couldn't read the CI scorecard" sentence={`The CI scorecard could not be read: ${error}. The scores are not known.`} error={score.error} onRetry={() => void score.refetch()} />)}
      {data == null && error == null && <ReadLoading what="the CI scorecard" rows={2} />}
      {rows.length > 0 && data && <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {rows.map(row => (
          <div key={row.id} data-testid={`ci-score-row-${row.id}`} className="flex min-w-0 flex-col rounded-[var(--card-radius)] border border-[var(--card-border)]">
            <h3 className="m-0 border-b border-[var(--table-rule)] px-3 py-2 text-[13px] font-semibold [overflow-wrap:anywhere]">{row.name}</h3>
            <ul className="m-0 flex list-none flex-col p-0">
              {row.items.map(item => {
                const key = `${row.id}/${item.id}`
                const word = scoreWord(item.verdict)
                const isOpen = open === key
                return (
                  <li key={key} className="min-w-0 border-b border-[var(--table-rule)] last:border-b-0">
                    <button type="button" data-testid={`ci-score-${row.id}-${item.id}`} data-verdict={item.verdict} aria-expanded={isOpen}
                      aria-label={`${row.name} · ${item.label}: ${word}`} onClick={() => setOpen(isOpen ? '' : key)}
                      className="flex min-h-10 w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ring)]">
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.label}</span>
                      <StatusChip status={word} />
                      {/* The value wraps under the name on a phone and sits at the end on a desk; it is never cut. */}
                      <span className="w-full text-xs text-[var(--muted-foreground)] [overflow-wrap:anywhere] sm:w-auto sm:max-w-[50%] sm:text-right">{item.verdict === 'unmeasured' ? 'not measured' : item.value}</span>
                    </button>
                    {isOpen && (
                      <div data-testid="ci-score-detail" className="flex min-w-0 flex-col gap-1 px-3 pb-2 text-xs [overflow-wrap:anywhere]">
                        <span>{`${item.label} · ${row.name} · ${word} · ${item.verdict === 'unmeasured' ? 'not measured · ' : ''}${item.value}`}</span>
                        <span className="text-[var(--muted-foreground)]">
                          {`Pass line: ${data.standards.find(s => s.id === item.id)?.pass_when ?? 'not published for this item'} · ${item.samples} samples · runs completed in the last ${data.window_days} days · read ${formatInstant(data.generated_at)}`}
                        </span>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>}
    </section>
  </>
}
