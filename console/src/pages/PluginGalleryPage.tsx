import { reachTag } from '@/lib/shell/stateWords'
import { Button, DenseTag, StatusLamp } from '@bifrost/ui'
import { GroupHead, Panel, StateRow } from '@/components/layout/consoleLayoutV0'
import { usePlugins } from '@/api/plugins'

/** Data → Plugins: the plugins the platform lists (GET /api/v1/plugins) and each one's reach from its own status route. */
export function PluginGalleryPage() {
  const { list, error, refetch } = usePlugins()
  const loading = list == null && error == null
  const plugins = list ?? []
  const anyLoading = loading || plugins.some(p => p.loading)
  const reachable = plugins.filter(p => !p.loading && p.reach === 'ok').length
  const unread = plugins.filter(p => p.loading || p.reach === 'unknown').length
  const count = list == null ? null : `${reachable} of ${plugins.length} reachable${unread > 0 ? ` · ${unread} unknown` : ''}`

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="m-0 text-[15px] font-semibold">Plugins</h2>
        {count != null ? <span className="text-[12px] text-muted-foreground">{count}</span> : null}
        <span className="ml-auto"><Button variant="outline" size="sm" disabled={anyLoading} onClick={refetch}>Refresh</Button></span>
      </div>
      {error != null ? <StateRow kind="failed" title="The plugin list could not be read" why={error} onAction={refetch} /> : null}
      {loading ? <StateRow kind="notwired" title="Reading the plugin list…" /> : null}
      {list != null && plugins.length === 0 ? <StateRow kind="empty" title="The platform lists no plugins" /> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {plugins.map(plugin => {
          const tag = reachTag(plugin.reach, plugin.loading)
          return (
            <Panel key={plugin.id} attention={plugin.loading ? undefined : plugin.reach === 'fail' ? 'failing' : plugin.reach === 'degraded' ? 'degraded' : undefined}>
              <GroupHead
                title={plugin.name}
                leading={<StatusLamp value={plugin.loading ? 'unknown' : plugin.reach} kind="reach" />}
                actions={<DenseTag variant={tag.tagVariant}>{tag.tagLabel}</DenseTag>}
              />
              <p className="m-0 break-words font-mono text-[12px] text-muted-foreground">{plugin.repo || plugin.id}</p>
            </Panel>
          )
        })}
      </div>
    </div>
  )
}
