/**
 * Trade Monitoring SPA URLs per environment (Dev / Stg / Prod).
 *
 * Defaults are each environment's ingress host as the platform's registry serves it (GET /api/v1/environments);
 * while it is unread a URL is empty and no link is drawn.
 *
 * Override with Vite env when needed (local compose, tunnel, etc.):
 *   VITE_TRADE_FRONTEND_URL_DEV / _STG / _PROD
 */

import type { FleetViewerEnv } from '@/lib/control-room/fleetSnapshot'
import { environmentRegistry } from '@/api/environmentRegistry'

export type TradeFrontendEnv = 'dev' | 'stg' | 'prod'

/** Alias used by sidebar peer chips. */
export type TradeFrontendEnvId = TradeFrontendEnv

export type TradeFrontendUrlMap = Record<TradeFrontendEnv, string>

const KNOWN: readonly string[] = ['dev', 'stg', 'prod'] satisfies readonly TradeFrontendEnv[]
const isTradeFrontendEnv = (id: string): id is TradeFrontendEnv => KNOWN.includes(id)

/**
 * The environments the registry names, in its order, labelled by their id; empty while it is unread. Only ids this
 * Console has a URL slot and a colour token for are offered: a new one is left out until it gets them.
 */
export function tradeFrontendEnvOptions(): { id: TradeFrontendEnv; label: string }[] {
  return environmentRegistry()
    .map(e => e.id)
    .filter(isTradeFrontendEnv)
    .map(id => ({ id, label: `${id[0].toUpperCase()}${id.slice(1)}` }))
}

/** Map Fleet Viewer seat → Trade Monitoring env chip. */
export function tradeFrontendEnvFromViewer(
  viewer: FleetViewerEnv,
): TradeFrontendEnv {
  if (viewer === 'stg') return 'stg'
  if (viewer === 'prod') return 'prod'
  return 'dev'
}

/** Each environment's ingress host from the registry, as an HTTPS base; '' while unread or unnamed. */
function ingressHttpsDefaults(): TradeFrontendUrlMap {
  const host = (env: TradeFrontendEnv) => {
    const h = environmentRegistry().find(e => e.id === env)?.ingress_host
    return h ? `https://${h}/` : ''
  }
  return { dev: host('dev'), stg: host('stg'), prod: host('prod') }
}

function trimUrl(raw: string | undefined): string | null {
  const t = (raw ?? '').trim()
  return t || null
}

/**
 * Resolve Dev / Stg / Prod Trade frontend base URLs.
 * Per-env Vite vars win; else K8s ingress HTTPS defaults.
 */
export function resolveTradeFrontendUrls(
  env: ImportMetaEnv = import.meta.env,
): TradeFrontendUrlMap {
  const defaults = ingressHttpsDefaults()
  return {
    dev: trimUrl(env.VITE_TRADE_FRONTEND_URL_DEV) ?? defaults.dev,
    stg: trimUrl(env.VITE_TRADE_FRONTEND_URL_STG) ?? defaults.stg,
    prod: trimUrl(env.VITE_TRADE_FRONTEND_URL_PROD) ?? defaults.prod,
  }
}

/** Chip / link colors — align with --color-env-* tokens in index.css. */
export function tradeEnvChipClass(
  env: TradeFrontendEnv,
  active: boolean,
): string {
  const palette: Record<TradeFrontendEnv, { idle: string; active: string }> = {
    dev: {
      idle: 'border-[color-mix(in_srgb,var(--color-env-dev)_45%,transparent)] text-[var(--color-env-dev)] hover:bg-[color-mix(in_srgb,var(--color-env-dev)_12%,transparent)]',
      active:
        'border-[var(--color-env-dev)] bg-[color-mix(in_srgb,var(--color-env-dev)_22%,transparent)] text-[var(--color-env-dev)] font-semibold',
    },
    stg: {
      idle: 'border-[color-mix(in_srgb,var(--color-env-stg)_45%,transparent)] text-[var(--color-env-stg)] hover:bg-[color-mix(in_srgb,var(--color-env-stg)_12%,transparent)]',
      active:
        'border-[var(--color-env-stg)] bg-[color-mix(in_srgb,var(--color-env-stg)_22%,transparent)] text-[var(--color-env-stg)] font-semibold',
    },
    prod: {
      idle: 'border-[color-mix(in_srgb,var(--color-env-prod)_45%,transparent)] text-[var(--color-env-prod)] hover:bg-[color-mix(in_srgb,var(--color-env-prod)_12%,transparent)]',
      active:
        'border-[var(--color-env-prod)] bg-[color-mix(in_srgb,var(--color-env-prod)_22%,transparent)] text-[var(--color-env-prod)] font-semibold',
    },
  }
  return active ? palette[env].active : palette[env].idle
}
