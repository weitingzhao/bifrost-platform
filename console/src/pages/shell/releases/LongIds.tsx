import { useState } from 'react'
import { Copy } from 'lucide-react'
import { LONG_ID } from '@/pages/shell/releases/longIdModel'

/**
 * Text that may hold long identifiers (an image digest `sha256:…`, a full commit SHA). On a desk they read whole; on a
 * phone each shows its first 12 characters with the full value on hover and a copy button (a 40px target), so a
 * digest never wraps over several lines.
 */
export function LongIds({ text }: { text: string }) {
  const parts = text.split(LONG_ID)
  return <>{parts.map((part, i) => (i % 2 === 0 ? part : <LongId key={`${i}:${part}`} value={part} />))}</>
}

function LongId({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => {})
  }
  return <>
    <span className="hidden sm:inline">{value}</span>
    <span className="inline-flex items-center gap-1 whitespace-nowrap sm:hidden">
      <span title={value}>{`${value.slice(0, 12)}…`}</span>
      <button type="button" onClick={copy} aria-label={copied ? 'Copied' : `Copy ${value}`} title={copied ? 'Copied' : 'Copy'}
        className="relative inline-flex size-6 items-center justify-center rounded-[var(--control-radius)] text-muted-foreground after:absolute after:-inset-2 after:content-[''] hover:text-foreground">
        <Copy aria-hidden className="size-3.5" />
      </button>
    </span>
  </>
}
