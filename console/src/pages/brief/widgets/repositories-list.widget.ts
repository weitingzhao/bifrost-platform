import type { ReactNode } from 'react'
import { type RepoCard, type RepoGroup, groupsOf } from '../repositoriesListBlock'
import { cardWidget } from './card'
import { widget } from './widget'

/** Handed in by the page (repositoriesFace.tsx): get_brief reads this file where there is no react. */
let drawn: (groups: RepoGroup[]) => ReactNode = () => null
export const drawRepositories = (by: typeof drawn): void => { drawn = by }

/** The repositories we manage, by what a mistake in one would cost. */
export default widget({
  block: 'repositories-list',
  make: (_d, c) => {
    const card = c as RepoCard | undefined
    if (!card) return undefined
    const w = cardWidget(card, 'health', 'foundation'), rows = card.repositories
    return rows ? { ...w, size: 'L', ...(w.met === false ? { wrong: w.say } : {}), draw: { as: 'own', view: () => drawn(groupsOf(rows)) } } : w
  },
})
