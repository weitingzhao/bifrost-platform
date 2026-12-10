import { CLASSES, CLASS_BY_ID } from './blockRegistry'
import { KindIcon } from './cards/KindMark'
import { scopeAddress } from './scope'
import type { BoardCell, BoardRow } from './scopeBoard'
import { textOf } from './scopeWidgets'

function Value({ c }: { c: BoardCell }) {
  if (!c.total) return <b data-none="" {...(c.reading ? { title: 'Still being read' } : {})}>{c.reading ? '…' : '–'}</b>
  return <><b {...(c.partial ? { 'data-partial': '' } : {})} {...(c.total.tone === 'ok' && !c.total.count.n ? {} : c.total.tone ? { 'data-tone': c.total.tone } : {})}>{textOf(c.total)}{c.partial ? '…' : ''}{c.red && c.total.tone !== 'bad' ? <span className="lf-dot" title="Something here is stopped, late or broken" /> : null}</b>{c.total.unit === '%' ? <i><s style={{ width: `${c.total.text}%` }} /></i> : null}</>
}

/** Every domain, every class: a row opens a domain, a heading a class, a number that class of that domain. */
export function DomainBoard({ rows, reading }: { rows: readonly BoardRow[]; reading: boolean }) {
  return (
    <table className="lf-board" data-testid="lf-board" {...(reading ? { 'data-reading': '' } : {})}>
      <thead><tr><th scope="col"><span className="sr-only">Domain</span></th>{CLASSES.map(k => <th key={k.id} scope="col"><a href={scopeAddress({ kind: k.id, dom: null })} title={`${k.name} in every domain`}><KindIcon kind={k.id} /><span>{k.name}</span></a></th>)}</tr></thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.name} data-row={r.dom ?? 'none'} {...(r.dom ? {} : { 'data-none': '' })}>
            <th scope="row">{r.dom ? <a href={scopeAddress({ kind: 'now', dom: r.dom, every: true })}>{r.name}<em aria-hidden="true">›</em></a> : <span title="What belongs to no domain: counted in the lobby, on no domain's page">{r.name}</span>}</th>
            {r.cells.map(c => {
              const says = `${r.name}, ${CLASS_BY_ID[c.kind].name}: ${c.total ? `${textOf(c.total)}, ${c.total.what}` : c.reading ? 'reading' : 'nothing yet'}`
              return <td key={c.kind}>{r.dom ? <a href={scopeAddress({ kind: c.kind, dom: r.dom })} title={says} aria-label={says}><Value c={c} /></a> : <span title={says}><Value c={c} /></span>}</td>
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
