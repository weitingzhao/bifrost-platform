import { useState } from 'react'
import { ViewState, StatusChip } from '@bifrost/ui'
import { useQuery } from '@tanstack/react-query'
import { fetchSelfHealth } from '@/api/core'
import { probesForViewer } from '@/lib/shell/shellStatusLine'
import { GroupHead, Panel, StateRow } from '@/components/layout/consoleLayoutV0'
import { healthOf, isSignedOutError } from '@/components/layout/consoleLayoutV0Model'
import { operatorTime } from '@/lib/shell/operatorClock'

const CATEGORY_LABEL: Record<string, string> = {
  api: 'Platform API',
  console: 'Platform Console',
  gitops: 'Argo CD sync',
}

/**
 * The control plane's probes of itself (GET /api/v1/self-health): one flat card, a lamp and word for the whole,
 * then one row per probe. On a phone the rows become cards (component as title, env, status, detail, latency).
 */
export function SelfHealthPanel({
  collapsible = false,
  defaultCollapsed = false,
  envFilter,
  viewerOnly = false,
}: {
  collapsible?: boolean
  defaultCollapsed?: boolean
  /** When set, only show probes for that env (overall lamp still reflects full payload). */
  envFilter?: 'stg' | 'prod'
  /** Status card: probes for self-health viewer_env. The request itself has no env query. */
  viewerOnly?: boolean
} = {}) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['platform', 'self-health'],
    queryFn: fetchSelfHealth,
    refetchInterval: 30_000,
  })
  const [open, setOpen] = useState(!(collapsible && defaultCollapsed))

  const overall = healthOf(data?.overall)
  const probes = viewerOnly
    ? data != null
      ? probesForViewer(data)
      : []
    : (data?.probes ?? []).filter(p => (envFilter == null ? true : p.env === envFilter))

  const description = viewerOnly
    ? 'Platform API, Console, and Argo for this console environment.'
    : envFilter == null
      ? 'Platform probes its own API, Console, and Argo Application status in the environments listed below.'
      : `Platform probes for ${envFilter.toUpperCase()} — API, Console, and Argo Application status.`

  const word = isLoading ? 'unknown' : error ? 'unknown' : overall

  return (
    <Panel as="section" aria-label="L1 control plane self-health" attention={word}>
      <GroupHead
        title="L1 control plane self-health"
        after={<span className="inline-flex items-center gap-2"><StatusChip status={word} />{isLoading ? <span className="text-[12px] text-muted-foreground">reading</span> : error ? <span className="text-[12px] text-muted-foreground">read failed</span> : null}</span>}
        actions={collapsible ? (
          <button type="button" className="v0-action" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Show'}
          </button>
        ) : undefined}
      />
      <p className="m-0 text-[12px] text-muted-foreground">{description}</p>
      {!open ? null : (
        <>
          {error ? (
            isSignedOutError(error)
              ? <StateRow kind="signedout" title="Sign in to read self-health" detail={error instanceof Error ? error.message : undefined} />
              : <StateRow kind="failed" title="Self-health could not be read" detail={error instanceof Error ? error.message : 'Failed to load self-health'} onAction={() => void refetch()} />
          ) : null}
          {isLoading ? <ViewState kind="loading" title="Loading self-health…" rows={3} cols={5} /> : null}
          {probes.length > 0 && (
            <table className="w-full text-[13px] tabular-nums [&_td]:px-2 [&_td]:py-2 [&_th]:px-2 [&_th]:py-2" data-phone="cards">
              <thead>
                <tr className="text-left text-[12px] text-muted-foreground">
                  <th className="font-medium">Component</th>
                  <th className="font-medium">Env</th>
                  <th className="font-medium">Status</th>
                  <th className="font-medium">Detail</th>
                  <th className="text-right font-medium">Latency</th>
                </tr>
              </thead>
              <tbody>
                {probes.map(p => (
                  <tr key={p.id} className="border-t border-[var(--table-rule)]">
                    <td className="font-medium" data-label="Component">{CATEGORY_LABEL[p.category] ?? p.category}</td>
                    <td data-label="Env"><StatusChip status="info">{p.env}</StatusChip></td>
                    <td data-label="Status"><StatusChip status={healthOf(p.status)} /></td>
                    <td className="break-words text-muted-foreground" data-label="Detail">
                      {p.url ? (
                        <a href={p.url} className="text-primary underline" target="_blank" rel="noreferrer">
                          {p.detail}
                        </a>
                      ) : (
                        p.detail
                      )}
                    </td>
                    <td className="text-right text-muted-foreground" data-label="Latency">
                      <span className="font-mono-tabular">{p.latency_ms > 0 ? `${p.latency_ms}ms` : '—'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!isLoading && !error && probes.length === 0 && (
            <ViewState
              kind="empty"
              layout="strip"
              title={viewerOnly
                ? 'No self-health probes for this console environment.'
                : envFilter != null
                  ? `No self-health probes for ${envFilter.toUpperCase()}.`
                  : 'No self-health probes returned.'}
            />
          )}
          {data?.generated_at && (
            <p className="m-0 text-[12px] text-muted-foreground">
              Last probe: {operatorTime(data.generated_at, { seconds: true })}
            </p>
          )}
        </>
      )}
    </Panel>
  )
}
