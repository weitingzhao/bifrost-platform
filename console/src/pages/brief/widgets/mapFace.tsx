import type { FaceRow, MapFace } from '../mapFace'
import { drawMapFaces } from './mapWidget'

/** So many rows show; the block's own rows say the rest (Show all). */
const SHOWN = 7
const Row = ({ r }: { r: FaceRow }) => (
  <li data-bad={r.bad ? '' : undefined} title={r.title}>
    <b>{r.text}</b>
    <span className="mf-mid">
      {r.marks ? <span className="mf-marks">{r.marks.map(m => <i key={m.name} data-met={String(m.met)} title={`${m.name}: ${m.met == null ? 'not measured' : m.met ? 'yes' : 'no'}`} />)}</span> : null}
      {r.bricks ? <span className="mf-bricks">{Array.from({ length: r.bricks }, (_, i) => <i key={i} />)}</span> : null}
      {r.share != null ? <span className="mf-bar"><i style={{ width: `${Math.max(1, r.share * 100)}%` }} /></span> : null}
    </span>
    {r.aside ? <u>{r.aside}</u> : null}
    {r.note ? <small title={r.note}>{r.note}</small> : null}
  </li>
)
export function MapFaceView({ face }: { face: MapFace }) {
  const more = face.rows.length - SHOWN
  return (
    <div className="mf">
      {face.rows.length ? <ul>{face.rows.slice(0, SHOWN).map(r => <Row key={r.text} r={r} />)}</ul> : null}
      {more > 0 ? <p>{more} more</p> : null}
      {face.rest?.names.length ? <p><b>{face.rest.label}, {face.rest.names.length}:</b> {face.rest.names.join(', ')}</p> : null}
    </div>
  )
}

drawMapFaces(face => <MapFaceView face={face} />)
