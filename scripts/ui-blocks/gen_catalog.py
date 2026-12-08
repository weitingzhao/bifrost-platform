#!/usr/bin/env python3
"""Write the progress-blocks skill's block catalog from the block registry (ZONE-2 s2).

The registry is console/ui-blocks.json, the file the map keeps for classes ui-block and ui-product
(GET /api/v1/catalog/ui-blocks, MCP get_ui_blocks). The catalog is
bifrost-trade-infra/agent-config/claude/skills/progress-blocks/catalog.md: its first line is the generated
header, every entry's heading carries the registry id, and nothing in it is written by hand (how to compose an
address, open it and leave a note stays in that skill's SKILL.md).

Usage:
  gen_catalog.py [--from <json>] [--commit <sha>] [--at <UTC time>] [--out <catalog.md> | --check <catalog.md>]

  --from    the registry as a file: console/ui-blocks.json itself, or what GET /api/v1/catalog/ui-blocks
            answered (its commit is then the header's). Default: this checkout's console/ui-blocks.json,
            at this checkout's HEAD.
  --out     write the catalog there; without --out or --check it goes to stdout.
  --check   compare with that file, header line left out (it carries the commit and the time), and say whether
            they agree. Always exits 0: a probe, not a gate (LAW-17 six).
"""

import argparse
import datetime
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PLATFORM = os.path.dirname(os.path.dirname(HERE))
SELF = 'bifrost-platform/scripts/ui-blocks/gen_catalog.py'
PRODUCT_ORDER = ['brief', 'plan', 'ci', 'scene']
VIEWS_NOTE = '画法是表格之外还能怎么画（`view=`），没写的只有表格。'


def header(commit, at):
    return f'<!-- generated: {SELF} from catalog block registry @{commit[:12]} {at}; do not edit by hand -->'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def head_commit():
    try:
        return subprocess.check_output(['git', '-C', PLATFORM, 'rev-parse', 'HEAD'], text=True).strip()
    except (OSError, subprocess.CalledProcessError):
        return 'unknown'


def params_text(p):
    if not p:
        return ''
    return ', '.join(f'{k}={v}' for k, v in p.items())


def entry(b):
    parts = [b['answers']]
    if b.get('ask'):
        parts.append(('问（原话）：' if b.get('ask_source') == 'said' else '问：') + '；'.join(b['ask']))
    parts.append(f"`{b['url']}`")
    if b.get('params'):
        parts.append('参数 ' + params_text(b['params']))
    if b.get('views'):
        parts.append('画法 ' + ', '.join(b['views']))
    parts.append('归 ' + b['owner'])
    lines = [f"#### `{b['id']}` · {b['name']}", ' · '.join(parts)]
    for other, why in (b.get('confused_with') or {}).items():
        lines.append(f'- 易混 `{other}`：{why}')
    return lines


def render(reg, commit, at):
    products = {p['id']: p for p in reg.get('products', [])}
    blocks = {b['id']: b for b in reg.get('blocks', [])}
    order = [p for p in PRODUCT_ORDER if p in products] + sorted(p for p in products if p not in PRODUCT_ORDER)
    out = [header(commit, at), '', '# progress-blocks 块目录', '',
           '从平台地图的块登记生成：MCP `get_ui_blocks` 读同一份，按问法找块用它的 `ask` 参数，块读哪些读口、归哪条线也在那里。'
           '一块答一个会问的问题。地址前面加 `https://ops.bifrost.lan/`，`<line>` 换成席位 id；怎么拼地址、打开、交文字块、找不到块怎么办，见 SKILL.md。', '',
           '每块一行：答什么 · 问法 · 地址 · 参数和默认值 · 画法 · 归哪个领域。' + VIEWS_NOTE + '问法标「原话」的抄自 Owner 说过的话（`ask_source: said`，编号在登记的提交里），其余是猜的（`guessed`），按 Brief 规范 W6 逐步换成原话。', '']
    seen = set()
    for pid in order:
        p = products[pid]
        out += [f"## `{p['id']}` · {p['name']}", '']
        out.append(f"{p['answers']} · 整页 `{p['url']}`" + ((' · 问（原话）：' if p.get('ask_source') == 'said' else ' · 问：') + '；'.join(p['ask']) if p.get('ask') else '') + ' · 归 ' + p['owner'])
        out.append('')
        for bid in p.get('blocks', []):
            b = blocks.get(bid)
            if b is None:
                out += [f'#### `{bid}`', '成品列了它，登记里没有这块', '']
                continue
            seen.add(bid)
            out += entry(b) + ['']
    rest = [b for b in reg.get('blocks', []) if b['id'] not in seen]
    if rest:
        out += ['## 不属于任何成品的块', '']
        for b in rest:
            out += entry(b) + ['']
    return '\n'.join(out).rstrip('\n') + '\n'


def body(text):
    return text.split('\n', 1)[1] if '\n' in text else ''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--from', dest='src', default=os.path.join(PLATFORM, 'console', 'ui-blocks.json'))
    ap.add_argument('--commit')
    ap.add_argument('--at')
    g = ap.add_mutually_exclusive_group()
    g.add_argument('--out')
    g.add_argument('--check')
    a = ap.parse_args()

    reg = load(a.src)
    commit = a.commit or reg.get('commit') or head_commit()
    at = a.at or datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    text = render(reg, commit, at)

    if a.check:
        if not os.path.isfile(a.check):
            print(f'ui-blocks catalog: not measured, no file at {a.check}')
            return
        with open(a.check, encoding='utf-8') as f:
            have = f.read()
        if not have.startswith('<!-- generated:'):
            print(f'ui-blocks catalog: {a.check} is written by hand (no generated header); regenerate with {SELF} --out')
        elif body(have) != body(text):
            print(f'ui-blocks catalog: {a.check} differs from the registry; regenerate with {SELF} --out')
        else:
            print(f'ui-blocks catalog: {a.check} agrees with the registry')
        return
    if a.out:
        with open(a.out, 'w', encoding='utf-8') as f:
            f.write(text)
        print(f'wrote {a.out} ({len(reg.get("blocks", []))} blocks)', file=sys.stderr)
        return
    sys.stdout.write(text)


if __name__ == '__main__':
    main()
