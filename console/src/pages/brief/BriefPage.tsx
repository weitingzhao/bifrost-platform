import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  DenseDataTable, DenseTableBody, DenseTableCell, DenseTableHead, DenseTableHeadRow, DenseTableHeader, DenseTableRow, ViewState,
} from '@bifrost/ui'
import { fetchActionCatalog } from '@/api/actions'
import { fetchBriefEvaluation, fetchHookSets, fetchMcpOverview } from '@/api/briefReads'
import { fetchMcpDirectory } from '@/api/governanceMcp'
import { fetchPlatformIdentity } from '@/api/platformIdentity'
import { type Block, type BriefSources, type Cell, type Read, briefDigest, buildBlocks, knownPipeline, readingNames, twoWindowNames } from './briefModel'
import { type BlockId, type BriefSpec, MAX_DAYS, parseBriefHash } from './briefSpec'
import './brief.css'

/*
 * #brief: a line's answer as blocks, opened beside the conversation or on a phone. The address is the recipe
 * (briefSpec); every number is read here, now, from the system.
 */

const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const CT_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })

function readOf<T>(q: { data?: T; error: unknown; isError: boolean }): Read<T> | undefined {
  if (q.data !== undefined) return { ok: true, data: q.data }
  if (q.isError) return { ok: false, reason: q.error instanceof Error ? q.error.message : String(q.error) }
  return undefined
}

function useSpec(): BriefSpec {
  const [spec, setSpec] = useState(() => parseBriefHash(window.location.hash))
  useEffect(() => {
    const on = () => setSpec(parseBriefHash(window.location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return spec
}

function windowLine(spec: BriefSpec, from?: string, to?: string): string {
  const span = spec.days === 1 ? 'the last whole day' : `the last ${spec.days} whole days`
  // The window's end is the start of the day after its last day.
  const last = to ? CT_DAY.format(new Date(new Date(to).getTime() - 1)) : null
  const first = from ? CT_DAY.format(new Date(from)) : null
  const dates = first && last ? (first === last ? ` (${last})` : ` (${first} – ${last})`) : ''
  return `${span}${dates}, beside the ${spec.days === 1 ? 'day' : `${spec.days} days`} before`
}

/** The chosen pipeline as the readings name it; an address naming none the readings know shows no text of its own. */
function pipelineLine(known: string | null): string {
  return known ? ` · pipeline ${known}` : ' · unknown pipeline'
}

/** A failed step may be a long Go test name: it may fold after each "/" before it folds anywhere else. */
function stepText(text: string) {
  const parts = text.split('/')
  return parts.map((p, i) => (i < parts.length - 1 ? <span key={i}>{p}/<wbr /></span> : <span key={i}>{p}</span>))
}

function CellText({ block, index, cell }: { block: BlockId; index: number; cell: Cell }) {
  const text = block === 'ci-failures' && index === 1 ? stepText(cell.text) : cell.text
  return (
    <>
      <span data-tone={cell.tone}>{text}</span>
      {cell.sub ? <span className="brief-cell-sub">{cell.sub}</span> : null}
    </>
  )
}

/** Which columns are text, not numbers: names and descriptions fold, numbers sit right. */
function colOf(block: BlockId, i: number): 'entity' | 'num' | 'text' | 'wrap' {
  if (i === 0) return 'entity'
  if (block === 'ci-failures' && i === 1) return 'wrap'
  if ((block === 'services-actions' && (i === 1 || i === 2)) || (block === 'services-can' && i >= 1) || block === 'services-gaps' || (block === 'services-current' && i === 1)) return 'text'
  return 'num'
}

const needs = (blocks: readonly BlockId[], ...ids: BlockId[]) => ids.some(id => blocks.includes(id))

function BlockView({ block }: { block: Block }) {
  return (
    <section className="brief-block" aria-labelledby={`brief-${block.id}`} data-block={block.id}>
      <h2 id={`brief-${block.id}`}>{block.title}</h2>
      {block.lead ? <p className="brief-lead">{block.lead}</p> : null}
      {block.rows.length === 0 ? (
        <p className="brief-empty">{block.empty}</p>
      ) : (
        <DenseDataTable standard scrollX={false} stickyHeader={false}>
          <DenseTableHeader>
            <DenseTableHeadRow>
              {block.columns.map((c, i) => <DenseTableHead key={c} col={colOf(block.id, i)}>{c}</DenseTableHead>)}
            </DenseTableHeadRow>
          </DenseTableHeader>
          <DenseTableBody>
            {block.rows.map((row, r) => (
              <DenseTableRow key={r}>
                {row.map((cell, i) => (
                  <DenseTableCell key={i} col={colOf(block.id, i)} {...(cell.title ? { title: cell.title } : {})}>
                    <CellText block={block.id} index={i} cell={cell} />
                  </DenseTableCell>
                ))}
              </DenseTableRow>
            ))}
          </DenseTableBody>
        </DenseDataTable>
      )}
      {block.notes?.map(n => <p key={n} className="brief-source">{n}</p>)}
      <p className="brief-source">{block.source}</p>
    </section>
  )
}

export function BriefPage() {
  const spec = useSpec()
  const names = readingNames(spec.blocks)
  const b = spec.blocks
  const ev = useQuery({ queryKey: ['brief', 'evaluation', spec.days, names.join(',')], queryFn: ({ signal }) => fetchBriefEvaluation(spec.days, names, signal), enabled: names.length > 0, staleTime: 60_000 })
  const wantsTools = needs(b, 'services', 'services-tools')
  const wantsActions = needs(b, 'services', 'services-actions', 'services-can')
  const wantsHosts = needs(b, 'services', 'services-skills', 'services-hooks')
  const mcp = useQuery({ queryKey: ['brief', 'mcp-tools'], queryFn: ({ signal }) => fetchMcpDirectory(signal), enabled: wantsTools, staleTime: 300_000 })
  const actions = useQuery({ queryKey: ['actions', 'catalog'], queryFn: fetchActionCatalog, enabled: wantsActions, staleTime: 60_000 })
  const wantsOverview = needs(b, 'services', 'services-current')
  const overview = useQuery({ queryKey: ['brief', 'mcp-overview'], queryFn: ({ signal }) => fetchMcpOverview(signal), enabled: wantsOverview, staleTime: 60_000 })
  const hooks = useQuery({ queryKey: ['brief', 'hooks'], queryFn: ({ signal }) => fetchHookSets(signal), enabled: wantsHosts, staleTime: 60_000 })
  // Which platform this is: STG keeps none of PROD's action record, guard ledger or heartbeats.
  const identity = useQuery({ queryKey: ['platform', 'identity'], queryFn: ({ signal }) => fetchPlatformIdentity(signal), staleTime: 300_000, retry: 1 })
  // The services' window before: both windows together, less this one (the readout's span is 31 days at most).
  const twoDays = spec.days * 2
  const twoNames = twoWindowNames(b)
  const two = useQuery({
    queryKey: ['brief', 'evaluation-two', twoDays, twoNames.join(',')],
    queryFn: ({ signal }) => fetchBriefEvaluation(twoDays, twoNames, signal, false),
    enabled: twoNames.length > 0 && twoDays <= MAX_DAYS,
    staleTime: 60_000,
  })

  const evaluation: Read<NonNullable<typeof ev.data>> | undefined = names.length === 0 ? { ok: true, data: { readings: [] } } : readOf(ev)
  const pending = (on: boolean, q: { isPending: boolean }) => on && q.isPending
  const waiting = evaluation === undefined || pending(wantsTools, mcp) || pending(wantsActions, actions) || pending(wantsHosts, hooks) || pending(wantsOverview, overview)
    || pending(twoNames.length > 0 && twoDays <= MAX_DAYS, two) || identity.isPending
  const ns = identity.data?.namespace ?? null
  const sources: BriefSources | null = evaluation
    ? {
        evaluation, servicesTwoWindows: readOf(two),
        ...(wantsTools ? { mcpTools: readOf(mcp) } : {}), ...(wantsActions ? { actions: readOf(actions) } : {}), ...(wantsHosts ? { hooks: readOf(hooks) } : {}), ...(wantsOverview ? { mcpOverview: readOf(overview) } : {}),
        prodRecords: ns == null ? null : ns === 'bifrost-platform-prod',
      }
    : null
  const denied = [ev, mcp, actions, hooks].some(q => q.isError && /\b40[13]\b|denied|token|sign/i.test(String(q.error)))

  const sub =
    (ev.dataUpdatedAt ? `Read ${CT.format(new Date(ev.dataUpdatedAt))} CT · ` : '') +
    windowLine(spec, ev.data?.window?.from, ev.data?.window?.to) +
    (spec.pipeline ? pipelineLine(knownPipeline(ev.data, spec.pipeline)) : '')
  const blocks = waiting || !sources ? null : buildBlocks(spec, sources)

  if (spec.as === 'text')
    return (
      <main className="brief" data-testid="brief">
        {blocks ? <pre className="brief-text" data-testid="brief-text">{briefDigest(`Brief · ${sub}${spec.ignored > 0 ? ` · ${spec.ignored} part(s) of the address left out` : ''}${denied ? ' · some reads refused: sign in on the Console' : ''}`, blocks)}</pre> : <pre className="brief-text">reading the system…</pre>}
      </main>
    )

  return (
    <main className="brief" data-testid="brief">
      <header className="brief-head">
        <h1>Brief</h1>
        <p className="brief-sub">{sub}</p>
        {spec.ignored > 0 ? <p className="brief-note">{spec.ignored} part{spec.ignored === 1 ? '' : 's'} of the address not understood and left out.</p> : null}
        {denied ? <p className="brief-note">Some reads were refused: <a href="/">sign in on the Console</a>, then come back to this address.</p> : null}
      </header>
      {blocks ? blocks.map(b => <BlockView key={b.id} block={b} />) : <ViewState kind="loading" title="Reading the system" rows={6} cols={4} />}
    </main>
  )
}
