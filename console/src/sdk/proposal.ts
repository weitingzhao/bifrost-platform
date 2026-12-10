import type { BriefPageDef } from './pageShape'
/** An agent's proposed arrangement of a page (ProposalBar): what for, why, and what of it cannot be drawn here. */
export type Proposal = { theme: string; why: string; def: BriefPageDef; reasons: Record<string, string>; dropped: string[] }
/** A proposal that can be drawn, not a reason it cannot. */
export const isDrawable = <P extends Proposal>(p: P | { why: string } | null): p is P => p != null && 'def' in p
