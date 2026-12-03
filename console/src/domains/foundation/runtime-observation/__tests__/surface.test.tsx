import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { RuntimeWorld, anomalyLayer, readQuality, readingView, statusView, type ObservationSnapshot, type ReadEvidence } from '@bifrost/ui/city/observation'
import { snapshotOf } from '../read'

afterEach(cleanup)
const at = '2026-11-22T12:00:00.000Z'
const read: ReadEvidence = { source: '/fixture', outcome: 'read', receivedAt: at, evaluatedAt: at, expiresAt: '2026-11-22T12:01:00.000Z' }
const room = { id: 'cpu', kind: 'room' as const, shape: '4x4' as const, label: 'CPU', question: 'CPU usage', dashboard: null, state: 'online' as const, meter: { used: 0, of: 8, unit: 'cores' as const, source: '/fixture' }, children: [] }
const building = { id: 'node-a', kind: 'building' as const, shape: '4x4' as const, label: 'Node A', question: 'State', dashboard: null, state: 'online' as const, children: [room] }
const fixture: ObservationSnapshot = { version: 1, id: 'fixture-1', capturedAt: at, provenance: 'fixture', content: { tree: { ...building, id: 'town', kind: 'town', children: [building] }, alerts: { source: '/alerts', alerts: [] } }, evidence: { 'node-a/cpu': [read] } }

// 2026-11-22 (ISSUE-33), multi-view acceptance: zero/missing/error/stale must remain distinct, not green guesses.
describe('observation contract', () => {
  it('keeps source quality states distinct', () => {
    expect(readQuality([read], at)).toBe('Within refresh window')
    expect(readQuality([{ ...read, outcome: 'missing' }], at)).toBe('Missing')
    expect(readQuality([{ ...read, outcome: 'error' }], at)).toBe('Read failed')
    expect(readQuality([read], '2026-11-22T12:02:00Z')).toBe('Stale')
    expect(readQuality([{ ...read, evaluatedAt: undefined }], at)).toBe('Unknown measurement time')
    expect(readQuality([{ ...read, expiresAt: undefined }], at)).toBe('Freshness unknown')
    expect(readQuality([], at)).toBe('Unknown provenance')
  })
  // The pure views RuntimeWorld and the card wall share (ObservationSurface retired, 决定 2026-12-02): the same
  // snapshot gives the same identity, zero stays a measurement, and a missing alert source says so.
  it('projects identity, zero and read quality from one snapshot, without acquiring anything', () => {
    const c = { selected: ['node-a', 'cpu'], metrics: true, at }
    const rows = JSON.stringify(readingView.present(fixture, c))
    expect(rows).toContain('node-a/cpu')
    expect(rows).toContain('0.0 of 8.0 cores')
    expect(rows).toContain('Within refresh window')
    const newer = structuredClone(fixture)
    newer.content.tree.children[0].children[0].meter!.used = 4
    expect(JSON.stringify(readingView.present(newer, c))).toContain('4.0 of 8.0 cores')
    expect(JSON.stringify(statusView.present(fixture, c))).toContain('Node A')
    expect(JSON.stringify(anomalyLayer.present(fixture, c))).toContain('No firing alerts returned; this is not a health verdict')
    expect(JSON.stringify(anomalyLayer.present({ ...fixture, content: { ...fixture.content, alerts: undefined } }, c))).toContain('Alerts not connected')
  })
  // 2026-11-22 readback found successful empty queries and failed reads are different evidence.
  it('keeps a topology read failure explicit', async () => {
    const s = await snapshotOf({ '/api/v1/topology?env=prod': { error: 'HTTP 503', receivedAt: at } }, 'fixture')
    expect(s.content.tree.children[0].children).toEqual([])
    expect(s.content.alerts?.alerts).toBeUndefined()
  })
})

// 2026-11-22 Runtime scene: test the public renderer contract, without a GPU dependency.
vi.mock('phaser', () => ({ default: { Scene: class {}, Game: class { loop = { wake() {}, sleep() {} }; destroy() {} }, AUTO: 0, Scale: { RESIZE: 0 } } }))
/** Picks a device from Inspect device: a native select takes a change; the shared SelectMenu opens from its trigger
 * (Enter) and takes a click on its radio item. */
async function chooseDevice(value: string, label: string) {
  const el = screen.getByLabelText('Inspect device')
  if (el instanceof HTMLSelectElement) { fireEvent.change(el, { target: { value } }); return }
  fireEvent.keyDown(el, { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitemradio', { name: label }))
}
describe('runtime world', () => {
  it('retains real object evidence while layers change and a newer snapshot arrives', async () => {
    const { rerender } = render(<RuntimeWorld snapshot={fixture} links={[{label:'City',href:'#city'}]} />)
    await chooseDevice('node-a', 'Node A')
    fireEvent.click(screen.getByRole('button', { name: /CPU/ }))
    fireEvent.click(screen.getByText('Pin snapshot'))
    const next = structuredClone(fixture)
    next.id = 'fixture-2'; next.capturedAt = '2026-11-22T12:00:30.000Z'
    next.content.tree.children[0].children[0].meter!.used = 4
    rerender(<RuntimeWorld snapshot={next} />)
    fireEvent.click(screen.getByLabelText('Measurements'))
    fireEvent.click(screen.getByLabelText('Alert markers'))
    const evidence = screen.getByLabelText('Runtime evidence')
    expect(within(evidence).getByText(/raw 0 \/ 8/)).toBeTruthy()
    expect(within(evidence).getByText('node-a/cpu')).toBeTruthy()
    expect(screen.getByText(/Latest incoming: 2026-11-22T12:00:30/)).toBeTruthy()
    fireEvent.click(screen.getByText('Return to live'))
    expect(within(evidence).getByText(/raw 4 \/ 8/)).toBeTruthy()
    expect(fixture.content.tree.children[0].children[0].meter!.used).toBe(0)
  })
})
