#!/usr/bin/env node
/**
 * Print the ZONE-2 reading (src/lib/zone2DirectReads.ts) for console/src and the Lobby's lobby/src as JSON: how many files and lines still read
 * the platform direct, and how many are engine-wired with a fallback left. A probe for 10-cockpit/I28; it exits 0
 * whatever it counts. Usage: npm run count:zone2 [-- --summary]
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { counted, readFile, reading, type FileReading } from '../src/lib/zone2DirectReads'

const roots = [join(import.meta.dirname, '..', 'src'), join(import.meta.dirname, '../../lobby/src')]
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)])
const files = roots.flatMap(root => walk(root).map(p => relative(root, p)).filter(counted).sort()
  .map(f => readFile(f, readFileSync(join(root, f), 'utf8'))).filter((f): f is FileReading => f !== null))
const r = reading(files)
const out = process.argv.includes('--summary') ? { ...r, files: undefined } : r
process.stdout.write(JSON.stringify(out, null, 2) + '\n')
