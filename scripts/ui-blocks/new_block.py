#!/usr/bin/env python3
"""Make a new brief block's skeleton (Brief spec 3b, ADDING-A-BLOCK.md step 1 to 3): the registry entry, the block
file with its module, its test, and its line in the module table. A line gives the block's id, its line, its domain
and the evaluation readings it reads; what the block says and how it lays them out is the line's to fill in after.

  python3 scripts/ui-blocks/new_block.py --id compute-queue --line 6-compute --owner compute \\
      --name Queue --answers "How long work waits for a node, and who waits longest" \\
      --ask "算力排队怎么样" --readings compute_queue_p50_seconds,compute_pods_pending_avg [--preset compute] [--dry-run]

It writes, in the platform checkout it sits in:
  console/ui-blocks.json                          the entry, families S and XL, ask_source guessed, its reads and summary
  console/src/pages/brief/<camel>Block.ts         defineBlocks, the readings, build(), the module (card: true)
  console/src/pages/brief/__tests__/<camel>Block.test.ts  a read, a reading not measured, a failed read
  console/src/pages/brief/blockModules.ts         the import and the module in MODULES (last: the page's order)

Only blocks that read evaluation readings (GET /api/v1/readings/evaluation) are made here: their wiring is the module
alone. A block that reads another route also needs a source in BriefSources, briefText, briefReads and the page
(ADDING-A-BLOCK.md step 3); make it by hand from an existing block file (approvalsBlocks.ts).

It refuses, writing nothing, when the id is taken, not kebab-case, or the product, preset, domain or a reading name is
not what the registry and the readout know. Exit 0 written (or would be, --dry-run), 2 refused.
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
    reads = [EVAL_PATH + n for n in readings]
    return {
        'id': a.id, 'product': a.product, 'kind': 'block', 'families': ['S', 'XL'],
        'name': a.name, 'answers': a.answers, 'ask': a.ask, 'ask_source': 'guessed',
        'url': f'#brief?b={a.id}', 'owner': a.owner, 'line': a.line, 'reads': reads,
        'summary': {
            'main': f'{readings[0]}: the sum of its measured rows (GET {EVAL_PATH}{readings[0]})',
            'say': 'how many of its rows are measured; TODO: one sentence on what the number means',
            'state': 'unmeasured when no row of it is measured or the readout is not read, clear otherwise; TODO: when it is watch',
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
  const base = {{ id, title: NAME.get(id) ?? id, columns: ['Reading', 'Labels', 'Value'], source: `evaluation readings (GET /api/v1/readings/evaluation: ${{names.join(', ')}})` }}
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

/** The card (S): the first reading's measured rows summed, or why there is no number. */
function card(id: {c[0].upper() + c[1:]}Id, src: BriefSources, now: number): CardSummary {{
  const name = {C}_READINGS[id][0]!
  const base = {{ id, name: NAME.get(id) ?? id, scope: 'TODO: what it counts', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), exceptions: [], chart: null }}
  if (!src.evaluation.ok) {{
    const {{ text }} = plainReason(src.evaluation.reason)
    return {{ ...base, main: {{ value: '–', unit: name }}, say: `${{READ_MISS_TEXT[failKind(src.evaluation.reason)]}}: ${{text}}`, state: 'unmeasured' }}
  }}
  const rs = rowsOf(src.evaluation.data, name)
  const sum = sumOf(rs)
  if (sum == null) return {{ ...base, main: {{ value: '–', unit: name }}, say: rs.find(r => r.note)?.note ?? `${{name}}: not measured`, state: 'unmeasured' }}
  const measured = rs.filter(r => r.value != null).length
  return {{ ...base, main: {{ value: String(Math.round(sum)), unit: name }}, say: `${{measured}} of ${{rs.length}} rows measured`, state: 'clear' }}
}}

export function {c}Block(id: {c[0].upper() + c[1:]}Id, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {{
  void spec
  return {{ ...table(id, src), card: card(id, src, now) }}
}}

/** {a.name} (Brief spec 3b). */
export const {C} = blockModule({{ ids: {C}_BLOCKS, readings: {C}_READINGS, build: {c}Block, card: true }})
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


def insert_block(text: str, e: dict) -> str:
    """The entry as the last of blocks[], in the file's own layout (two-space indent, four inside blocks[])."""
    end = text.index('\n  ],\n  "presets"')
    body = json.dumps(e, ensure_ascii=False, indent=2).replace('\n', '\n    ')
    return text[:end] + ',\n    ' + body + text[end:]


def insert_listed(text: str, section: str, owner: str, id_: str) -> str:
    """The id as the last of the blocks list of the entry owner of products[] or presets[]."""
    start = text.index(f'\n  "{section}"')
    m = re.compile(r'\n    \{\n      "id": "' + re.escape(owner) + r'",.*?\n      "blocks": \[(.*?)\n      \]', re.S).search(text, start)
    if not m:
        raise ValueError(f'{section} {owner}: no blocks list found')
    at = m.end(1)
    return text[:at] + f',\n        "{id_}"' + text[at:]


def insert_preset(text: str, preset: str, id_: str) -> str:
    return insert_listed(text, 'presets', preset, id_)


def insert_module(text: str, c: str, C: str) -> str:
    imports = list(re.finditer(r"^import \{[^}]*\} from '\./[A-Za-z]+'\n", text, re.M))
    at = imports[-1].end()
    text = text[:at] + f"import {{ {C} }} from './{c}Block'\n" + text[at:]
    m = re.search(r'export const MODULES = \[(.*?)\] as const', text, re.S)
    if not m:
        raise ValueError('blockModules.ts: no MODULES list')
    return text[:m.end(1)] + f', {C}' + text[m.end(1):]


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    p.add_argument('--id', required=True)
    p.add_argument('--line', required=True, help='the seat that keeps the block\'s words')
    p.add_argument('--owner', required=True, help='a domain id of config/domain-ownership.json')
    p.add_argument('--name', required=True)
    p.add_argument('--answers', required=True, help='one English sentence: what the block answers')
    p.add_argument('--ask', action='append', required=True, help='a question a person asks it (repeat)')
    p.add_argument('--readings', required=True, help='evaluation reading names, comma-separated; the first is the card\'s number')
    p.add_argument('--product', default='brief')
    p.add_argument('--preset', help='a summary page (preset id) to add the block to')
    p.add_argument('--made', default='', help='the date in the test\'s origin line (YYYY-MM-DD); default today')
    p.add_argument('--dry-run', action='store_true')
    p.add_argument('--root', type=Path, default=ROOT, help=argparse.SUPPRESS)
    a = p.parse_args(argv)

    root = a.root
    reg_path, brief = root / 'console' / 'ui-blocks.json', root / 'console' / 'src' / 'pages' / 'brief'
    mod_path = brief / 'blockModules.ts'
    reg_text = reg_path.read_text()
    reg = json.loads(reg_text)
    readings = [r.strip() for r in a.readings.split(',') if r.strip()]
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
        refused.append(f'preset {a.preset}: not in the registry')
    own = root / 'config' / 'domain-ownership.json'
    if own.exists() and a.owner not in domains(json.loads(own.read_text())):
        refused.append(f'owner {a.owner}: not a domain of config/domain-ownership.json')
    if not readings:
        refused.append('readings: at least one')
    ev = root / 'api' / 'internal' / 'evalreadings'
    known = known_readings('\n'.join(f.read_text() for f in sorted(ev.glob('*.go')) if not f.name.endswith('_test.go'))) if ev.is_dir() else None
    for r in readings:
        if not READING.match(r):
            refused.append(f'reading {r}: snake_case')
        elif known is not None and r not in known:
            refused.append(f'reading {r}: the readout (api/internal/evalreadings) does not name it')
    for f in (block_path, test_path):
        if f.exists():
            refused.append(f'{f.relative_to(root)}: exists')
    if refused:
        print('new_block: refused, nothing written', *[f'  - {r}' for r in refused], sep='\n', file=sys.stderr)
        return 2

    from datetime import date
    made = a.made or date.today().isoformat()
    new_reg = insert_block(reg_text, entry(a, readings))
    # Its product lists it, or the catalog draws it under none (test_gen_catalog, 12-06).
    new_reg = insert_listed(new_reg, 'products', a.product, a.id)
    if a.preset:
        new_reg = insert_preset(new_reg, a.preset, a.id)
    json.loads(new_reg)  # still JSON, or this raises before anything is written
    new_mod = insert_module(mod_path.read_text(), c, C)
    writes = [(reg_path, new_reg), (block_path, block_file(a, readings)), (test_path, test_file(a, readings, made)), (mod_path, new_mod)]
    for path, text in writes:
        print(('would write ' if a.dry_run else 'wrote ') + str(path.relative_to(root)))
        if not a.dry_run:
            path.write_text(text)
    if not a.dry_run:
        print('next: fill the TODOs (scope, say, when it is watch, exceptions; the test\'s readings), then\n'
              '  cd console && npx vitest run src/pages/brief\n'
              '  open #brief?b=' + a.id + ', @s, &as=text' + (f', #brief?preset={a.preset}' if a.preset else ''))
    return 0


if __name__ == '__main__':
    sys.exit(main())
