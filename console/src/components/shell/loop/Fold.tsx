import type { ReactNode } from 'react'

/** A folded block of detail under a page's answer: closed by default, its title says what is inside. */
export function Fold({ title, children }: { title: string; children: ReactNode }) {
  return <details className="group rounded-xl border border-[var(--card-border)] px-3">
    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
      <span aria-hidden className="inline-block w-3 text-muted-foreground transition-transform group-open:rotate-90">▸</span>{title}
    </summary>
    <div className="pb-3">{children}</div>
  </details>
}
