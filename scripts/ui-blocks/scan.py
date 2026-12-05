#!/usr/bin/env python3
"""Count how far the front end keeps ZONE-2: four numbers, reported, never a gate.

  s2_unregistered  block ids declared with defineBlocks(...) in console/src and bifrost-ui/src that
                   console/ui-blocks.json does not register (target 0)
  s2_ungenerated   entries describing a block in the skills directory whose file carries no generated
                   header (a table row or heading naming a registered block's address value or id)
  s1_direct        lines outside console/src/api/ (and in bifrost-ui/src) that write /api/v1, tests left out
  s1_imports       imports, by files outside console/src/api/, of an api/ client other than engine.ts that
                   requests /api/v1

Usage: scan.py [--ui <bifrost-ui checkout>] [--skills <.claude/skills dir>] [--json]
Paths default to the workspace layout: the platform checkout this script sits in, ../bifrost-ui and
../bifrost-trade-infra/agent-config/claude/skills beside it. A path that is not there is reported as not
measured, not as zero.
"""

import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PLATFORM = os.path.dirname(os.path.dirname(HERE))
SOURCE = re.compile(r'\.(ts|tsx)$')
TEST = re.compile(r'(__tests__|__fixtures__|\.test\.|\.spec\.)')
DEFINE = re.compile(r'defineBlocks\(([^)]*)\)')
LITERAL = re.compile(r"['\"]([^'\"]+)['\"]")
GENERATED = '<!-- generated:'
IMPORT = re.compile(r"^\s*(?:import|export)\b[^'\"]*?from\s+['\"]([^'\"]+)['\"]", re.M)


def sources(root):
    for d, _, files in os.walk(root):
        if 'node_modules' in d:
            continue
        for f in files:
            if SOURCE.search(f):
                yield os.path.join(d, f)


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def declared(root):
    out = []
    for p in sources(root):
        if TEST.search(p):
            continue
        for m in DEFINE.finditer(read(p)):
            out += [(p, i) for i in LITERAL.findall(m.group(1))]
    return out


def address_value(block):
    q = block['url'].split('?', 1)[1] if '?' in block['url'] else ''
    params = dict(kv.split('=', 1) for kv in q.split('&') if '=' in kv)
    return params.get('part') or params.get('b') or block['id'].split('.', 1)[1]


def direct_lines(root, skip_api):
    n = 0
    for p in sources(root):
        rel = os.path.relpath(p, root)
        if TEST.search(rel) or (skip_api and rel.startswith('api' + os.sep)):
            continue
        n += sum(1 for line in read(p).splitlines() if '/api/v1' in line)
    return n


def client_imports(src):
    api = os.path.join(src, 'api')
    clients = set()
    for p in sources(api):
        rel = os.path.relpath(p, api)
        if TEST.search(rel) or os.path.basename(p).startswith('engine.'):
            continue
        if '/api/v1' in read(p):
            clients.add(os.path.splitext(p)[0])
    n = 0
    for p in sources(src):
        rel = os.path.relpath(p, src)
        if TEST.search(rel) or rel.startswith('api' + os.sep):
            continue
        for spec in IMPORT.findall(read(p)):
            if spec.startswith('@/'):
                target = os.path.join(src, spec[2:])
            elif spec.startswith('.'):
                target = os.path.normpath(os.path.join(os.path.dirname(p), spec))
            else:
                continue
            if os.path.splitext(target)[0] in clients or target in clients:
                n += 1
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ui', default=os.path.join(os.path.dirname(PLATFORM), 'bifrost-ui'))
    ap.add_argument('--skills', default=os.path.join(os.path.dirname(PLATFORM), 'bifrost-trade-infra', 'agent-config', 'claude', 'skills'))
    ap.add_argument('--json', action='store_true')
    a = ap.parse_args()

    registry = json.loads(read(os.path.join(PLATFORM, 'console', 'ui-blocks.json')))
    ids = {b['id'] for b in registry['blocks']}
    console_src = os.path.join(PLATFORM, 'console', 'src')
    ui_src = os.path.join(a.ui, 'src')
    has_ui = os.path.isdir(ui_src)

    decl = declared(console_src) + (declared(ui_src) if has_ui else [])
    unregistered = sorted({i for _, i in decl if i not in ids})

    out = {
        'registered': len(ids),
        'declared': len({i for _, i in decl}),
        's2_unregistered': len(unregistered),
        'unregistered_ids': unregistered,
        'not_declared': sorted(ids - {i for _, i in decl}),
    }

    if os.path.isdir(a.skills):
        names = {address_value(b) for b in registry['blocks']} | ids
        row = re.compile(r'^\s*(?:\|\s*`|#+\s*)(' + '|'.join(re.escape(x) for x in sorted(names, key=len, reverse=True)) + r')\b')
        count = 0
        for d, _, files in os.walk(a.skills):
            for f in files:
                if not f.endswith('.md'):
                    continue
                text = read(os.path.join(d, f))
                if text.lstrip().startswith(GENERATED):
                    continue
                count += sum(1 for line in text.splitlines() if row.match(line))
        out['s2_ungenerated'] = count
    else:
        out['s2_ungenerated'] = None
        out['s2_ungenerated_note'] = f'not measured: no skills directory at {a.skills}'

    out['s1_direct'] = {'console': direct_lines(console_src, True), 'bifrost-ui': direct_lines(ui_src, False) if has_ui else None}
    out['s1_imports'] = client_imports(console_src)
    if not has_ui:
        out['ui_note'] = f'bifrost-ui not measured: no checkout at {a.ui}'

    if a.json:
        json.dump(out, sys.stdout, ensure_ascii=False, indent=2)
        print()
        return
    print(f"s2 unregistered block ids: {out['s2_unregistered']} (declared {out['declared']}, registered {out['registered']})")
    for i in unregistered:
        print(f'  not in the registry: {i}')
    print(f"s2 block entries in skills without a generated header: {out['s2_ungenerated'] if out['s2_ungenerated'] is not None else out['s2_ungenerated_note']}")
    d = out['s1_direct']
    print(f"s1 lines writing /api/v1 outside api/: console {d['console']}, bifrost-ui {d['bifrost-ui'] if d['bifrost-ui'] is not None else 'not measured'}")
    print(f"s1 imports of api/ clients other than engine.ts by views: {out['s1_imports']}")


if __name__ == '__main__':
    main()
