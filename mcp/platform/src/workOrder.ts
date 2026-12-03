import { z } from 'zod'
import type { Reg } from './toolRegistry.js'
import { send } from './messageTools.js'
import { MESSAGE_DATA_NOTE } from './runtimeTools.js'

/**
 * request_work: hand a piece of code work to the workshop's dispatch desk (11-station/I22). The order is a
 * letter to the desk's mailbox; the desk matches it to an executor by grade (slice: one function or file with
 * given tests; piece: one debt or commit in one repo; segment: several commits, maybe several repos, design
 * calls), under each seat's weekly quota. The executor hands back to reply_to with a deliver letter; the
 * ordering line accepts or returns it.
 */
export const WORK_DESK = 'roster:11-station-desk'
export const WORK_ORDER_KIND = 'bifrost.work_order/v1'
export const GRADES = ['slice', 'piece', 'segment'] as const
export const EXECUTORS = ['any', 'local', 'codex', 'claude'] as const
const WORK_ID = /^(TD-\d+|W-\d+|LANE-[A-Z0-9]+)$/

export const REQUEST_WORK_DESCRIPTION = `Hand code work to the workshop's dispatch desk instead of doing it yourself. grade: slice (one function or file, tests given), piece (one debt or commit in one repo, judged by tests or behaviour), segment (several commits, maybe several repos, needs design calls). acceptance lists how to tell it is done (tests that pass, behaviour to check); work names its Work id (TD-n, W-n or LANE-NAME) so its commits count on your ledger. The desk picks the cheapest executor that passes that grade (local 4090 model, Codex, Claude) under your seat's weekly quota; executor asks for one. Never for the six classes, D10, cluster writes or changing a referee rule. The executor works in its own clone, lands through ready/ and sends a deliver letter to your thread; you accept it or send it back. Returns the posted letter. ${MESSAGE_DATA_NOTE}`

export interface WorkOrderInput {
  task: string
  repo: string
  grade: (typeof GRADES)[number]
  acceptance: string[]
  work?: string
  executor?: (typeof EXECUTORS)[number]
  context?: string
}

/** The letter for an order, or an error naming what is wrong with it. */
export function workOrderLetter(input: WorkOrderInput): { summary: string; body: string } | { error: string } {
  if (input.work && !WORK_ID.test(input.work)) return { error: `work must be TD-n, W-n or LANE-NAME, not ${JSON.stringify(input.work)}` }
  const acceptance = input.acceptance.map((a) => a.trim()).filter(Boolean)
  if (acceptance.length === 0) return { error: 'acceptance needs at least one way to tell the work is done' }
  const order = {
    v: 1,
    kind: WORK_ORDER_KIND,
    task: input.task.trim(),
    repo: input.repo.trim(),
    grade: input.grade,
    acceptance,
    ...(input.work ? { work: input.work } : {}),
    executor: input.executor ?? 'any',
    ...(input.context?.trim() ? { context: input.context.trim() } : {}),
  }
  const head = [...order.task.replace(/\s+/g, ' ')].slice(0, 90).join('')
  return { summary: `work order (${order.grade}, ${order.repo}): ${head}`, body: JSON.stringify(order) }
}

export function registerWorkOrder(reg: Reg, post: typeof send = send): void {
  reg(
    'request_work',
    REQUEST_WORK_DESCRIPTION,
    {
      task: z.string().min(1).max(2000),
      repo: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
      grade: z.enum(GRADES),
      acceptance: z.array(z.string().max(500)).min(1).max(10),
      work: z.string().max(40).optional(),
      executor: z.enum(EXECUTORS).optional(),
      context: z.string().max(4000).optional(),
    },
    async (input) => {
      const letter = workOrderLetter(input)
      const out = 'error' in letter ? letter : await post({ to: WORK_DESK, type: 'note', summary: letter.summary, body: letter.body, matter: 'station' })
      return { content: [{ type: 'text' as const, text: JSON.stringify(out) }] }
    },
  )
}
