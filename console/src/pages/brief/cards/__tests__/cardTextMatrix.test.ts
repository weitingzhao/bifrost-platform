import { describe, expect, it } from 'vitest'
import { cardText, type CardSummary } from '../cardTypes'

// 2026-12-08, ui-console on the matrix layout (m_01M9C31HTFMH7Y4S99KQQ6BNDZ): the text face keeps a matrix card, each
// cell after the first named by its column, so an agent reads which question a share answers.
describe('a matrix card in the text face', () => {
  it('names each cell by its column; other layouts stay as they were', () => {
    const card = {
      id: 'sdk-conclusion', name: 'SDK', scope: 'four layers × three questions', every: '60 s', href: '#brief?b=sdk-conclusion', source: 'system', size: 'hero', at: '2026-12-08T18:00:00Z',
      main: { value: '–', unit: 'of 4 layers connected' }, say: 'Connected is not measured until the first daily scan.', state: 'watch', exceptions: [], chart: null,
      table: { columns: ['Layer', 'Connected', 'Standard', 'Used'], layout: 'matrix', rows: [{ id: 'sdk-layer-blocks', cells: [{ text: 'Blocks' }, { text: 'after the daily scan', owed: true }, { text: '1 of 11 drift', mark: 'idle' }, { text: '51% blocks', mark: 'idle' }] }] },
    } as CardSummary
    expect(cardText(card)).toContain('Blocks | Connected: not measured · after the daily scan | Standard: 1 of 11 drift | Used: 51% blocks')
    expect(cardText({ ...card, table: { ...card.table!, layout: 'list' } })).toContain('Blocks | not measured · after the daily scan | 1 of 11 drift | 51% blocks')
  })
})
