import { useState } from 'react'
import {
  CompareBars, FlowRiver, InfoDot, MetricGrid, MetricTile, ReadingRow, ReadingRows, Section, SectionPage, SegmentControl, StepGroup, StepGroups, StopLines, Verdict, WeekLines,
} from '@bifrost/ui'
import { briefHash, type BriefSpec, type CiSectionId } from './briefSpec'
import { CI_SECTION_TITLES, breakable, type CiPage, type CiSeries } from './ciPage'
import { secondsText } from './briefCells'
import { defineBlocks } from './blockRegistry'

/** The registered blocks this module draws (console/ui-blocks.json). */
defineBlocks('ci-glance', 'ci-worse', 'ci-pipelines', 'ci-trend', 'ci-flow', 'ci-failed-steps')

/*
 * The CI page drawn: six sections of bifrost-ui reading parts. Each section links to itself alone (part=<id>); shown
 * alone it sits under a small page head with the way back to the whole page. Layout: one column, and from 1100px of
 * the page's own width seven and five twelfths, the wide sections across both.
 */

const WIDE: ReadonlySet<CiSectionId> = new Set(['glance', 'trend', 'flow', 'failures'])

function alone(spec: BriefSpec, id: CiSectionId | null): string {
  return briefHash({ ...spec, ciPart: id == null ? null : [id] })
}

function Glance({ page, spec, only }: { page: CiPage; spec: BriefSpec; only: boolean }) {
  return (
    <Section id="glance" title={CI_SECTION_TITLES.glance} meta={page.tilesMeta} info="Each tile: this window's reading and the same reading of the window before; the small line, the days of both. Its own i says how it is counted." {...(only ? {} : { aloneHref: alone(spec, 'glance') })}>
      <Verdict tone={page.verdict.tone} {...(page.verdict.detail ? { detail: page.verdict.detail } : {})}>
        <b>{page.verdict.strong}</b>{page.verdict.rest}
      </Verdict>
      <MetricGrid count={4}>
        {page.tiles.map(t => (
          <MetricTile
            key={t.key}
            label={t.label}
            {...(t.value == null ? { notMeasured: true, sub: t.why, shortSub: 'not measured' } : { value: t.value, sub: t.sub, shortSub: t.shortSub })}
            {...(t.delta ? { delta: t.delta } : {})}
            {...(t.tone ? { tone: t.tone } : {})}
            {...(t.spark ? { spark: t.spark } : {})}
            info={t.info}
          />
        ))}
      </MetricGrid>
    </Section>
  )
}

function Worse({ page, spec, only }: { page: CiPage; spec: BriefSpec; only: boolean }) {
  const { items, more, empty, nowLabel, beforeLabel } = page.worse
  return (
    <Section id="worse" title={CI_SECTION_TITLES.worse} meta={`failed runs of a step, its tests under it, ${nowLabel} against ${beforeLabel}`} info={page.method[2]} {...(only ? {} : { aloneHref: alone(spec, 'worse') })}>
      {items.length === 0 ? <p className="ci-empty">{empty}</p> : (
        <CompareBars nowLabel={nowLabel} beforeLabel={beforeLabel} items={items.map(i => ({ key: i.key, where: i.where, name: breakable(i.name), now: i.now, before: i.before }))} {...(more > 0 ? { more: { count: more, href: only ? alone(spec, 'failures') : '#sec-failures' } } : {})} />
      )}
    </Section>
  )
}

function Pipelines({ page, spec, only }: { page: CiPage; spec: BriefSpec; only: boolean }) {
  const { rows, empty } = page.pipelines
  return (
    <Section id="pipelines" title={CI_SECTION_TITLES.pipelines} meta={`${spec.days} day${spec.days === 1 ? '' : 's'}, one row each; tap for the failed steps`} info="Runs: runs that finished in the window. Success and median: the change is against the window before (points; time). Queue: the median wait of that pipeline's ci-* runs. Under the name: the step that failed most." {...(only ? {} : { aloneHref: alone(spec, 'pipelines') })}>
      {rows.length === 0 ? <p className="ci-empty">{empty}</p> : (
        <ReadingRows
          nameLabel="Pipeline"
          columns={[
            { key: 'runs', label: 'Runs', width: 'minmax(110px, 1fr)', start: true },
            { key: 'ok', label: 'Success', width: '118px' },
            { key: 'p50', label: 'Median', width: '128px' },
            { key: 'q', label: 'Queue', width: '80px' },
          ]}
        >
          {rows.map(p => (
            <ReadingRow
              key={p.name}
              name={p.name}
              {...(p.most ? { sub: `most: ${p.most}` } : {})}
              worse={p.worse}
              {...(p.failed ? { detail: p.failed } : {})}
              cells={[
                { key: 'runs', value: p.runs == null ? '–' : p.runs.toLocaleString('en-US'), share: p.runsShare, label: 'runs' },
                { key: 'ok', value: p.success, ...(p.successDelta ? { delta: p.successDelta.text, deltaTone: p.successDelta.worse ? 'worse' as const : 'quiet' as const } : {}), label: 'success' },
                { key: 'p50', value: p.median, ...(p.medianDelta ? { delta: p.medianDelta.text, deltaTone: p.medianDelta.worse ? 'worse' as const : 'quiet' as const } : {}), label: 'median' },
                { key: 'q', value: p.queue, label: 'queue' },
              ]}
            />
          ))}
        </ReadingRows>
      )}
    </Section>
  )
}

type Metric = 'success' | 'time' | 'fail'

function Trend({ page, spec, only }: { page: CiPage; spec: BriefSpec; only: boolean }) {
  const [metric, setMetric] = useState<Metric>('success')
  const t = page.trend
  // A pipeline with no per-day record in either window has nothing to draw: it is named under the charts instead.
  const sets: CiSeries[] = t[metric].filter(x => x.values.some(v => v != null))
  const blank = t[metric].filter(x => !sets.includes(x)).map(x => x.name)
  const fmt = metric === 'success' ? (v: number) => `${Math.round(v)}%` : metric === 'time' ? secondsText : (v: number) => String(Math.round(v))
  const label = metric === 'success' ? 'success' : metric === 'time' ? 'median run time' : 'failed steps'
  return (
    <Section
      id="trend" title={CI_SECTION_TITLES.trend}
      meta={`this window solid, the one before dashed · a ring: too few runs · a gap: no record · top left: the top of the scale`}
      info={page.method[6]}
      {...(only ? {} : { aloneHref: alone(spec, 'trend') })}
      tools={<SegmentControl value={metric} onChange={v => setMetric(v as Metric)} options={[{ value: 'success', label: 'Success' }, { value: 'time', label: 'Run time' }, { value: 'fail', label: 'Failures' }]} ariaLabel="What the small charts show" />}
    >
      {t.why ? <p className="ci-empty">{t.why}</p> : sets.length === 0 ? <p className="ci-empty">no pipeline has a reading for this</p> : (
        <WeekLines
          label={label}
          days={t.days}
          {...(metric === 'success' ? { floor: Math.max(0, Math.min(80, ...sets.flatMap(s => s.values.filter((v): v is number => typeof v === 'number')).map(v => Math.floor(v / 10) * 10))) } : {})}
          format={fmt}
          ticks={t.ticks}
          series={sets.map(s => ({ key: s.key, name: s.name, values: s.values, summary: <b>{s.summary}</b> }))}
        />
      )}
      {!t.why && blank.length ? <p className="ci-more ci-quiet">No day with a record: {blank.join(', ')}</p> : null}
    </Section>
  )
}

function Flow({ page, spec, only }: { page: CiPage; spec: BriefSpec; only: boolean }) {
  const f = page.flow
  return (
    <Section id="flow" title={CI_SECTION_TITLES.flow} meta={f.meta} info={page.method[5]} {...(only ? {} : { aloneHref: alone(spec, 'flow') })}>
      <FlowRiver stops={f.stops.map(s => ({ key: s.key, name: s.name, value: s.value, note: s.note, ...(s.tone ? { tone: s.tone } : {}) }))} />
      {f.lines.length ? <StopLines lines={f.lines} /> : null}
      <p className="ci-more"><a href="#brief?b=services-reach">Open every place{f.more > 0 ? ` (${f.more} more behind)` : ''}</a></p>
    </Section>
  )
}

function Failures({ page, spec, only }: { page: CiPage; spec: BriefSpec; only: boolean }) {
  const f = page.failures
  return (
    <Section id="failures" title={CI_SECTION_TITLES.failures} meta={`failed runs by step, ${spec.days} day${spec.days === 1 ? '' : 's'}; tests under their step`} info={page.method[3]} {...(only ? {} : { aloneHref: alone(spec, 'failures') })}>
      {f.groups.length === 0 ? <p className="ci-empty">{f.empty}</p> : (
        <StepGroups>
          {f.groups.map(g => <StepGroup key={g.name} name={g.name} steps={g.steps} scale={f.scale} />)}
        </StepGroups>
      )}
    </Section>
  )
}

const DRAW: Record<CiSectionId, (p: { page: CiPage; spec: BriefSpec; only: boolean }) => React.JSX.Element> = {
  glance: Glance, worse: Worse, pipelines: Pipelines, trend: Trend, flow: Flow, failures: Failures,
}

/** The page's order on a wide screen puts Pipelines (seven twelfths) beside Got worse (five); on a narrow one Got worse
 *  comes right after the tiles, so a phone's first screen has the verdict, the tiles and what rose most. */
const ORDER: CiSectionId[] = ['glance', 'worse', 'pipelines', 'trend', 'flow', 'failures']

export function CiDrawing({ page, spec, read }: { page: CiPage; spec: BriefSpec; read: string }) {
  if (page.failed) return <div className="ci-page-failed"><Verdict tone="quiet">{page.failed}</Verdict>{page.details.length ? <Raw details={page.details} /> : null}</div>
  const shown = ORDER.filter(id => page.sections.includes(id))
  if (shown.length === 1) {
    const Draw = DRAW[shown[0]]
    return (
      <SectionPage topic="CI" title={CI_SECTION_TITLES[shown[0]]} read={read} wholeHref={alone(spec, null)}>
        <Draw page={page} spec={spec} only />
        <Method page={page} />
      </SectionPage>
    )
  }
  return (
    <div className="ci-wrap">
      <div className="ci-grid">
        {shown.map(id => {
          const Draw = DRAW[id]
          return <div key={id} className={`ci-cell ci-cell-${id}`} {...(WIDE.has(id) ? { 'data-wide': '' } : {})}><Draw page={page} spec={spec} only={false} /></div>
        })}
      </div>
      <Method page={page} />
    </div>
  )
}

function Method({ page }: { page: CiPage }) {
  return (
    <details className="brief-method ci-method">
      <summary>How it is measured</summary>
      {page.method.map(m => <p key={m} className="brief-source">{m}</p>)}
      {page.details.length ? <Raw details={page.details} /> : null}
    </details>
  )
}

function Raw({ details }: { details: string[] }) {
  return (
    <p className="brief-source brief-raw">
      The error as read <InfoDot label="The error as read">{details.map(d => <span key={d} className="brief-raw-text">{d}</span>)}</InfoDot>
    </p>
  )
}
