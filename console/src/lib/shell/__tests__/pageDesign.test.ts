import { describe, expect, it } from 'vitest'
import { PAGE_DESIGN, reviewsOwed } from '../pageDesign'
import { SHELL_ROUTE_IDS } from '../consoleRoutes'

// 2026-12-02 (ZONE-1 v5): a page counts as delivered only with both business and design passed; the route list
// gains the business question, new or remade, and the three-width review (date, reviewer).
describe('page design records', () => {
  it('name routes the Console has, once each', () => {
    for (const p of PAGE_DESIGN) expect(SHELL_ROUTE_IDS).toContain(p.route)
    const keys = PAGE_DESIGN.map(p => `${p.route}#${p.section ?? ''}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('give every page a business question and a reviewer or an owed one', () => {
    for (const p of PAGE_DESIGN) {
      expect(p.question.trim().length).toBeGreaterThan(0)
      if (p.review) expect(p.review.by.trim().length).toBeGreaterThan(0)
    }
  })

  it('list the pages still owed a review', () => {
    const owed = { route: 'command', question: 'q', change: 'remade', review: null } as const
    expect(reviewsOwed([...PAGE_DESIGN, owed])).toEqual([...reviewsOwed(), owed])
    // 10-cockpit/I99 (2026-12-07): Loop · Overview passed its three-width review on PROD (f29fce03).
    expect(reviewsOwed().map(p => p.route)).not.toContain('command')
  })
})
