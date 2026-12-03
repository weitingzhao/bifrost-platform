import { hardwareEngineKey } from './cityEngine'

/** The City's engine read (hardware, alerts, units; useCityContent runs it): the frame's live time is when it last came back. */
export const cityReadsKey = () => [...hardwareEngineKey(), 'city', 'units-engine'] as const
