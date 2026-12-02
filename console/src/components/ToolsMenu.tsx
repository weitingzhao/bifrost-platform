import { useState } from 'react'
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
} from '@bifrost/ui'
import { ExternalLink, Wrench } from 'lucide-react'
import { OPS_TOOLS, useOpsToolUrls } from '@/lib/architecture/opsToolRackCatalog'

/** Header Tools popover — always-on discovery for external UIs (new tab, no iframe). */
export function ToolsMenu({ className }: { className?: string }) {
  const [open, setOpen] = useState(false)
  // The addresses are only needed while the menu is open; the shell does not read them on every page.
  const urls = useOpsToolUrls(open)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(
            'h-7 w-7 shrink-0 px-0 text-muted-foreground shadow-sm',
            className,
          )}
          title="External tools — Gitea, Grafana, Dagster"
          aria-label="Open Tools menu"
        >
          <Wrench size={14} aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-2" sideOffset={6}>
        <p className="m-0 px-1.5 pb-1.5 text-dense-meta font-semibold uppercase tracking-wide text-muted-foreground">
          External tools
        </p>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {OPS_TOOLS.map(tool => {
            const href = urls[tool.id]
            return (
              <li key={tool.id}>
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-start gap-2 rounded-md px-1.5 py-1.5 text-foreground no-underline hover:bg-secondary/80"
                >
                  <ExternalLink
                    size={14}
                    className="mt-0.5 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-dense-label font-medium">{tool.label}</span>
                    <span className="block text-dense-caption text-muted-foreground">
                      {tool.purpose}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-dense-micro text-muted-foreground/80">
                      {href ?? 'The platform gives no address for it'}
                    </span>
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
        <p className="m-0 border-t border-[var(--table-rule)] px-1.5 pt-1.5 text-dense-micro text-muted-foreground">
          Opens in a new tab — not embedded in Console.
        </p>
      </PopoverContent>
    </Popover>
  )
}
