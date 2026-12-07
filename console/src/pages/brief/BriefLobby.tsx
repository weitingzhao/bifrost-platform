import { useEffect, useState } from 'react'
import { BriefHead } from './BriefHead'
import { useBriefHead } from './useBriefHead'
import { UI_PRESETS } from './blockRegistry'
import './brief.css'

/*
 * The lobby (Owner 12-07): every summary page in one place, a tile each, opened at #brief with nothing after it and
 * from the grid button at the top left of every brief page. The pages are the registry's presets, so a preset added
 * there shows here; the ones still to be built are listed under Next, without a link.
 */

/** Pages the Owner asked for that are not presets yet: shown greyed, with who builds them. CI/CD is the CI preset
 *  itself (8-5-ci-brief, m_01M97MAZD8): one page for one thing, no second CI tile here. */
const NEXT: { name: string; answers: string; owner: string }[] = []

/** The preset's address: a page any line has opens at the lobby's line, else at the preset's own. */
const addressOf = (p: (typeof UI_PRESETS)[number], line: string | null) => p.url.replace('<line>', encodeURIComponent(line ?? p.line))

/** The line the lobby was opened from (#brief?line=…), kept as the hash changes. */
function useLobbyLine(): string | null {
  const read = () => new URLSearchParams(location.hash.split('?')[1] ?? '').get('line')
  const [line, setLine] = useState(read)
  useEffect(() => { const on = () => setLine(read()); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on) }, [])
  return line
}

/** The new summary head (tiles, widgets): Board has it; the others still draw the older layout. */
const SUMMARY_HEAD = new Set(['plan', 'ci', 'station'])

export function BriefLobby() {
  // Opened from a line's page, the lobby carries that line's seat and the agent sitting it, the same head as there.
  const line = useLobbyLine()
  const head = useBriefHead({ kind: { level: 'lobby', name: 'Summaries' }, line })
  return (
    <main className="brief brief-lobby" data-testid="brief-lobby">
      {/* The same head as every brief page, at the top level (Owner 12-07): the level chip, the account on the right. */}
      <BriefHead title="Every summary page: what it answers, whose it is" of={head} />
      <div className="brief-lobby-grid">
        {UI_PRESETS.map(p => (
          <a key={p.id} className="brief-lobby-tile" href={addressOf(p, line)} data-preset={p.id}>
            <span className="brief-lobby-top">
              <b>{p.name}</b>
              <span className="brief-lobby-chip" data-new={SUMMARY_HEAD.has(p.id) ? '' : undefined}>{SUMMARY_HEAD.has(p.id) ? 'widgets' : 'older layout'}</span>
            </span>
            <span className="brief-lobby-answers">{p.answers}</span>
            <span className="brief-lobby-foot"><span>{p.blocks.length} widget{p.blocks.length === 1 ? '' : 's'}</span><span>{p.line}</span><span className="brief-lobby-go">Open ›</span></span>
          </a>
        ))}
        {NEXT.map(n => (
          <div key={n.name} className="brief-lobby-tile" data-next="">
            <span className="brief-lobby-top"><b>{n.name}</b><span className="brief-lobby-chip">next</span></span>
            <span className="brief-lobby-answers">{n.answers}</span>
            <span className="brief-lobby-foot"><span>not built yet</span><span>{n.owner}</span></span>
          </div>
        ))}
      </div>
    </main>
  )
}
