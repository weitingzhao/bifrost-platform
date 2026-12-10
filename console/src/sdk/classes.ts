/*
 * The five kinds of question a widget answers. Now: what is going on; Health: how well it runs; Build: what is being
 * made; Debt: what should only fall; History: whether what was done did what was said. Their rules are scopeClasses.ts.
 */
export const CLASS_IDS = ['now', 'health', 'build', 'debt', 'history'] as const
export type BandKind = (typeof CLASS_IDS)[number]
export type Class = { id: BandKind; name: string; asks: string }
export const CLASSES: readonly Class[] = [
  { id: 'now', name: 'Now', asks: 'What is happening?' },
  { id: 'health', name: 'Health', asks: 'Is it running well?' },
  { id: 'build', name: 'Build', asks: 'What is being built?' },
  { id: 'debt', name: 'Debt', asks: 'What do we owe?' },
  { id: 'history', name: 'History', asks: 'Did it work?' },
]
export const CLASS_BY_ID = Object.fromEntries(CLASSES.map(c => [c.id, c])) as Record<BandKind, Class>
