import type { ReactNode } from 'react'
import type { Step } from './ciPageModel'

/*
 * Work > CI > the first screen: how to read the page in one quiet row, and the pipeline CI › Land › STG › PROD with
 * the run in flight lit on the step it is at. Under each stage hang the facts the page could compute; one it could not
 * is not drawn here (it is named under "Not measured"). The answer about right now is the page's PageAnswer.
 */

const GUIDE: [string, ReactNode][] = [
  ['What is CI doing now, where is it stuck, is it good?', <>verdict line and pipeline strip → click the lit step → its bar opens in <i className="not-italic text-[var(--primary)]">By time</i></>],
  ['If this domain changes, whose tests move, and how long?', <><i className="not-italic text-[var(--primary)]">By dependency</i> → click the domain → it stays selected in By domain and By time; to see exactly which packages a run tested, click its bar in By time → the run panel</>],
  ['Did CI get faster or slower, and in which part?', <><i className="not-italic text-[var(--primary)]">By time</i> → long and red bars stand out → click one → its phases in numbers; the score strip has the verdicts over its window</>],
]

export function CiGuide() {
  return (
    <details className="group/guide min-w-0 rounded-[var(--card-radius)] border border-[var(--card-border)] px-3 text-xs text-[var(--muted-foreground)]" data-testid="ci-guide">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="inline-block w-3 transition-transform group-open/guide:rotate-90">▸</span>
        How to read this page: three questions, each answered by look → click → next layer
      </summary>
      <ol className="m-0 grid list-none gap-2 p-0 pb-3 lg:grid-cols-3">
        {GUIDE.map(([question, answer], i) => (
          <li key={question} className="min-w-0 border-l-2 border-[var(--primary)] pl-2">
            <span className="font-semibold text-[var(--foreground)]">{`${i + 1} · ${question}`}</span>
            <span className="mt-1 block">{answer}</span>
          </li>
        ))}
      </ol>
      <p className="m-0 pb-3">The answer at the top (ok / degraded / failing) is about right now: is anything stuck or red at this moment, and who it waits for. The three-day scores judge the days they name — they can be red while the answer is ok.</p>
    </details>
  )
}

export type Fact = { label: string; text: string }
export type Stage = {
  id: string
  title: string
  /** A CSS colour for the title; the environment's, when the stage is one. */
  color?: string
  median: string | null
  steps: Step[]
  where: ReactNode
  facts: Fact[]
  onClickNow?: () => void
}

const STEP: Record<Step['state'], string> = {
  done: 'bg-[color-mix(in_srgb,var(--color-lamp-green)_24%,transparent)] text-[var(--foreground)]',
  now: 'bg-[var(--primary)] font-semibold text-[var(--primary-foreground)] motion-safe:animate-pulse',
  failed: 'bg-[color-mix(in_srgb,var(--color-lamp-red)_30%,transparent)] font-semibold text-[var(--foreground)]',
  skip: 'border border-dashed border-[var(--card-border)] text-[var(--muted-foreground)]',
  idle: 'bg-[color-mix(in_srgb,var(--foreground)_7%,transparent)] text-[var(--muted-foreground)]',
}

/** The pipeline CI › Land › STG › PROD: under each stage its steps, where the change is, and the facts computed. */
export function CiStages({ stages }: { stages: Stage[] }) {
  if (stages.length === 0) return null
  return (
    <section aria-label="Pipeline" className="grid min-w-0 gap-4 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card-fill)] p-3 sm:p-4 lg:grid-cols-4 lg:gap-0">
      {stages.map((stage, i) => (
        <div key={stage.id} data-testid={`ci-stage-${stage.id}`} className={`relative min-w-0 lg:pr-3 ${i > 0 ? 'border-t border-[var(--table-rule)] pt-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0' : ''}`}>
          {i > 0 && <span aria-hidden="true" className="sr-only">›</span>}
          <h3 className="m-0 flex flex-wrap items-baseline gap-2 text-[13px] font-semibold" style={stage.color ? { color: stage.color } : undefined}>
            {stage.title}{stage.median && <small className="text-xs font-normal text-[var(--muted-foreground)]">{stage.median}</small>}
          </h3>
          {stage.steps.length > 0 && <div className="my-2 flex flex-wrap gap-1">
            {stage.steps.map(step => {
              const className = `flex h-8 min-w-12 flex-1 items-center justify-center whitespace-nowrap rounded-[var(--control-radius)] px-2 text-xs ${STEP[step.state]}`
              // The lit step is a button: its 32px face reaches 40px with an invisible margin of 4px above and below.
              return step.state === 'now' && stage.onClickNow
                ? <button key={step.label} type="button" title={`${step.title}: running — open its bar in By time`} data-state={step.state} className={`${className} relative !min-h-0 cursor-pointer after:absolute after:-inset-y-1 after:inset-x-0 after:content-['']`} onClick={stage.onClickNow}>{step.label}</button>
                : <div key={step.label} title={`${step.title}: ${step.state}`} data-state={step.state} className={className}>{step.label}</div>
            })}
          </div>}
          {stage.where != null && stage.where !== '' && <div className="mt-1 text-xs [overflow-wrap:anywhere]">{stage.where}</div>}
          {stage.facts.length > 0 && <div className="mt-2 flex flex-col gap-1">
            {stage.facts.map(fact => <div key={fact.label} className="border-l-2 border-[var(--table-rule)] pl-2 text-xs text-[var(--muted-foreground)]"><b className="font-medium text-[var(--foreground)]">{`${fact.label}:`}</b>{` ${fact.text}`}</div>)}
          </div>}
        </div>
      ))}
    </section>
  )
}
