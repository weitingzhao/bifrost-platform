import { createContext, type ReactNode } from 'react'

/** What the host's bar has no room for in a narrow window: it stands in the ⋯ of the page's own tools. */
export const BarMore = createContext<ReactNode>(null)
