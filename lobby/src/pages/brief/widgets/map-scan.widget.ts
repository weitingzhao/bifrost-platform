import { mapWidget } from './mapWidget'

/** The map's last scan: what it could not read, and what it took. */
export default mapWidget('map-scan', (w, c) => (c.state === 'unmeasured' ? w : { ...w, ...(c.stops?.length ? { tone: 'bad' as const } : {}), stops: c.stops ?? [], count: { n: c.stops?.length ?? 0 } }))
