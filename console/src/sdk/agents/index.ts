/*
 * The door of the agents' half: what a system hands the engine and reads of it, with no page and no React, so that it
 * loads under node too. The page's door is ../index.ts, and has all of this.
 */

// A system stands the engine on itself, and reads its pages in words.
export { type Domain, type Host, PLUGS, PLUG_BY_ID, type Parted, type Plug, start } from '../host'
export { CLASSES, CLASS_IDS, type BandKind } from '../classes'
export { type Scope, scopeAddress, scopeOf } from '../scope'
export { everyView, scopeText } from '../scopeBoard'
export { pluginsText } from '../plugins'
export { type Widgets, pageOf, widgetsOf } from '../scopeWidgets'
export { toldAll, wordsOf } from '../told'
// Whoever checks a page asks what a widget, a class and a question come to.
export { findIn } from '../findWidget'
export { boardOf } from '../scopeBoard'
export { numberOf, pick } from '../scopeWidgets'
export { refusal, totalOf } from '../scopeClasses'
export { trustOf } from '../trust'
export { slot } from '../scopeClasses'

// What a widget is, and the few words it needs to say so.
export {
  type Agreement, type Bar, type Checked, type Data, type Debt, type Draw, type Earlier, type Heard, type Node, type Round, type Run, type Slot, type Stop, type Trend, type Unread, type Verdict, type Vital, type Widget, type WidgetFamily,
  DAY, ago, dayOf, nameOf, pct, plural, span, trendOf,
} from '../widget'
export { amount, inAmount, movedText, shareText } from '../words'

// What the system can be asked, and the widgets an agent puts on it.
export { type Answer, type Goal, type Read, type Reading, taken } from '../reading'
export { type WidgetForm, shown } from '../form'
export { type Change, formsAfter } from '../changes'
export { type Keep, type Place, hostWith, systemOf } from './calls'
export { type System, type Told, catalogOf, hintOf, pointedBy, wrongWith as wrongWithTold } from './carry'

// A page as it is kept for a person, and a proposal of one.
export { type BriefGroup, type BriefPageDef, isGroupKey } from '../pageShape'
export { type Proposal, isDrawable } from '../proposal'

export type { Theme } from '../theme'
