/*
 * The engine's door. What a system and a widget may use is here and nowhere else; every other file of this folder is the
 * engine's own (__tests__/edge.test.ts). The other door, with no React in it, is agents/index.ts.
 */

export * from './agents/index'

// The page: what it is handed, itself, and what it has for a bar of its host's own.
export { type CardSizes, type HeadProps, type PageHost, type PageMap, type UserPages, startPage } from './page'
export { ScopePage, useScope } from './ScopePage'
export { KindName, KindTexture } from './KindMark'
export { BarMore } from './barMore'

// Themes.
export { ThemeMenu } from './ThemeMenu'
export { type ThemeHost, followRest, startThemes, useWearTheme } from './themes'
export { COLOURS, type Role, wrongWith } from './theme'
