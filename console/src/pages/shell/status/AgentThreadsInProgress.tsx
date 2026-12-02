import { SectionBand, ViewState } from '@bifrost/ui'
import { agentThreadsTitle } from './agentThreadsTitle'
import { ACTIVITY_FOLD_KEY } from './linesNowModel'
import { capacityRefusalStatusText, threadsMidTurn } from '@/api/agentThreads'
import { AgentThreadRow } from '@/components/shell/AgentThreadRow'
import { HostHeartbeatRow } from '@/components/shell/HostHeartbeatRow'
import { useAgentThreads } from '@/hooks/useAgentThreads'
import { GroupHead, ShowMore, StateRow } from '@/components/layout/consoleLayoutV0'
import { isSignedOutError, useShowMore } from '@/components/layout/consoleLayoutV0Model'

/** Threads shown before "Show N more"; silent and lost come first, so they are never the hidden ones. */
const THREADS_SHOWN = 5

/** Status → In progress: hosts, then agent threads mid-turn. Silent and lost come first. */
export function AgentThreadsInProgress() {
  const q = useAgentThreads()
  const mid = threadsMidTurn(q.data?.threads ?? [])
  const more = useShowMore(mid, THREADS_SHOWN)
  const hosts = q.data?.hosts ?? []
  const fullText = capacityRefusalStatusText(q.data)
  const fullLine =
    fullText === '' ? null : (
      <p className="m-0 text-[13px] text-foreground" data-monitoring-full>
        {fullText}
      </p>
    )
  // Failed or paused offline: the title says unknown, as Needs you does, not the last list's count.
  const unreadable = q.isError || q.isPaused
  let body
  if (q.isError) {
    const message = `Could not read agent threads: ${q.error instanceof Error ? q.error.message : 'request failed'}`
    body = <StateRow kind={isSignedOutError(q.error) ? 'signedout' : 'failed'} title={message} />
  } else if (q.isPaused) {
    body = <StateRow kind="failed" title="Could not read agent threads — offline." />
  } else if (q.data == null) {
    body = <ViewState kind="loading" title="Loading agent threads…" rows={3} cols={4} />
  } else {
    body = (
      <div className="flex w-full min-w-0 flex-col gap-3">
        {fullLine}
        {hosts.length > 0 ? (
          <div className="flex min-w-0 flex-col gap-2">
            <GroupHead title={`Hosts · ${hosts.length}`} />
            <ul className="m-0 grid w-full min-w-0 grid-cols-1 gap-2 p-0 lg:grid-cols-2" aria-label="Hosts">
              {hosts.map(host => (
                <HostHeartbeatRow key={host.host} host={host} />
              ))}
            </ul>
          </div>
        ) : null}
        {mid.length === 0 ? (
          <StateRow kind="empty" title="No agent thread is mid-turn." />
        ) : (
          <div className="flex min-w-0 flex-col gap-2">
            <GroupHead title={`Threads mid-turn · ${mid.length}`} />
            <ul className="m-0 grid w-full min-w-0 grid-cols-1 gap-2 p-0 lg:grid-cols-2">
              {more.shown.map(t => (
                <AgentThreadRow key={`${t.vendor}/${t.thread}`} thread={t} />
              ))}
            </ul>
            <ShowMore hidden={more.hidden} all={more.all} onToggle={more.toggle} noun={more.hidden === 1 ? 'more thread' : 'more threads'} />
          </div>
        )}
      </div>
    )
  }
  return (
    <section aria-label="In progress" className="flex w-full min-w-0 flex-col gap-3">
      <SectionBand id="in-progress" title={agentThreadsTitle(unreadable, q.data == null, mid.length)} persistKey={ACTIVITY_FOLD_KEY} />
      <div className="flex w-full min-w-0 flex-col gap-3">{body}</div>
    </section>
  )
}
