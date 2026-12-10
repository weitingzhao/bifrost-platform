import type { CardSummary } from './cards/cardTypes'
import type { Stop, Verdict } from './widgets/widget'

/*
 * What a map widget draws, carried by its block's card: a row each for what is short of the goal, and the rest by name.
 * A block works it out where it works its number out, so the page draws the rows the number was counted from.
 */
export type FaceRow = {
  text: string
  /** At the row's end: how many, how long. */
  aside?: string
  /** Under it, what is wrong. */
  note?: string
  title?: string
  bad?: boolean
  /** One mark a thing: met, not met, not measured (null). */
  marks?: { name: string; met: boolean | null }[]
  /** One brick a thing owed. */
  bricks?: number
  /** A bar, 0 to 1. */
  share?: number
}
export type MapFace = { rows: FaceRow[]; rest?: { label: string; names: string[] } }
/** A map block's card: the summary every block has, and what its widget draws and counts. */
export type MapCard = CardSummary & { mapFace?: MapFace; stops?: Stop[]; verdicts?: Verdict[]; /** Debt: how many are owed. */ owing?: number }
