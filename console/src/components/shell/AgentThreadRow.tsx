import { agentThreadName, formatSeconds, lastEventText, type AgentThread } from '@/api/agentThreads'
import { Chip, Lamp } from '@/components/layout/consoleLayoutV0'
import type { Health } from '@/components/layout/consoleLayoutV0Model'

/** The thread's state in the four status words, and what exactly it is in its own words. */
function state(thread: AgentThread): { health: Health; label: string } {
  if (thread.status === 'silent') return { health: 'failing', label: `Silent ${formatSeconds(thread.quiet_seconds)}` }
  if (thread.status === 'host_lost') return { health: 'failing', label: 'Host lost' }
  if (thread.status === 'waiting_owner') return { health: 'degraded', label: 'Waiting for you' }
  if (thread.status === 'superseded') return { health: 'unknown', label: 'Superseded' }
  if (thread.status === 'in_turn') return { health: 'ok', label: 'In turn' }
  return { health: 'unknown', label: thread.status }
}

function StateTag({ thread }: { thread: AgentThread }) {
  const s = state(thread)
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-[12px] text-foreground" data-health={s.health} title={s.health}>
      <Lamp health={s.health} size="sm" />
      <span className="font-semibold">{s.health}</span>
      <span className="text-muted-foreground">·</span>
      <span>{s.label}</span>
    </span>
  )
}

function ageLine(thread: AgentThread): string {
  if (thread.status === 'waiting_owner') {
    const reason = thread.reason ? ` · ${thread.reason}` : ''
    return `waited ${formatSeconds(thread.quiet_seconds)}${reason}`
  }
  return `in turn ${formatSeconds(thread.in_turn_seconds)} · last ${lastEventText(thread)} ${formatSeconds(thread.quiet_seconds)} ago`
}

/** One agent thread mid-turn: who, where, state, and age. */
export function AgentThreadRow({ thread }: { thread: AgentThread }) {
  return (
    <li
      className="flex w-full min-w-0 list-none flex-col gap-1 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card)] px-3 py-2"
      data-agent-thread={thread.thread}
      data-agent-thread-status={thread.status}
    >
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 truncate text-[13px] font-semibold text-foreground">{agentThreadName(thread)}</span>
        <StateTag thread={thread} />
        {thread.work ? <Chip>{thread.work}</Chip> : null}
      </span>
      <span className="text-[12px] text-muted-foreground">{ageLine(thread)}</span>
      <span className="truncate font-mono text-[12px] text-muted-foreground">{`${thread.vendor} · ${thread.host}`}</span>
    </li>
  )
}
