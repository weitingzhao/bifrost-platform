import { reachTag } from '@/lib/shell/stateWords'
import { Button, StatusLamp } from '@bifrost/ui'
import { OpsSection } from '@/components/layout/OpsSection'
import { OpsVerdictStrip } from '@/components/layout/OpsVerdictStrip'
import { usePlugins, type PluginReach } from '@/api/plugins'

/* The console's own manage page for a plugin, where it has one (console routing, not a list of plugins). */
const MANAGE_TAB: Readonly<Record<string, string>> = {
  'ib-gateway': 'ib-gateway-manage',
  'market-data': 'market-data-manage',
  'flex-query': 'flex-query-manage',
}

function worseReach(a: PluginReach, b: PluginReach): PluginReach {
  const order = { ok: 0, unknown: 1, degraded: 2, fail: 3 } as const
  return order[b] > order[a] ? b : a
}

/**
 * Data → Plugins: the plugins the platform lists (GET /api/v1/plugins) and each one's reach from its own status
 * route. Runtime detail lives on the manage pages.
 */
export function PluginGalleryPage({
  onNavigate,
  variant = 'page',
}: {
  onNavigate?: (tabId: string) => void
  variant?: 'page' | 'strip'
} = {}) {
  const { list, error, refetch } = usePlugins()
  const loading = list == null && error == null
  const plugins = list ?? []
  const anyLoading = loading || plugins.some(p => p.loading)
  const busReach: PluginReach = error != null || anyLoading ? 'unknown' : plugins.reduce<PluginReach>((w, p) => worseReach(w, p.reach), 'ok')
  const busVerdict = reachTag(busReach)
  const reachable = plugins.filter(p => !p.loading && p.reach === 'ok').length
  const unread = plugins.filter(p => p.loading || p.reach === 'unknown').length
  const summary = error != null ? `The plugin list could not be read: ${error}`
    : loading ? 'Reading the plugin list…'
    : plugins.map(p => `${p.name} ${reachTag(p.reach, p.loading).tagLabel}`).join(' · ') || 'The platform lists no plugins'

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <OpsVerdictStrip
        ariaLabel="Plugin bus verdict"
        title="PLUGIN BUS"
        lamp={busVerdict.lamp}
        tagLabel={busVerdict.tagLabel}
        tagVariant={busVerdict.tagVariant}
        summary={summary}
        actions={
          <>
            <Button variant="outline" size="sm" disabled={anyLoading} onClick={refetch}>Refresh</Button>
            {variant === 'page' ? (
              <Button variant="outline" size="sm" onClick={() => onNavigate?.('plugin-release')}>Need publish?</Button>
            ) : null}
          </>
        }
        meta={list != null ? <span>{reachable} of {plugins.length} reachable · {unread} unknown · detail on manage pages</span> : undefined}
      />

      <OpsSection
        title={variant === 'strip' ? 'Plugins' : 'Plugin registry'}
        description="The plugins the platform lists, each with the reach its own status route reports."
        bodyPadding="default"
        overflow="visible"
      >
        <div className="grid gap-2 sm:grid-cols-2">
          {plugins.map(plugin => {
            const tab = MANAGE_TAB[plugin.id]
            return (
              <div key={plugin.id} className="rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card-fill)] px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusLamp value={plugin.loading ? 'unknown' : plugin.reach} kind="reach" />
                  <span className="text-[var(--text-dense-label)] font-semibold">{plugin.name}</span>
                </div>
                <p className="m-0 mt-1 font-mono text-[var(--text-dense-meta)] text-[var(--muted-foreground)]">{plugin.repo || plugin.id}</p>
                {variant === 'page' && tab != null && onNavigate != null ? (
                  <div className="mt-2">
                    <Button variant="outline" size="sm" onClick={() => onNavigate(tab)}>Open {plugin.name}</Button>
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      </OpsSection>
    </div>
  )
}
