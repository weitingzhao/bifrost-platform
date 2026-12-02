import OWNERSHIP from '../../../../domain-ownership.json'

/**
 * Which City landmark a member's room shows, by its domain: the facility kind the domain claims in the ownership
 * table (the same picture City draws for its district), so one domain wears one picture on both views. Agents keeps
 * to eight room styles plus the plain room: five domains share another's picture (Agents design review 2026-12-02).
 * A domain with neither shows the plain room.
 */
const FACILITIES = (OWNERSHIP as { facilities?: Record<string, { kind?: string }> }).facilities ?? {}
export const ROOM_SHARES: Readonly<Record<string, string>> = {
  lineage: 'planning-office', // records and plans, with plan
  approvals: 'assembly-building', // what is let through, with verification
  foundation: 'nuclear', // what everything runs on, with compute
  ui: 'comms-tower', // many reads, one way to look: with coordination
  assembly: 'workshop', // wiring the domains together: with the workshop
}
export const roomLandmark = (domain: string): string | undefined => ROOM_SHARES[domain] ?? FACILITIES[domain]?.kind
