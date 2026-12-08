import { z } from 'zod'
import { jsonResult } from './platformClient.js'
import { getReleaseWindow, holdReleaseWindow, releaseReleaseWindow } from './windowTools.js'
import type { Reg } from './toolRegistry.js'

/** The release window: read, hold, release. Registered by index.ts on the full server. */
export function registerWindowTools(reg: Reg): void {
  reg(
    'get_release_window',
    'Release window: who holds it, until when, and who is queued behind (position, waited, until).',
    {},
    async () => jsonResult(await getReleaseWindow()),
    { level: 'read', method: 'GET', route: '/api/v1/delivery/release-window', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'hold_release_window',
    'Take the release window as this session, or queue for it (queue defaults to true): a live holder answers 202 with your position, and thread:<this session> gets window.your_turn when it is reserved for you (about 2 minutes: call this again to take it). what: comma-separated repo names. resume: one line you will act on then. Release with release_release_window when done.',
    {
      what: z.string().min(1),
      reason: z.string().max(256).optional(),
      ttl_minutes: z.number().int().min(1).max(60).optional(),
      queue: z.boolean().optional(),
      queue_minutes: z.number().int().min(1).max(120).optional(),
      resume: z.string().max(256).optional(),
    },
    async (input) => jsonResult(await holdReleaseWindow(input)),
    { level: 'routine', method: 'PUT', route: '/api/v1/delivery/release-window', role: 'operator', phase: 'Agent' },
  )

  reg(
    'release_release_window',
    'Give back the release window this session holds (or a reservation made for it); the next in queue is reserved and notified.',
    {},
    async () => jsonResult(await releaseReleaseWindow()),
    { level: 'routine', method: 'DELETE', route: '/api/v1/delivery/release-window', role: 'operator', phase: 'Agent' },
  )
}
