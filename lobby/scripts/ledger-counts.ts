#!/usr/bin/env node
/**
 * Print the ledger counts probe (src/lib/ledgerCounts.ts) for lobby/src as JSON: how many lines still count ledger
 * entries or take a share of them (target 0). A probe for 10-cockpit/I41 (S18); it exits 0 whatever it counts.
 * Usage: npx tsx scripts/ledger-counts.ts [--summary]
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ledgerCounts } from '../src/lib/ledgerCounts'

const root = join(import.meta.dirname, '..', 'src')
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)])
const r = ledgerCounts(walk(root).map(p => ({ file: relative(root, p), text: readFileSync(p, 'utf8') })))
const out = process.argv.includes('--summary') ? { files: r.files, lines: r.lines } : r
process.stdout.write(JSON.stringify(out, null, 2) + '\n')
