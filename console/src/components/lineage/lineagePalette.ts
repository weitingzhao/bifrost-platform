/** The lineage graph's colours, shared by Work → Lineage and the CI report's merges graph (MergeGraph). */
/** Distinct hues readable on dark and light surfaces (git-graph style). */
export const PALETTE = ['#f472b6', '#60a5fa', '#34d399', '#fbbf24', '#a78bfa', '#f87171', '#22d3ee', '#fb923c', '#a3e635', '#e879f9']
/** Lane rails: visible on both themes without competing with thread colours. */
export const RAIL = 'color-mix(in srgb, var(--color-muted-foreground, #8a8f98) 70%, transparent)'
/** Alternating repo-group bands: a repo and its branch lanes share one. */
export const BAND = 'color-mix(in srgb, var(--color-muted-foreground, #8a8f98) 7%, transparent)'
