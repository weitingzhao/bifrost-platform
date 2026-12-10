#!/usr/bin/env node
/*
 * The agents' half of a system as one install.
 *   node install.mjs <system.ts> <folder>
 * The folder is a plugin for Claude Code (claude --plugin-dir <folder>): the skill, the hook and the MCP server. Any
 * other harness takes the server alone: node <folder>/agents/server.mjs. system.ts is the system (carry.ts, System).
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
// vite, as whoever runs this has it: beside the engine, or where this is run.
const { build } = await import('vite').catch(() => import(pathToFileURL(createRequire(join(process.cwd(), 'x')).resolve('vite')).href))

const [from, to] = process.argv.slice(2)
if (!from || !to) { console.error('node install.mjs <system.ts> <folder>'); process.exit(2) }
const out = resolve(to), here = fileURLToPath(new URL('.', import.meta.url))
const bundle = (entry, name) => build({
  configFile: false, logLevel: 'error', publicDir: false, ssr: { noExternal: true },
  build: { ssr: entry, outDir: join(out, 'agents'), emptyOutDir: false, target: 'node18', rollupOptions: { external: [/system\.mjs$/], output: { entryFileNames: `${name}.mjs`, format: 'es', inlineDynamicImports: true } } },
})
rmSync(join(out, 'agents'), { recursive: true, force: true })
mkdirSync(out, { recursive: true })
await bundle(resolve(from), 'system')
for (const x of ['hint', 'catalog', 'server']) await bundle(join(here, `${x}.mjs`), x)

const { default: system } = await import(pathToFileURL(join(out, 'agents', 'system.mjs')).href), id = `${system.id}-widgets`
const put = (path, text) => { mkdirSync(join(out, path, '..'), { recursive: true }); writeFileSync(join(out, path), typeof text === 'string' ? text : `${JSON.stringify(text, null, 2)}\n`) }
const run = x => `node "\${CLAUDE_PLUGIN_ROOT}/agents/${x}.mjs"`
put('.claude-plugin/plugin.json', { name: id, version: '1.0.0', description: `What ${system.name} knows of itself: its widgets, for an agent.` })
put('hooks/hooks.json', { hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: run('hint'), timeout: 5 }] }] } })
if (system.read) put('.mcp.json', { mcpServers: { widgets: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/agents/server.mjs'] } } })
put(`skills/${id}/SKILL.md`, `---
name: ${id}
description: The widgets of ${system.name}, each a question and the numbers that answer it. Use when asked how any part of ${system.name} stands, before looking for the numbers anywhere else.
allowed-tools: Bash(node *)
---

# The widgets of ${system.name}

Find the question in the list, read that widget by the call its line names, and answer with its number and its page. If no
widget answers it, say so before looking elsewhere.
${system.connect ? `
To put in, change or take out a widget, call connect and do as it says.
` : ''}
!\`${run('catalog')}\`
`)
console.log(out)
