import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { PageAnswer, SectionBand, type PageAnswerAction, type PageAnswerCause, type PageAnswerStatus, type PageAnswerView } from '@bifrost/ui'
import { CI_CHANGES_MAX, fetchCiChanges, fetchCiDomains } from '@/api/ciDomains'
import { fetchCiScorecard } from '@/api/ciScorecard'
import { fetchCITimings, type TimingRun } from '@/api/ciTimings'
import { fetchDeliveryPipelines, fetchReleaseWindow, fetchSupplyChain } from '@/api/delivery'
import { fetchReleaseRecords } from '@/api/releases'
import { RELEASE_RECORD_LIMIT, formatInstant } from '@/pages/shell/releases/releaseView'
import { fetchReleasePolicy } from '@/api/releasePolicy'
import { fetchUnitsConfig, fetchUnitsRuns } from '@/api/units'
import { CiDependencyGraph } from './CiDependencyGraph'
import { CI_RUNS_LIMIT, CiDetails, CiWideFolds, Fold } from './CiDetails'
import { CiDomainCards } from './CiDomainCards'
import { CiGuide, CiStages, type Stage } from './CiFirstScreen'
import { ReadFailed, ReadLoading } from './ciReadState'
import { LEVEL_WORD, errorText, isSignedOut } from './ciStatusWords'
import { CiRunPanel } from './CiRunPanel'
import { CiScoreStrip } from './CiScoreStrip'
import { CiTimeline } from './CiTimeline'
import { OpenRegressions } from './OpenRegressions'
import { CicdDrift } from './CicdDrift'
import { PinLag } from './PinLag'
import { ProdJudgement } from './ProdJudgement'
import {
  changeMap, ciSteps, defaultRepo, deliveryChainOf, deliveryPipelinesFor, domainCards, hhmm, inFlightOf, landedCommits, lastSucceeded, leftOutFact, median24h, notMeasured, ownRuns, placeLabel, selectiveFact,
  stageMedian, stageRuns, stageSteps, startsAfterMain, touchedRuns, verdict, type DeliveryStage,
} from './ciPageModel'
import { runCommit } from './timingModel'
import { judgementCause, regressionCause, useOpenRegressions, useProdJudgements } from './ciAnswerCauses'
import { useNarrow } from './useNarrow'

/*
 * Work > CI (read-only), in the Console layout rules v0. Top to bottom: the page's answer about right now (PageAnswer:
 * lamp, one of ok / degraded / failing / unknown, the sentence, its causes); how to read the page, folded; the project;
 * then sections that fold (SectionBand): the pipeline CI › Land › STG › PROD, the three-day scores, the runs arranged
 * by time, by domain or by dependency with ONE selection (domain, run) shared by all three and by the details, and the
 * details: what the page could not measure, in one folded list, and the tables, each folded.
 *
 * Every number is computed from a read named beside it in ciPageModel.ts. A fact no read answers is not drawn: it is
 * named under "Not measured". Not read is not none: a read that failed is said, never drawn as empty.
 */

const MUTED = 'text-[var(--muted-foreground)]'
const CARD = 'min-w-0 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card-fill)] p-3 sm:p-4'
/** Layout rules v0 on this page: the flat card's 12px radius and the 8px control radius. */
const V0: CSSProperties = { ['--card-radius' as string]: '12px', ['--control-radius' as string]: '8px' }
/** Sections are 16px apart on a phone and 24px on a desk (the page's 12px gap plus the band's margin); a band sits 12px over its body. */
const BAND = { persistKey: 'console:work:ci', className: 'mt-1 min-h-10 lg:mt-3' } as const

const newestFirst = (runs: TimingRun[] | undefined) => [...(runs ?? [])].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))

type View = 'time' | 'domain' | 'dep'
const VIEWS: [View, string][] = [['time', 'By time'], ['domain', 'By domain'], ['dep', 'By dependency']]

export function CiSection() {
  const projects = useQuery({ queryKey: ['cockpit', 'supply-chain'], queryFn: fetchSupplyChain })
  // tracked_repos are the repositories the cluster's Pipelines clone; unread, the platform says why instead of a list.
  const reposUnread = projects.data?.tracked_repos_error || null
  const repos = reposUnread != null ? undefined : projects.data?.tracked_repos
  const [pickedRepo, setPickedRepo] = useState('')
  const pipelinesRead = useQuery({ queryKey: ['delivery', 'pipelines'], queryFn: fetchDeliveryPipelines, staleTime: 60_000 })
  // Until the pipelines are read (or their read failed) the page does not guess which project to open on.
  const repo = repos?.includes(pickedRepo) ? pickedRepo : repos && !pipelinesRead.isPending ? defaultRepo(repos, pipelinesRead.data?.pipelines) : undefined
  const [view, setView] = useState<View>('time')
  const [domain, setDomain] = useState('')
  const [run, setRun] = useState('')
  // This repository's STG and PROD delivery pipelines, from the release rules and the pipelines' repositories.
  const rulesRead = useQuery({ queryKey: ['releases', 'records', RELEASE_RECORD_LIMIT], queryFn: () => fetchReleaseRecords(RELEASE_RECORD_LIMIT), staleTime: 60_000 })
  const delivery = deliveryPipelinesFor(repo, rulesRead.data?.status.rule_list, pipelinesRead.data?.pipelines)
  const delivers = delivery.stg != null || delivery.prod != null
  // The landing pipeline is the one the platform says lands (kind land); this repository lands through it when its lands list names it.
  const landPipeline = pipelinesRead.data?.pipelines.find(p => p.kind === 'land')
  const landsHere = landPipeline != null && (landPipeline.lands ?? []).some(l => l.repo === repo)

  const config = useQuery({ queryKey: ['units', 'config', repo], queryFn: ({ signal }) => fetchUnitsConfig(repo!, signal), enabled: !!repo, staleTime: 60_000 })
  const history = useQuery({ queryKey: ['units', 'runs', repo], queryFn: ({ signal }) => fetchUnitsRuns(repo!, signal, CI_RUNS_LIMIT), enabled: !!repo, refetchInterval: 30_000 })
  const asOf = history.data?.as_of ?? ''
  // The pipeline most of the runs that tested themselves are of: its detailed records carry what each run tested.
  const ciPipeline = useMemo(() => {
    const count = new Map<string, number>()
    for (const r of history.data?.runs ?? []) if (!r.tested_by && r.pipeline) count.set(r.pipeline, (count.get(r.pipeline) ?? 0) + 1)
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  }, [history.data])
  const timings = (pipeline: string, enabled: boolean, forRepo?: string) => ({
    queryKey: ['ci-timings', pipeline, forRepo ?? ''], queryFn: ({ signal }: { signal: AbortSignal }) => fetchCITimings(pipeline, undefined, signal, forRepo), enabled, staleTime: 30_000, refetchInterval: 30_000,
  })
  const ciDetail = useQuery(timings(ciPipeline, ciPipeline !== ''))
  const chain = repo ? deliveryChainOf(repo, ciPipeline, pipelinesRead.data, delivery) : undefined
  const land = useQuery(timings(landPipeline?.name ?? '', delivers && landsHere, repo))
  const stg = useQuery(timings(delivery.stg ?? '', delivery.stg != null))
  const prod = useQuery(timings(delivery.prod ?? '', delivery.prod != null))
  const windowRead = useQuery({ queryKey: ['ci', 'release-window'], queryFn: fetchReleaseWindow, refetchInterval: 30_000 })
  const policy = useQuery({ queryKey: ['ci', 'release-policy'], queryFn: fetchReleasePolicy, enabled: delivers, staleTime: 60_000 })
  // The strip reads the scorecard; the same read (one key, one fetch) names its unmeasured items below.
  const score = useQuery({ queryKey: ['ci', 'scorecard'], queryFn: ({ signal }) => fetchCiScorecard(signal), refetchInterval: 600_000 })
  const graph = useQuery({ queryKey: ['ci', 'domains', repo], queryFn: ({ signal }) => fetchCiDomains(repo!, signal), enabled: !!repo, staleTime: 60_000, retry: false,
    // While a newer graph is being read the page shows the last one and asks again shortly; otherwise once a minute.
    refetchInterval: query => (query.state.data?.refreshing ? 5_000 : 60_000) })

  const runs = useMemo(() => ownRuns(history.data?.runs ?? [], asOf, ciDetail.data?.runs), [history.data, asOf, ciDetail.data])
  const commits = useMemo(() => [...new Set(runs.map(r => r.commit))].slice(0, CI_CHANGES_MAX), [runs])
  const changesRead = useQuery({
    queryKey: ['ci', 'changes', repo, commits.join(',')], queryFn: ({ signal }) => fetchCiChanges(repo!, commits, signal),
    enabled: !!repo && graph.data?.measured === true && commits.length > 0, staleTime: 10 * 60_000, retry: false, placeholderData: keepPreviousData,
  })
  const changes = useMemo(() => changeMap(changesRead.data?.repo === repo ? changesRead.data?.changes : undefined), [changesRead.data, repo])

  const narrow = useNarrow()
  // Read here as well as by their cards (one key, one fetch): on a phone they are causes of the answer.
  const regressions = useOpenRegressions(repo ?? '', narrow)
  // Each judgement records the repository it judged: the one on screen reads its own (older records read as none's).
  const judgements = useProdJudgements(narrow && !!repo)
  const pickRepo = (name: string) => { setPickedRepo(name); setDomain(''); setRun('') }
  const selectedRun = runs.find(r => r.name === run)
  const landRuns = newestFirst(land.data?.runs), stgRuns = newestFirst(stg.data?.runs), prodRuns = newestFirst(prod.data?.runs)

  // ── The verdict and the pipeline strip ──
  const deliveries: DeliveryStage[] = delivers ? [{ label: 'STG delivery', runs: stageRuns(stgRuns) }, { label: 'PROD delivery', runs: stageRuns(prodRuns) }] : []
  const now = history.data == null ? null : verdict({
    runs, asOf, mainHead: config.data?.commit, landed: delivers && land.data ? landedCommits(landRuns) : undefined, deliveries,
    window: windowRead.data == null ? undefined : windowRead.data.open && windowRead.data.window ? { who: windowRead.data.window.who, what: windowRead.data.window.what, expires_at: windowRead.data.window.expires_at } : null,
  })
  const flying = runs.filter(r => r.running)
  const reference = history.data?.runs.find(r => r.name === flying[0]?.name)
  const openInTime = (name: string) => { setRun(name); setView('time') }
  const stages: Stage[] = []
  if (history.data) {
    const typical = median24h(runs, asOf)
    const lastDone = runs.find(r => r.ok != null)
    const selective = selectiveFact(runs)
    const leftOut = leftOutFact(runs)
    stages.push({
      id: 'ci', title: 'CI', median: typical != null ? `median ${Math.round(typical)} s a run · last 24 h` : null, steps: ciSteps(history.data.runs, reference),
      where: flying.length > 0
        ? <>{flying.map(r => <button key={r.name} type="button" className="mr-2 inline-flex min-h-10 items-center font-mono-tabular text-[var(--primary)] underline underline-offset-4" onClick={() => openInTime(r.name)}>{r.sha}</button>)}{flying.length === 1 ? 'is here' : 'are here'}</>
        : lastDone ? <span className={MUTED}>{`idle · last run ${lastDone.sha} ${lastDone.ok ? 'passed' : 'failed'} at ${hhmm(lastDone.at)}`}</span> : <span className={MUTED}>no run retained</span>,
      facts: [
        ...(selective ? [{ label: 'Selective', text: `${selective.selective} of ${selective.known} runs with a reported scope tested only what changed${selective.selectiveMedian != null && selective.fullMedian != null ? ` — median ${Math.round(selective.selectiveMedian)} s against ${Math.round(selective.fullMedian)} s for all of it` : ''}` }] : []),
        ...(leftOut ? [{ label: 'Sides skipped', text: `${leftOut.leftOut} of ${leftOut.reported} runs left a module out (its key was its base's)` }] : []),
      ],
      onClickNow: flying[0] ? () => openInTime(flying[0].name) : undefined,
      summary: flying.length > 0 ? `${flying[0].nowTasks.join(', ') || 'running'} · ${flying.map(r => r.sha).join(', ')}`
        : lastDone ? `idle · last ${lastDone.sha} ${lastDone.ok ? 'passed' : 'failed'} at ${hhmm(lastDone.at)}` : 'no run retained',
      attention: lastDone?.ok === false && flying.length === 0 ? 'failing' : flying.length > 0 ? 'running' : undefined,
    })
  }
  if (delivers) {
    const stageOf = (id: string, title: string, read: typeof land, list: TimingRun[], color?: string): Stage => {
      const m = read.data ? stageMedian(list, read.data.as_of) : { seconds: null, samples: 0 }
      // The newest finished run failed and nothing newer succeeded: the stage is failing (as the verdict reads it).
      const finished = stageRuns(list).find(r => r.status === 'Succeeded' || r.status === 'Failed')
      const failed = finished?.status === 'Failed' ? finished : undefined
      return { id, title, color, median: m.seconds != null ? `median ${Math.round(m.seconds)} s a run · last 24 h` : null, steps: stageSteps(list), where: null, facts: [],
        summary: failed ? `failed${failed.failedTasks.length ? ` in ${failed.failedTasks.join(', ')}` : ''} · ${failed.commit.slice(0, 8) || failed.name}` : '',
        attention: inFlightOf(list) ? 'running' : failed ? 'failing' : undefined }
    }
    const landStage = stageOf('land', 'Land', land, landRuns)
    const merging = inFlightOf(landRuns), merged = lastSucceeded(landRuns)
    const landText = merging ? `merging ${runCommit(merging).slice(0, 8)}` : flying.length > 0 ? 'waits for CI'
      : merged ? `last merged ${runCommit(merged).slice(0, 8)} at ${hhmm(merged.completion_time ?? merged.created_at)}` : ''
    landStage.where = merging ? landText : landText ? <span className={MUTED}>{landText}</span> : null
    landStage.summary ||= landText
    const deliveredText = (list: TimingRun[]) => {
      const going = inFlightOf(list), last = lastSucceeded(list)
      if (going) return `delivering ${runCommit(going).slice(0, 8)}`
      if (!last) return ''
      const commit = runCommit(last)
      return commit !== '' && commit === config.data?.commit ? 'last delivered the head of main' : `last delivered ${commit.slice(0, 8) || last.name}`
    }
    const delivered = (list: TimingRun[]) => {
      const going = inFlightOf(list), last = lastSucceeded(list)
      if (going) return <>delivering <span className="font-mono-tabular text-[var(--primary)]">{runCommit(going).slice(0, 8)}</span></>
      if (!last) return null
      const commit = runCommit(last)
      return commit !== '' && commit === config.data?.commit ? 'last delivered the head of main' : <>last delivered <span className="font-mono-tabular text-[var(--primary)]">{commit.slice(0, 8) || last.name}</span></>
    }
    const stgStage = stageOf('stg', 'STG', stg, stgRuns, 'var(--color-env-stg)')
    stgStage.where = delivered(stgRuns)
    stgStage.summary ||= deliveredText(stgRuns)
    const starts = land.data && stg.data ? startsAfterMain(landRuns, stgRuns) : { seconds: null, samples: 0 }
    if (starts.seconds != null) stgStage.facts.push({ label: 'Starts', text: `median ${Math.round(starts.seconds)} s after main moves (${starts.samples} ${starts.samples === 1 ? 'delivery' : 'deliveries'} whose merge is loaded)` })
    const prodStage = stageOf('prod', 'PROD', prod, prodRuns, 'var(--color-env-prod)')
    prodStage.where = delivered(prodRuns)
    prodStage.summary ||= deliveredText(prodRuns)
    if (policy.data) {
      prodStage.facts.push({ label: 'Policy', text: policy.data.frozen ? `releases are frozen${policy.data.freeze_reason ? `: ${policy.data.freeze_reason}` : ''}`
        : policy.data.valid ? `${policy.data.policy_id ?? 'the signed policy'} is valid for ${Math.floor(policy.data.remaining_seconds / 86400)} more days`
          : 'no valid signed policy: every production release waits for a manual approval' })
    }
    stages.push(landStage, stgStage, prodStage)
  }

  // ── What could not be measured ──
  const unread = [
    ['The pipelines (which project opens first, and its merge and delivery stages)', pipelinesRead.error], ['The release window', windowRead.error], ['Main\'s head and the configuration', config.error], ['The detailed records of the CI pipeline (what each run tested)', ciDetail.error],
    ['The merge runs', land.error], ['The STG deliveries', stg.error], ['The PROD deliveries', prod.error], ['The release policy', policy.error],
    ['Who depends on whom', graph.error], ['What each commit changed', changesRead.error],
  ].filter(([, error]) => error != null).map(([what, error]) => `${what as string}: could not be read (${errorText(error)})`)
  const missing = repo && history.data ? notMeasured({ repo, runs, changes: changesRead.data ? changes : undefined, graph: graph.data, scorecard: score.data, stages: delivers, unread }) : unread

  const cards = graph.data?.measured ? domainCards(graph.data, runs, changes) : []
  const domainsNote = graph.error ? `Who depends on whom could not be read: ${errorText(graph.error)}.`
    : graph.data == null ? 'Reading the domains of main for the first time: every Go file of the repository is read once, which can take a minute. After that the last graph is always shown at once.'
      : !graph.data.measured ? `Domains are not measured for this repository: ${graph.data.note}.` : null
  const projectsError = errorText(projects.error) ?? reposUnread

  // ── The page's answer ──
  const windowCause = now != null && now.window.startsWith('The release window is held') && !(now.step == null && now.waitsFor)
  let answer: { view?: PageAnswerView; text: string; reason?: ReactNode; status?: PageAnswerStatus }
  const alertLine = (text: string, error: unknown) => isSignedOut(error) ? text : <span role="alert">{text}</span>
  if (repos == null) {
    answer = projectsError != null
      ? { view: isSignedOut(projects.error ?? projectsError) ? 'signedout' : 'failed', text: isSignedOut(projects.error ?? projectsError) ? 'Sign in to read CI' : 'Couldn\'t read the projects',
        reason: alertLine(`The list of projects could not be read: ${projectsError}. Which projects have a CI configuration and runs is not known.`, projects.error ?? projectsError) }
      : { view: 'loading', text: 'Reading the projects' }
  } else if (repos.length === 0) answer = { view: 'notwired', text: 'The platform tracks no project' }
  else if (!repo) answer = { view: 'loading', text: 'Reading the pipelines' }
  else if (now == null) {
    const error = errorText(history.error)
    answer = error != null
      ? { view: isSignedOut(history.error) ? 'signedout' : 'failed', text: isSignedOut(history.error) ? 'Sign in to read CI' : 'Couldn\'t read the CI runs',
        reason: alertLine(`The CI runs could not be read: ${error}. What CI is doing now is not known.`, history.error) }
      : { view: 'loading', text: `Reading the CI runs of ${repo}` }
  } else {
    // The headline names the step it waits on; who holds the release window is said once, as a cause — unless the
    // window is all it waits for, and then the headline says it.
    const head = now.level === 'Blocked' ? `${now.level} — waits for ${now.step ?? 'a red run'}`
      : now.step ? `Waits for ${now.step}`
        : now.waitsFor ? `Waits for ${now.waitsFor}`
          : now.level === 'Degraded' ? `${now.reasons[0].charAt(0).toUpperCase()}${now.reasons[0].slice(1)}` : 'Nothing is stuck or red right now'
    answer = { status: LEVEL_WORD[now.level], text: head, reason: windowCause ? now.situation : now.sentence }
  }
  // On a phone the regressions and the PROD loop are rows of the answer's causes instead of cards under the pipeline.
  const causesInAnswer = narrow && now != null
  const extra = causesInAnswer ? [regressionCause(regressions), repo ? judgementCause(judgements, repo) : null].filter((c): c is PageAnswerCause => c != null) : []
  const urgentWord = (c: PageAnswerCause) => c.status === 'failing' || c.status === 'degraded'
  const causes: PageAnswerCause[] = [
    ...(now ? now.reasons.map(text => ({ text, status: LEVEL_WORD[now.level] })) : []),
    ...extra.filter(urgentWord),
    // The holder (a run name or process id) is the expanded part of the window's cause, not its face.
    ...(windowCause && now ? [{ key: 'window', text: windowRead.data?.window?.who
      ? <details><summary className="cursor-pointer">{now.window}</summary><span className="text-xs">held by <span className="font-mono-tabular [overflow-wrap:anywhere]">{windowRead.data.window.who}</span>{windowRead.data.window.what ? ` for ${windowRead.data.window.what}` : ''}</span></details>
      : now.window }] : []),
    ...extra.filter(c => !urgentWord(c)),
  ]
  // Failing and degraded rows are never folded behind "N more".
  const urgent = causes.filter(urgentWord).length
  const actions: PageAnswerAction[] = flying[0] ? [{ label: flying.length === 1 ? 'Show the run in CI' : `Show the newest of ${flying.length} runs in CI`, onClick: () => openInTime(flying[0].name), primary: true }] : []
  const pageAnswer = (
    <PageAnswer answer={answer.text} status={answer.status} view={answer.view} reason={answer.reason} actions={actions}
      causes={causes} maxCauses={Math.max(3, urgent)}
      asOf={now && asOf ? formatInstant(asOf) : undefined} source={now && repo ? `CI, merge and delivery runs of ${repo}` : undefined} />
  )

  const detailsMeta = repo ? `${missing.length} not measured` : undefined
  return (
    <section aria-label="CI" data-layout="v0" style={V0} className="flex min-w-0 flex-col gap-3">
      {now != null ? <div data-testid="ci-verdict" data-level={now.level}>{pageAnswer}</div> : pageAnswer}
      <CiGuide />
      {repos != null && repos.length > 0 && repo && <label className={`flex min-w-0 flex-wrap items-center gap-2 text-xs ${MUTED}`}>
        <span className="whitespace-nowrap">Project</span>
        <select aria-label="Project" value={repo} onChange={e => pickRepo(e.target.value)} className="min-h-10 min-w-0 max-w-full flex-1 rounded-[var(--control-radius)] border border-[var(--card-border)] bg-[var(--field-fill)] px-2 text-sm text-[var(--foreground)] sm:flex-none">
          {repos.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>}
      {repo && <>
        <SectionBand id="ci-pipeline" {...BAND} title="Pipeline" meta="CI › Land › STG › PROD" note="Where the change is now, stage by stage, with the medians of the last 24 hours." />
        <div className="flex min-w-0 flex-col gap-3">
          <CiStages stages={stages} narrow={narrow} />
          {!causesInAnswer && <OpenRegressions repo={repo} />}
          {!causesInAnswer && <ProdJudgement repo={repo} />}
          {repo === 'bifrost-trade-infra' && <CicdDrift />}
          <PinLag repo={repo} ages={config.data?.repo === repo ? config.data.pin_ages : undefined} />
        </div>
      </>}
      <CiScoreStrip />
      {repo && <>
        <SectionBand id="ci-runs" {...BAND} title="Runs" meta={history.data ? `${runs.length} retained` : undefined} note="Arrange the runs by time, by domain or by dependency; one selection is shared by all three and by the details." />
        <section aria-label="Runs" className={CARD}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div role="group" aria-label="Arrange by" className="inline-flex gap-1 rounded-full border border-[var(--card-border)] p-1">
              {VIEWS.map(([id, label]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}
                className={`min-h-10 rounded-full px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${view === id ? 'bg-[var(--primary)] font-semibold text-[var(--primary-foreground)]' : MUTED}`}>{label}</button>)}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm" data-testid="ci-selection">
              {domain ? <>Domain <b className="font-semibold text-[var(--primary)]">{placeLabel(domain)}</b></> : 'All domains'}
              {run && <>{' · run '}<b className="font-mono-tabular font-semibold text-[var(--primary)]">{selectedRun?.sha ?? run}</b></>}
              {(domain || run) && <button type="button" className="min-h-10 rounded-[var(--control-radius)] border border-[var(--card-border)] px-3 text-xs" onClick={() => { setDomain(''); setRun('') }}>clear</button>}
            </div>
          </div>
          {view !== 'time' && graph.data?.measured && graph.data.refreshing && <p className={`m-0 mb-2 text-xs ${MUTED}`} data-testid="ci-domains-behind">
            {`Showing the domains of ${graph.data.commit.slice(0, 8)}; main is at ${(graph.data.head ?? '').slice(0, 8)} and its graph is being read. This updates by itself.`}
          </p>}
          {history.data == null
            ? (history.error ? <ReadFailed block title="Couldn't read the CI runs" sentence={`The CI runs of ${repo} could not be read: ${errorText(history.error)}. Which runs are retained, and what they ran, is not known.`} error={history.error} onRetry={() => void history.refetch()} /> : <ReadLoading what="the CI runs" rows={6} />)
            : view === 'time' ? <CiTimeline key={repo} runs={runs} changes={changes} domain={domain} selectedRun={run} onSelectRun={setRun} />
              : domainsNote != null ? (graph.error
                ? <ReadFailed title="Couldn't read who depends on whom" sentence={domainsNote} error={graph.error} onRetry={() => void graph.refetch()} />
                : <p className={`m-0 text-sm ${MUTED}`}>{domainsNote}</p>)
                : view === 'domain' ? <CiDomainCards cards={cards} domain={domain} onSelectDomain={setDomain} />
                  : <CiDependencyGraph graph={graph.data!} runs={runs} changes={changes} domain={domain} asOf={asOf} onSelectDomain={setDomain} />}
        </section>
        {selectedRun && <CiRunPanel run={selectedRun} change={changes.get(selectedRun.commit)} changesRead={changesRead.data != null} />}
      </>}
      <SectionBand id="ci-details" {...BAND} title="Details" meta={detailsMeta} note="What the page could not measure, and the tables, each folded and read only when opened." />
      <div className="flex min-w-0 flex-col gap-2">
        <Fold title={`Not measured — the one place that says so (${missing.length})`} testId="ci-not-measured">
          <ul aria-label="Not measured" className={`m-0 list-disc space-y-1 pl-6 text-sm ${MUTED}`}>{missing.map(line => <li key={line} className="[overflow-wrap:anywhere]">{line}</li>)}</ul>
        </Fold>
        {repo && chain && <CiDetails key={repo} repo={repo} chain={chain} config={config.data} configError={config.error?.message}
          selection={{ domain, domainLabel: placeLabel(domain), domainCommits: domain && changesRead.data ? new Set(touchedRuns(runs, domain, changes).map(r => r.commit)) : undefined, run, runCommit: history.data?.runs.find(r => r.name === run)?.revision }}
          onSelectRun={setRun} newestRun={runs[0] ? { name: runs[0].name, commit: runs[0].commit } : undefined} />}
        {!repo && <section aria-label="Details" className="flex min-w-0 flex-col gap-2"><CiWideFolds /></section>}
      </div>
    </section>
  )
}
