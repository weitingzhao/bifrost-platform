import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PlanDrawing } from '../PlanDrawing'
import { buildBlocks, type Block, type BriefSources } from '../briefModel'
import { briefHash, parseBriefHash } from '../briefSpec'
import { briefText, pageItems } from '../briefText'
import { NOTE_CAVEAT, type BriefNote } from '../briefNotes'
import { PLAN_SECTIONS } from '../planView'

// 2026-12-04, task m_01M91Y1ZVS56K5VS5BQSP76T27: compose line-plan answers from sections,
// with attributed agent notes beside the system's sections (UI chief-of-staff request).
describe('line-plan sections and notes', () => {
  const source: BriefSources = {
    evaluation: { ok: true, data: {} },
    seats: { ok: true, data: [{ seat: '10-cockpit', thread: 'thread:local_ui' }] },
    tasks: { ok: true, data: { for: 'thread:local_ui', tasks: [{
      task_id: 'm_handoff', from: 'thread:local_ui', to: 'thread:local_worker', summary: 'Delegated work',
      spec: { task: 'Delegated work' }, at: '2026-12-04T18:00:00Z', state: 'claimed', need_by: null, overdue: false,
    }] } },
    releaseWindow: { ok: true, data: { open: false } },
    ledger: { ok: true, data: {
      id: '10-cockpit', goal: 'A visible goal',
      items: [
        { id: '10-cockpit/I1', title: 'Needs a decision', status: 'boundary', request: 'approval:1', work: ['LANE-ASK'], text: 'Ask words' },
        { id: '10-cockpit/I2', title: 'Currently building', status: 'pending', work: ['LANE-BUILD'], text: 'Build words', evidence: [{ kind: 'commit', ref: 'bifrost-platform@abc123', note: 'not on main' }] },
        { id: '10-cockpit/I3', title: 'Future work', status: 'unknown', work: ['LANE-FUTURE'], text: 'Future words' },
      ],
      done: { count: 1, recent: [{ id: '10-cockpit/I4', title: 'Finished work', status: 'ok', work: ['LANE-DONE'], text: 'Done words' }] },
      decided: [{ id: '10-cockpit/D1', title: 'An earlier decision', text: 'Decision words' }],
    } },
  }
  const note: BriefNote = { id: 'abc123def456', text: 'I expect 2 more days.', by: 'thread:local_abcdef12-1234', at: '2026-12-04T18:00:00Z' }
  const dom = (block: Block) => {
    const node = document.createElement('div')
    node.innerHTML = renderToStaticMarkup(<PlanDrawing plan={block.plan!} sections={block.sections} />)
    return node
  }
  const compose = (query: string, notes: BriefNote[] = []) => {
    const spec = parseBriefHash(`#brief?b=line-plan${query}&line=10-cockpit&words=1&form=full`)
    const blocks = buildBlocks(spec, source)
    return { spec, block: pageItems(spec, blocks, notes)[0] as Block, text: briefText(spec, blocks, 'now', false, notes) }
  }

  it('parses and round-trips parts and anchored notes in standard order', () => {
    const spec = parseBriefHash('#brief?b=line-plan,note-abc123def456@in-progress,ci-runs,note-111111111111&part=in-progress,needs-you,in-progress&line=10-cockpit')
    expect(spec.part).toEqual(['needs-you', 'in-progress'])
    expect(spec.notes).toEqual([{ id: note.id, at: 1, section: 'in-progress' }, { id: '111111111111', at: 2 }])
    expect(spec.ignored).toBe(0)
    expect(briefHash(spec)).toContain('note-abc123def456@in-progress')
    expect(parseBriefHash(briefHash(spec))).toEqual(spec)
  })

  it('counts unknown ids and rejects a section note without a matching preceding block', () => {
    const spec = parseBriefHash('#brief?b=note-abc123def456@in-progress,ci-runs,note-111111111111@done,line-plan,note-222222222222@bogus&part=bogus,done,also-bogus')
    expect(spec.part).toEqual(['done'])
    expect(spec.notes).toEqual([])
    expect(spec.ignored).toBe(5)
    const empty = parseBriefHash('#brief?b=line-plan&part=bogus')
    expect(empty.part).toEqual([])
    expect(parseBriefHash(briefHash(empty)).part).toEqual([])
  })

  it('keeps only requested sections and their rows and words in both faces', () => {
    const { block, text } = compose('&part=in-progress,needs-you')
    const node = dom(block)
    expect([...node.querySelectorAll('[data-plan-section]')].map(n => n.getAttribute('data-plan-section'))).toEqual(['needs-you', 'in-progress'])
    for (const included of ['Needs a decision', 'Currently building']) {
      expect(node.textContent).toContain(included)
      expect(text).toContain(included)
    }
    for (const excluded of ['A visible goal', 'Future work', 'Finished work', 'An earlier decision', 'Future words', 'Done words', 'Decision words', 'Debt:']) {
      expect(node.textContent).not.toContain(excluded)
      expect(text).not.toContain(excluded)
    }
    expect(text).toContain('Ask words')
    expect(text).toContain('Build words')
    expect(text).not.toContain('scope 4 items')
    // 2026-12-04 integration with LANE-FACE2-STUCK: summary belongs to tiles; stage stays with its item.
    expect(node.querySelector('.plan-stuck')).toBeNull()
    expect(text).not.toContain('Last 24h:')
    expect(node.textContent).toContain('on ready, not on main')
    expect(text).toContain('on ready, not on main')
    expect(block.sections?.map(s => s.id)).toEqual(['needs-you', 'in-progress'])
  })

  // LANE-FACE2-LIVE (3), 2026-12-05: what a delivery said it did not verify never reached its item.
  it('marks an item whose delivery left something unverified, the deliverer\'s words behind the row, in both faces', () => {
    const t = { task_id: 'm_build', from: 'thread:local_ui', to: 'thread:local_worker', summary: 'Build it', spec: { task: 'Build it', context: ['work: LANE-BUILD'] }, at: '2026-12-04T18:00:00Z', state: 'delivered', delivered_at: '2026-12-04T19:00:00Z', need_by: null, overdue: false, unverified: 'not checked on a real phone' }
    const src = { ...source, tasks: { ok: true as const, data: { for: 'thread:local_ui', tasks: [t] } } }
    const spec = parseBriefHash('#brief?b=line-plan&line=10-cockpit&form=full')
    const blocks = buildBlocks(spec, src)
    const block = pageItems(spec, blocks, [])[0] as Block
    const node = dom(block)
    const row = [...node.querySelectorAll('[data-plan-section="in-progress"] [data-sr-plan-item]')].find(n => n.textContent?.includes('Currently building'))!
    expect(row.querySelector('[data-sr-plan-chip="warn"]')?.textContent).toBe('unverified')
    expect(briefText(spec, blocks, 'now', false, [])).toContain("not verified, in local_worker's words (m_build): not checked on a real phone")
  })

  // LANE-FACE2-LIVE (4), 2026-12-05: a section asked for alone was a bare table with no way back to the whole page.
  it('heads one section alone with what it answers and the way back; on the whole page each section links to itself', () => {
    const one = dom(compose('&part=in-progress').block)
    expect(one.querySelector('[data-sr-sec-alone] [data-sr-sec-page]')?.textContent).toContain('In progress')
    expect(one.querySelector('[data-sr-sec-goal]')?.textContent).toBe('What is being done, who is on it and when it last moved')
    expect(one.querySelector('[data-sr-pill]')?.getAttribute('href')).toBe('#brief?b=line-plan&line=10-cockpit')
    expect(one.querySelector('[data-plan-section="in-progress"] [data-sr-sec]')?.getAttribute('data-sr-sec')).toBe('')
    const whole = dom(compose('').block)
    expect(whole.querySelector('[data-plan-section="recent"] [data-sr-alone]')?.getAttribute('href')).toBe('#brief?b=line-plan&line=10-cockpit&part=recent')
    expect(whole.querySelector('[data-plan-section="recent"] [data-sr-sec]')?.getAttribute('data-sr-sec')).toBe('bare')
  })

  it('places an attributed note after In progress and before Recent in both faces', () => {
    const { block, text } = compose(',note-abc123def456@in-progress', [note])
    const node = dom(block)
    const progress = node.querySelector('[data-plan-section="in-progress"]')!
    const aside = progress.nextElementSibling!
    expect(aside.getAttribute('data-testid')).toBe('brief-note')
    expect(aside.textContent).toContain('local_abcdef12')
    expect(aside.textContent).toContain('Dec 4')
    expect(aside.textContent).toContain(NOTE_CAVEAT)
    expect(aside.nextElementSibling?.getAttribute('data-plan-section')).toBe('recent')
    expect(text.indexOf('Currently building')).toBeLessThan(text.indexOf(note.text))
    expect(text.indexOf(note.text)).toBeLessThan(text.indexOf('— Not started'))
    expect(text).toContain(NOTE_CAVEAT)
  })

  // 2026-12-04, requester letter m_01M924PCR78B2AG79G99VSSDJS: include handed-out after done, with filtering and notes.
  it('keeps only Handed out and its anchored note in both faces', () => {
    const { block, text, spec } = compose(',note-abc123def456@handed-out&part=handed-out', [note])
    const node = dom(block)
    expect([...node.querySelectorAll('[data-plan-section]')].map(n => n.getAttribute('data-plan-section'))).toEqual(['handed-out'])
    expect(block.sections?.map(s => s.id)).toEqual(['handed-out'])
    expect(node.querySelector('[data-plan-section="handed-out"]')?.nextElementSibling?.textContent).toContain(note.text)
    expect(parseBriefHash(briefHash(spec))).toEqual(spec)
    for (const face of [node.textContent, text]) {
      expect(face).toContain('Delegated work')
      expect(face).toContain(note.text)
      for (const hidden of ['A visible goal', 'Needs a decision', 'Currently building', 'Future work', 'Finished work', 'An earlier decision', 'Debt']) expect(face).not.toContain(hidden)
    }
    const all = compose(',note-abc123def456@handed-out', [note])
    const aside = dom(all.block).querySelector('[data-plan-section="handed-out"]')?.nextElementSibling
    // Plan-page layout 2026-12-05: on the whole page Depends on follows Handed out in the right column.
    expect(aside?.nextElementSibling?.getAttribute('data-plan-section')).toBe('deps')
    expect(all.text.indexOf('— Done')).toBeLessThan(all.text.indexOf('— Handed out'))
    expect(all.text.indexOf(note.text)).toBeLessThan(all.text.indexOf('— Debt'))
  })

  it('keeps all sections by default, plain notes between blocks, and hides notes with omitted sections', () => {
    const all = compose(',note-abc123def456', [note])
    expect(all.block.sections?.map(s => s.id)).toEqual([...PLAN_SECTIONS])
    // Plan-page layout 2026-12-05: the Last 24h line heads the items column, not the numbers.
    expect(dom(all.block).querySelector('.plan-main .plan-stuck')?.textContent).toContain('Last 24h:')
    expect(all.text).toContain('Last 24h:')
    const blocks = buildBlocks(all.spec, source)
    expect(pageItems(all.spec, blocks, [note])[1]).toEqual({ note })
    const cut = compose(',note-abc123def456@in-progress&part=done', [note])
    expect(dom(cut.block).textContent).not.toContain(note.text)
    expect(cut.text).not.toContain(note.text)
    expect(cut.text).not.toContain('agent\'s note beside')
  })

  it('keeps missing-note explanations and places an empty section note before the next section', () => {
    const missing: BriefNote = { id: note.id, missing: 'notes not read: offline' }
    const { block, text } = compose(',note-abc123def456@debt', [missing])
    expect(dom(block).querySelector('[data-plan-section="debt"]')?.nextElementSibling?.textContent).toContain(missing.missing)
    expect(text.indexOf(missing.missing)).toBeLessThan(text.indexOf('— Decisions'))
  })
})
