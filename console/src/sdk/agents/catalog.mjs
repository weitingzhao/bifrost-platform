#!/usr/bin/env node
/* The skill's catalog, as the widgets stand now, and beside them what else the system can be asked. */
import { catalogOf } from './carry.ts'

const { default: system } = await import(process.env.WIDGETS_SYSTEM ?? './system.mjs')
try { const more = await system.readings?.() ?? []; process.stdout.write(`${[catalogOf(await system.list()), ...(more.length ? [`## What can be asked, shown or not\n\n${more.length > 40 ? `${more.length} readings: find_widgets with a question gives those that tell it.` : more.join('\n')}`] : [])].join('\n\n')}\n`) } catch (e) { process.stdout.write(`The list of ${system.name}'s widgets was not read: ${e instanceof Error ? e.message : e}\n`) }
