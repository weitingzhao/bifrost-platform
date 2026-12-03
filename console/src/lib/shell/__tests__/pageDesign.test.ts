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

  it('give every page a business question and a dated review or an owed one', () => {
    for (const p of PAGE_DESIGN) {
      expect(p.question.trim().length).toBeGreaterThan(0)
      if (p.review) expect(p.review.at).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })

  it('list the pages still owed a review', () => {
    expect(reviewsOwed().map(p => p.route)).toContain('command')
  })
})
