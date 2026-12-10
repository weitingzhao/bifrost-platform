#!/usr/bin/env node
/*
 * The hook: a question a widget answers gets a line that points to it. It only hints: whatever goes wrong, it says
 * nothing and stops nobody.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { hintOf, isAsked, pointedBy } from './carry.ts'

try {
  const { prompt } = JSON.parse(readFileSync(0, 'utf8'))
  const { default: system } = await import(process.env.WIDGETS_SYSTEM ?? './system.mjs')
  const found = typeof prompt === 'string' && prompt.length <= 4000 ? pointedBy(prompt, await system.list()) : []
  const hint = hintOf(found)
  // A question nothing answers is kept on this machine, the last 200: what to make next, and what words a form lacks.
  if (!hint && isAsked(prompt)) {
    const dir = process.env.WIDGETS_KEPT ?? join(homedir(), '.widgets'), file = join(dir, `${system.id}-unanswered.txt`)
    let was = []
    try { was = readFileSync(file, 'utf8').split('\n').filter(Boolean) } catch { /* the first one */ }
    mkdirSync(dir, { recursive: true }); writeFileSync(file, `${[...was.filter(x => x !== prompt.trim()), prompt.trim()].slice(-200).join('\n')}\n`)
  }
  if (hint) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: hint } }))
} catch { /* no hint */ }
