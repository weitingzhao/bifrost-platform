import { scopeAddress } from '../../../sdk/scope'
import type { FaceRow, MapFace, RepoFace, ReposFace } from '../mapFace'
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
const Keeper = ({ by }: { by: RepoFace['keeper'] }) => (by?.id ? <a href={scopeAddress({ kind: 'health', dom: by.id })}>{by.name}</a> : by?.name ?? 'Nobody')
const Repo = ({ r }: { r: RepoFace }) => (
  <div className="rp-r" data-bad={r.bad ? '' : undefined} data-off={r.off ? '' : undefined}>
    <div className="rp-n"><b>{r.name}</b><small>{r.about}</small><small className="rp-in"><Keeper by={r.keeper} />{r.off || r.changed ? `, ${r.off ?? r.changed}` : ''}</small></div>
    <span className="rp-map" title={r.title}>{r.on == null ? null : <span className="mf-bar"><i style={{ width: `${r.on * 100}%` }} /></span>}<em>{r.aside}</em></span>
    <span className="rp-k"><Keeper by={r.keeper} /></span><span className="rp-u">{r.usedBy || '–'}</span><span className="rp-c">{r.off ?? (r.changed || 'Not read')}</span>
  </div>
)
const Repos = ({ f }: { f: ReposFace }) => (
  <div className="rp">
    <div className="rp-r rp-h"><span>Repository</span><span>On the map</span><span className="rp-k">Kept by</span><span className="rp-u">Used by</span><span className="rp-c">Last change</span></div>
    {f.groups.map(g => <section key={g.name}><h5>{g.name}<i>{g.rows.length}</i><small>{g.about}</small></h5>{g.rows.map(r => <Repo key={r.name} r={r} />)}</section>)}
    {f.rest.length ? <p>{f.rest.map(x => <span key={x.label}><b>{x.label}:</b> {x.names.join(', ')}. </span>)}</p> : null}
  </div>
)
export function MapFaceView({ face }: { face: MapFace }) {
  if (face.repos) return <Repos f={face.repos} />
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
