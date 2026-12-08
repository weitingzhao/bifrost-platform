import { z } from 'zod'
import { jsonResult } from './platformClient.js'
import { RUNTIME_DATA_NOTE, STOP_KEY_RULE, getArtifact, artifactResult, searchArtifacts, putArtifact, requestStop } from './runtimeTools.js'
import type { Reg } from './toolRegistry.js'

/** Agent runtime artifacts and stops. Registered by index.ts on the full server. */
export function registerArtifactTools(reg: Reg): void {
  reg(
    'put_artifact',
    'Upload an artifact to the agent runtime (addressed by its sha256; uploading it again is harmless): text as content, or a local file as file, such as a screenshot for a page\'s acceptance (at most 1 MiB; get_artifact shows an image as the image). A local path in the text is refused for most kinds.',
    {
      kind: z.string().describe('task_spec, mission_spec, brief, report, message, …'),
      content: z.string().optional().describe('The text; or give file'),
      file: z.string().optional().describe('Absolute path of a local file to upload as it is (png, jpg, webp, …); or give content'),
      media_type: z.string().optional().describe('Default text/markdown for content; for file, from its extension'),
    },
    async (input) => jsonResult(await putArtifact(input)),
    { level: 'routine', method: 'PUT', route: '/api/v1/agentrt/artifacts/{id}', phase: 'Agent' },
  )

  reg(
    'search_artifacts',
    `Agent runtime artifacts' metadata, newest first, at most limit (1–100, default 50): narrowed by kind (any of them), task (t_…) or mission (M-n) — the artifacts its records name —, author (the actor that stored it), since (RFC 3339); before continues from a previous answer's next. No bodies: read one with get_artifact. ${RUNTIME_DATA_NOTE}`,
    {
      kind: z.array(z.enum(['task_spec', 'mission_spec', 'report', 'verify', 'review', 'log_tail', 'checkpoint_patch', 'handover', 'brief', 'message', 'exam', 'other'])).optional(),
      task: z.string().optional(),
      mission: z.string().optional(),
      author: z.string().optional().describe('owner, controller, thread:<session>, seat:<name>, host:<id>, exec:<tool>'),
      since: z.string().optional().describe('RFC 3339'),
      limit: z.number().int().min(1).max(100).optional(),
      before: z.string().optional().describe("A previous answer's next"),
    },
    async (input) => jsonResult(await searchArtifacts(input)),
    { level: 'read', method: 'GET', route: '/api/v1/agentrt/artifacts', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_artifact',
    `Read an agent runtime artifact (sha256:…); an image comes back as the image. ${RUNTIME_DATA_NOTE}`,
    { id: z.string() },
    async ({ id }) => artifactResult(await getArtifact(id)),
    { level: 'read', method: 'GET', route: '/api/v1/agentrt/artifacts/{id}', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'request_stop',
    `Stop or pause agent runtime work: global, a mission (M-n), a task (t_…) or a host. Anyone may set one; only the Owner lifts it. ${STOP_KEY_RULE}`,
    {
      scope: z.enum(['global', 'mission', 'task', 'host']),
      scope_ref: z.string().optional().describe('The mission, task or host; none for global'),
      kind: z.enum(['stop', 'pause']),
      reason: z.string(),
      idempotency_key: z.string().min(1).describe('One key per stop; see the description'),
    },
    async (input) => jsonResult(await requestStop(input)),
    { level: 'confirm', method: 'POST', route: '/api/v1/agentrt/controls', role: 'operator', phase: 'Agent' },
  )
}
