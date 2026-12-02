import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { cn } from '@bifrost/ui'
import '@/styles/consoleLayoutV0.css'
import { HEALTH_LAMP, type Health } from '@/components/layout/consoleLayoutV0Model'

/*
 * Console layout rules v0, the parts a page composes. A page opts in with `data-layout="v0"` on its root
 * (`LAYOUT_V0`); the scoped stylesheet then gives everything under it the flat card (12px radius, 1px token border,
 * no shadow), flat bordered controls and readable chips. Headings: page answer 22px, section 15px (SectionBand),
 * group 13px (`GroupHead`). Spacing only 4 / 8 / 12 / 16 / 24 / 32. Colours only through tokens.
 */

/** A lamp: a filled dot in the lamp token; unknown is a hollow ring, never drawn as good. */
export function Lamp({ health, size = 'md', label, className, ...rest }: {
  health: Health
  size?: 'sm' | 'md' | 'lg'
  /** Accessible name when the lamp stands alone (no word beside it). */
  label?: string
  className?: string
} & Record<`data-${string}`, string | undefined>) {
  const px = size === 'lg' ? 'size-3' : size === 'sm' ? 'size-2' : 'size-2.5'
  const hollow = health === 'unknown'
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      title={label}
      className={cn('inline-block shrink-0 rounded-full', px, hollow && 'border border-[var(--color-lamp-gray)]', className)}
      style={hollow ? undefined : { background: HEALTH_LAMP[health] }}
      {...rest}
    />
  )
}

/** Lamp and word together, so the state reads without colour. */
export function HealthWord({ health, className }: { health: Health; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-foreground', className)} data-health={health}>
      <Lamp health={health} size="sm" />
      {health}
    </span>
  )
}

/** A classification chip (env, scope): token foreground on a token background, never a faint tint. */
export function Chip({ children, className, title }: { children: ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex shrink-0 items-center rounded-full border border-[var(--card-border)] bg-[var(--muted)] px-2 py-0.5 text-[12px] font-medium leading-4 text-foreground',
        className,
      )}
    >
      {children}
    </span>
  )
}

/** A link that acts: a flat bordered button shape, 40px tall, verb first. */
export function ActionLink({ href, children, className, title, onClick }: {
  href: string
  children: ReactNode
  className?: string
  title?: string
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void
}) {
  return (
    <a href={href} title={title} onClick={onClick} className={cn('v0-action', className)}>
      {children}
    </a>
  )
}

/** Group heading (L2): 13px / 600, optional lamp before and controls at the end. */
export function GroupHead({ title, leading, after, actions, as: Tag = 'h3' }: {
  title: ReactNode
  leading?: ReactNode
  after?: ReactNode
  actions?: ReactNode
  as?: 'h3' | 'h4'
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {leading}
      <Tag className="m-0 text-[13px] font-semibold text-foreground">{title}</Tag>
      {after}
      {actions != null ? <span className="ml-auto inline-flex shrink-0 flex-wrap items-center gap-2">{actions}</span> : null}
    </div>
  )
}

/**
 * The flat card. `attention` adds the 4px status bar on the left for a degraded or failing card.
 */
export function Panel({ children, attention, className, as: Tag = 'div', ...rest }: {
  children: ReactNode
  attention?: Health
  className?: string
  as?: 'div' | 'section' | 'li'
} & Record<`aria-${string}` | `data-${string}`, string | undefined>) {
  const bar = attention === 'failing' || attention === 'degraded'
  return (
    <Tag
      className={cn('v0-panel flex min-w-0 flex-col gap-2 p-3 sm:p-4', bar && 'v0-panel--bar', className)}
      style={bar ? ({ '--v0-bar': HEALTH_LAMP[attention] } as CSSProperties) : undefined}
      {...rest}
    >
      {children}
    </Tag>
  )
}

/** A folded group inside a section: closed by default, the title says what is inside. */
export function GroupFold({ title, children, className, onToggle }: {
  title: ReactNode
  children: ReactNode
  className?: string
  onToggle?: (open: boolean) => void
}) {
  return (
    <details
      className={cn('v0-fold group/fold', className)}
      onToggle={onToggle ? e => onToggle((e.currentTarget as HTMLDetailsElement).open) : undefined}
    >
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-3 text-[13px] font-semibold text-foreground [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="inline-block w-3 text-muted-foreground transition-transform group-open/fold:rotate-90">▸</span>
        {title}
      </summary>
      <div className="flex min-w-0 flex-col gap-3 px-3 pb-3">{children}</div>
    </details>
  )
}

/** Links to other pages, at the page's end; never loose between sections. */
export function RelatedLinks({ children }: { children: ReactNode }) {
  return (
    <nav aria-label="Related" className="flex min-w-0 flex-wrap items-center gap-2 border-t border-[var(--table-rule)] pt-4">
      <span className="text-[12px] font-medium text-muted-foreground">Related</span>
      {children}
    </nav>
  )
}


/**
 * A region with no data to show — failed, signed out, empty, not measured — as one short row: its lamp, what it
 * is, and the full reason, wrapping on a phone rather than truncated. Only a failed read is red.
 */
export function StateRow({ kind, title, detail, onAction, actionLabel = 'Retry', plain = false }: {
  kind: 'failed' | 'signedout' | 'empty' | 'notwired'
  title: string
  /** Inside a card: a plain row with no frame of its own. */
  plain?: boolean
  detail?: string
  onAction?: () => void
  actionLabel?: string
}) {
  return (
    <div
      role={kind === 'failed' ? 'alert' : 'status'}
      data-state={kind}
      className={plain ? 'flex min-w-0 items-start gap-2 py-1' : 'flex min-w-0 items-start gap-2 rounded-[var(--control-radius)] border border-[var(--card-border)] px-3 py-2'}
    >
      <Lamp health={kind === 'failed' ? 'failing' : 'unknown'} size="sm" className="mt-1.5" />
      <p className="m-0 min-w-0 flex-1 break-words text-[13px] leading-5">
        <span className="font-semibold text-foreground">{title}</span>
        {detail ? <span className="ml-2 text-[12px] text-muted-foreground">{detail}</span> : null}
      </p>
      {onAction != null ? (
        <button type="button" className="v0-action shrink-0" onClick={onAction}>{actionLabel}</button>
      ) : null}
    </div>
  )
}

/** The control under a shortened list: "Show N more", then "Show fewer". Nothing when nothing is hidden. */
export function ShowMore({ hidden, all, onToggle, noun = 'more' }: { hidden: number; all: boolean; onToggle: () => void; noun?: string }) {
  if (hidden <= 0) return null
  return (
    <button type="button" className="v0-action self-start" aria-expanded={all} onClick={onToggle}>
      {all ? 'Show fewer' : `Show ${hidden} ${noun}`}
    </button>
  )
}
