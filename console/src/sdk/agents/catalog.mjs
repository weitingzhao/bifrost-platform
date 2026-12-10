#!/usr/bin/env node
/* The skill's catalog, as the widgets stand now. */
import { catalogOf } from './carry.ts'

const { default: system } = await import(process.env.WIDGETS_SYSTEM ?? './system.mjs')
try { process.stdout.write(`${catalogOf(await system.list())}\n`) } catch (e) { process.stdout.write(`The list of ${system.name}'s widgets was not read: ${e instanceof Error ? e.message : e}\n`) }
