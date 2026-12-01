import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { engineQueryKey } from '@/api/engine'
import { fetchSelfHealth } from '@/api/core'
import { ENGINE_LAWS_PATH, ENGINE_LAWS_QUERY, engineLawsOn, fetchLawsAnswer, type RegisterLaw } from '@/api/lawRegister'
import { useHashParam } from '@/lib/shell/useHashSection'
import { lawHref, lawName, LAWS_HREF, planNodeHref, gradeTone } from '@/pages/shell/owner/lawRegisterModel'
import { lawClauses, lawTitle, lawsByLevel, type LawLevelGroup } from './lawBookModel'

/*
 * Laws · In force (design log 2026-12-01): the laws as a book. A contents by level (code and title only), and one
 * law read at a time: its title, where it sits, how its standards stand, and its clauses one by one. Side by side on a
 * wide screen; on a phone the contents, then the law on its own with the way back. The framework's own reference
 * (fields, forms, rules between laws) is its own tab.
 */

function useLaws() {
  const health = useQuery({ queryKey: ['shell', 'self-health'], queryFn: () => fetchSelfHealth(), staleTime: 10_000 })
  const viaEngine = engineLawsOn(health.data?.viewer_env)
  const q = useQuery({
    queryKey: viaEngine ? engineQueryKey(ENGINE_LAWS_PATH, { ...ENGINE_LAWS_QUERY }) : ['agentrt', 'laws', 'answer'],
    queryFn: ({ signal }) => fetchLawsAnswer(viaEngine, signal),
    refetchInterval: 60_000,
    retry: false,
    enabled: !health.isLoading,
  })
  return { q, loading: q.isLoading || health.isLoading }
}

const GRADE_COLOR = { ok: 'var(--color-lamp-green, var(--primary))', warn: 'var(--color-warning)', unknown: 'var(--muted-foreground)' } as const

function Contents({ groups, picked }: { groups: LawLevelGroup[]; picked: string | null }) {
  return <nav aria-label="Laws in force" className="flex flex-col gap-4">
    {groups.map(g => <div key={g.level ?? 'none'} className="flex flex-col gap-1">
      <p className="m-0 px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.level != null ? `Level ${g.level} · ` : ''}{g.name} · {g.laws.length}</p>
      <ul className="m-0 flex list-none flex-col p-0">
        {g.laws.map(l => <li key={l.law}>
          <a href={lawHref(l.law)} aria-current={picked === l.law ? 'page' : undefined}
            className="flex min-h-11 items-baseline gap-2 rounded-md px-2 py-2 text-sm text-foreground no-underline hover:bg-secondary aria-[current=page]:bg-[color-mix(in_srgb,var(--primary)_18%,transparent)]">
            <span className="w-16 shrink-0 font-mono text-xs font-semibold text-[var(--primary)]">{lawName(l)}</span>
            <span className="min-w-0 flex-1">{lawTitle(l.text)}</span>
          </a>
        </li>)}
      </ul>
    </div>)}
  </nav>
}

function Meta({ law, level }: { law: RegisterLaw; level: LawLevelGroup | undefined }) {
  const f = law.frame ?? {}
  const items: [string, string | undefined][] = [
    ['Level', level ? `${level.level ?? '?'} · ${level.name}` : undefined],
    ['Scope', typeof f.scope === 'string' ? f.scope : undefined],
    ['Subject', typeof f.subject === 'string' ? f.subject : undefined],
    ['Rule', typeof f.modality === 'string' ? f.modality : undefined],
    ['Enforcement', typeof f.enforcement === 'string' ? f.enforcement : law.enforced_by],
    ['Said on', law.said_on],
  ]
  return <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr_auto_1fr]">
    {items.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="m-0">{v}</dd></div>)}
  </dl>
}

function Standards({ law }: { law: RegisterLaw }) {
  const c = law.counts
  if (!c) return <p className="m-0 text-sm text-muted-foreground">No standards counted yet: no approved card has given this law a plan item.</p>
  return <div className="flex flex-col gap-2">
    <p className="m-0 flex flex-wrap gap-x-4 text-sm">
      <span style={{ color: GRADE_COLOR.ok }}>{c.reached} reached</span>
      <span style={{ color: c.missed ? GRADE_COLOR.warn : undefined }}>{c.missed} missed</span>
      <span className="text-muted-foreground">{c.unmeasured} unmeasured</span>
    </p>
    {law.steps && law.steps.length > 0 && <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {law.steps.map(s => <li key={s.plan_node_id}><a href={planNodeHref(s.plan_node_id)} className="flex min-h-10 items-baseline gap-2 text-sm text-foreground no-underline hover:underline">
        <span className="font-mono text-xs text-muted-foreground">{s.plan_node_id}</span><span className="min-w-0 flex-1">{s.title}</span>
        <span className="text-xs" style={{ color: GRADE_COLOR[gradeTone(s.grade)] }}>{s.grade || 'not judged'}</span></a></li>)}
    </ul>}
  </div>
}

function Reader({ law, level, prev, next, back }: { law: RegisterLaw; level: LawLevelGroup | undefined; prev?: RegisterLaw; next?: RegisterLaw; back: boolean }) {
  const clauses = lawClauses(law.text)
  return <article aria-label={lawName(law)} className="flex min-w-0 flex-col gap-4">
    {back && <a href={LAWS_HREF} className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--primary)] no-underline">‹ All laws</a>}
    <header className="flex flex-col gap-1">
      <span className="font-mono text-sm font-semibold text-[var(--primary)]">{lawName(law)}</span>
      <h2 className="m-0 text-xl font-semibold leading-snug">{lawTitle(law.text)}</h2>
    </header>
    <Meta law={law} level={level} />
    <section aria-label="Standards" className="flex flex-col gap-1 rounded-lg border border-[var(--card-border)] bg-[var(--card-fill)] p-3">
      <h3 className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Standards</h3>
      <Standards law={law} />
    </section>
    <div className="flex max-w-[72ch] flex-col gap-4">
      {clauses.map((c, i) => <section key={i} className="flex gap-3">
        {c.mark && <span aria-hidden className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--control-fill)] text-xs font-semibold text-muted-foreground">{c.mark}</span>}
        <p className="m-0 min-w-0 whitespace-pre-wrap text-[15px] leading-7">{c.text}</p>
      </section>)}
    </div>
    <footer className="flex flex-wrap justify-between gap-2 border-t border-[var(--table-rule)] pt-3">
      {prev ? <a href={lawHref(prev.law)} className="inline-flex min-h-11 items-center gap-1 text-sm text-foreground no-underline hover:underline">‹ {lawName(prev)} {lawTitle(prev.text)}</a> : <span />}
      {next ? <a href={lawHref(next.law)} className="inline-flex min-h-11 items-center gap-1 text-sm text-foreground no-underline hover:underline">{lawName(next)} {lawTitle(next.text)} ›</a> : null}
    </footer>
    <p className="m-0 text-xs text-muted-foreground">{law.status}{law.source ? ` · ${law.source}` : ''}</p>
  </article>
}

export function LawBook() {
  const { q, loading } = useLaws()
  const answer = q.data ?? null
  const picked = useHashParam('law')
  const groups = useMemo(() => lawsByLevel(answer?.laws ?? [], answer?.framework?.levels), [answer])
  const order = useMemo(() => groups.flatMap(g => g.laws), [groups])
  if (loading) return <p className="m-0 text-sm text-muted-foreground">Reading the laws…</p>
  if (q.isError || !answer) return <p role="alert" className="m-0 text-sm">The laws could not be read{q.error instanceof Error ? `: ${q.error.message}` : ''}. Unknown.</p>
  if (order.length === 0) return <p className="m-0 text-sm">No law is in force.</p>
  const index = picked ? order.findIndex(l => l.law === picked) : -1
  // A wide screen always reads one: the picked law, else the first.
  const law = order[index >= 0 ? index : 0]
  const at = index >= 0 ? index : 0
  const levelOf = (l: RegisterLaw) => groups.find(g => g.laws.includes(l))
  return <section aria-label="Laws in force" data-law-book className="flex min-w-0 flex-col gap-3">
    <p className="m-0 text-sm text-muted-foreground">{order.length} laws in force · framework {answer.framework?.version ?? 'unknown'}</p>
    {/* Phone: the contents, or the picked law alone. */}
    <div className="lg:hidden">
      {index >= 0
        ? <Reader law={law} level={levelOf(law)} prev={order[at - 1]} next={order[at + 1]} back />
        : <Contents groups={groups} picked={null} />}
    </div>
    {/* Wide: contents beside the law. */}
    <div className="hidden gap-6 lg:grid lg:grid-cols-[320px_1fr]">
      <div className="sticky top-28 max-h-[calc(100svh-8rem)] self-start overflow-y-auto rounded-xl border border-[var(--card-border)] p-2">
        <Contents groups={groups} picked={law.law} />
      </div>
      <Reader law={law} level={levelOf(law)} prev={order[at - 1]} next={order[at + 1]} back={false} />
    </div>
  </section>
}
