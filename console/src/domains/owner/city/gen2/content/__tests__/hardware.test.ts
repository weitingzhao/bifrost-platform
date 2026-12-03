import { describe, expect, it } from 'vitest'
import { rulesBroken } from '@bifrost/ui/city/rules'
import type { Place } from '@bifrost/ui/city/places'
import { sheetsOf } from '@bifrost/ui/city/places'
import { assign, planFor, plotsOf } from '@bifrost/ui/city/grid'
import { hardwareDistrict, hardwareRulesBroken, OTHER_DEVICES, sheetsTheTownGives, type HardwareReads } from '../hardware'
import fixture from './hardware.fixture.json'

// 2026-11-19 (ISSUE-9): the hardware district is the first domain to come in through the entry rules
// (RULES.md §2). The fixture is one real read of the platform's topology and monitoring (that day,
// 20:01Z, with the NAS's RAID arrays): 13 devices; gpu-server asleep on purpose; the two Windows TWS hosts and the MacBook with
// nothing reading them. Before this, the plan said every machine outside the cluster was unread;
// the read showed the Mac minis, ubt-k3s-06 and the NAS report through node exporters.
const reads = fixture as unknown as HardwareReads
const d = hardwareDistrict(reads)
const dev = (id: string) => d.children.find(b => b.id === id)!

describe('the hardware district, from one real read', () => {
  it('one building per device the topology lists, and nothing else', () => {
    expect(d.children.map(b => b.id).sort()).toEqual(reads.topology!.map(n => n.id).sort())
  })
  // 2026-12-02, Signals line: mac-mini-1 and mac-mini-2 are both "Mac Mini" in the topology, so their signs read the same.
  it('two devices the topology names alike carry their ids; a name of its own stays as it is', () => {
    expect(dev('mac-mini-1').label).toBe('Mac Mini · mac-mini-1')
    expect(dev('mac-mini-2').label).toBe('Mac Mini · mac-mini-2')
    expect(dev('macbook').label).toBe('MacBook Dev')
    expect(dev('win11-host').label).toBe('Win11 Host')
  })
  it('states come from the readings: ready, asleep on purpose, nothing reading it', () => {
    expect(dev('mini-pc-a').state).toBe('online')
    expect(dev('gpu-server').state).toBe('standby')
    expect(dev('win11-host').state).toBe('unread')
    expect(dev('mac-mini-1').state).toBe('online')
    expect(dev('UGREEN-NAS').state).toBe('online')
  })
  // 事故 2026-11-19, on the first try: tiny boxes huddled in the middle, the ground wasted. Sizes
  // grew so what a device shows reads at a glance, and the ground is laid out by what things are for.
  // 2026-11-20 (ISSUE-9): a unit is 4×4, sixteen to a sheet; the GPU tower and the NAS two units, the rest one.
  it('sizes by weight: the GPU tower and the NAS park medium; every other device small; all fit one sheet', () => {
    expect(dev('gpu-server').shape).toBe('4x8')
    expect(dev('UGREEN-NAS').shape).toBe('4x8')
    expect(dev('ubt-k3s-07').shape).toBe('4x4')
    expect(dev('win11-host').shape).toBe('4x4')
    expect(dev('mac-mini-2').shape).toBe('4x4')
  })
  it('laid out in zones: the machine room west, trading and storage north-east, the office south-east', () => {
    const at = d.arrangement!.at
    for (const id of ['gpu-server', 'mini-pc-a', 'mini-pc-c', 'ubt-k3s-04', 'ubt-k3s-05', 'ubt-k3s-07']) expect(at[id].startsWith('a')).toBe(true)
    expect(at['win11-host'].startsWith('baa')).toBe(true)
    expect(at['UGREEN-NAS'].startsWith('bab')).toBe(true)
    for (const id of ['mac-mini-1', 'mac-mini-2', 'macbook', 'ubt-k3s-06']) expect(at[id].startsWith('bb')).toBe(true)
  })
  it('looks by kind', () => {
    expect([dev('win11-host').look, dev('macbook').look, dev('UGREEN-NAS').look, dev('ubt-k3s-05').look]).toEqual(['windows', 'mac', 'storage', 'linux'])
  })
  it('a computer’s rooms are CPU, Memory, then its disk; the NAS shows its volumes; the GPU box a GPU room', () => {
    expect(dev('ubt-k3s-04').children.map(r => r.id)).toEqual(['cpu', 'memory', 'disk'])
    expect(dev('UGREEN-NAS').children.map(r => r.id)).toEqual(['cpu', 'memory', 'volume-1', 'volume-2'])
    expect(dev('gpu-server').children.map(r => r.id)).toContain('gpu')
  })
  // 2026-11-19 (ISSUE-9): the NAS has physical disks, and they are shown. Read from its RAID arrays (md1: three
  // disks, 24 TB; md2: two, 984 GB), matched to the volumes by size, not by the numbers in their names.
  it('a NAS volume carries the disks of its array and their states', () => {
    const vols = dev('UGREEN-NAS').children.filter(r => r.id.startsWith('volume-'))
    expect(vols.map(v => v.units)).toEqual([['online', 'online', 'online'], ['online', 'online']])
  })
  // 2026-11-19 (ISSUE-9): every roof and wall shows something. The roof a number (who), the sign the
  // workload pool or role (what for), a wall the pods running now (how busy) — all read.
  it('surfaces show what is read: roof number, sign, pods running; none on what nothing reads', () => {
    expect(dev('ubt-k3s-04').face).toMatchObject({ roof: '04', sign: 'DATA PRIMARY', tally: { what: 'pods' } })
    expect(dev('mini-pc-c').face?.sign).toBe('CONTROL PLANE')
    expect(dev('ubt-k3s-06').face?.sign).toBe('AGENT HOST')
    expect(dev('gpu-server').face?.tally?.n).toBeNull()
    // Nothing read on it: no sign, no count; only its house number (2026-11-20, below).
    expect(dev('win11-host').face?.sign).toBeUndefined()
    expect(dev('win11-host').face?.tally).toBeUndefined()
  })
  // 2026-11-20 (ISSUE-9): every device carries a two-digit number on itself; its look says the kind, the
  // number which one. Servers keep their node's number (01–09), the rest take free numbers from 10 by id.
  it('numbers every device with two digits, servers by their node, the rest from 10, none twice', () => {
    expect(dev('ubt-k3s-04').face?.roof).toBe('04')
    expect(dev('mini-pc-c').face?.roof).toBe('01')
    const nums = d.children.map(b => b.face?.roof)
    for (const n of nums) expect(n).toMatch(/^\d\d$/)
    expect(new Set(nums).size).toBe(nums.length)
    for (const b of d.children.filter(b => !/^ubt-k3s|^mini-pc/.test(b.id) && !(b.label.includes('ubt-k3s')))) expect(Number(b.face?.roof)).toBeGreaterThanOrEqual(10)
  })
  it('unread is not zero: nothing reading it means no number; asleep shows its size but no use', () => {
    for (const r of dev('win11-host').children) expect([r.meter?.used, r.meter?.of]).toEqual([null, null])
    const cpu = dev('gpu-server').children.find(r => r.id === 'cpu')!
    expect(cpu.meter?.used).toBeNull()
    expect(cpu.meter?.of).toBe(32)
  })
  it('a failed read shows unread, never zero', () => {
    const broken = hardwareDistrict({ ...reads, prom: { ...reads.prom, busy: null } })
    expect(broken.children.find(b => b.id === 'ubt-k3s-04')!.children[0].meter?.used).toBeNull()
  })
  it('keeps the frame’s rules and its own', () => {
    expect(hardwareRulesBroken(d)).toEqual([])
    const town: Place = { id: 'town', kind: 'town', shape: '8x8', label: 'City', question: '', dashboard: null, children: [d] }
    expect(rulesBroken({ tree: town, functions: [{ id: 'system' }] })).toEqual([])
  })
  it('its own rules catch a computer without its rooms in order', () => {
    const bad = { ...d, children: [{ ...dev('ubt-k3s-04'), children: [...dev('ubt-k3s-04').children].reverse() }] }
    expect(hardwareRulesBroken(bad).join()).toMatch(/CPU, Memory, then its disk/)
  })
})

// 2026-11-19 (ISSUE-9): the units' rooms are put into use, each its
// own module. With the units read, a computer's rooms carry their module's picture and its shape, and the
// disk is one warehouse holding every volume; without them, the plain rooms as before.
describe('the units’ rooms in use', () => {
  const ip = '192.168.10.20', i = `${ip}:9100`
  const p = (labels: Record<string, string>, value: number) => ({ labels: { instance: i, ...labels }, value })
  const units = {
    cpu: {}, memory: {},
    disk: {
      drives: [p({ device: 'sda', rotational: '1', model: 'S' }, 1), p({ device: 'sdb', rotational: '1', model: 'S' }, 1)],
      size: [p({ mountpoint: '/volume1', device: '/dev/x1' }, 24e12), p({ mountpoint: '/volume2', device: '/dev/x2' }, 984e9)],
      used: [p({ mountpoint: '/volume1' }, 668e9), p({ mountpoint: '/volume2' }, 464e9)],
    },
  }
  const withUnits = hardwareDistrict(reads, 'system', '', units)
  const nas = withUnits.children.find(b => b.id === 'UGREEN-NAS')!
  it('the NAS’s volumes are one disk room, drawn by the warehouse module', () => {
    expect(nas.children.map(r => r.id)).toEqual(['cpu', 'memory', 'disk'])
    const disk = nas.children.find(r => r.id === 'disk')!
    expect(disk.picture?.make().svg).toContain('SHELF NOT REPORTED')
    expect(disk.shape).toBe('8x8')
    expect(hardwareRulesBroken(withUnits)).toEqual([])
  })
  it('a unit that read nothing keeps the plain room', () => {
    expect(nas.children.find(r => r.id === 'cpu')!.picture).toBeUndefined()
    expect(dev('UGREEN-NAS').children.every(r => !r.picture)).toBe(true)
  })
})

// 2026-11-24, PROD: a new machine (win11-secondary) took the devices to 272 cells on a ground of 256 and the engine
// refused the whole City ("This content breaks the frame's rules"); contained, Utilities then stood empty and the
// Owner could not find the servers. The district now takes the sheets its devices need (1, 2 or 4, up to the land
// the town has left); only what still does not fit stands in one Other site, named, and the City still draws.
describe('more devices than one ground holds', () => {
  const extra = (id: string) => ({ ...reads.topology![0], id, label: id, grid: undefined })
  const withExtra = (k: number) => ({ ...reads, topology: [...reads.topology!, ...Array.from({ length: k }, (_, i) => extra(`extra-host-${i + 1}`))] }) as unknown as HardwareReads
  const townOf = (u: Place, others = 0): Place => ({ id: 'town', kind: 'town', shape: '8x8', label: 'City', question: '', dashboard: null,
    children: [u, ...Array.from({ length: others }, (_, i) => ({ id: `d${i}`, kind: 'district' as const, shape: '4x4' as const, label: `d${i}`, question: '', dashboard: null, children: [] }))] })
  const cells = (xs: Place[]) => xs.reduce((a, b) => a + (b.shape === '4x8' ? 32 : b.shape === '8x8' ? 64 : 16), 0)

  it('takes a second sheet when the land allows: every device stands, each sheet keeps the ground, the town with 13 others draws', () => {
    const more = withExtra(3)
    const big = hardwareDistrict(more, 'system', '', undefined, sheetsTheTownGives(13))
    expect(big.shape).toBe('4x8')
    expect(big.children.some(b => b.id === OTHER_DEVICES)).toBe(false)
    expect(big.children.map(b => b.id).sort()).toEqual(more.topology!.map(n => n.id).sort())
    for (const s of sheetsOf(big)) {
      expect(cells(s)).toBeLessThanOrEqual(256)
      expect(assign(s, plotsOf(planFor(s))).homeless).toEqual([])
    }
    const town = townOf(big, 13)
    expect(rulesBroken({ tree: town })).toEqual([])
    expect(assign(town.children, plotsOf(planFor(town.children))).homeless).toEqual([])
    expect(hardwareRulesBroken(big)).toEqual([])
  })

  it('past the land it has, keeps what fits and puts the rest in one Other site that names them, breaking no rule', () => {
    for (const [k, sheets] of [[3, 1], [40, 2]] as const) {
      const more = withExtra(k)
      const big = hardwareDistrict(more, 'system', '', undefined, sheets)
      const other = big.children.find(b => b.id === OTHER_DEVICES)!
      expect(other.landmark).toBe('site')
      const shownIds = new Set(big.children.map(b => b.id))
      const missing = more.topology!.map(n => n.id).filter(id => !shownIds.has(id))
      expect(missing.length).toBeGreaterThan(0)
      expect(other.label).toBe(`Other · ${missing.length}`)
      for (const id of missing) expect(other.question).toContain(more.topology!.find(n => n.id === id)!.label ?? id)
      expect(rulesBroken({ tree: townOf(big) })).toEqual([])
      expect(hardwareRulesBroken(big)).toEqual([])
    }
  })

  // 2026-11-25, PROD: Signals lists the devices with no land to fit (read.ts calls without a limit) and, with a default
  // of one sheet, showed "Other · 2" in place of two machines. Without a limit every device stands.
  it('without a limit from the caller, every device stands and nothing folds into Other', () => {
    const more = withExtra(3)
    const all = hardwareDistrict(more)
    expect(all.children.some(b => b.id === OTHER_DEVICES)).toBe(false)
    expect(all.children.map(b => b.id).sort()).toEqual(more.topology!.map(n => n.id).sort())
  })

  it('the land the town gives: 4 sheets with room for an 8×8, 2 for a 4×8, else 1', () => {
    expect([sheetsTheTownGives(0), sheetsTheTownGives(12), sheetsTheTownGives(13), sheetsTheTownGives(14), sheetsTheTownGives(15)]).toEqual([4, 4, 2, 2, 1])
  })

  it('changes nothing while the devices fit one sheet: one 4×4, zoned, no Other', () => {
    expect(d.shape).toBe('4x4')
    expect(d.arrangement).toBeTruthy()
    expect(d.children.some(b => b.id === OTHER_DEVICES || b.sheet != null)).toBe(false)
  })
})
