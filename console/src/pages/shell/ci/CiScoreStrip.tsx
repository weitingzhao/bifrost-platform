import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SectionBand, StatusChip } from '@bifrost/ui'
import { fetchCiScorecard, type CiScoreItem } from '@/api/ciScorecard'
import { formatInstant } from '@/pages/shell/releases/releaseView'
import { scoreRows } from './ciPageModel'
import { ReadFailed, ReadLoading, ReadStale } from './ciReadState'
import { errorText, scoreWord } from './ciStatusWords'

/*
 * Work > CI > Three-day scores: the platform's scorecard as a section. A failing item is a chip with its name, an ok
 * one a green dot, an unknown (unmeasured) one a hollow dot; every item is a 40px target. Clicking one opens its value
 * and its pass line. The verdicts and numbers are the platform's; nothing is scored here.
 *
 * The section's band and body are siblings, so the strip is placed directly among the page's other sections.
 */

const DOT = 'inline-block size-3 flex-none rounded-full'
const HIT = 'relative inline-flex size-6 items-center justify-center rounded-full after:absolute after:-inset-2 after:content-[\'\'] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]'

export function CiScoreStrip() {
  const score = useQuery({ queryKey: ['ci', 'scorecard'], queryFn: ({ signal }) => fetchCiScorecard(signal), refetchInterval: 600_000 })
  const [open, setOpen] = useState('')
  const error = errorText(score.error)
  const data = score.data
  const rows = data ? scoreRows(data) : []
  const picked = rows.flatMap(row => row.items.map(item => ({ row, item }))).find(({ row, item }) => `${row.id}/${item.id}` === open)
  const button = (rowId: string, rowName: string, item: CiScoreItem) => {
    const key = `${rowId}/${item.id}`
    const word = scoreWord(item.verdict)
    const toggle = () => setOpen(open === key ? '' : key)
    const common = { 'data-testid': `ci-score-${rowId}-${item.id}`, 'data-verdict': item.verdict, 'aria-pressed': open === key }
    if (word === 'failing') {
      return <button key={key} type="button" {...common} aria-label={`${rowName} · ${item.label}: failing`} onClick={toggle}
        className="relative inline-flex items-center rounded-full after:absolute after:-inset-y-2 after:inset-x-0 after:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
        <StatusChip status="failing">{item.label}</StatusChip>
      </button>
    }
    return <button key={key} type="button" {...common} title={`${item.label}: ${word}`} aria-label={`${rowName} · ${item.label}: ${word}`} onClick={toggle} className={HIT}>
      <span className={DOT} style={word === 'ok' ? { background: 'var(--color-lamp-green)' } : { border: '2px solid var(--color-lamp-gray)' }} />
    </button>
  }
  return <>
    <SectionBand id="ci-scores" persistKey="console:work:ci" title="Three-day scores" className="mt-1 min-h-10 lg:mt-3"
      meta={data ? `${data.window_days} days · read ${formatInstant(data.generated_at)}` : undefined}
      note="The platform's scorecard over the days it names; it can be failing while the answer about right now is ok." />
    <section aria-label="Three-day scores" className="flex min-w-0 flex-col gap-3 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card-fill)] p-3 sm:p-4">
      {error != null && (data != null
        ? <ReadStale sentence={`The CI scorecard could not be read: ${error}. The scores shown are the last ones read.`} onRetry={() => void score.refetch()} />
        : <ReadFailed title="Couldn't read the CI scorecard" sentence={`The CI scorecard could not be read: ${error}. The scores are not known.`} error={score.error} onRetry={() => void score.refetch()} />)}
      {data == null && error == null && <ReadLoading what="the CI scorecard" rows={2} />}
      {rows.length > 0 && <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {rows.map(row => (
          <div key={row.id} data-testid={`ci-score-row-${row.id}`} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <span>{row.name}</span>
            {row.items.map(item => button(row.id, row.name, item))}
          </div>
        ))}
      </div>}
      {picked && data && (
        <div data-testid="ci-score-detail" className="flex min-w-0 flex-col gap-1 border-t border-[var(--table-rule)] pt-3 text-sm [overflow-wrap:anywhere]">
          <span className="flex flex-wrap items-center gap-x-1 gap-y-1">
            <b className="font-semibold">{picked.item.label}</b>{` · ${picked.row.name} · `}<StatusChip status={scoreWord(picked.item.verdict)} />
            {` · ${picked.item.verdict === 'unmeasured' ? 'not measured · ' : ''}${picked.item.value}`}
          </span>
          <span className="block text-xs text-[var(--muted-foreground)]">
            {`Pass line: ${data.standards.find(s => s.id === picked.item.id)?.pass_when ?? 'not published for this item'} · ${picked.item.samples} samples · runs completed in the last ${data.window_days} days · read ${formatInstant(data.generated_at)}`}
          </span>
        </div>
      )}
    </section>
  </>
}
