import type { BandKind } from '../blockRegistry'
import './kind.css'

/*
 * A widget's kind, the same mark wherever the widget is drawn: its icon, its name, and a grey texture to the end of the
 * head. Now a live dot, Health a pulse line, Build bricks, Debt hatching. Never coloured: a colour is a verdict.
 */

/** A kind, and the lobby's fifth: what was done, looked back on. */
export type LobbyKind = BandKind | 'history'
export const KIND_NAME: Record<LobbyKind, string> = { now: 'Now', health: 'Health', build: 'Build', debt: 'Debt', history: 'History' }

export function KindIcon({ kind }: { kind: LobbyKind }) {
  if (kind === 'now') return <i className="kind-dot" aria-hidden="true" />
  return (
    <svg className="kind-icon" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      {kind === 'history' ? <path d="M3.500 2h11v14h-11zM6 9.500l2 2 4-5" /> : kind === 'health' ? <path d="M1.5 9h4l2-5 3.5 10 2-5h3.500" /> : kind === 'build' ? <path d="M2 10h6.500v5.500H2zM9.500 10H16v5.500H9.500zM5.700 3.500h6.600V9H5.700z" /> : <path d="M2.500 2.500h13v13h-13zM3 9l6-6M3 15L15 3M9 15l6-6" />}
    </svg>
  )
}

export const KindName = ({ kind }: { kind: BandKind }) => <span className="kind-name"><KindIcon kind={kind} />{KIND_NAME[kind]}</span>
export const KindTexture = ({ kind }: { kind: BandKind }) => <i className="kind-tx" data-kind={kind} aria-hidden="true" />
