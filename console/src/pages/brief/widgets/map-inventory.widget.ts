import { mapWidget } from './mapWidget'

/** The repositories we keep, and how much of each is on the map. */
export default mapWidget('map-inventory', w => ({ ...w, size: 'XL' }))
