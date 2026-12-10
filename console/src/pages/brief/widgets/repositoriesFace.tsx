import { drawRepositories } from './repositories-list.widget'
import './repositoriesFace.css'

drawRepositories(groups => (
  <dl className="rl">
    {groups.map(g => (
      <div key={g.name} data-off={g.rows.some(r => r.state === 'not_registered') ? '' : undefined}>
        <dt>{g.name}</dt>
        <dd>{g.rows.map(r => <span key={r.name} title={r.purpose}>{r.name}{r.state === 'not_built' ? <i>being made</i> : null}</span>)}</dd>
        <dd className="rl-n">{g.rows.length}</dd>
      </div>
    ))}
  </dl>
))
