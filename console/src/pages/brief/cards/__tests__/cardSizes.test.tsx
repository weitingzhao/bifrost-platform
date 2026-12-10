import { expect, it } from 'vitest'
import { sizePage, sizesOf } from '@/api/briefSizes'

// 2026-12-08, BRIEF-SPEC 5d: a widget's size is kept on the platform per user, page and block.
it('keeps only bands from the platform\'s answer, and keys a page by its preset or its blocks', () => {
  expect(sizesOf({ sizes: { sdk: { a: 'L', b: 'huge' } }, version: 3 })).toEqual({ sizes: { sdk: { a: 'L' } }, version: 3 })
  expect(sizesOf(null)).toEqual({ sizes: {}, version: 0 })
  expect(sizePage('sdk', ['x'])).toBe('sdk')
  expect(sizePage(null, ['ci-flow', 'ci-queue'])).toBe('b:ci-flow,ci-queue')
})
