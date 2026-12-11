/** ConfigMap cicd/bifrost-release-window (api/internal/delivery windowRecord). */
export interface ReleaseWindowRecord {
  who: string
  what: string
  env: string
  pid: number
  host: string
  started_at: string
  expires_at?: string
  reason?: string
}

/** GET /api/v1/delivery/release-window (viewer token). */
export interface ReleaseWindowResponse {
  open: boolean
  window?: ReleaseWindowRecord
}
