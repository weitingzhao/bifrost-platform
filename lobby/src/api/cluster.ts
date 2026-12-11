import { readThroughEngine } from '@/api/engineGroupRead'
import type { AuthCapabilities } from './matrixTypes'
import { operatorToken } from './client'

export async function fetchAuthCapabilities(token = operatorToken(), signal?: AbortSignal): Promise<AuthCapabilities> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  let timer: ReturnType<typeof setTimeout> | undefined
  let rejectAbort!: (error: Error) => void
  const cancelled = new Promise<never>((_, reject) => { rejectAbort = reject })
  const onAbort = () => rejectAbort(new Error('auth capabilities read cancelled'))
  controller.signal.addEventListener('abort', onAbort, { once: true })
  if (controller.signal.aborted) onAbort()
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('auth capabilities read timed out'))
      controller.abort()
    }, 15_000)
  })
  try {
    // The deadline covers the body as well as the headers, even if the transport
    // does not settle its promise after cancellation.
    return await Promise.race([
      (async () => {
        // Through the engine, which asks with the viewer's own Authorization: the one of this sign-in, not the stored.
        return await readThroughEngine<AuthCapabilities>('infra', 'auth.capabilities', {}, controller.signal,
          { Authorization: token !== '' ? `Bearer ${token}` : '' })
      })(),
      deadline,
      cancelled,
    ])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    controller.signal.removeEventListener('abort', onAbort)
  }
}
