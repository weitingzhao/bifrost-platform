import { createContext, type ReactNode } from 'react'

/** What the top bar (TopBar) has no room for in a narrow window: it stands in the ⋯ of the page's own tools, each part
 *  under the width it is missing from (topBar.css, .tb-under). */
export const BarMore = createContext<ReactNode>(null)
