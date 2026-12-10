import { useEffect, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { UndoToast } from '@bifrost/ui'
import { fetchArtifactText } from '@/api/briefReads'
import { serverFetch } from '@/api/serverContact'
import { askToSignIn } from '@/lib/shell/signIn'
import 'bifrost-sdk/style.css'
import { type HeadProps, startPage, useScope } from 'bifrost-sdk'
import { BriefHead } from './BriefHead'
import { BlockView } from './BriefPage'
import { UI_BLOCKS } from './blockRegistry'
import { type BriefSources, buildBlocks } from './briefModel'
import { briefViewHeader, parseBriefHash } from './briefSpec'
import { briefPlan } from './briefText'
import { useCardSizes } from './useCardSizes'
import { domainLine } from './plugged'
import { usePlugs } from './usePlugs'
import { useScopeData } from './scopeData'
import { rowsAddress } from './scopeReads'
import { proposalOf, proposalId } from './summaryProposal'
import { useBriefHead } from './useBriefHead'
import { useBriefPages } from './useBriefPages'
import { useBriefSources } from './useBriefSources'
import './themes/themes'
import './widgetModules'
import './widgets/mapFace.css'
import './brief.css'

/*
 * The Lobby: the engine's page (sdk/ScopePage) in this Console. What it reads, what it keeps for its reader and the bar
 * over it are handed to the engine here; its domains and widgets are in plugged.ts.
 */

function Head({ open, dom, oldest = true, ...of }: HeadProps & { oldest?: boolean }) {
  const who = useBriefHead({ kind: open ? { level: 'widget', name: open.name, up: { name: 'Lobby', href: open.back } } : { level: 'lobby', name: 'Lobby' }, line: dom ? domainLine(dom) : null })
  return <BriefHead title="Lobby" of={who} oldest={oldest} {...of} />
}

/** Every row of a block, read when its widget is opened. */
function Rows({ id }: { id: string }) {
  const registered = UI_BLOCKS.some(b => b.id === id), dom = useScope()?.dom, line = dom ? domainLine(dom) : null
  const spec = useMemo(() => parseBriefHash(rowsAddress(id, line)), [id, line])
  const plan = useMemo(() => briefPlan(spec), [spec])
  const { sources, waiting, pending } = useBriefSources(spec, plan)
  // One put in by a call has no more rows than it shows.
  if (!registered) return null
  if (waiting || pending.size || sources.evaluation === undefined) return <p className="wd-more">Reading every row</p>
  const block = buildBlocks(spec, { ...sources, evaluation: sources.evaluation, prodRecords: null } as BriefSources).find(b => b.id === id)
  return block ? <BlockView block={block} days={spec.days} named={false} /> : <p className="wd-more">Its rows were not read.</p>
}

function useProposal(hex: string | null, page: string) {
  const read = useQuery({ queryKey: ['brief', 'proposal', hex], queryFn: ({ signal }) => fetchArtifactText(proposalId(hex!), signal).then(r => r.text), enabled: hex != null, staleTime: Infinity, retry: false })
  return useMemo(() => (hex == null ? null : read.data != null ? proposalOf(read.data, page) : read.error ? { why: `not read: ${read.error.message}` } : null), [hex, page, read.data, read.error])
}

/** One read per opening says the page was viewed, on which address (brief-use). A failure costs the page nothing. */
function useSeen(hash: string) {
  const seen = briefViewHeader(parseBriefHash(hash))
  useEffect(() => { serverFetch('/health', { cache: 'no-store', headers: { 'X-Bifrost-View': seen } }, { observe: false }).catch(() => undefined) }, [seen])
}

startPage({ useData: useScopeData, usePages: useBriefPages, useSizes: useCardSizes, useProposal, useSeen, usePlugs, Head, Rows, Undo: ({ message, onAction, onClose }) => <UndoToast open message={message} onAction={onAction} onClose={onClose} />, signIn: askToSignIn, housed: true, className: 'brief brief-scope' })

export { ScopePage, useScope } from 'bifrost-sdk'
