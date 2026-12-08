import { z } from 'zod'
import type { Reg } from './toolRegistry.js'
import { send } from './messageTools.js'
import { MESSAGE_DATA_NOTE } from './runtimeTools.js'
import { TASK_PRIORITIES, type TaskSpec } from './messageEnvelope.js'

/**
 * request_work: hand a piece of code work to the workshop's dispatch desk (11-station/I22). The order is a
 * letter to the desk's mailbox; the desk matches it to an executor by grade (slice: one function or file with
 * given tests; piece: one debt or commit in one repo; segment: several commits, maybe several repos, design
 * calls), under each seat's weekly quota. It goes as a task letter, so the platform reads its state (queued,
 * claimed, delivered, accepted or returned) from the letters about it: the executor's deliver carries its
 * task_id, and the ordering line answers with a note carrying task_id and a verdict.
 */
export const WORK_DESK = 'roster:11-station-desk'
export const GRADES = ['slice', 'piece', 'segment'] as const
export const EXECUTORS = ['any', 'local', 'codex', 'claude'] as const
const WORK_ID = /^(TD-\d+|W-\d+|LANE-[A-Z0-9]+)$/

export const REQUEST_WORK_DESCRIPTION = `Hand code work to the workshop's dispatch desk instead of doing it yourself. grade: slice (one function or file, tests given), piece (one debt or commit in one repo, judged by tests or behaviour), segment (several commits, maybe several repos, needs design calls). acceptance lists how to tell it is done (tests that pass, behaviour to check); work names its Work id (TD-n, W-n or LANE-NAME) so its commits count on your ledger; need_by and priority (urgent, normal, whenever) order the desk's queue. The desk picks the cheapest executor that passes that grade (local 4090 model, Codex, Claude) under your seat's weekly quota; executor asks for one. Never for the six classes, D10, cluster writes or changing a referee rule. The executor works in its own clone, lands through ready/ and sends a deliver letter carrying the task_id; you answer with a note carrying task_id and verdict accepted or returned. Its state reads in list_tasks. Returns the posted letter. ${MESSAGE_DATA_NOTE}`

export interface WorkOrderInput {
  task: string
  repo: string
  grade: (typeof GRADES)[number]
  acceptance: string[]
  work?: string
  executor?: (typeof EXECUTORS)[number]
  context?: string
  need_by?: string
  priority?: (typeof TASK_PRIORITIES)[number]
}

/** The task letter for an order, or an error naming what is wrong with it. */
export function workOrderLetter(input: WorkOrderInput): { summary: string; task: TaskSpec } | { error: string } {
  if (input.work && !WORK_ID.test(input.work)) return { error: `work must be TD-n, W-n or LANE-NAME, not ${JSON.stringify(input.work)}` }
  const acceptance = input.acceptance.map((a) => a.trim()).filter(Boolean)
  if (acceptance.length === 0) return { error: 'acceptance needs at least one way to tell the work is done' }
  const context = [
    ...(input.work ? [`work: ${input.work}`] : []),
    ...(input.context?.trim() ? [input.context.trim()] : []),
  ]
  const task: TaskSpec = {
    task: input.task.trim(),
    repo: input.repo.trim(),
    acceptance: acceptance.map((a) => `- ${a}`).join('\n'),
    grade: input.grade,
    executor: input.executor ?? 'any',
    ...(input.need_by ? { need_by: input.need_by } : {}),
    ...(input.priority ? { priority: input.priority } : {}),
    ...(context.length ? { context } : {}),
  }
  const head = [...task.task.replace(/\s+/g, ' ')].slice(0, 90).join('')
  return { summary: `work order (${input.grade}, ${task.repo}): ${head}`, task }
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
      need_by: z.string().datetime({ offset: true }).optional(),
      priority: z.enum(TASK_PRIORITIES).optional(),
    },
    async (input) => {
      const letter = workOrderLetter(input)
      const out = 'error' in letter ? letter : await post({ to: WORK_DESK, type: 'task', summary: letter.summary, task: letter.task, matter: 'station' })
      return { content: [{ type: 'text' as const, text: JSON.stringify(out) }] }
    },
    { level: 'routine', method: 'POST', route: '/api/v1/agentrt/messages', role: 'operator', phase: 'Agent' },
  )
}
