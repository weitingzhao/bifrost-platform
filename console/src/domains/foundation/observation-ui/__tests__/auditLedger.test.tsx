import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it } from 'vitest'
import type { AuditRecord } from '@/api/auditTypes'
import { AuditRecordsPanel } from '../AuditRecordsPanel'
import { auditLedgerTable, auditStatusTone, detailSummary, statusCell } from '../auditLedger'
import { AuditPage } from '@/pages/AuditPage'

afterEach(cleanup)

const record = (i: number, over: Partial<AuditRecord> = {}): AuditRecord => ({
  id: `a${i}`, at: new Date(Date.UTC(2026, 10, 23, 0, 0, i)).toISOString(), actor: 'ops', role: 'operator',
  action: 'cluster.delete_pod', target: `pod-${i}`, status: 'ok', detail: `detail ${i}`, ...over,
})

describe('Records → Audit in the Ledger', () => {
  // 2026-11-23, Ledger line PROD reading: the platform keeps 500 audit records and Records → Audit drew the
  // first 100 (limit=100), so records 101–500 could not be seen on the page at all.
  it('keeps every record reachable instead of cutting at the old limit', () => {
    const records = Array.from({ length: 500 }, (_, i) => record(i))
    render(<QueryClientProvider client={new QueryClient()}><AuditRecordsPanel records={records} isLoading={false} ledger /></QueryClientProvider>)
    expect(screen.getByText(/Supplied rows: 500/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Filter supplied rows'), { target: { value: 'pod-480' } })
    expect(screen.getByText('pod-480')).toBeTruthy()
  })
  // 2026-11-23, Ledger line local check: rows without `open` could not be picked, so the detail the dense
  // table's expand row showed was gone. Picking a row shows its whole detail under the table.
  it('shows the picked record whole under the table', () => {
    const records = [record(1, { detail: 'x'.repeat(120) + ' tail-of-detail' })]
    render(<QueryClientProvider client={new QueryClient()}><AuditRecordsPanel records={records} isLoading={false} ledger /></QueryClientProvider>)
    // 2026-12-02: the time column reads the operator's clock ("Nov 22, 18:00:01 CST"), not UTC; it sorts by the ISO behind it.
    fireEvent.click(screen.getByRole('button', { name: 'Nov 22, 18:00:01 CST' }))
    expect(screen.getByLabelText('Selected audit record').textContent).toContain('tail-of-detail')
  })
  // Positive control for the test above: without `ledger` the other pages keep their short dense table.
  it('leaves the dense table and its limit on other pages', () => {
    const records = Array.from({ length: 30 }, (_, i) => record(i))
    render(<QueryClientProvider client={new QueryClient()}><AuditRecordsPanel records={records} isLoading={false} limit={20} /></QueryClientProvider>)
    expect(screen.queryByText(/Supplied rows/)).toBeNull()
    expect(screen.queryByText('pod-25')).toBeNull()
  })
  // 2026-11-23, Console line review: error and failed are both fail, and a status nobody mapped is unknown,
  // never an unverified ok.
  it('maps status to the Ops words and leaves the unknown unknown', () => {
    expect(auditStatusTone('error')).toBe('fail')
    expect(auditStatusTone('FAILED')).toBe('fail')
    expect(auditStatusTone('success')).toBe('ok')
    expect(auditStatusTone('waiting')).toBe('pending')
    expect(auditStatusTone('refused')).toBe('boundary')
    expect(auditStatusTone('pending-approval')).toBe('unknown')
    expect(auditLedgerTable([record(1, { status: 'weird' })]).rows[0].cells[6]).toMatchObject({ tone: 'unknown' })
  })
  // 2026-11-23, Console review of dbc09167a: a tag shows the engine's seven words and what exactly is meant goes
  // beside it, so the cell reads "pending · waiting", not a bare "waiting" whose tone only the colour carried.
  it('writes the seven-word tone before the record status', () => {
    expect(statusCell('waiting')).toEqual({ text: 'pending · waiting', tone: 'pending', title: 'waiting' })
    expect(statusCell('ok').text).toBe('ok')
  })
  // Same review: the verdict strip said OK / n FAILED / EMPTY; it says the seven words, the count in the sentence.
  it('says the verdict in the seven words', () => {
    const wrap = (records: AuditRecord[], isLoading = false) =>
      render(<QueryClientProvider client={new QueryClient()}><AuditPage records={records} isLoading={isLoading} /></QueryClientProvider>)
    wrap([record(1), record(2, { status: 'failed' })])
    const strip = screen.getByLabelText('Actuation history verdict')
    expect(strip.textContent).toContain('warn')
    expect(strip.textContent).toContain('1 failed · 2 records')
    expect(strip.textContent).not.toMatch(/FAILED|EMPTY|\bOK\b/)
    cleanup()
    wrap([], true)
    expect(screen.getByLabelText('Actuation history verdict').textContent).toContain('pending')
  })
})

describe('the Detail cell reads as a line', () => {
  // 2026-12-02, Ledger line (PROD Audit at 1280): the widest column showed raw JSON cut at 80 characters
  // ({"would_release":true,"verdict":…), unreadable; the full JSON stays in the hover and the selected row.
  it('turns a JSON object into its plain values, what happened first', () => {
    expect(detailSummary('{"would_release":true,"verdict":"would release","from":"2ec7","nested":{"a":1}}'))
      .toBe('verdict would release · would release true · from 2ec7')
    const row = auditLedgerTable([record(1, { detail: '{"deliverable":"platform-stg","why":"the last delivery started"}' })]).rows[0]
    expect(row.cells[7]).toMatchObject({ text: 'why the last delivery started · deliverable platform-stg' })
  })
  // Same change, the control: a detail that is not JSON is kept as written.
  it('keeps a plain detail as written', () => {
    expect(detailSummary('runner=owner  attempt=1')).toBe('runner=owner attempt=1')
    expect(detailSummary('{not json')).toBe('{not json')
  })
})
