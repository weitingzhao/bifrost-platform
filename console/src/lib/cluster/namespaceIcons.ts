import type { LucideIcon } from 'lucide-react'
import { Boxes } from 'lucide-react'

/** One icon for every namespace: what a namespace is comes from the map's ownership, not a per-name table. */
export function namespaceIcon(_k8sName: string): LucideIcon {
  return Boxes
}
