import { mapWidget } from './mapWidget'

/** How soon a commit is on the map, by day. */
export default mapWidget('map-kept-up', w => ({ ...w, size: 'L' }))
