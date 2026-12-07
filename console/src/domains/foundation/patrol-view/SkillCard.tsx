import type { ReactNode } from 'react'
import { StatusLamp } from '@bifrost/ui'
import type { PatrolSkill } from '@/api/patrol'
import { describeCronSchedule, formatCountdownTo } from './cronSchedule'
import { levelTag, statusLamp, resultTag } from './presentation'
import { operatorTime } from '@/lib/shell/operatorClock'

/** The raw cron behind a schedule sentence, on hover or focus only: it runs on UTC (I100 v3). */
export function CronHint({ expr }: { expr: string }) {
  const text = `Cron (UTC): ${expr}`
  return (
    <span tabIndex={0} title={text} aria-label={text}
      className="ml-1 inline-flex h-4 w-4 cursor-help items-center justify-center rounded-full border border-[var(--border)] align-middle text-[10px] text-[var(--muted-foreground)]">?</span>
  )
}

/**
 * One patrol skill as a card, for a phone: the same things the table row says (SkillObservationCells), stacked, so
 * the eight columns never scroll sideways at 390 (I100, the Owner's three-width review). `actions` and `history` are
 * the page's own controls and run history, passed in as they are.
 */
export function SkillCard({ skill, expanded, skillRunning, now, toggleSkill, actions, history }: {
  skill: PatrolSkill
  expanded: boolean
  skillRunning: boolean
  now: number
  toggleSkill: (id: string) => void
  actions: ReactNode
  history: ReactNode
}) {
  const next = skill.enabled && skill.next_run_at ? `${operatorTime(skill.next_run_at)} · ${formatCountdownTo(skill.next_run_at, now)}` : '—'
  return (
    <li className="flex min-w-0 flex-col gap-1.5 rounded-[var(--control-radius)] bg-[var(--control-fill)] px-3 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <button type="button" className="text-left font-medium text-primary hover:underline" aria-expanded={expanded}
          onClick={() => toggleSkill(skill.id)} title="Show run history">{skill.name}</button>
        {levelTag(skill.trust_level)}
        <span className="inline-flex items-center gap-1 text-[var(--text-dense-caption)]">
          <StatusLamp value={statusLamp(skill.enabled)} kind="reach" />{skill.enabled ? 'enabled' : 'disabled'}
        </span>
      </div>
      {skill.description ? <p className="m-0 text-[var(--text-dense-caption)] text-[var(--muted-foreground)]">{skill.description}</p> : null}
      <dl className="m-0 grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-[var(--text-dense-caption)]">
        <dt className="text-[var(--muted-foreground)]">Schedule</dt>
        <dd className="m-0">{describeCronSchedule(skill.schedule)}<CronHint expr={skill.schedule} /></dd>
        <dt className="text-[var(--muted-foreground)]">Last result</dt>
        <dd className="m-0 inline-flex items-center gap-1">
          {skillRunning && <StatusLamp value="degraded" kind="reach" />}
          {resultTag(skill.last_result === 'running' || skillRunning ? 'running' : skill.last_result)}
        </dd>
        <dt className="text-[var(--muted-foreground)]">Last run</dt>
        <dd className="m-0">{skill.last_run_at ? operatorTime(skill.last_run_at) : '—'}</dd>
        <dt className="text-[var(--muted-foreground)]">Next run</dt>
        <dd className="m-0 font-mono-tabular">{next}</dd>
      </dl>
      {actions}
      {expanded ? history : null}
    </li>
  )
}
