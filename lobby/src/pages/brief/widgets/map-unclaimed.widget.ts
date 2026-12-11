import { mapWidget } from './mapWidget'

/** What no domain names: a brick for each. */
export default mapWidget('map-unclaimed', (w, c) => (c.owing == null ? w : { ...w, value: String(c.owing), unit: 'in no domain', count: { n: c.owing } }))
