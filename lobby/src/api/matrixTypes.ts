export type Reachability = 'ok' | 'degraded' | 'fail' | 'unknown'

export interface AuthCapabilities {
  authenticated: boolean
  principal?: string
  role: 'viewer' | 'operator' | 'admin'
  can_operate: boolean
  can_admin: boolean
}
