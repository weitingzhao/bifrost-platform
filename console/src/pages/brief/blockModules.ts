import type { Block, BriefSources } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { BlockModule } from './blockModule'
import { SERVICES } from './servicesBlocks'
import { CI } from './ciSections'
import { CI_CARD, CI_REPORT } from './ciReport'
import { CI_NOW } from './ciNowBlock'
import { LINES_NOW } from './linesNowBlock'
import { LINES_PLAN } from './linesBlocks'
import { LINE_PLAN } from './lineBlocks'
import { NEEDS_OWNER } from './ownerBlocks'
import { LINE_ALIVE } from './aliveBlocks'
import { BRIEF_USE } from './useBlock'
import { STATION } from './stationBlocks'
import { OWED } from './owedBlocks'
import { AUDIT } from './auditBlocks'
import { LAW } from './lawBlocks'
import { LAW_COST } from './lawCostBlock'
import { LAW_STANDARDS } from './lawStandardsBlock'
import { LAW_MAINTENANCE } from './lawMaintenanceBlock'
import { OWNER_SAID } from './ownerSaidBlock'
import { COMPUTE } from './computeBlocks'
import { MAP } from './mapBlocks'
import { CAPABILITY } from './capabilityBlocks'
import { MAIL } from './mailBlocks'
import { FOUNDATION } from './foundationBlocks'
import { WIDGET } from './widgetBlocks'
import { APPROVALS } from './approvalsBlocks'
import { SDK_LAYER } from './sdkLayerBlocks'
import { READ_TIMES } from './readTimesBlocks'
import { ALIGNMENT } from './alignmentBlocks'
import { SDK_RULES } from './sdkRulesBlock'
import { SDK_ORDERS } from './sdkOrdersBlock'
import { BRIEF_ANSWERS } from './briefAnswersBlock'
import { UI_STABLE } from './uiStableBlock'
import { AGENT_RUNNERS } from './agentRunnersBlock'
import { BUS_PROBLEMS } from './busProblemsBlock'
import { MEMORY_STORE } from './memoryStoreBlock'
import { PG_BACKUPS } from './pgBackupsBlock'
import { APPROVALS_WAITS } from './approvalsWaitsBlock'
import { APPROVALS_WALL_CARDS } from './approvalsWallCardsBlock'
import { NORTH_STAR } from './northStarBlock'
import { TELEMETRY_ALERTS } from './telemetryAlertsBlock'
import { SELF_HEALTH } from './selfHealthBlock'
import { DATA_HUSBANDRY } from './dataHusbandryBlock'
import { MARKET_DATA_FRESHNESS } from './marketDataFreshnessBlock'
import { NETWORK_STATUS } from './networkStatusBlock'
import { IB_GATEWAY } from './ibGatewayBlock'
import { REPOSITORIES_LIST } from './repositoriesListBlock'
import { LINE_BACKGROUND } from './lineBackgroundBlock'

/*
 * The table of block modules (Brief spec 3b): the one place the framework learns which blocks there are. The ids,
 * the card blocks, the readings and the builder all come from here, and so do their types. A block added to a module
 * touches only its own file and ui-blocks.json; a new block file adds its module to this list, one a line, after its
 * own line's last (new_block.py does), so two lines adding a block at once touch different lines.
 */
export const MODULES = [
  SERVICES,
  CI,
  CI_REPORT,
  CI_NOW,
  LINES_NOW,
  LINES_PLAN,
  LINE_PLAN,
  NEEDS_OWNER,
  LINE_ALIVE,
  BRIEF_USE,
  STATION,
  OWED,
  AUDIT,
  LAW,
  LAW_COST,
  LAW_STANDARDS,
  LAW_MAINTENANCE,
  OWNER_SAID,
  CI_CARD,
  COMPUTE,
  MAP,
  CAPABILITY,
  MAIL,
  FOUNDATION,
  WIDGET,
  APPROVALS,
  SDK_LAYER,
  READ_TIMES,
  ALIGNMENT,
  SDK_RULES,
  SDK_ORDERS,
  BRIEF_ANSWERS,
  UI_STABLE,
  AGENT_RUNNERS,
  BUS_PROBLEMS,
  MEMORY_STORE,
  PG_BACKUPS,
  APPROVALS_WAITS,
  APPROVALS_WALL_CARDS,
  NORTH_STAR,
  TELEMETRY_ALERTS,
  SELF_HEALTH,
  DATA_HUSBANDRY,
  MARKET_DATA_FRESHNESS,
  NETWORK_STATUS,
  IB_GATEWAY,
  REPOSITORIES_LIST,
  LINE_BACKGROUND,
] as const

type Module = (typeof MODULES)[number]
type IdsOf<M> = M extends { ids: readonly (infer I)[] } ? I : never

export type BlockId = IdsOf<Module>
/** A block that works its own summary form (card) out. */
export type OwnCardId = IdsOf<Extract<Module, { card: true }>>

/** The blocks there are, in the order the page shows them when the address does not say. */
export const BLOCKS: readonly BlockId[] = MODULES.flatMap(m => m.ids as readonly BlockId[])

const MODULE_OF = new Map<string, BlockModule>(MODULES.flatMap(m => m.ids.map(id => [id, m as unknown as BlockModule] as const)))

export const isBlockId = (id: string): id is BlockId => MODULE_OF.has(id)
export const isOwnCard = (id: string): id is OwnCardId => MODULE_OF.get(id)?.card === true

/** The evaluation reading names each block reads. */
export const READINGS_FOR = Object.fromEntries(MODULES.flatMap(m => Object.entries(m.readings))) as Record<BlockId, readonly string[]>

/** The block its module builds. */
export function buildBlock(id: BlockId, spec: BriefSpec, src: BriefSources): Block {
  return MODULE_OF.get(id)!.build(id, spec, src)
}
