import { describe, expect, it, vi } from 'vitest'
import { latestLineNote, latestLineNotes, NOTE_DAYS, NOTE_MEDIA, NOTE_MAX, NOTE_PAGES, noteBody, noteText, readNotes, type NoteMeta, noteLines, slottedNote } from '../briefNotes'

// 2026-12-04 PROD: a line's page explanation lived only in chat (owner_said 64343f32-982a-41c1-bd7c-3b50d2f7da09).
describe('a line’s latest brief note', () => {
  const now = Date.parse('2026-12-04T20:00:00Z')
  const line = '10-cockpit'
  const meta = (id: number): NoteMeta => ({ artifact_id: `sha256:${id.toString(16).padStart(64, '0')}`, media_type: NOTE_MEDIA, created_by_actor_id: 'thread:local_12345678', created_at: new Date(now - id * 1000).toISOString() })
  const response = (words: string, seat?: string) => ({ media_type: NOTE_MEDIA, text: noteBody(words, 7, seat) })

  it('finds the note with its recorded author, time, line and window', async () => {
    const m = meta(1)
    const list = vi.fn(async (_path: string) => ({ artifacts: [m] }))
    const text = vi.fn(async () => response('x'.repeat(NOTE_MAX + 1), line))
    expect(await latestLineNote(line, list, text, now)).toEqual({ id: m.artifact_id.slice(7, 19), text: 'x'.repeat(NOTE_MAX), line, days: 7, by: m.created_by_actor_id, at: m.created_at })
    const url = new URL(list.mock.calls[0][0]!, 'https://platform.test')
    expect(url.pathname).toBe('/api/v1/agentrt/artifacts')
    expect(Object.fromEntries(url.searchParams)).toEqual({ kind: 'brief', limit: '100', since: new Date(now - NOTE_DAYS * 86_400_000).toISOString() })
    expect(text).toHaveBeenCalledWith(`/api/v1/agentrt/artifacts/${m.artifact_id}`)
    const [byId] = await readNotes([m.artifact_id.slice(7, 19)], list, text, now)
    expect(byId).toHaveProperty('line', line)
  })

  // A summary of every line's conclusion asks for each line's newest note: one walk, the newest of each, then stop.
  it('finds several lines\' newest notes in one walk, and says why for a line with none', async () => {
    const list = vi.fn(async () => ({ artifacts: [meta(1), meta(2), meta(3)] }))
    const text = vi.fn(async (path: string) => {
      if (path.endsWith(meta(1).artifact_id)) return response('ci newest', '3-4-verify-release-ci')
      if (path.endsWith(meta(2).artifact_id)) return response('cockpit', line)
      return response('ci older', '3-4-verify-release-ci')
    })
    const got = await latestLineNotes(['3-4-verify-release-ci', line, '6-compute'], list, text, now)
    expect(got.get('3-4-verify-release-ci')).toHaveProperty('text', 'ci newest')
    expect(got.get(line)).toHaveProperty('text', 'cockpit')
    expect(got.get('6-compute')).toEqual({ missing: `no note written for this line in the last ${NOTE_DAYS} days` })
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('picks the newest of two and stops reading bodies immediately', async () => {
    const text = vi.fn(async (path: string) => response(path.endsWith(meta(1).artifact_id) ? 'newest' : 'older', line))
    expect(await latestLineNote(line, async () => ({ artifacts: [meta(1), meta(2)] }), text, now)).toHaveProperty('text', 'newest')
    expect(text).toHaveBeenCalledTimes(1)
  })

  it('skips another line, untagged notes and non-note bodies, and follows the list cursor', async () => {
    const list = vi.fn(async (path: string) => path.includes('before=') ? { artifacts: [meta(4)] } : { artifacts: [meta(1), meta(2), meta(3)], next: 'cursor+time' })
    const text = vi.fn(async (path: string) => {
      if (path.endsWith(meta(1).artifact_id)) return response('another line', '3-4-verify-release-ci')
      if (path.endsWith(meta(2).artifact_id)) return response('untagged')
      if (path.endsWith(meta(3).artifact_id)) return { media_type: NOTE_MEDIA, text: '{"kind":"task-brief","text":"other"}' }
      return response('mine', line)
    })
    expect(await latestLineNote(line, list, text, now)).toHaveProperty('text', 'mine')
    expect(text.mock.calls.map(([path]) => path)).toEqual([1, 2, 3, 4].map(id => `/api/v1/agentrt/artifacts/${meta(id).artifact_id}`))
    expect(new URL(list.mock.calls[1][0], 'https://platform.test').searchParams.get('before')).toBe('cursor+time')
  })

  it('says none written when there is no note in the window', async () => {
    const text = vi.fn(async () => response('old', line))
    const old = { ...meta(1), created_at: new Date(now - (NOTE_DAYS + 1) * 86_400_000).toISOString() }
    for (const artifacts of [[], [old]]) {
      expect(await latestLineNote(line, async () => ({ artifacts }), text, now)).toEqual({ missing: `no note written for this line in the last ${NOTE_DAYS} days` })
    }
    expect(text).not.toHaveBeenCalled()
  })

  it('reports the cap after 20 reads across pages without reading a 21st body', async () => {
    const list = vi.fn(async (path: string) => path.includes('before=') ? { artifacts: Array.from({ length: 11 }, (_, i) => meta(i + 11)) } : { artifacts: Array.from({ length: 10 }, (_, i) => meta(i + 1)), next: 'older' })
    const text = vi.fn(async () => response('someone else', 'another-line'))
    expect(await latestLineNote(line, list, text, now)).toEqual({ missing: 'latest line note not found: cap of 20 body reads reached' })
    expect(text).toHaveBeenCalledTimes(20)
  })

  it('allows a match in the twentieth body and distinguishes an exhausted list from a cap', async () => {
    const artifacts = Array.from({ length: 20 }, (_, i) => meta(i + 1))
    const list = async () => ({ artifacts })
    const text = vi.fn(async (path: string) => response('found', path.endsWith(meta(20).artifact_id) ? line : 'another-line'))
    expect(await latestLineNote(line, list, text, now)).toHaveProperty('line', line)
    expect(text).toHaveBeenCalledTimes(20)
    expect(await latestLineNote(line, list, async () => response('other'), now)).toHaveProperty('missing', `no note written for this line in the last ${NOTE_DAYS} days`)
  })

  it('reports a list failure as not read, including a later page', async () => {
    const text = vi.fn(async () => response('other'))
    for (const later of [false, true]) {
      const list = async (path: string) => {
        if (later && !path.includes('before=')) return { artifacts: [meta(1)], next: 'older' }
        throw new Error('HTTP 503')
      }
      expect(await latestLineNote(line, list, text, now)).toEqual({ missing: 'notes not read: HTTP 503' })
    }
  })

  it('does not claim an older note is latest when a newer body failed to load', async () => {
    const text = vi.fn(async () => { throw new Error('HTTP 502') })
    expect(await latestLineNote(line, async () => ({ artifacts: [meta(1), meta(2)] }), text, now)).toEqual({ missing: 'note not read: HTTP 502' })
    expect(text).toHaveBeenCalledTimes(1)
  })

  it('keeps list paging bounded when artifacts have no readable JSON bodies', async () => {
    const list = vi.fn(async () => ({ artifacts: [{ ...meta(1), media_type: 'text/plain' }], next: 'older' }))
    const text = vi.fn(async () => response('never read'))
    expect(await latestLineNote(line, list, text, now)).toHaveProperty('missing', `latest line note not found: cap of ${NOTE_PAGES} list pages reached`)
    expect(list).toHaveBeenCalledTimes(NOTE_PAGES)
    expect(text).not.toHaveBeenCalled()
  })

  it('preserves old note bodies and carries only valid line ids', () => {
    expect(noteBody('old')).toBe('{"kind":"brief-note","text":"old"}')
    expect(noteText(noteBody('new', 1, line))).toEqual({ text: 'new', days: 1, line })
    expect(noteText(noteBody('bad line', undefined, 'UPPER'))).toEqual({ text: 'bad line' })
  })
})

// LANE-FACE2-NOTE, task m_01M93HS3RK, 2026-12-05: on #brief?b=note-46181d351a3b,line-plan&line=10-cockpit the note the
// address named (written for 10-cockpit) was drawn across the whole page above the plan, ~600px tall, and the plan's
// own note place showed another one. The named note takes the plan's place; a note for another line stays a block.
describe('slottedNote', () => {
  const spec = (notes: { section?: string }[], line: string | null = '10-cockpit') => ({ blocks: ['line-plan'], line, notes })
  const n = (line?: string) => ({ id: 'abc', text: 't', by: 'thread:x', at: '2026-12-05T16:44:03Z', ...(line ? { line } : {}) })
  it("puts the address's note for the plan's line in the plan's note place", () => {
    expect(slottedNote(spec([{}, {}]), [n('3-4-verify-release-ci'), n('10-cockpit')])).toBe(1)
  })
  // Its controls: a note for another line, one with no line, one placed in a section, or no line-plan: none is slotted.
  it('leaves every other note where the address puts it', () => {
    expect(slottedNote(spec([{}]), [n('3-4-verify-release-ci')])).toBe(-1)
    expect(slottedNote(spec([{}]), [n()])).toBe(-1)
    expect(slottedNote(spec([{ section: 'rounds' }]), [n('10-cockpit')])).toBe(-1)
    expect(slottedNote({ blocks: ['ci-runs'], line: '10-cockpit', notes: [{}] }, [n('10-cockpit')])).toBe(-1)
  })
})

// LANE-FACE2-NOTE, same task: the note's short lines on their own ("看的时候留意（都在改）", "在做") are its headings and
// read heavier; list items, sentences and the last line are not.
describe('noteLines', () => {
  it('marks a short line on its own, before more words, as a heading', () => {
    const t = '计划这一圈（G2，第二轮）现在怎样 · UI 参谋长 12-05 10:55 CT\n\n看的时候留意（都在改）\n· 第二轮卡上的 100% 不是「这一轮做完了」。\n\n在做\n· 改主数：Design\n第二轮离收还差'
    expect(noteLines(t).map(l => [l.text.slice(0, 6), l.heading])).toEqual([
      ['计划这一圈（', false], ['看的时候留意', true], ['· 第二轮卡', false], ['在做', true], ['· 改主数：', false], ['第二轮离收还', false],
    ])
  })
})
