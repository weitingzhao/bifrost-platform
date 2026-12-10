import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * m_01M9GCCA5W (2026-12-10): the frame and the widgets are two things. How a widget is drawn is the widget's own.
 * m_01M9GCJDSY: a widget lays itself out by its own width and by how much it may say, and the frame that gives it a
 * place does not reach inside it.
 */
const SDK = join(__dirname, '..'), src = (f: string) => readFileSync(join(SDK, f), 'utf8')
/** A widget and its drawing, and the form one is plugged in by: the rest of the engine is the frame. */
const OF_WIDGET = ['form.ts', 'widget.ts', 'WidgetView.tsx', 'widget.css']
const frame = readdirSync(SDK).filter(f => /\.(tsx?|css)$/.test(f) && f !== 'index.ts' && !OF_WIDGET.includes(f))
const CODE = frame.filter(f => /\.tsx?$/.test(f)).sort(), STYLES = frame.filter(f => f.endsWith('.css')).sort()
const bare = (t: string) => t.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '$1')

describe('the frame', () => {
  it.each(CODE)('%s does not read how a widget is drawn', f => expect(bare(src(f)).match(/\.draw\b|\bdraw\s*[:}]/g) ?? []).toEqual([]))
  it.each(STYLES)('%s names no part inside a widget', f => expect(bare(src(f)).match(/\.wd\b[^,{]*|\.map-[\w-]+|\.brief-(block|cell|figure|source)[\w-]*/g) ?? []).toEqual([]))
  /** A part of a widget by its tag alone, from the place the frame gives it. */
  const byTag = (css: string) => css.match(/\.lf-(?:cell|in)\b[^\s>+~,{]*(?:\s*>\s*|\s+)(?:[^,{]*[\s>])?(?:[a-z][\w-]*)(?=[\s>:.[,{])/g) ?? []
  it.each(STYLES)('%s reaches for none by its tag', f => expect(byTag(bare(src(f)))).toEqual([]))
  it('one that did would be found', () => {
    for (const x of ['.lf-cell article h3 { color: red }', '.lf-in > article{ }', '.lf-cell[data-family=S] > .lf-in h3, b { }']) expect(byTag(x)).not.toEqual([])
    expect(byTag('.lf-cell > .card-size { display: none } .lf-in { height: 100% } .lf-cell > :is(.card-size, .tr) { opacity: 0 }')).toEqual([])
  })
  it.each(CODE)('%s looks for no part inside a widget', f => expect(bare(src(f)).match(/[.'"`]wd(-\w+)?\b/g) ?? []).toEqual([]))
})

describe('a widget', () => {
  it.each(OF_WIDGET)('%s does not ask the window\'s width', f => expect(bare(src(f)).match(/innerWidth|outerWidth|matchMedia|useNarrow|visualViewport|documentElement|@media[^{]*(width|orientation)|[\d.](d|s|l)?v(w|h|i|b|min|max)\b/g) ?? []).toEqual([]))
  it.each(OF_WIDGET)('%s names none of the three ways', f => expect(bare(src(f)).match(/data-way|dataset\.way|\bWAYS?\b|\/ways'|'(summary|balanced|widgets)'|\.lf-(?!pulse)[\w-]+/g) ?? []).toEqual([]))
})
