#!/usr/bin/env node
/**
 * Print the ZONE-2 reading (src/lib/zone2DirectReads.ts) of the folders named, or this src, as JSON: how many files and lines still read
 * the platform direct, and how many are engine-wired with a fallback left. A probe for 10-cockpit/I28; it exits 0
 * whatever it counts. Usage: npm run count:zone2 [-- --summary] here; both applications': scripts/zone2-direct-reads.sh
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { counted, readFile, reading, type FileReading } from '../src/lib/zone2DirectReads'

const given = process.argv.slice(2).filter(a => !a.startsWith('--')), roots = given.length ? given.map(a => resolve(a)) : [join(import.meta.dirname, '..', 'src')]
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)])
const files = roots.flatMap(root => walk(root).map(p => relative(root, p)).filter(counted).sort()
  .map(f => readFile(f, readFileSync(join(root, f), 'utf8'))).filter((f): f is FileReading => f !== null))
const r = reading(files)
const out = process.argv.includes('--summary') ? { ...r, files: undefined } : r
process.stdout.write(JSON.stringify(out, null, 2) + '\n')
