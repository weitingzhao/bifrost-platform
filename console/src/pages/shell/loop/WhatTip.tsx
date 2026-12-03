import { useEffect, useRef, useState, type ReactNode } from 'react'

/**
 * A round "?" beside a title: the sentence that explains it opens on a press instead of taking a line (ZONE-1 五).
 * A press outside or Escape closes it. Where the workspace raises buttons to 44px it is 44px wide too, so it stays round.
 */
export function WhatTip({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  return <span ref={box} className="relative inline-flex shrink-0">
    <button type="button" aria-label={`About ${label}`} aria-expanded={open} onClick={() => setOpen(o => !o)}
      className="inline-flex size-7 max-lg:size-11 pointer-coarse:size-11 items-center justify-center rounded-full border border-[var(--card-border)] bg-transparent p-0 text-xs font-semibold text-muted-foreground hover:text-foreground">
      ?
    </button>
    {open && <span role="note" className="absolute right-0 top-full z-20 mt-1 w-64 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card)] p-3 text-left text-sm font-normal text-foreground shadow-lg">{children}</span>}
  </span>
}
