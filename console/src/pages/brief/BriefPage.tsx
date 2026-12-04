import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  DenseDataTable, DenseTableBody, DenseTableCell, DenseTableHead, DenseTableHeadRow, DenseTableHeader, DenseTableRow, ViewState,
} from '@bifrost/ui'
import { fetchActionCatalog } from '@/api/actions'
import { fetchBriefEvaluation, fetchHookSets } from '@/api/briefReads'
import { fetchMcpDirectory } from '@/api/governanceMcp'
import { type Block, type BriefSources, type Read, READINGS_FOR, buildBlocks, knownPipeline, readingNames } from './briefModel'
import { type BriefSpec, MAX_DAYS, parseBriefHash } from './briefSpec'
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

function BlockView({ block }: { block: Block }) {
  return (
    <section className="brief-block" aria-labelledby={`brief-${block.id}`} data-block={block.id}>
      <h2 id={`brief-${block.id}`}>{block.title}</h2>
      {block.rows.length === 0 ? (
        <p className="brief-empty">{block.empty}</p>
      ) : (
        <DenseDataTable standard scrollX={false} stickyHeader={false}>
          <DenseTableHeader>
            <DenseTableHeadRow>
              {block.columns.map((c, i) => <DenseTableHead key={c} col={i === 0 ? 'entity' : i === 1 && block.id === 'ci-failures' ? 'wrap' : 'num'}>{c}</DenseTableHead>)}
            </DenseTableHeadRow>
          </DenseTableHeader>
          <DenseTableBody>
            {block.rows.map((row, r) => (
              <DenseTableRow key={r}>
                {row.map((cell, i) => (
                  <DenseTableCell key={i} col={i === 0 ? 'entity' : i === 1 && block.id === 'ci-failures' ? 'wrap' : 'num'} {...(cell.title ? { title: cell.title } : {})}>
                    <span data-tone={cell.tone}>{block.id === 'ci-failures' && i === 1 ? stepText(cell.text) : cell.text}</span>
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
  const wantsServices = spec.blocks.includes('services')
  const ev = useQuery({ queryKey: ['brief', 'evaluation', spec.days, names.join(',')], queryFn: ({ signal }) => fetchBriefEvaluation(spec.days, names, signal), enabled: names.length > 0, staleTime: 60_000 })
  const mcp = useQuery({ queryKey: ['brief', 'mcp-tools'], queryFn: ({ signal }) => fetchMcpDirectory(signal), enabled: wantsServices, staleTime: 300_000 })
  const actions = useQuery({ queryKey: ['actions', 'catalog'], queryFn: fetchActionCatalog, enabled: wantsServices, staleTime: 60_000 })
  const hooks = useQuery({ queryKey: ['brief', 'hooks'], queryFn: ({ signal }) => fetchHookSets(signal), enabled: wantsServices, staleTime: 60_000 })
  // The services' window before: both windows together, less this one (the readout's span is 31 days at most).
  const twoDays = spec.days * 2
  const two = useQuery({
    queryKey: ['brief', 'evaluation-two', twoDays],
    queryFn: ({ signal }) => fetchBriefEvaluation(twoDays, READINGS_FOR.services, signal, false),
    enabled: wantsServices && twoDays <= MAX_DAYS,
    staleTime: 60_000,
  })

  const evaluation = readOf(ev)
  const waiting = evaluation === undefined || (wantsServices && (mcp.isPending || actions.isPending || hooks.isPending || (twoDays <= MAX_DAYS && two.isPending)))
  const sources: BriefSources | null = evaluation
    ? { evaluation, mcpTools: readOf(mcp), actions: readOf(actions), hooks: readOf(hooks), servicesTwoWindows: readOf(two) }
    : null
  const denied = [ev, mcp, actions, hooks].some(q => q.isError && /\b40[13]\b|denied|token|sign/i.test(String(q.error)))

  return (
    <main className="brief" data-testid="brief">
      <header className="brief-head">
        <h1>Brief</h1>
        <p className="brief-sub">
          {ev.dataUpdatedAt ? `Read ${CT.format(new Date(ev.dataUpdatedAt))} CT · ` : ''}
          {windowLine(spec, ev.data?.window?.from, ev.data?.window?.to)}
          {spec.pipeline ? pipelineLine(knownPipeline(ev.data, spec.pipeline)) : ''}
        </p>
        {spec.ignored > 0 ? <p className="brief-note">{spec.ignored} part{spec.ignored === 1 ? '' : 's'} of the address not understood and left out.</p> : null}
        {denied ? <p className="brief-note">Some reads were refused: <a href="/">sign in on the Console</a>, then come back to this address.</p> : null}
      </header>
      {waiting || !sources ? (
        <ViewState kind="loading" title="Reading the system" rows={6} cols={4} />
      ) : (
        buildBlocks(spec, sources).map(b => <BlockView key={b.id} block={b} />)
      )}
    </main>
  )
}
