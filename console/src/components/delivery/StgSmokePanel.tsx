import type { StgSmokeResponse } from '@/api/deliveryTypes'
import { StatusChip, ViewState } from '@bifrost/ui'
import { Panel, StateRow } from '@/components/layout/consoleLayoutV0'
import { healthOf } from '@/components/layout/consoleLayoutV0Model'
import { useEnvironmentRegistry } from '@/api/environmentRegistry'

interface StgSmokePanelProps {
  data: StgSmokeResponse | undefined
  isLoading: boolean
  errorMessage?: string | null
  onRetry?: () => void
  /** What the probes are; by default STG's namespace and host as the environment registry gives them. */
  description?: string
}

const TH = 'px-2 py-2 text-left text-xs font-normal text-muted-foreground'
const TD = 'px-2 py-2 align-top'

/**
 * The STG smoke probes as a section body (Console layout rules v0): the overall reach with its lamp and word, then one
 * row a target; on a phone each target is a card with its name as the title. The page's section band carries the
 * title and the refresh control.
 */
export function StgSmokePanel({ data, isLoading, errorMessage, onRetry, description }: StgSmokePanelProps) {
  // The default names STG's namespace and host as the environment registry gives them; unread, it says so.
  const stg = useEnvironmentRegistry().find(e => e.id === 'stg')
  const shown = description
    ?? `HTTP probes for ${stg?.namespace || 'the STG namespace (registry not read)'} via Traefik gateway (Host: ${stg?.ingress_host || 'not given'}). APIs: /health (monitor also /status). Auto-refresh every 30s.`
  return (
    <Panel>
      <p className="m-0 text-xs text-muted-foreground">{shown}</p>
      {errorMessage != null && errorMessage !== '' && <StateRow kind="failed" title="The STG smoke probes could not be read" detail={errorMessage} onAction={onRetry} />}
      {!isLoading && data != null && (errorMessage == null || errorMessage === '') && (
        <p className="m-0 flex flex-wrap items-center gap-2 text-sm"><StatusChip status={healthOf(data.reachability)} /><span>{data.detail}</span></p>
      )}
      {isLoading || (data == null && (errorMessage == null || errorMessage === '')) ? <ViewState kind="loading" title="Probing STG endpoints" rows={3} cols={3} />
        : data == null ? null
          : data.targets.length === 0 ? <p className="m-0 text-sm text-muted-foreground">No stg smoke URLs configured — apply NodePort patch and set clusters.yaml stg_smoke</p>
            : (
              <table className="w-full text-sm" data-phone="cards">
                <thead><tr><th className={TH}>Target</th><th className={TH}>Reach</th><th className={TH}>URL</th><th className={TH}>Detail</th></tr></thead>
                <tbody>
                  {data.targets.map(t => (
                    <tr key={t.id} className="border-t border-[var(--table-rule)]">
                      <td className={`${TD} font-medium`} data-label="Target">{t.id}</td>
                      <td className={TD} data-label="Reach"><StatusChip status={healthOf(t.reachability)} /></td>
                      <td className={`${TD} font-mono-tabular text-xs text-muted-foreground [overflow-wrap:anywhere]`} data-label="URL">{t.url}</td>
                      <td className={`${TD} text-muted-foreground`} data-label="Detail">{t.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
    </Panel>
  )
}
