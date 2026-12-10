#!/usr/bin/env node
/*
 * The hook: a question a widget answers gets a line that points to it. It only hints: whatever goes wrong, it says
 * nothing and stops nobody.
 */
import { readFileSync } from 'node:fs'
import { hintOf, pointedBy } from './carry.ts'

try {
  const { prompt } = JSON.parse(readFileSync(0, 'utf8'))
  const { default: system } = await import(process.env.WIDGETS_SYSTEM ?? './system.mjs')
  const found = typeof prompt === 'string' && prompt.length <= 4000 ? pointedBy(prompt, await system.list()) : []
  const hint = hintOf(found)
  if (hint) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: hint } }))
} catch { /* no hint */ }
