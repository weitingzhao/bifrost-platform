#!/usr/bin/env python3
"""Make a new brief block's skeleton (Brief spec 3b, ADDING-A-BLOCK.md step 1 to 3): the registry entry, the block
file with its module, its test, and its line in the module table. A line gives the block's id, its line, its domain
and the evaluation readings it reads; what the block says and how it lays them out is the line's to fill in after.

  python3 scripts/ui-blocks/new_block.py --id <product>-<thing> --line <seat> --owner <domain> \\
      --name "<Name>" [--tab "<≤14 chars>"] --answers "<one sentence>" --ask "<a question people ask>" \\
      --readings <reading>,<reading> --preset <summary> | --no-summary "<why>" [--said] [--dry-run]

It writes, in the platform checkout it sits in:
  console/ui-blocks.json                          the entry, families S and XL, ask_source guessed, its reads and summary
  console/src/pages/brief/<camel>Block.ts         defineBlocks, the readings, build(), the module (card: true)
  console/src/pages/brief/__tests__/<camel>Block.test.ts  a read, a reading not measured, a failed read
  console/src/pages/brief/blockModules.ts         the import and the module in MODULES
The entry, the module and the id in its product's list go after the line's own last one (last when the line has none),
so two lines adding a block at the same time edit different places and land without a conflict.

A made block keeps the whole widget standard (sdk-widget-shell/I40): it names a summary that shows it, or says why none
does (--no-summary). Only its question stays guessed, until someone asks it in their own words (--said).

A block that reads its line's own route instead gives --source <platform path> --engine <group>.<name> in place of
--readings: the block file then declares that source itself (blockSource.ts, sdk-widget-shell/I36), read through the
engine on the page (ZONE-2) and from the path by get_brief, and still touches no framework file. The engine must
serve <group>?read=<name> (the engine's own list: GET https://ops.bifrost.lan/engine/v1/live, reads.listed); the
name is split at its first dot (infra.cluster.postgres-backup is group infra, read cluster.postgres-backup). Where the
engine does not serve it yet, the page says "not served by the engine" until the engine line adds it. --shape says
what the route answers: list (rows, the default) or object (one status or report: a What / Value table, and a card
that stays unmeasured until the line picks the field that answers).

It refuses, writing nothing, when the id is taken, not kebab-case, or the product, preset, domain or a reading name is
not what the registry and the readout know, the name is longer than a tab holds (14) and no --tab is given, or neither
--preset nor --no-summary says where the block is read.
Exit 0 written (or would be, --dry-run), 2 refused.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

KEBAB = re.compile(r'^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$')
READING = re.compile(r'^[a-z][a-z0-9_]{1,63}$')
EVAL_PATH = '/api/v1/readings/evaluation?name='
API_PATH = re.compile(r'^/api/v1/[A-Za-z0-9_./?=&,:-]+$')
ENGINE_READ = re.compile(r'^([a-z][a-z0-9-]*)\.([a-z][a-z0-9.-]*)$')
TAB_MAX = 14  # Brief spec 5e: a name longer than this gives the tab a short one (block_standard checks tab)


def engine_reads_known(text: str) -> dict[str, set[str]]:
    """The engine reads the console's tests answer (console/src/test/engineAnswers.ts ENGINE_READ_PATHS), by group: a
    read missing here is most likely missing from the engine too, so the scaffold says so (it does not refuse: the
    engine may serve it before the fixture lists it)."""
    m = re.search(r'ENGINE_READ_PATHS[^=]*=\s*\{(.*?)\n\}', text, re.S)
    out: dict[str, set[str]] = {}
    if not m:
        return out
    group = None
    for line in m.group(1).splitlines():
        g = re.match(r'^  ([a-z][a-z0-9-]*): \{', line)
        if g:
            group = g.group(1)
            out[group] = set()
            continue
        # A group's reads written as one list: ...Object.fromEntries(['a', 'b'].map(r => ...)).
        many = re.match(r'^    \.\.\.Object\.fromEntries\(\[([^\]]*)\]', line)
        if group and many:
            out[group].update(re.findall(r"'([a-z][a-z0-9.-]*)'", many.group(1)))
            continue
        r = re.match(r"^    '?([a-z][a-z0-9.-]*)'?:", line)
        if group and r:
            out[group].add(r.group(1))
    return out


def camel(id_: str) -> str:
    head, *rest = id_.split('-')
    return head + ''.join(p[:1].upper() + p[1:] for p in rest)


def const(id_: str) -> str:
    return id_.upper().replace('-', '_')


def known_readings(text: str) -> set[str]:
    """Reading names the readout may serve: every quoted snake_case name in the evalreadings package (tests left out),
    and law_scan_<scan> for each (the readout builds the scans' names). A wide net: it catches a typo, not every name
    the readout does not serve."""
    names = set(re.findall(r'"([a-z][a-z0-9]*(?:_[a-z0-9]+)+)"', text))
    return names | {f'law_scan_{n}' for n in names}


def domains(ownership: dict) -> set[str]:
    out = set()
    for d in ownership.get('domains', []):
        if isinstance(d, dict) and isinstance(d.get('id'), str):
            out.add(d['id'])
    if isinstance(ownership.get('domains'), dict):
        out |= set(ownership['domains'])
    return out


def entry(a: argparse.Namespace, readings: list[str]) -> dict:
    reads = [a.source] if a.source else [EVAL_PATH + n for n in readings]
    obj = a.source and a.shape == 'object'
    main = ('TODO: the field of the answer that answers the question (GET {a.source})'.format(a=a) if obj
            else f'how many rows {a.source} answers (GET {a.source})' if a.source
            else f'{readings[0]}: its all row (repo=all, pipeline=all) when it has one, else the sum of its measured rows (GET {EVAL_PATH}{readings[0]})')
    say = 'TODO: one sentence on what the rows are' if a.source else 'how many of its rows are measured; TODO: one sentence on what the number means'
    state = ('unmeasured until the line picks the field; unmeasured when the source is not read or answers an error' if obj
             else 'unmeasured when the source is not read or answers an error, clear otherwise; TODO: when it is watch' if a.source
             else 'unmeasured when no row of it is measured or the readout is not read, clear otherwise; TODO: when it is watch')
    tab = {'tab': a.tab} if a.tab else {}
    return {
        'id': a.id, 'product': a.product, 'kind': 'block', 'families': ['S', 'XL'],
        'name': a.name, **tab, 'answers': a.answers, 'ask': a.ask, 'ask_source': 'said' if a.said else 'guessed',
        **({'no_summary': a.no_summary} if a.no_summary else {}),
        'url': f'#brief?b={a.id}', 'owner': a.owner, 'line': a.line, 'reads': reads,
        # The module it writes works its own card out (card: true); registryOwnCard.test holds the two together.
        'own_card': True,
        'summary': {
            'main': main,
            'say': say,
            'state': state,
            'exceptions': 'none yet; TODO: the rows that want someone, at most 3',
            'reads': reads,
            'chart': 'none',
            'size': 's',
        },
    }


def block_file(a: argparse.Namespace, readings: list[str]) -> str:
    C, c = const(a.id), camel(a.id)
    names = ', '.join(f"'{n}'" for n in readings)
    return f"""/*
 * {a.name} (#brief?b={a.id}; line {a.line}): {a.answers}.
 *
 * Every number is a reading's own value (GET /api/v1/readings/evaluation, {', '.join(readings)}). A reading the readout
 * has no value for says not measured, a failed read says why, never 0 (LAW-8). This file only picks and lays out what
 * the readout computed (ZONE-2); a number that needs working out is worked out in the readout, not here.
 * Made by scripts/ui-blocks/new_block.py; the TODOs are the line's to fill in.
 */

import {{ defineBlocks, UI_BLOCKS }} from './blockRegistry'
import {{ type Block, type BriefSources, type Cell, type Reading, READ_MISS_TEXT, failKind, muted, notMeasured, plainReason, rowsOf, sumOf, valueText }} from './briefCells'
import type {{ BriefSpec }} from './briefSpec'
import type {{ CardSummary }} from './cards/cardTypes'
import {{ blockModule }} from './blockModule'

export const {C}_BLOCKS = defineBlocks('{a.id}')
export type {c[0].upper() + c[1:]}Id = (typeof {C}_BLOCKS)[number]
/** The evaluation readings it reads; the first is the card's number. */
export const {C}_READINGS: Record<{c[0].upper() + c[1:]}Id, string[]> = {{ '{a.id}': [{names}] }}

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b={a.id}'

const labelsText = (r: Reading): Cell => {{
  const l = Object.entries(r.labels ?? {{}}).map(([k, v]) => `${{k}}=${{v}}`).join(' ')
  return l ? {{ text: l }} : muted('–')
}}

/** The full form (XL, as=page, as=text): one row per reading row, as the readout serves it. */
function table(id: {c[0].upper() + c[1:]}Id, src: BriefSources): Block {{
  const names = {C}_READINGS[id]
  // cols: the two text columns wrap at words; Value stays a narrow number column (Brief spec 1, ADDING step 2).
  const base = {{ id, title: NAME.get(id) ?? id, columns: ['Reading', 'Labels', 'Value'], cols: [{{ wrap: 'word' as const }}, {{ role: 'text' as const, wrap: 'word' as const }}, undefined], source: `evaluation readings (GET /api/v1/readings/evaluation: ${{names.join(', ')}})` }}
  if (!src.evaluation.ok) {{
    const {{ text, raw }} = plainReason(src.evaluation.reason)
    return {{ ...base, rows: [], empty: `readings not read: ${{text}}`, ...(raw ? {{ details: [raw] }} : {{}}) }}
  }}
  const ev = src.evaluation.data
  const rows: Cell[][] = names.flatMap(n => {{
    const rs = rowsOf(ev, n)
    return rs.length ? rs.map(r => [{{ text: n }}, labelsText(r), valueText(r)]) : [[{{ text: n }}, muted('–'), notMeasured(`${{n}}: the readout served no row`)]]
  }})
  return {{ ...base, rows }}
}}

/** The card (S): the first reading's all row (repo=all, pipeline=all), else its measured rows summed, or why there is
 *  no number. An all row already counts every part: adding the parts to it would count each twice. */
function card(id: {c[0].upper() + c[1:]}Id, src: BriefSources, now: number): CardSummary {{
  const name = {C}_READINGS[id][0]!
  const base = {{ id, name: NAME.get(id) ?? id, scope: 'TODO: what it counts', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), exceptions: [], chart: null }}
  if (!src.evaluation.ok) {{
    const {{ text }} = plainReason(src.evaluation.reason)
    return {{ ...base, main: {{ value: '–', unit: name }}, say: `${{READ_MISS_TEXT[failKind(src.evaluation.reason)]}}: ${{text}}`, state: 'unmeasured' }}
  }}
  const rs = rowsOf(src.evaluation.data, name)
  const all = rs.find(r => Object.values(r.labels ?? {{}}).includes('all'))
  const n = all ? all.value : sumOf(rs)
  if (n == null) return {{ ...base, main: {{ value: '–', unit: name }}, say: (all ?? rs.find(r => r.note))?.note ?? `${{name}}: not measured`, state: 'unmeasured' }}
  const measured = rs.filter(r => r.value != null).length
  return {{ ...base, main: {{ value: String(Math.round(n)), unit: name }}, say: all ? 'all of them' : `${{measured}} of ${{rs.length}} rows measured`, state: 'clear' }}
}}

export function {c}Block(id: {c[0].upper() + c[1:]}Id, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {{
  void spec
  return {{ ...table(id, src), card: card(id, src, now) }}
}}

/** {a.name} (Brief spec 3b). */
export const {C} = blockModule({{ ids: {C}_BLOCKS, readings: {C}_READINGS, build: {c}Block, card: true }})
"""


def source_block_file(a: argparse.Namespace) -> str:
    C, c = const(a.id), camel(a.id)
    T = c[0].upper() + c[1:]
    group, name = ENGINE_READ.match(a.engine).groups()
    return f"""/*
 * {a.name} (#brief?b={a.id}; line {a.line}): {a.answers}.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine ({group} · {name},
 * ZONE-2), get_brief from the platform ({a.source}). A failed read says why, never 0 (LAW-8). This file only picks and
 * lays out what the source answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py; the TODOs are the line's to fill in.
 */

import {{ defineBlocks, UI_BLOCKS }} from './blockRegistry'
import {{ type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason }} from './briefCells'
import type {{ BriefSpec }} from './briefSpec'
import type {{ CardSummary }} from './cards/cardTypes'
import {{ blockModule, noReadings }} from './blockModule'
import {{ blockSource }} from './blockSource'

export const {C}_BLOCKS = defineBlocks('{a.id}')
export type {T}Id = (typeof {C}_BLOCKS)[number]

/** One row the source answers. TODO: the route's real shape, and the parse below checking it. */
export type {T}Row = Record<string, unknown>

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: a list of rows, or it throws, so a failed read is a reason, never an empty block. It never
 *  drops what it does not know: a list of strings would read as no rows, and a card of 0 rows as all clear. */
export function {c}Of(body: unknown): {T}Row[] {{
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (isObj(body) && typeof body.error === 'string' && body.error) throw new Error(body.error)
  // A list, or the first list in the answer's fields (most routes answer {{ <things>: [...], ... }}).
  const list = Array.isArray(body) ? body : isObj(body) ? Object.values(body).find(Array.isArray) : null
  if (!list) throw new Error('{a.name}: unexpected answer: no list in it (a route that answers one object wants --shape object)')
  if (!list.every(isObj)) throw new Error('{a.name}: unexpected answer: the list holds values that are not rows')
  return list
}}

/** Its source: the page asks the engine, get_brief the platform path. */
export const {C}_SOURCE = blockSource<{T}Row[]>({{
  name: '{a.id}', label: '{a.name.lower()}', path: '{a.source}', engine: {{ group: '{group}', name: '{name}', params: {{}} }},
  parse: {c}Of, page: {{ staleTime: 60_000, retry: false }},
}})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b={a.id}'
/** TODO: the columns the line wants; the first row's first four keys until then. */
const columnsOf = (rows: readonly {T}Row[]) => Object.keys(rows[0] ?? {{}}).slice(0, 4)
// TODO: cols, once the columns are picked: a column of words says {{ role: 'text', wrap: 'word' }}, or it is drawn as a
// narrow number column (Brief spec 1; ADDING-A-BLOCK step 2).
/** A value as a cell: a list says how many, an object stands as {{…}} until the line picks what to show of it. */
const cell = (v: unknown): Cell => (v == null || v === '' ? muted('–') : Array.isArray(v) ? {{ text: `${{v.length}} item${{v.length === 1 ? '' : 's'}}` }} : typeof v === 'object' ? muted('{{…}}') : {{ text: String(v) }})

/** The full form (XL, as=page, as=text): one row per row the source answered. */
function table(id: {T}Id, src: BriefSources): Block {{
  const r = {C}_SOURCE.of(src)
  const base = {{ id, title: NAME.get(id) ?? id, source: `{a.source} (engine {group} · {name})` }}
  if (!r.ok) {{
    const {{ text, raw }} = plainReason(r.reason)
    return {{ ...base, columns: [], rows: [], empty: `{a.name.lower()} not read: ${{text}}`, ...(raw ? {{ details: [raw] }} : {{}}) }}
  }}
  const columns = columnsOf(r.data)
  return {{ ...base, columns, rows: r.data.map(row => columns.map(k => cell(row[k]))), ...(r.data.length ? {{}} : {{ empty: 'none' }}) }}
}}

/** The card (S): how many rows, or why there is no number. */
function card(id: {T}Id, src: BriefSources, now: number): CardSummary {{
  const r = {C}_SOURCE.of(src)
  const base = {{ id, name: NAME.get(id) ?? id, scope: 'TODO: what it counts', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), exceptions: [], chart: null }}
  if (!r.ok) {{
    const {{ text }} = plainReason(r.reason)
    return {{ ...base, main: {{ value: '–', unit: 'rows' }}, say: `${{READ_MISS_TEXT[failKind(r.reason)]}}: ${{text}}`, state: 'unmeasured' }}
  }}
  return {{ ...base, main: {{ value: String(r.data.length), unit: 'rows' }}, say: 'TODO: what the rows are', state: 'clear' }}
}}

export function {c}Block(id: {T}Id, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {{
  void spec
  return {{ ...table(id, src), card: card(id, src, now) }}
}}

/** {a.name} (Brief spec 3b): its blocks, and the source they read. */
export const {C} = blockModule({{ ids: {C}_BLOCKS, readings: noReadings({C}_BLOCKS), build: {c}Block, card: true, sources: [{C}_SOURCE] }})
"""


def source_test_file(a: argparse.Namespace, made: str) -> str:
    c, C = camel(a.id), const(a.id)
    return f"""import {{ describe, expect, it }} from 'vitest'
import {{ {c}Block, {c}Of, {C}_SOURCE }} from '../{c}Block'
import {{ parseBriefHash }} from '../briefSpec'
import type {{ BriefSources }} from '../briefCells'

// {made}, {a.line}: {a.id} made by scripts/ui-blocks/new_block.py --source (Brief spec 3b). The three cases every
// block keeps: rows read, an empty answer (none, not unmeasured), a failed read (says why, LAW-8).
// TODO: replace the rows below with ones shaped like {a.source}'s answer, and assert the rows and card the line wants.

const now = Date.parse('2026-12-08T18:00:00Z')
const spec = parseBriefHash('#brief?b={a.id}')
const key = `src:${{{C}_SOURCE.name}}` as const
const sources = (body: unknown | null) => ({{ evaluation: {{ ok: true, data: {{ readings: [] }} }}, [key]: body == null ? {{ ok: false, reason: '{a.name.lower()}: HTTP 502' }} : {{ ok: true, data: {c}Of(body) }} }}) as unknown as BriefSources

describe('{a.id}', () => {{
  it('lays out each row and counts them on the card', () => {{
    const b = {c}Block('{a.id}', spec, sources([{{ name: 'a', n: 3 }}, {{ name: 'b', n: 4 }}]), now)
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([['a', '3'], ['b', '4']])
    expect(b.card).toMatchObject({{ state: 'clear', main: {{ value: '2' }} }})
  }})

  it('an empty answer is none, still measured', () => {{
    const b = {c}Block('{a.id}', spec, sources([]), now)
    expect(b.empty).toBe('none')
    expect(b.card).toMatchObject({{ state: 'clear', main: {{ value: '0' }} }})
  }})

  it('a failed read says why, with no rows', () => {{
    const b = {c}Block('{a.id}', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('{a.name.lower()} not read: {a.name.lower()}: HTTP 502')
    expect(b.card).toMatchObject({{ state: 'unmeasured', say: 'read failed: {a.name.lower()}: HTTP 502' }})
  }})

  it('takes a list, or the first list in an object, and refuses what it does not know rather than read it as none', () => {{
    expect({c}Of({{ total: 1, things: [{{ a: 1 }}] }})).toEqual([{{ a: 1 }}])
    expect(() => {c}Of({{ nope: 1 }})).toThrow(/no list in it/)
    expect(() => {c}Of({{ stuck: ['b-1'] }})).toThrow(/not rows/)
    expect(() => {c}Of({{ error: 'cannot list backups', things: [] }})).toThrow('cannot list backups')
  }})
}})
"""


def object_block_file(a: argparse.Namespace) -> str:
    """--source --shape object: a route that answers one object (a status, a report). The full form lists its fields as
    What / Value; the card stays unmeasured until the line picks the field that answers, so nothing reads green by default."""
    C, c = const(a.id), camel(a.id)
    T = c[0].upper() + c[1:]
    group, name = ENGINE_READ.match(a.engine).groups()
    return f"""/*
 * {a.name} (#brief?b={a.id}; line {a.line}): {a.answers}.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine ({group} · {name},
 * ZONE-2), get_brief from the platform ({a.source}). The route answers one object. A failed read, or an answer that
 * says it could not look (error), says why, never 0 (LAW-8). This file only picks and lays out what the source
 * answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py --shape object; the TODOs are the line's to fill in.
 */

import {{ defineBlocks, UI_BLOCKS }} from './blockRegistry'
import {{ type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason }} from './briefCells'
import type {{ BriefSpec }} from './briefSpec'
import type {{ CardSummary }} from './cards/cardTypes'
import {{ blockModule, noReadings }} from './blockModule'
import {{ blockSource }} from './blockSource'

export const {C}_BLOCKS = defineBlocks('{a.id}')
export type {T}Id = (typeof {C}_BLOCKS)[number]

/** What the route answers. TODO: its real fields, and the parse below checking the ones the block uses. */
export type {T}Answer = Record<string, unknown>

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: one object, or it throws, so a failed read is a reason, never an empty block. */
export function {c}Of(body: unknown): {T}Answer {{
  if (!isObj(body)) throw new Error('{a.name}: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  return body
}}

/** Its source: the page asks the engine, get_brief the platform path. */
export const {C}_SOURCE = blockSource<{T}Answer>({{
  name: '{a.id}', label: '{a.name.lower()}', path: '{a.source}', engine: {{ group: '{group}', name: '{name}', params: {{}} }},
  parse: {c}Of, page: {{ staleTime: 60_000, retry: false }},
}})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b={a.id}'
/** A value as a cell: a list says how many, an object stands as {{…}} until the line picks what to show of it. */
const cell = (v: unknown): Cell => (v == null || v === '' ? muted('–') : Array.isArray(v) ? {{ text: `${{v.length}} item${{v.length === 1 ? '' : 's'}}` }} : typeof v === 'object' ? muted('{{…}}') : {{ text: String(v) }})

/** The full form (XL, as=page, as=text): one row per field. TODO: the fields the line wants, in its words. */
function table(id: {T}Id, src: BriefSources): Block {{
  const r = {C}_SOURCE.of(src)
  // cols: both columns are words; without it Value is drawn as a narrow number column (Brief spec 1).
  const base = {{ id, title: NAME.get(id) ?? id, columns: ['What', 'Value'], cols: [{{ width: '28%', wrap: 'word' as const }}, {{ role: 'text' as const, wrap: 'word' as const }}], source: `{a.source} (engine {group} · {name})` }}
  if (!r.ok) {{
    const {{ text, raw }} = plainReason(r.reason)
    return {{ ...base, rows: [], empty: `{a.name.lower()} not read: ${{text}}`, ...(raw ? {{ details: [raw] }} : {{}}) }}
  }}
  return {{ ...base, rows: Object.entries(r.data).map(([k, v]) => [{{ text: k }}, cell(v)]) }}
}}

/** The card (S). TODO: main is the field that answers the question, state from the route's own verdict (never a
 *  threshold of the block's own); until then it says unmeasured, never clear. */
function card(id: {T}Id, src: BriefSources, now: number): CardSummary {{
  const r = {C}_SOURCE.of(src)
  const base = {{ id, name: NAME.get(id) ?? id, scope: 'TODO: what it answers', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), exceptions: [], chart: null }}
  if (!r.ok) {{
    const {{ text }} = plainReason(r.reason)
    return {{ ...base, main: {{ value: '–', unit: 'TODO' }}, say: `${{READ_MISS_TEXT[failKind(r.reason)]}}: ${{text}}`, state: 'unmeasured' }}
  }}
  return {{ ...base, main: {{ value: '–', unit: 'TODO' }}, say: 'TODO: pick the field that answers', state: 'unmeasured' }}
}}

export function {c}Block(id: {T}Id, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {{
  void spec
  return {{ ...table(id, src), card: card(id, src, now) }}
}}

/** {a.name} (Brief spec 3b): its blocks, and the source they read. */
export const {C} = blockModule({{ ids: {C}_BLOCKS, readings: noReadings({C}_BLOCKS), build: {c}Block, card: true, sources: [{C}_SOURCE] }})
"""


def object_test_file(a: argparse.Namespace, made: str) -> str:
    c, C = camel(a.id), const(a.id)
    return f"""import {{ describe, expect, it }} from 'vitest'
import {{ {c}Block, {c}Of, {C}_SOURCE }} from '../{c}Block'
import {{ parseBriefHash }} from '../briefSpec'
import type {{ BriefSources }} from '../briefCells'

// {made}, {a.line}: {a.id} made by scripts/ui-blocks/new_block.py --source --shape object (Brief spec 3b).
// TODO first: replace ANSWER with a real answer of {a.source} (its MCP tool, or the route), then assert the card the
// line wants for it and for the answers that want someone. A test fed a made-up shape passes whatever the parse does.

const now = Date.parse('2026-12-08T18:00:00Z')
const spec = parseBriefHash('#brief?b={a.id}')
const key = `src:${{{C}_SOURCE.name}}` as const
const ANSWER = {{ signal: 'ok', count: 3, items: ['a', 'b'] }}
const sources = (body: unknown | null) => ({{ evaluation: {{ ok: true, data: {{ readings: [] }} }}, [key]: body == null ? {{ ok: false, reason: '{a.name.lower()}: HTTP 502' }} : {{ ok: true, data: {c}Of(body) }} }}) as unknown as BriefSources

describe('{a.id}', () => {{
  it('lists the answer\\'s fields, and the card is not clear until the line picks the field that answers', () => {{
    const b = {c}Block('{a.id}', spec, sources(ANSWER), now)
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([['signal', 'ok'], ['count', '3'], ['items', '2 items']])
    expect(b.card).toMatchObject({{ state: 'unmeasured' }})
  }})

  it('a failed read says why, with no rows', () => {{
    const b = {c}Block('{a.id}', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('{a.name.lower()} not read: {a.name.lower()}: HTTP 502')
    expect(b.card).toMatchObject({{ state: 'unmeasured', say: 'read failed: {a.name.lower()}: HTTP 502' }})
  }})

  it('refuses what is not one object, and an answer that says it could not look', () => {{
    expect(() => {c}Of([ANSWER])).toThrow(/not one object/)
    expect(() => {c}Of({{ error: 'cannot list backups' }})).toThrow('cannot list backups')
  }})
}})
"""


def test_file(a: argparse.Namespace, readings: list[str], made: str) -> str:
    c = camel(a.id)
    first = readings[0]
    return f"""import {{ describe, expect, it }} from 'vitest'
import {{ {c}Block }} from '../{c}Block'
import {{ parseBriefHash }} from '../briefSpec'
import type {{ BriefSources, Reading }} from '../briefCells'

// {made}, {a.line}: {a.id} made by scripts/ui-blocks/new_block.py (Brief spec 3b). The three cases every block keeps:
// a reading read, a reading the readout has no value for (not measured, never 0), a failed read (LAW-8).
// TODO: replace the readings below with ones shaped like the readout's, and assert the rows and card the line wants.

const now = Date.parse('2026-12-08T18:00:00Z')
const spec = parseBriefHash('#brief?b={a.id}')
const sources = (readings: Reading[] | null) => ({{ evaluation: readings ? {{ ok: true, data: {{ readings }} }} : {{ ok: false, reason: 'readings: HTTP 502' }} }}) as BriefSources

describe('{a.id}', () => {{
  it('lays out each reading row and sums the first on the card', () => {{
    const b = {c}Block('{a.id}', spec, sources([{{ name: '{first}', labels: {{ a: 'x' }}, value: 3 }}, {{ name: '{first}', labels: {{ a: 'y' }}, value: 4 }}]), now)
    expect(b.rows[0]!.map(c => c.text)).toEqual(['{first}', 'a=x', '3'])
    expect(b.card).toMatchObject({{ state: 'clear', main: {{ value: '7' }} }})
  }})

  it('takes the all row when the reading has one, never adding the parts to it', () => {{
    const b = {c}Block('{a.id}', spec, sources([{{ name: '{first}', labels: {{ repo: 'all' }}, value: 3 }}, {{ name: '{first}', labels: {{ repo: 'x' }}, value: 1 }}, {{ name: '{first}', labels: {{ repo: 'y' }}, value: 2 }}]), now)
    expect(b.card).toMatchObject({{ main: {{ value: '3' }} }})
  }})

  it('a reading with no value is not measured, never 0', () => {{
    const b = {c}Block('{a.id}', spec, sources([{{ name: '{first}', value: null, note: 'no record' }}]), now)
    expect(b.card).toMatchObject({{ state: 'unmeasured', main: {{ value: '–' }}, say: 'no record' }})
    expect(b.rows[0]!.map(c => c.text)).toContain('not measured')
  }})

  it('a failed read says why, with no rows', () => {{
    const b = {c}Block('{a.id}', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('readings not read: readings: HTTP 502')
    expect(b.card).toMatchObject({{ state: 'unmeasured', say: 'read failed: readings: HTTP 502' }})
  }})
}})
"""


def line_last(reg: dict, line: str, product: str) -> str | None:
    """The line's own last registered block of the product: a new one goes after it."""
    own = [b['id'] for b in reg['blocks'] if b.get('line') == line and b.get('product') == product]
    return own[-1] if own else None


def insert_block(text: str, e: dict, after: str | None = None) -> str:
    """The entry after the block after (as the last of blocks[] when none), in the file's own layout (two-space
    indent, four inside blocks[])."""
    body = json.dumps(e, ensure_ascii=False, indent=2).replace('\n', '\n    ')
    blocks = text.index('\n  "blocks": [')
    last = text.index('\n  ],\n  "presets"')
    at = last
    if after is not None:
        m = re.search(r'\n    \{\n      "id": "' + re.escape(after) + r'",.*?\n    \}', text[blocks:last], re.S)
        if m:
            at = blocks + m.end()
    return text[:at] + ',\n    ' + body + text[at:]


def insert_listed(text: str, section: str, owner: str, id_: str, after: str | None = None) -> str:
    """The id in the blocks list of the entry owner of products[] or presets[]: after the id after, else last."""
    start = text.index(f'\n  "{section}"')
    m = re.compile(r'\n    \{\n      "id": "' + re.escape(owner) + r'",.*?\n      "blocks": \[(.*?)\n      \]', re.S).search(text, start)
    if not m:
        raise ValueError(f'{section} {owner}: no blocks list found')
    at = m.end(1)
    if after is not None:
        k = re.search(r'\n        "' + re.escape(after) + '"', m.group(1))
        if k:
            at = m.start(1) + k.end()
    return text[:at] + f',\n        "{id_}"' + text[at:]


def module_of(brief: Path, mod_text: str, id_: str | None) -> str | None:
    """The constant MODULES lists for the file whose defineBlocks names id_ (None when none does, or it holds several)."""
    if id_ is None:
        return None
    for f in sorted(brief.glob('*.ts')):
        if not any(re.search(r"['\"]" + re.escape(id_) + r"['\"]", call) for call in re.findall(r'defineBlocks\(([^)]*)\)', f.read_text())):
            continue
        m = re.search(r"^import \{ ([A-Z][A-Z0-9_]*) \} from '\./" + re.escape(f.stem) + r"'$", mod_text, re.M)
        if m:
            return m.group(1)
    return None


def insert_module(text: str, c: str, C: str, after: str | None = None) -> str:
    """The module's import and its row of MODULES, each after the module after (the last of them when none)."""
    imports = list(re.finditer(r"^import \{[^}]*\} from '\./[A-Za-z]+'\n", text, re.M))
    own = [m for m in imports if after and re.search(r'\b' + after + r'\b', m.group(0))]
    at = (own or imports)[-1].end()
    text = text[:at] + f"import {{ {C} }} from './{c}Block'\n" + text[at:]
    m = re.search(r'export const MODULES = \[\n(?:  [A-Z][A-Z0-9_]*,\n)*', text)
    if not m or not text.startswith('] as const', m.end()):
        raise ValueError('blockModules.ts: no MODULES list, one module a line')
    row = f'  {after},\n' if after else ''
    k = text.find(row, m.start(), m.end()) if row else -1
    at = k + len(row) if k >= 0 else m.end()
    return text[:at] + f'  {C},\n' + text[at:]


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    p.add_argument('--id', required=True)
    p.add_argument('--line', required=True, help='the seat that keeps the block\'s words')
    p.add_argument('--owner', required=True, help='a domain id of config/domain-ownership.json')
    p.add_argument('--name', required=True)
    p.add_argument('--answers', required=True, help='one English sentence: what the block answers')
    p.add_argument('--ask', action='append', required=True, help='a question a person asks it (repeat)')
    what = p.add_mutually_exclusive_group(required=True)
    what.add_argument('--readings', help='evaluation reading names, comma-separated; the first is the card\'s number')
    what.add_argument('--source', help='the platform path of the line\'s own route (/api/v1/...); needs --engine')
    p.add_argument('--engine', help='with --source: the engine read serving it, <group>.<name> (infra.cluster.postgres-backup)')
    p.add_argument('--shape', choices=['list', 'object'], default='list', help='with --source: what the route answers, rows (list) or one object')
    p.add_argument('--tab', help=f'a short name for the tab, at most {TAB_MAX} characters; needed when --name is longer')
    p.add_argument('--product', default='brief')
    p.add_argument('--preset', help='the summary page (preset id) that shows the block')
    p.add_argument('--no-summary', dest='no_summary', help='in place of --preset: why no summary shows it, one sentence')
    p.add_argument('--said', action='store_true', help='the --ask is how someone asked it, in their own words (else it reads as guessed)')
    p.add_argument('--made', default='', help='the date in the test\'s origin line (YYYY-MM-DD); default today')
    p.add_argument('--dry-run', action='store_true')
    p.add_argument('--root', type=Path, default=ROOT, help=argparse.SUPPRESS)
    a = p.parse_args(argv)

    root = a.root
    reg_path, brief = root / 'console' / 'ui-blocks.json', root / 'console' / 'src' / 'pages' / 'brief'
    mod_path = brief / 'blockModules.ts'
    reg_text = reg_path.read_text()
    reg = json.loads(reg_text)
    readings = [r.strip() for r in (a.readings or '').split(',') if r.strip()]
    c, C = camel(a.id), const(a.id)
    block_path, test_path = brief / f'{c}Block.ts', brief / '__tests__' / f'{c}Block.test.ts'

    refused: list[str] = []
    if not KEBAB.match(a.id):
        refused.append(f'id {a.id}: kebab-case with at least two parts (compute-queue)')
    taken = {b['id'] for b in reg['blocks']} | {x['id'] for x in reg['products']} | {x['id'] for x in reg.get('presets', [])}
    if a.id in taken:
        refused.append(f'id {a.id}: the registry has it already')
    if a.product not in {x['id'] for x in reg['products']}:
        refused.append(f'product {a.product}: not in the registry ({", ".join(x["id"] for x in reg["products"])})')
    if a.preset and a.preset not in {x['id'] for x in reg.get('presets', [])}:
        refused.append(f'preset {a.preset}: not in the registry ({", ".join(x["id"] for x in reg.get("presets", []))})')
    if a.product == 'brief' and not a.preset and not (a.no_summary or '').strip():
        refused.append('summary: give --preset <summary> (' + ', '.join(x['id'] for x in reg.get('presets', []))
                       + '), or --no-summary "<why no summary shows it>"')
    if a.preset and a.no_summary:
        refused.append('summary: --preset or --no-summary, not both')
    own = root / 'config' / 'domain-ownership.json'
    if own.exists() and a.owner not in domains(json.loads(own.read_text())):
        refused.append(f'owner {a.owner}: not a domain of config/domain-ownership.json')
    if a.source:
        if not API_PATH.match(a.source):
            refused.append(f'source {a.source}: a platform path, /api/v1/...')
        if not a.engine:
            refused.append('engine: --source needs --engine <group>.<name>: a view reads only through the engine (ZONE-2)')
        elif not ENGINE_READ.match(a.engine):
            refused.append(f'engine {a.engine}: <group>.<name>, e.g. agents.approval-readings')
    elif a.engine:
        refused.append('engine: only with --source')
    elif a.shape != 'list':
        refused.append('shape: only with --source')
    elif not readings:
        refused.append('readings: at least one')
    ev = root / 'api' / 'internal' / 'evalreadings'
    known = known_readings('\n'.join(f.read_text() for f in sorted(ev.glob('*.go')) if not f.name.endswith('_test.go'))) if ev.is_dir() else None
    for r in readings:
        if not READING.match(r):
            refused.append(f'reading {r}: snake_case')
        elif known is not None and r not in known:
            refused.append(f'reading {r}: the readout (api/internal/evalreadings) does not name it')
    if re.search(r"['`$\\\n]", a.name):
        refused.append(f'name {a.name}: no quote, backtick, dollar or backslash (the made code writes it inside quotes)')
    if '*/' in a.answers:
        refused.append('answers: it goes in a comment, so no */')
    if len(a.name) > TAB_MAX and not a.tab:
        refused.append(f'tab: the name is {len(a.name)} characters, a tab holds {TAB_MAX}: give --tab (Brief spec 5e)')
    if a.tab and len(a.tab) > TAB_MAX:
        refused.append(f'tab {a.tab}: at most {TAB_MAX} characters')
    for f in (block_path, test_path):
        if f.exists():
            refused.append(f'{f.relative_to(root)}: exists')
    if refused:
        print('new_block: refused, nothing written', *[f'  - {r}' for r in refused], sep='\n', file=sys.stderr)
        return 2

    from datetime import date
    made = a.made or date.today().isoformat()
    last = line_last(reg, a.line, a.product)
    new_reg = insert_block(reg_text, entry(a, readings), last)
    # Its product lists it, or the catalog draws it under none (test_gen_catalog, 12-06).
    new_reg = insert_listed(new_reg, 'products', a.product, a.id, last)
    if a.preset:
        new_reg = insert_listed(new_reg, 'presets', a.preset, a.id)
    json.loads(new_reg)  # still JSON, or this raises before anything is written
    mod_text = mod_path.read_text()
    new_mod = insert_module(mod_text, c, C, module_of(brief, mod_text, last))
    block_text, test_text = ((object_block_file(a), object_test_file(a, made)) if a.source and a.shape == 'object'
                             else (source_block_file(a), source_test_file(a, made)) if a.source
                             else (block_file(a, readings), test_file(a, readings, made)))
    if a.source:
        group, name = ENGINE_READ.match(a.engine).groups()
        fixture = root / 'console' / 'src' / 'test' / 'engineAnswers.ts'
        listed = engine_reads_known(fixture.read_text()) if fixture.exists() else {}
        if listed and name not in listed.get(group, set()):
            print(f'warning: {group} · {name} is not among the engine reads the tests know (console/src/test/engineAnswers.ts);\n'
                  f'  check the engine serves it: curl -s https://ops.bifrost.lan/engine/v1/live, reads.listed.{group}; if not, ask the engine line')
    writes = [(reg_path, new_reg), (block_path, block_text), (test_path, test_text), (mod_path, new_mod)]
    for path, text in writes:
        print(('would write ' if a.dry_run else 'wrote ') + str(path.relative_to(root)))
        if not a.dry_run:
            path.write_text(text)
    if not a.dry_run:
        if a.source:
            print(f'the page reads it through the engine ({a.engine.replace(".", " · ", 1)})')
            print('first: put a real answer of ' + a.source + ' into the test (its MCP tool, or the route): the made-up one passes whatever the parse does')
        print('next: fill the TODOs (scope, say, when it is watch, exceptions; the test\'s readings), then\n'
              '  cd console && npx vitest run src/pages/brief\n'
              '  open #brief?b=' + a.id + ', @s, &as=text' + (f', #brief?preset={a.preset}' if a.preset else ''))
    return 0


if __name__ == '__main__':
    sys.exit(main())
