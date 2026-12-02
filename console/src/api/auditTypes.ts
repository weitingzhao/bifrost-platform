export interface AuditRecord {
  id: string
  at: string
  actor: string
  role: 'viewer' | 'operator' | 'admin'
  /** Who made the write, as the platform records it from the token; absent on records written before it did. */
  origin?: 'human' | 'agent' | 'system' | 'unknown'
  action: string
  target: string
  status: string
  detail: string
}

export interface AuditResponse {
  records: AuditRecord[]
}
