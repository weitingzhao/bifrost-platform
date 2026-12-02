import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// Origin (2026-12-02, seen on STG): the Table look of the City (#city?look=ledger) lost the City's frame. CityScreen
// now holds both looks under one WorldFrame: here City, the City's crumbs, the Table look marked on, the rows below.
const tree = { id: 'city', label: 'City', kind: 'town', children: [{ id: 'utilities', label: 'Utilities', kind: 'district', children: [] }] }
vi.mock('../useCityContent', () => ({ useCityContent: () => ({ tree, alerts: [] }) }))
const frames: Array<{ here: string; crumbs: { label: string }[]; looks: { id: string; on: boolean }[] }> = []
vi.mock('@bifrost/ui/city/WorldFrame', () => ({ WorldFrame: (p: (typeof frames)[number]) => { frames.push(p); return null } }))
vi.mock('@bifrost/ui/city/CityGen2', () => ({ default: () => <div data-testid="scene" /> }))
vi.mock('../CityLedger', () => ({ default: () => <div data-testid="table" /> }))
vi.mock('@/domains/foundation/shell/useShellStatusLine', () => ({ useShellStatusLine: () => ({ viewerEnvLoading: false, viewerEnv: 'stg' }) }))
vi.mock('@/lib/shell/frameWaiting', () => ({ useFrameWaiting: () => undefined }))
vi.mock('@/lib/shell/newVersion', () => ({ useNewVersionNotice: () => undefined }))
vi.mock('@/components/shell/world-journey/journeyTrail', () => ({ useJourneyBack: () => undefined }))
vi.mock('@/components/shell/world-journey/SignalsPinNote', () => ({ SignalsPinNote: () => null }))
vi.mock('@/components/shell/world-journey/CameWithNote', () => ({ CameWithNote: () => null }))
vi.mock('@/lib/shell/sharedContext', () => ({ usePlaceHrefs: (h: unknown) => h }))

import CityScreen from '../CityScreen'

const mount = () => render(<QueryClientProvider client={new QueryClient()}><CityScreen /></QueryClientProvider>)

describe('CityScreen', () => {
  it('keeps the City frame on the Table look and shows the rows', async () => {
    window.location.hash = '#city?look=ledger&at=utilities'
    mount()
    expect(await screen.findByTestId('table')).toBeTruthy()
    expect(screen.queryByTestId('scene')).toBeNull()
    const f = frames.at(-1)!
    expect(f.here).toBe('city')
    expect(f.crumbs.map(c => c.label)).toEqual(['City', 'Utilities'])
    expect(f.looks.map(l => [l.id, l.on])).toEqual([['map', false], ['table', true]])
  })

  // Positive control: the Map look of the same place draws the scene with Map marked on.
  it('draws the scene on the Map look', () => {
    window.location.hash = '#city?at=utilities'
    mount()
    expect(screen.getByTestId('scene')).toBeTruthy()
    expect(frames.at(-1)!.looks.map(l => [l.id, l.on])).toEqual([['map', true], ['table', false]])
  })
})
