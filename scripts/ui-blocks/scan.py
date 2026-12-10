#!/usr/bin/env python3
"""Count how far the front end keeps ZONE-2: four numbers, reported, never a gate.

  s2_unregistered  block ids declared with defineBlocks(...) in console/src and bifrost-ui/src that
                   console/ui-blocks.json does not register (target 0)
  s2_ungenerated   entries describing a block in the skills directory whose file carries no generated
                   header (a table row or heading naming a registered block's address value or id)
  s1_direct        lines outside console/src/api/ (and in bifrost-ui/src) that write /api/v1, tests left out
  s1_imports       imports, by files outside console/src/api/, of an api/ client other than engine.ts that
                   requests /api/v1

Two more on the registry itself, from its layers table (each scheme's parent of each layer):
  layer_inverted   blocks whose within names a block showing a lower layer than theirs (a goal drawn inside
                   an item), or a block the registry does not have (target 0)
  layer_unset      blocks of a product that has layers (its own shows) with no shows, or any block whose shows names no
                   layer of the layers table
  layer_order      in a product that shows a layer itself (plan), blocks drawn after a block of a lower
                   layer with the same within, in the product's order (rounds above their goal; target 0)

One on the code reading data instead of being handed it:
  hardcoded_ids    code lines in console/src and bifrost-ui/src (tests left out) whose string literals name a
                   seat of the roster (infra agent-config/charters/seats.yaml, as a whole literal) or a ledger
                   entry (<seat>/<G|S|I|N|D|R><n>); comments do not count (target 0)
  ledger_counts    code lines in console/src (tests left out) of a file handling ledger entries that count a filtered
                   collection of entries or take a share of done over a total: the ledger read is to give those numbers
                   (R6 I41; target 0)
  block_lacks      registered blocks lacking a part: S, a card (summary), an ask, a line (Brief spec 1a, have or
                   lack; target 0)
  block_asks_guessed  blocks with every part whose ask is not the Owner's words (spec 1a, how good; lower is better)
  block_standard   one place per brief block and clause of the widget standard it misses, each named
                   "<line>/<block>: <clause>" so a line reads its own (BRIEF-SPEC 5k): S, card, line, ask (1a),
                   tab (its tab, or its name, 14 characters at most: 5e), own-card (it works its own summary out,
                   not the frame's default S face: 3b), big (a size above S, drawn by its own card: 5d),
                   in-summary is blocks_no_summary's; whether anyone asked is no clause (a block is shown first).
                   of = brief blocks x clauses; target 0

Two on how much of what is drawn the standard reaches at all (spec 1a: have or lack counts every widget drawn, not
only the registered ones):
  widgets_outside  <OpsSection> sections the Console draws in console/src (tests left out), each a widget outside
                   console/ui-blocks.json, less the action areas of console/src/pages/brief/actionAreas.json; the
                   same count as console widgetInventory.test (target 0)
  trade_widgets    <SectionPanel> panels the Trade frontend draws in bifrost-trade-frontend/src (tests left out):
                   the titled panel its pages settled on (components/layout/SectionPanel.tsx); no Trade page
                   reports to a registry yet, so every one is outside it

One on whether what the system serves can be seen (spec 0: the blocks are where an agent sees the whole system):
  routes_no_block  GET routes of config/domain-ownership.json's contracts (request_response) that no registered
                   block's reads names (liveness probes left out); a path parameter matches any value, the query
                   is left out, and a route the registry says needs none (routes_no_block). The ref names the domain,
                   so the reading splits by domain; lower is better

Five more, one per layer of the SDK, each counting what is not wired to the layer above or beside it (spec 5a:
sources, reads, blocks, assembly; an orphan is a thing nothing above reaches):
  events_off_register  event types the Go code declares that rocket.yaml does not list
  events_unseen    event types of api/internal/bus/registry/rocket.yaml whose ref (the route that reads them)
                   no registered block reads, nor the list it looks one up in; less those whose ref the registry says
                   needs none (sources)
  readings_no_block  evaluation reading names of api/internal/evalreadings/evalreadings.go's list that no block's
                   reads names with ?name= (reads; the map's check names, added at run time, are not in it), but for those
                   the registry says need none, with why (readings_no_block)
  routes_no_tool   GET routes of the contracts an agent cannot read: no MCP tool of api/internal/mcp/tools.json
                   calls it, no block with a text face reads it, and the registry does not say it needs none; an
                   agent reaches that number only by building a request (reads, the sideways edge)
  blocks_no_summary  blocks of the brief product that no preset (summary) shows, less those saying why (no_summary)
  code_copied, api_copied  files of console/src and of api/ sharing a run of 50 tokens with another file (code written twice)
  page_logic       entries of console/page-logic.json still worked out on the page, not behind the API
  skills_dangling  b=<id> and preset=<id> in the skills that name no registered block or preset (assembly)

Usage: scan.py [--ui <bifrost-ui checkout>] [--trade <bifrost-trade-frontend checkout>] [--skills <.claude/skills dir>] [--seats <seats.yaml>] [--json]
               [--records <out.json> [--rule N]]
Paths default to the workspace layout: the platform checkout this script sits in, ../bifrost-ui and
../bifrost-trade-frontend, ../bifrost-trade-infra/agent-config/claude/skills and ../bifrost-trade-infra/agent-config/charters/seats.yaml
beside it. A path that is not there is reported as not
measured, not as zero.

--records writes the places as law-scan records (POST /api/v1/readings/law-scan, one per scan and
repository: scans ui_skill_ungenerated, ui_api_direct, ui_api_imports,
ui_layer_inverted, ui_layer_unset, ui_layer_order, ui_hardcoded_ids, ui_block_lacks, ui_block_asks_guessed, ui_block_standard,
ui_widgets_outside, ui_trade_widgets, ui_routes_no_block, ui_events_unseen, ui_events_off_register, ui_readings_no_block,
ui_routes_no_tool, ui_blocks_no_summary, ui_skills_dangling, ui_code_copied, ui_api_copied, ui_page_logic), each at
its repository's HEAD; a repository that was not measured gets no record, so its reading stays unmeasured.
s2_unregistered is printed here and sent as no record: the map reconciles class ui-block with the declarations
(status.checks), so it is not a reading.
"""

import argparse
import collections
import datetime
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PLATFORM = os.path.dirname(os.path.dirname(HERE))
SOURCE = re.compile(r'\.(ts|tsx)$')
# Tests and the test helpers' folder (console/src/test: the engine answers the tests stand in for) are left out.
TEST = re.compile(r'(__tests__|__fixtures__|\.test\.|\.spec\.|^test/)')
DEFINE = re.compile(r'defineBlocks\(([^)]*)\)')
LITERAL = re.compile(r"['\"]([^'\"]+)['\"]")
GENERATED = '<!-- generated:'
IMPORT = re.compile(r"^\s*(?:import|export)\b[^'\"]*?from\s+['\"]([^'\"]+)['\"]", re.M)
# The scan's own definition version, sent as the law-scan record's rule. 2 (12-08): the code rules count the files
# that break them, of the files they read, so every reading is a part of a whole (each place still a line).
RULE = '2'
MAX_RECORDS = 2000


def sources(root):
    for d, _, files in os.walk(root):
        if 'node_modules' in d:
            continue
        for f in sorted(files):
            if SOURCE.search(f):
                yield os.path.join(d, f)


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def line_of(text, pos):
    return text.count('\n', 0, pos) + 1


def declared(root):
    """(path, line, id) of every literal id given to defineBlocks, tests left out."""
    out = []
    for p in sources(root):
        if TEST.search(p):
            continue
        text = read(p)
        for m in DEFINE.finditer(text):
            out += [(p, line_of(text, m.start()), i) for i in LITERAL.findall(m.group(1))]
    return out


def address_value(block):
    q = block['url'].split('?', 1)[1] if '?' in block['url'] else ''
    params = dict(kv.split('=', 1) for kv in q.split('&') if '=' in kv)
    return params.get('part') or params.get('b') or block['id']


def direct_lines(root, skip_api):
    """(path, line) of every code line writing /api/v1 outside api/ (when skip_api), tests and comments left out
    (12-08 baseline: 128 of 447 were comments and 120 the tests' helper, words about a route, not a read of it)."""
    out = []
    for p in sources(root):
        rel = os.path.relpath(p, root)
        if TEST.search(rel) or (skip_api and rel.startswith('api' + os.sep)):
            continue
        in_block = False
        for n, line in enumerate(read(p).splitlines(), 1):
            code, in_block = code_of(line, in_block)
            if '/api/v1' in code:
                out.append((p, n))
    return out


def client_imports(src):
    """(path, line, spec) of every import of an api/ client other than engine.ts that requests /api/v1."""
    api = os.path.join(src, 'api')
    clients = set()
    for p in sources(api):
        rel = os.path.relpath(p, api)
        if TEST.search(rel) or os.path.basename(p).startswith('engine.'):
            continue
        if '/api/v1' in read(p):
            clients.add(os.path.splitext(p)[0])
    out = []
    for p in sources(src):
        rel = os.path.relpath(p, src)
        if TEST.search(rel) or rel.startswith('api' + os.sep):
            continue
        text = read(p)
        for m in IMPORT.finditer(text):
            spec = m.group(1)
            if spec.startswith('@/'):
                target = os.path.join(src, spec[2:])
            elif spec.startswith('.'):
                target = os.path.normpath(os.path.join(os.path.dirname(p), spec))
            else:
                continue
            if os.path.splitext(target)[0] in clients or target in clients:
                out.append((p, line_of(text, m.start()), spec))
    return out


SEAT_ROW = re.compile(r'^\s*-\s*\{\s*id:\s*([A-Za-z0-9][A-Za-z0-9-]*)')
LITERAL_ANY = re.compile(r"'(?:[^'\\\n]|\\.)*'|\"(?:[^\"\\\n]|\\.)*\"|`(?:[^`\\]|\\.)*`")


def seat_ids(path):
    """The ids of the roster's seats (the seats list of seats.yaml, temporary visits left out)."""
    out, inside = set(), False
    for line in read(path).splitlines():
        if re.match(r'^\w', line):
            inside = line.startswith('seats:')
            continue
        m = SEAT_ROW.match(line) if inside else None
        if m:
            out.add(m.group(1))
    return out


def code_of(line, in_block):
    """The line with its comments blanked (// to the end, /* ... */), and whether a block comment is still open.
    Strings are kept as they are; a // or /* inside one is not a comment."""
    out, i, q = [], 0, None
    while i < len(line):
        c = line[i]
        if in_block:
            if line.startswith('*/', i):
                in_block, i = False, i + 2
            else:
                i += 1
            continue
        if q:
            out.append(c)
            if c == '\\' and i + 1 < len(line):
                out.append(line[i + 1])
                i += 2
                continue
            if c == q:
                q = None
            i += 1
            continue
        if line.startswith('//', i):
            break
        if line.startswith('/*', i):
            in_block, i = True, i + 2
            continue
        if c in '\'"`':
            q = c
        out.append(c)
        i += 1
    return ''.join(out), in_block


def hardcoded_ids(roots, seats):
    """(path, line, ref) of every code line, tests left out, with a string literal that is a roster seat id or
    holds a ledger entry id of one."""
    if not seats:
        return []
    alt = '|'.join(re.escape(x) for x in sorted(seats, key=len, reverse=True))
    entry = re.compile(r'(?<![A-Za-z0-9-])(' + alt + r')/[GSINDR][0-9]+\b')
    out = []
    for root in roots:
        for p in sources(root):
            if TEST.search(os.path.relpath(p, root)):
                continue
            in_block = False
            for n, line in enumerate(read(p).splitlines(), 1):
                code, in_block = code_of(line, in_block)
                refs = []
                for m in LITERAL_ANY.finditer(code):
                    body = m.group(0)[1:-1]
                    if body in seats:
                        refs.append(body)
                    refs += [e.group(0) for e in entry.finditer(body)]
                if refs:
                    out.append((p, n, ', '.join(refs)))
    return out


# What marks a file as handling ledger entries: it names the ledger's read or a type the console gives its entries.
LEDGER_READ = re.compile(r'\bLedger(?:Entry|Line|Item)\b|\bledgerLines?\b|ledger-lines?\b'
                         r'|\b(?:PlanItem|PlanGoal|LinePlanView|PlanStages|RoundDelivery|Rollup)\b')
# The names the console gives a collection of ledger entries.
LEDGER_SETS = r'(?:entries|items|allItems|members|goals|rounds|rel|cs|tasks)'
# A count of such a collection (filtered or whole) or a share of a total.
# Checking a collection is empty, or capping rows, is not counting: only a filtered count is.
LEDGER_COUNT = re.compile(r'\b' + LEDGER_SETS + r'\b[\w.?]*\.filter\([^;]*\)\.length\b')
SHARE = re.compile(r'\b(?:done|delivered|closed|verified)\w*\s*(?:\*\s*100\s*)?/\s*\w*(?:total|all|cs|items)\w*(?:\.length)?\b')


def ledger_counts(src):
    """(path, line, what) of every code line in console/src, tests left out, of a file that handles ledger entries
    (LEDGER_READ), that counts a collection of ledger entries (.length of it,
    filtered or whole) or takes a share of a total (* 100, / total). The ledger read is to give such numbers itself."""
    out = []
    for p in sources(src):
        if TEST.search(os.path.relpath(p, src)):
            continue
        text = read(p)
        if not LEDGER_READ.search(text):
            continue
        in_block = False
        for n, line in enumerate(text.splitlines(), 1):
            code, in_block = code_of(line, in_block)
            bare = LITERAL_ANY.sub('""', code)
            what = 'count' if LEDGER_COUNT.search(bare) else 'share' if SHARE.search(bare) else ''
            if what:
                out.append((p, n, what))
    return out


def ungenerated(skills, registry, ids):
    """(path, line, name) of every skill line describing a registered block in a file with no generated header."""
    names = {address_value(b) for b in registry['blocks']} | ids
    row = re.compile(r'^\s*(?:\|\s*`|#+\s*)(' + '|'.join(re.escape(x) for x in sorted(names, key=len, reverse=True)) + r')\b')
    out = []
    for d, _, files in os.walk(skills):
        for f in sorted(files):
            if not f.endswith('.md'):
                continue
            p = os.path.join(d, f)
            text = read(p)
            if text.lstrip().startswith(GENERATED):
                continue
            for n, line in enumerate(text.splitlines(), 1):
                m = row.match(line)
                if m:
                    out.append((p, n, m.group(1)))
    return out


def depth(layers, shows):
    """How many parents a layer has in its scheme (line 0, goal 1 ...); None when shows names no layer."""
    scheme, _, layer = (shows or '').partition('.')
    parents = layers.get(scheme, {}).get('parents', {})
    if layer not in parents:
        return None
    n, seen = 0, set()
    while parents.get(layer) and layer not in seen:
        seen.add(layer)
        layer, n = parents[layer], n + 1
    return n


def layered_blocks(registry):
    """The blocks that owe a data layer: those of a product that says its own (shows), and any that names one. A
    product of separate answers (brief, ci, scene) has no layers, so its blocks owe none."""
    layered = {p['id'] for p in registry.get('products', []) if p.get('shows')}
    return {b['id'] for b in registry['blocks'] if b.get('shows') or b.get('product') in layered}


def layer_faults(registry, path):
    """(path, line, id) of the blocks drawn inside a lower layer, of the blocks with no known layer, and of
    the blocks drawn after a lower layer in a product's order."""
    text = read(path)
    layers = registry.get('layers', {})
    blocks = {b['id']: b for b in registry['blocks']}

    def where(i):
        m = re.search(r'"id":\s*"' + re.escape(i) + '"', text)
        return line_of(text, m.start()) if m else 1

    inverted, unset = [], []
    owed = layered_blocks(registry)
    for b in registry['blocks']:
        d = depth(layers, b.get('shows'))
        if d is None and b['id'] in owed:
            unset.append((path, where(b['id']), b['id']))
        w = b.get('within')
        if not w:
            continue
        c = blocks.get(w)
        cd = depth(layers, c.get('shows')) if c else None
        if c is None:
            inverted.append((path, where(b['id']), f"{b['id']} within unknown {w}"))
        elif d is not None and cd is not None and b['shows'].split('.')[0] == c['shows'].split('.')[0] and d < cd:
            inverted.append((path, where(b['id']), f"{b['id']} ({b['shows']}) within {w} ({c['shows']})"))
    order = []
    for p in registry.get('products', []):
        if depth(layers, p.get('shows')) is None:  # a product of separate answers (brief) has no order
            continue
        groups = {}
        for i in p['blocks']:
            b = blocks.get(i)
            if b is not None:
                groups.setdefault(b.get('within'), []).append(b)
        for group in groups.values():
            for k, b in enumerate(group):
                d = depth(layers, b.get('shows'))
                if d is None:
                    continue
                scheme = b['shows'].split('.')[0]
                lower = [a for a in group[:k] if a.get('shows', '').split('.')[0] == scheme
                         and (depth(layers, a.get('shows')) or -1) > d]
                if lower:
                    a = lower[0]
                    order.append((path, where(b['id']), f"{b['id']} ({b['shows']}) after {a['id']} ({a['shows']}) in {p['id']}"))
    return inverted, unset, order


def block_parts(registry, path):
    """(path, line, ref) of the blocks lacking a part, and of the blocks with every part whose ask is guessed
    (Brief spec 1a: have or lack first, how good apart; the same rule as console widgetBlocks.ts lacks, weak)."""
    text = read(path)

    def where(i):
        m = re.search(r'"id":\s*"' + re.escape(i) + '"', text)
        return line_of(text, m.start()) if m else 1

    lacks, guessed = [], []
    for b in registry['blocks']:
        miss = [w for w, ok in (('no S', 'S' in (b.get('families') or [])), ('no card', bool(b.get('summary'))),
                                ('no ask', bool(b.get('ask'))), ('no line', bool(b.get('line')))) if not ok
                and not (w == 'no card' and b.get('kind') == 'scene')]
        if miss:
            lacks.append((path, where(b['id']), f"{b['id']}: {', '.join(miss)}"))
        elif b.get('ask_source') != 'said':
            guessed.append((path, where(b['id']), f"{b['id']}: asks guessed"))
    return lacks, guessed


# The widget standard's clauses one block is checked against (BRIEF-SPEC 5k), in the order the alignment block lists
# them. A clause added to the standard is added here in the same commit, so no rule goes unmeasured.
# The widget standard's clauses this scan counts. in-summary (a preset shows the block, spec 5a) is the SDK book's
# check law_scan_ui_blocks_no_summary (Assembly, Connected): one defect is counted by one check (console/sdk-checks.json).
STANDARD = ('S', 'card', 'line', 'ask', 'tab', 'own-card', 'big')
TAB_MAX = 14


def equal_keys(path):
    """The keys a JSON object of the file writes twice: JSON keeps the last and drops the others without a word, and two
    branches adding the same list merge without a conflict (12-10, readings_no_block)."""
    twice = []

    def pairs(ps):
        keys = [k for k, _ in ps]
        twice.extend(sorted({k for k in keys if keys.count(k) > 1}))
        return dict(ps)

    json.loads(read(path), object_pairs_hook=pairs)
    return twice


def block_standard(registry, path):
    """(path, line, "<line>/<block>: <clause>") per brief block and clause it misses, and the number checked."""
    text = read(path)

    def where(i):
        m = re.search(r'"id":\s*"' + re.escape(i) + '"', text)
        return line_of(text, m.start()) if m else 1

    blocks = [b for b in registry['blocks'] if b.get('product') == 'brief']
    out = []
    for b in blocks:
        fam = b.get('families') or []
        own = b.get('own_card') is True
        ok = {
            'S': 'S' in fam,
            'card': bool(b.get('summary')),
            'line': bool(b.get('line')),
            'ask': bool(b.get('ask')),
            'tab': len(b.get('tab') or b.get('name') or '') <= TAB_MAX,
            'own-card': own,
            'big': own and any(f in fam for f in ('M', 'L', 'XL')),
        }
        for c in STANDARD:
            if not ok[c]:
                out.append((path, where(b['id']), f"{b.get('line') or '-'}/{b['id']}: {c}"))
    return out, len(blocks) * len(STANDARD)


def drawn(root, tag, actions=None):
    """(path, line, ref) of every <tag ...> a source file under root draws, tests left out; a file of actions
    (console actionAreas.json: where the Owner approves or answers, not a widget) leaves its first that many out."""
    pattern = re.compile(r'<' + tag + r'\b')
    out = []
    for p in sources(root):
        if TEST.search(p):
            continue
        text = read(p)
        skip = ((actions or {}).get(os.path.relpath(p, root)) or {}).get('sections', 0)
        for m in list(pattern.finditer(text))[skip:]:
            out.append((p, line_of(text, m.start()), f'<{tag}> outside the block registry'))
    return out


PARAM = re.compile(r'<[^>]+>|\{[^}]+\}')
# Liveness probes answer the cluster, not a reader: no block is owed for them.
PROBE_ROUTE = re.compile(r'/(health|healthz|readyz|livez)$')


def route_key(path):
    return PARAM.sub('*', path.split('?', 1)[0].rstrip('/'))


def contract_gets(ownership_path):
    """The number of GET routes in the domains' contracts, liveness probes left out: what routes_no_block and
    routes_no_tool count against."""
    return sum(1 for d in json.loads(read(ownership_path)).get('domains', [])
               for r in (d.get('contracts') or {}).get('request_response') or []
               if r.get('method') == 'GET' and not PROBE_ROUTE.search(route_key(r['path'])))


def routes_no_block(ownership_path, registry):
    """(path, line, ref) of every GET route in the domains' contracts that no registered block reads, but the ones
    the registry says need none, with why (routes_no_block)."""
    text = read(ownership_path)
    owned = json.loads(text)
    read_by_blocks = {route_key(r) for b in registry['blocks'] for r in (b.get('reads') or [])}
    read_by_blocks |= exempt_routes(registry)
    out = []
    for d in owned.get('domains', []):
        for r in (d.get('contracts') or {}).get('request_response') or []:
            if r.get('method') != 'GET' or PROBE_ROUTE.search(route_key(r['path'])) or route_key(r['path']) in read_by_blocks:
                continue
            m = re.search(r'"path":\s*"' + re.escape(r['path']) + '"', text)
            out.append((ownership_path, line_of(text, m.start()) if m else 1, f"{d['id']}: GET {r['path']}"))
    return out


def block_route_keys(registry):
    return {route_key(r) for b in registry['blocks'] for r in (b.get('reads') or [])}


def exempt_routes(registry):
    """The routes the registry says need no block, with why."""
    return {route_key(r['route']) for r in registry.get('routes_no_block') or [] if r.get('why')}


def events_unseen(rocket_path, registry):
    """(path, line, ref) of every event type no registered block shows: none reads its ref, nor the list its ref
    looks one up in (/approvals for /approvals/{id}). One whose ref the registry says needs no block is left out."""
    seen = block_route_keys(registry) | exempt_routes(registry)
    return [(rocket_path, at, f'{domain}: {name}') for name, at, ref, domain in event_refs(rocket_path)
            if not (ref and {route_key(ref), re.sub(r'/\*$', '', route_key(ref))} & seen)]


def events_to_see(rocket_path, registry):
    """The number of event types a block is to show: what events_unseen counts against."""
    none = exempt_routes(registry)
    return sum(1 for _, _, ref, _ in event_refs(rocket_path) if not (ref and route_key(ref) in none))


def event_refs(rocket_path):
    """(name, line, ref, domain) of every event type under rocket.yaml's channels. Read by indentation, not by a
    YAML library: the CI step and the daily job run a bare python image (channels at two spaces, fields below)."""
    text = read(rocket_path)
    head = re.search(r'^channels:\s*$', text, re.M)
    if not head:
        return []
    body = text[head.end() + 1:]
    start = line_of(text, head.end() + 1)
    out, name, at, ref, domain = [], None, 0, None, 'unknown'

    def close():
        if name:
            out.append((name, at, ref, domain))

    for n, line in enumerate(body.splitlines(), start):
        m = re.match(r'^  ([A-Za-z0-9_.-]+):\s*$', line)
        if m:
            close()
            name, at, ref, domain = m.group(1), n, None, 'unknown'
        elif re.match(r'^\S', line):
            close()
            name = None
            break
        else:
            f = re.match(r'^\s+(ref|domain):\s*"?([^"#]*?)"?\s*(?:#.*)?$', line)
            if f and name:
                if f.group(1) == 'ref':
                    ref = f.group(2)
                else:
                    domain = f.group(2)
    close()
    return out


def rocket_types(rocket_path):
    """The names of the event types under rocket.yaml's channels."""
    text = read(rocket_path)
    head = re.search(r'^channels:\s*$', text, re.M)
    if not head:
        return set()
    out = set()
    for line in text[head.end() + 1:].splitlines():
        m = re.match(r'^  ([A-Za-z0-9_.-]+):\s*$', line)
        if m:
            out.add(m.group(1))
        elif re.match(r'^\S', line):
            break
    return out


TYPE_CONST = re.compile(r'^\s*(?:const\s+)?(\w*[Tt]ype\w*)\s*=\s*"([a-z0-9]+\.[a-z0-9]+\.[a-z0-9]+)"', re.M)


def declared_events(api_dir):
    """(path, line, type) of every bus event type the Go code declares, each type once, where it is first. A declared
    type is a non-test constant whose name has Type in it and whose value has the bus's three-part shape (the shape
    the event table lets in beside its closed list). Blind to a type built at run time or held in a constant named
    otherwise."""
    out, seen = [], set()
    for root, dirs, files in os.walk(api_dir):
        dirs[:] = sorted(d for d in dirs if d not in ('vendor', 'testdata', 'node_modules'))
        for f in sorted(files):
            if not f.endswith('.go') or f.endswith('_test.go'):
                continue
            p = os.path.join(root, f)
            text = read(p)
            for m in TYPE_CONST.finditer(text):
                if m.group(2) not in seen:
                    seen.add(m.group(2))
                    out.append((p, line_of(text, m.start()), m.group(2)))
    return out


def events_off_register(api_dir, rocket_path):
    """The declared event types rocket.yaml does not list: the events events_unseen cannot see, since it counts the
    register."""
    known = rocket_types(rocket_path)
    return [e for e in declared_events(api_dir) if e[2] not in known]


def reading_names(evalreadings_path, registry):
    """The evaluation reading names of the readout's list, those that need no block left out: what readings_no_block
    counts against."""
    m = re.search(r'for _, name := range append\(\[\]string\{(.*?)\}', read(evalreadings_path), re.S)
    return len(set(re.findall(r'"([a-z0-9_]+)"', m.group(1))) - readings_for_programs(registry)) if m else 0


def readings_for_programs(registry):
    """The registered readings no person asks for (readings_no_block, with why)."""
    return {r['name'] for r in registry.get('readings_no_block') or [] if r.get('why')}


def readings_no_block(evalreadings_path, registry):
    """(path, line, ref) of every evaluation reading name of the readout's list that no block's reads names, but for those the
    registry says need none, with why (readings_no_block)."""
    text = read(evalreadings_path)
    m = re.search(r'for _, name := range append\(\[\]string\{(.*?)\}', text, re.S)
    if not m:
        return []
    named = {n for b in registry['blocks'] for r in (b.get('reads') or []) for n in re.findall(r'[?&]name=([a-z0-9_]+)', r)}
    named |= readings_for_programs(registry)
    at = line_of(text, m.start())
    return [(evalreadings_path, at, n) for n in re.findall(r'"([a-z0-9_]+)"', m.group(1)) if n not in named]


def needs_no_reader(registry):
    """The registered routes neither a block nor an agent has to read (routes_no_block, with why). A route a Console
    page draws whole (page_only) is not one for an agent: a person sees it and an agent does not."""
    return {route_key(r['route']) for r in registry.get('routes_no_block') or [] if r.get('why') and not r.get('page_only')}


def routes_no_tool(ownership_path, tools_path, registry):
    """(path, line, ref) of every GET route of the contracts an agent cannot read: no MCP tool calls it, no block with
    a text face reads it (get_brief b=<block> gives that), and the registry does not say nobody asks it."""
    text = read(ownership_path)
    reached = {route_key(t.get('route') or '') for t in json.loads(read(tools_path)).get('tools', [])}
    reached |= {route_key(r) for b in registry['blocks'] if b.get('product') != 'scene' for r in b.get('reads') or []}
    reached |= needs_no_reader(registry)
    out = []
    for d in json.loads(text).get('domains', []):
        for r in (d.get('contracts') or {}).get('request_response') or []:
            k = route_key(r['path'])
            if r.get('method') != 'GET' or PROBE_ROUTE.search(k) or k in reached:
                continue
            m = re.search(r'"path":\s*"' + re.escape(r['path']) + '"', text)
            out.append((ownership_path, line_of(text, m.start()) if m else 1, f"{d['id']}: GET {r['path']}"))
    return out


def blocks_no_summary(registry, path):
    """(path, line, ref) of every block of the brief product that no preset shows and that does not say why (no_summary)."""
    text = read(path)
    shown = {b for p in registry.get('presets', []) for b in p.get('blocks', [])}
    out = []
    for b in registry['blocks']:
        if b.get('product') == 'brief' and b['id'] not in shown and not b.get('no_summary'):
            m = re.search(r'"id":\s*"' + re.escape(b['id']) + '"', text)
            out.append((path, line_of(text, m.start()) if m else 1, f"{b.get('line') or 'no line'}: {b['id']}"))
    return out


# Code written twice (sdk-widget-shell/I43): a run of COPY_RUN tokens that stands in two files. 50 tokens is six or so
# lines: under it are imports and short calls anyone would write the same.
COPY_RUN = 50
COPY_SKIP = re.compile(r'(__tests__|__fixtures__|/test/|/testdata/|_test\.go$|\.test\.|\.spec\.|generated|\.d\.ts$|\.pb\.go$)')
TOKEN = re.compile(r'''"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|[A-Za-z_$][\w$]*|\d[\w.]*|\S''')
NOT_CODE = re.compile(r'/\*.*?\*/|(?<![:"\'`])//[^\n]*|^import \(.*?^\)|^import [^\n]*', re.M | re.S)


def tokens(path):
    """(token, line) of a file's code: comments and imports left out."""
    text = NOT_CODE.sub(lambda m: re.sub(r'[^\n]', ' ', m.group()), read(path))
    out, line, pos = [], 1, 0
    for m in TOKEN.finditer(text):
        line += text.count('\n', pos, m.start())
        pos = m.start()
        out.append((m.group(), line))
    return out


def code_files(root, exts):
    return [os.path.join(d, f) for d, _, files in os.walk(root) if 'node_modules' not in d for f in sorted(files)
            if f.endswith(exts) and not COPY_SKIP.search(os.path.join(d, f).replace(os.sep, '/'))]


def copied(root, exts):
    """(path, line, ref) of the first run of COPY_RUN tokens each file shares with another file, the ref naming that
    other file and how much of this one is copied; and how many files were read."""
    files = code_files(root, exts)
    toks = {p: tokens(p) for p in files}
    at = collections.defaultdict(list)
    for p in files:
        words = [w for w, _ in toks[p]]
        for i in range(len(words) - COPY_RUN + 1):
            at[hash(tuple(words[i:i + COPY_RUN]))].append((p, i))
    dup, other = {}, {}
    for found in at.values():
        if len(found) < 2 or len({p for p, _ in found}) < 2:
            continue
        for p, i in found:
            dup.setdefault(p, set()).update(range(i, i + COPY_RUN))
            if p not in other or i < other[p][0]:
                other[p] = (i, next(q for q, _ in found if q != p))
    out = []
    for p in sorted(dup):
        i, q = other[p]
        out.append((p, toks[p][i][1], f'{round(100 * len(dup[p]) / len(toks[p]))}% also in {os.path.relpath(q, root)}'))
    return out, len(files)


def page_logic(list_path):
    """(path, line, ref) of every entry of console/page-logic.json still worked out on the page (its mark stands in its
    file), and how many entries there are."""
    entries = json.loads(read(list_path))['entries']
    top = os.path.dirname(os.path.dirname(list_path))
    out = []
    for e in entries:
        p = os.path.join(top, e['file'])
        text = read(p) if os.path.isfile(p) else ''
        k = text.find(e['mark'])
        if k >= 0:
            out.append((p, line_of(text, k), f"{e['id']}: {e['what']}" + (f" (the platform has it: {e['api']})" if e.get('api') else '')))
    return out, len(entries)


ADDRESS = re.compile(r'\b(b|preset)=([a-z0-9][a-z0-9,-]*)')


def brief_blocks(registry):
    """The number of blocks of the brief product owed a summary: what blocks_no_summary counts against."""
    return sum(1 for b in registry['blocks'] if b.get('product') == 'brief' and not b.get('no_summary'))


def skill_addresses(skills):
    """The number of b=<id> and preset=<id> addresses in the skills (notes left out): what skills_dangling counts
    against."""
    n = 0
    for d, _, files in os.walk(skills):
        for f in files:
            if f.endswith('.md'):
                n += sum(1 for _, ids in ADDRESS.findall(read(os.path.join(d, f))) for i in ids.split(',')
                         if i and not i.startswith('note-'))
    return n


def skills_dangling(skills, registry):
    """(path, line, ref) of every b=<id> or preset=<id> in the skills naming no registered block or preset."""
    blocks = {b['id'] for b in registry['blocks']}
    presets = {p['id'] for p in registry.get('presets', [])}
    out = []
    for d, _, files in os.walk(skills):
        for f in sorted(files):
            if not f.endswith('.md'):
                continue
            p = os.path.join(d, f)
            for n, line in enumerate(read(p).splitlines(), 1):
                for kind, ids in ADDRESS.findall(line):
                    for i in ids.split(','):
                        if i and not i.startswith('note-') and i not in (blocks if kind == 'b' else presets):
                            out.append((p, n, f'{kind}={i}'))
    return out


def git_root(path):
    if os.path.isfile(path):
        path = os.path.dirname(path)
    try:
        return subprocess.check_output(['git', '-C', path, 'rev-parse', '--show-toplevel'], text=True, stderr=subprocess.DEVNULL).strip()
    except (OSError, subprocess.CalledProcessError):
        pass
    # No git here (CI's python:3.11-slim has none) or not a work tree git reads: the nearest directory holding .git.
    d = os.path.abspath(path)
    while True:
        if os.path.exists(os.path.join(d, '.git')):
            return d
        up = os.path.dirname(d)
        if up == d:
            return None
        d = up


def repo_name(top):
    """The repository's name: its origin's last path part, else the checkout's directory name."""
    try:
        url = subprocess.check_output(['git', '-C', top, 'remote', 'get-url', 'origin'], text=True, stderr=subprocess.DEVNULL).strip()
        name = re.sub(r'\.git$', '', url.rstrip('/').rsplit('/', 1)[-1])
        if name:
            return name
    except (OSError, subprocess.CalledProcessError):
        pass
    return os.path.basename(top)


def git_head(root):
    return subprocess.check_output(['git', '-C', root, 'rev-parse', 'HEAD'], text=True).strip()


def view_files(root, skip_api):
    """How many code files a code rule reads in root: tests left out, and api/ when skip_api (the files direct_lines,
    client_imports and hardcoded_ids read)."""
    n = 0
    for p in sources(root):
        rel = os.path.relpath(p, root)
        if not (TEST.search(rel) or (skip_api and rel.startswith('api' + os.sep))):
            n += 1
    return n


def skill_files(skills):
    return sum(1 for _, _, files in os.walk(skills) for f in files if f.endswith('.md'))


MAX_REF = 120


def cut(ref):
    """A ref as long as the platform takes one (checkup maxScanRef, bytes): a longer one had its whole scan refused, 400
    (12-10 laws-checkup, ui_page_logic)."""
    raw = ref.encode()
    return ref if len(raw) <= MAX_REF else raw[:MAX_REF - 3].decode(errors='ignore') + '…'


def records(places_by_scan, now):
    """Law-scan records, one per (scan, repository) whose root is a git checkout. A scan given a fourth part, the
    number of things it looked at, sends it as of (Brief spec 5a: a layer reads wired of all): a number, or a function
    of the root when each repository looks at its own (the platform sums of over repositories). A fifth part 'file'
    counts the files with a place, not the places: a code rule is kept or broken by a file, of the files it read."""
    out = []
    for scan, (kind, places, roots, *rest) in places_by_scan.items():
        of = rest[:1]
        by_file = rest[1:2] == ['file']
        for root in roots:
            top = git_root(root)
            if top is None:
                continue
            repo = repo_name(top)
            items = [{'file': os.path.relpath(os.path.realpath(p), os.path.realpath(top)), 'line': n, 'clause': 'ZONE-2', 'kind': kind, 'ref': cut(ref)}
                     for p, n, ref in places if os.path.realpath(p).startswith(os.path.realpath(top) + os.sep)]
            if by_file:
                # One record per file, its first place: the platform takes exactly count records (or the first
                # MAX_RECORDS), so a count of files sent with every place was refused, 400 (12-09 laws-checkup).
                firsts: dict[str, dict] = {}
                for i in items:
                    firsts.setdefault(i['file'], i)
                items = list(firsts.values())
            rec = {'scan': scan, 'rule': RULE, 'repo': repo, 'commit': git_head(top), 'checked_at': now,
                   'count': len(items),
                   'records': items[:MAX_RECORDS], 'truncated': len(items) > MAX_RECORDS}
            if of:
                rec['of'] = of[0](root) if callable(of[0]) else of[0]
            out.append(rec)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ui', default=os.path.join(os.path.dirname(PLATFORM), 'bifrost-ui'))
    ap.add_argument('--trade', default=os.path.join(os.path.dirname(PLATFORM), 'bifrost-trade-frontend'))
    ap.add_argument('--skills', default=os.path.join(os.path.dirname(PLATFORM), 'bifrost-trade-infra', 'agent-config', 'claude', 'skills'))
    ap.add_argument('--seats', default=os.path.join(os.path.dirname(PLATFORM), 'bifrost-trade-infra', 'agent-config', 'charters', 'seats.yaml'))
    ap.add_argument('--json', action='store_true')
    ap.add_argument('--records')
    a = ap.parse_args()

    registry_path = os.path.join(PLATFORM, 'console', 'ui-blocks.json')
    registry = json.loads(read(registry_path))
    ids = {b['id'] for b in registry['blocks']}
    console_src = os.path.join(PLATFORM, 'console', 'src')
    ui_src = os.path.join(a.ui, 'src')
    has_ui = os.path.isdir(ui_src)
    trade_src = os.path.join(a.trade, 'src')
    has_trade = os.path.isdir(trade_src)
    has_skills = os.path.isdir(a.skills)

    decl = declared(console_src) + (declared(ui_src) if has_ui else [])
    unregistered = [(p, n, i) for p, n, i in decl if i not in ids]
    skill_rows = ungenerated(a.skills, registry, ids) if has_skills else []
    direct_console = direct_lines(console_src, True)
    direct_ui = direct_lines(ui_src, False) if has_ui else []
    imports = client_imports(console_src)
    inverted, unset, order = layer_faults(registry, registry_path)
    lacking, guessed = block_parts(registry, registry_path)
    standard, standard_of = block_standard(registry, registry_path)
    actions_path = os.path.join(console_src, 'pages', 'brief', 'actionAreas.json')
    outside = drawn(console_src, 'OpsSection', json.loads(read(actions_path)) if os.path.isfile(actions_path) else {})
    trade = drawn(trade_src, 'SectionPanel') if has_trade else []
    ownership_path = os.path.join(PLATFORM, 'config', 'domain-ownership.json')
    unseen = routes_no_block(ownership_path, registry)
    gets = contract_gets(ownership_path)
    none_needed = len([r for r in registry.get('routes_no_block') or [] if r.get('why')])
    rocket_path = os.path.join(PLATFORM, 'api', 'internal', 'bus', 'registry', 'rocket.yaml')
    evalreadings_path = os.path.join(PLATFORM, 'api', 'internal', 'evalreadings', 'evalreadings.go')
    tools_path = os.path.join(PLATFORM, 'api', 'internal', 'mcp', 'tools.json')
    events = events_unseen(rocket_path, registry)
    api_dir = os.path.join(PLATFORM, 'api')
    off_register = events_off_register(api_dir, rocket_path)
    readings = readings_no_block(evalreadings_path, registry)
    no_tool = routes_no_tool(ownership_path, tools_path, registry)
    no_summary = blocks_no_summary(registry, registry_path)
    has_skills_dir = os.path.isdir(a.skills)
    dangling = skills_dangling(a.skills, registry) if has_skills_dir else []
    has_seats = os.path.isfile(a.seats)
    seats = seat_ids(a.seats) if has_seats else set()
    hard_console = hardcoded_ids([console_src], seats)
    hard_ui = hardcoded_ids([ui_src], seats) if has_ui else []
    counted = ledger_counts(console_src)
    copied_console, console_files = copied(console_src, ('.ts', '.tsx'))
    copied_api, api_files = copied(api_dir, ('.go',))
    logic_path = os.path.join(PLATFORM, 'console', 'page-logic.json')
    logic, logic_of = page_logic(logic_path)

    out = {
        'registered': len(ids),
        'declared': len({i for _, _, i in decl}),
        's2_unregistered': len({i for _, _, i in unregistered}),
        'unregistered_ids': sorted({i for _, _, i in unregistered}),
        'not_declared': sorted(ids - {i for _, _, i in decl}),
        's2_ungenerated': len(skill_rows) if has_skills else None,
        's1_direct': {'console': len(direct_console), 'bifrost-ui': len(direct_ui) if has_ui else None},
        's1_imports': len(imports),
        'layer_inverted': len(inverted),
        'inverted': [r for _, _, r in inverted],
        'layer_unset': len(unset),
        'layer_order': len(order),
        'equal_keys': equal_keys(registry_path),
        'block_lacks': len(lacking),
        'block_asks_guessed': len(guessed),
        'block_standard': len(standard),
        'block_standard_of': standard_of,
        'block_standard_places': [r for _, _, r in standard],
        'widgets_outside': len(outside),
        'trade_widgets': len(trade) if has_trade else None,
        'routes_no_block': len(unseen),
        'contract_gets': gets,
        'layer_of': {'events': events_to_see(rocket_path, registry), 'readings': reading_names(evalreadings_path, registry), 'routes': gets,
                     'brief_blocks': brief_blocks(registry), 'skill_addresses': skill_addresses(a.skills) if has_skills_dir else None},
        'events_unseen': len(events),
        'events_off_register': len(off_register),
        'readings_no_block': len(readings),
        'routes_no_tool': len(no_tool),
        'blocks_no_summary': len(no_summary),
        'blocks_no_summary_ids': [r for _, _, r in no_summary],
        'skills_dangling': len(dangling) if has_skills_dir else None,
        'skills_dangling_refs': sorted({f'{os.path.basename(os.path.dirname(p))}: {r}' for p, _, r in dangling}),
        'routes_no_block_by_domain': dict(sorted(collections.Counter(r.split(':')[0] for _, _, r in unseen).items(),
                                                 key=lambda kv: -kv[1])),
        'out_of_order': [r for _, _, r in order],
        'hardcoded_ids': {'console': len(hard_console) if has_seats else None,
                          'bifrost-ui': len(hard_ui) if has_seats and has_ui else None},
        'hardcoded': [f'{os.path.relpath(p, PLATFORM if p.startswith(PLATFORM) else os.path.dirname(a.ui))}:{n} {r}'
                      for p, n, r in hard_console + hard_ui],
        'code_copied': [len(copied_console), console_files],
        'api_copied': [len(copied_api), api_files],
        'page_logic': [len(logic), logic_of],
        'copied': [f'{os.path.relpath(p, PLATFORM)}:{n} {r}' for p, n, r in copied_console + copied_api],
        'ledger_counts': len(counted),
        'ledger_counted': [f'{os.path.relpath(p, PLATFORM)}:{n} {r}' for p, n, r in counted],
    }
    if not has_seats:
        out['seats_note'] = f'hardcoded_ids not measured: no roster at {a.seats}'
    if not has_skills:
        out['s2_ungenerated_note'] = f'not measured: no skills directory at {a.skills}'
    if not has_trade:
        out['trade_note'] = f'trade_widgets not measured: no checkout at {a.trade}'
    if not has_ui:
        out['ui_note'] = f'bifrost-ui not measured: no checkout at {a.ui}'

    if a.records:
        now = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        ui_roots = [ui_src] if has_ui else []
        recs = records({
            # Every rule a part of a whole (RULE 2): the code rules by file of the files read, the registry's by block.
            'ui_skill_ungenerated': ('hand-written-block-entry', skill_rows, [a.skills] if has_skills else [], skill_files, 'file'),
            'ui_api_direct': ('direct-api-v1', [(p, n, '/api/v1') for p, n in direct_console + direct_ui], [console_src] + ui_roots,
                              lambda r: view_files(r, r == console_src), 'file'),
            'ui_api_imports': ('api-client-import', imports, [console_src], lambda r: view_files(r, True), 'file'),
            'ui_layer_inverted': ('layer-inverted', inverted, [registry_path], len(registry['blocks'])),
            'ui_layer_unset': ('layer-unset', unset, [registry_path], len(layered_blocks(registry))),
            'ui_layer_order': ('layer-order', order, [registry_path], len(registry['blocks'])),
            'ui_block_lacks': ('block-lacks', lacking, [registry_path], len(ids)),
            'ui_block_asks_guessed': ('block-asks-guessed', guessed, [registry_path], len(ids)),
            'ui_block_standard': ('block-standard', standard, [registry_path], standard_of),
            # of: the widgets drawn, registered blocks and sections outside; the Trade panels, none registered yet.
            'ui_widgets_outside': ('widget-outside', outside, [console_src], len(ids) + len(outside)),
            'ui_trade_widgets': ('trade-widget-outside', trade, [trade_src] if has_trade else [], len(trade)),
            # of: the routes less the ones the registry says need no block.
            'ui_routes_no_block': ('route-no-block', unseen, [ownership_path], gets - none_needed),
            'ui_events_unseen': ('event-unseen', events, [rocket_path, registry_path], events_to_see(rocket_path, registry)),
            # of: the event types the Go code declares.
            'ui_events_off_register': ('event-off-register', off_register, [rocket_path], len(declared_events(api_dir))),
            'ui_readings_no_block': ('reading-no-block', readings, [evalreadings_path], reading_names(evalreadings_path, registry)),
            'ui_routes_no_tool': ('route-no-tool', no_tool, [ownership_path, registry_path], gets - len(needs_no_reader(registry))),
            'ui_blocks_no_summary': ('block-no-summary', no_summary, [registry_path], brief_blocks(registry)),
            'ui_skills_dangling': ('skill-dangling', dangling, [a.skills] if has_skills_dir else [],
                                   skill_addresses(a.skills) if has_skills_dir else 0),
            'ui_hardcoded_ids': ('hardcoded-id', hard_console + hard_ui, ([console_src] + ui_roots) if has_seats else [],
                                 lambda r: view_files(r, False), 'file'),
            'ui_code_copied': ('code-copied', copied_console, [console_src], console_files),
            'ui_api_copied': ('code-copied', copied_api, [api_dir], api_files),
            'ui_page_logic': ('page-logic', logic, [console_src], logic_of),
            'ui_ledger_counts': ('ledger-count', counted, [console_src]),
        }, now)
        with open(a.records, 'w', encoding='utf-8') as f:
            json.dump(recs, f, ensure_ascii=False)

    if a.json:
        json.dump(out, sys.stdout, ensure_ascii=False, indent=2)
        print()
        return
    print(f"s2 unregistered block ids: {out['s2_unregistered']} (declared {out['declared']}, registered {out['registered']})")
    for i in out['unregistered_ids']:
        print(f'  not in the registry: {i}')
    print(f"keys the registry writes twice: {', '.join(out['equal_keys']) or 'none'}")
    print(f"s2 block entries in skills without a generated header: {out['s2_ungenerated'] if out['s2_ungenerated'] is not None else out['s2_ungenerated_note']}")
    d = out['s1_direct']
    print(f"s1 lines writing /api/v1 outside api/: console {d['console']}, bifrost-ui {d['bifrost-ui'] if d['bifrost-ui'] is not None else 'not measured'}")
    print(f"s1 imports of api/ clients other than engine.ts by views: {out['s1_imports']}")
    print(f"blocks drawn inside a lower layer: {out['layer_inverted']}")
    for r in out['inverted']:
        print(f'  {r}')
    print(f"widgets drawn outside the registry: console {out['widgets_outside']} (registered {out['registered']}), "
          f"trade frontend {out['trade_widgets'] if out['trade_widgets'] is not None else 'not measured'}")
    print(f"GET routes no block reads: {out['routes_no_block']} "
          f"({', '.join(f'{k} {v}' for k, v in out['routes_no_block_by_domain'].items())})")
    print(f"layers: events no block sees {out['events_unseen']}, readings no block names {out['readings_no_block']}, "
          f"GET routes an agent cannot read {out['routes_no_tool']}, brief blocks in no summary {out['blocks_no_summary']}, "
          f"skill addresses naming nothing {out['skills_dangling'] if out['skills_dangling'] is not None else 'not measured'}")
    for r in out['skills_dangling_refs']:
        print(f'  {r}')
    print(f"blocks with no layer (shows): {out['layer_unset']} of {out['registered']}")
    print(f"blocks drawn after a lower layer: {out['layer_order']}")
    for r in out['out_of_order']:
        print(f'  {r}')
    h = out['hardcoded_ids']
    print(f"code lines naming a seat or ledger id: console {h['console'] if h['console'] is not None else 'not measured'}, "
          f"bifrost-ui {h['bifrost-ui'] if h['bifrost-ui'] is not None else 'not measured'}")
    for r in out['hardcoded']:
        print(f'  {r}')
    print(f"code lines counting ledger entries in the browser: console {out['ledger_counts']}")
    for r in out['ledger_counted']:
        print(f'  {r}')


if __name__ == '__main__':
    main()
