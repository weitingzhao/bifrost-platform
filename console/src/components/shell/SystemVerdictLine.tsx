import { useSystemVerdict } from '@/domains/foundation/shell/useShellStatusLine'
import { type SystemVerdict } from '@/lib/shell/shellStatusLine'
import { HealthWord, Lamp, Panel } from '@/components/layout/consoleLayoutV0'
import { type Health } from '@/components/layout/consoleLayoutV0Model'

const TONE_HEALTH: Record<SystemVerdict['tone'], Health> = {
  loading: 'unknown',
  ok: 'ok',
  degraded: 'degraded',
  failing: 'failing',
  unknown: 'unknown',
}

/**
 * The page's answer (L0): one lamp and the verdict sentence at 22px, then every failing and degraded cause with
 * its lamp, word and source. A failing or degraded answer carries the status bar on the left.
 */
function SystemVerdictView({
  verdict,
  showCauses = false,
  link = false,
}: {
  verdict: SystemVerdict
  showCauses?: boolean
  link?: boolean
}) {
  const failing = verdict.causes.filter(cause => cause.level === 'fail')
  const degraded = verdict.causes.filter(cause => cause.level === 'degraded')
  const health = TONE_HEALTH[verdict.tone]
  const sentence = link ? (
    <a href="#status" className="text-inherit no-underline hover:underline">
      {verdict.sentence}
    </a>
  ) : (
    verdict.sentence
  )
  const causes = [...failing, ...degraded]
  return (
    <Panel as="section" attention={health} aria-label="Verdict" data-shell-verdict="" data-tone={verdict.tone} className="w-full gap-3">
      <p className="m-0 flex min-w-0 items-center gap-3 text-[22px] font-bold leading-7 text-foreground">
        <Lamp health={health} size="lg" />
        <span className="min-w-0 break-words">{sentence}</span>
      </p>
      {showCauses && causes.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]" aria-label="Causes">
          {causes.map(cause => (
            <li key={`${cause.level}-${cause.source}-${cause.label}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <HealthWord health={cause.level === 'fail' ? 'failing' : 'degraded'} className="sm:w-[88px]" />
              <span className="min-w-0 text-foreground">{cause.label}</span>
              <span className="ml-2 text-[12px] font-normal text-[color-mix(in_srgb,var(--muted-foreground)_80%,transparent)]">{cause.source}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {showCauses && verdict.unreadable.length > 0 && verdict.tone !== 'unknown' ? (
        <p className="m-0 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          <HealthWord health="unknown" className="sm:w-[88px]" />
          Not read: {verdict.unreadable.join(', ')}
        </p>
      ) : null}
    </Panel>
  )
}

export function SystemVerdictLine({ showCauses = false, link = false }: { showCauses?: boolean; link?: boolean }) {
  const { verdict } = useSystemVerdict()
  return <SystemVerdictView verdict={verdict} showCauses={showCauses} link={link} />
}
