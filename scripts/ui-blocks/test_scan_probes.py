"""Origin: 2026-12-08, the Owner on the SDK page: a probe must first be shown to exist and to count the right thing
before any number of it is believed. These hold each scan.py probe that had no test of its own to the rule it says,
each with a positive control (a case it must find, so a probe that finds nothing fails) and a negative one (a case
it must leave out). The SDK page names the test of every probe (console sdkProbes.ts); a console test checks the
names stay true."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scan  # noqa: E402


def write(d, name, text):
    p = os.path.join(d, name)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8') as f:
        f.write(text)
    return p


class Reads(unittest.TestCase):
    def test_routes_no_block_reads(self):
        # Found: a GET no block reads. Left out: one a block reads with another parameter name, a liveness probe, a POST.
        registry = {'blocks': [{'id': 'a', 'reads': ['/api/v1/things/<id>?x=1']}]}
        with tempfile.TemporaryDirectory() as d:
            own = write(d, 'own.json', json.dumps({'domains': [{'id': 'x', 'contracts': {'request_response': [
                {'method': 'GET', 'path': '/api/v1/things/{name}'}, {'method': 'GET', 'path': '/api/v1/lost'},
                {'method': 'GET', 'path': '/healthz'}, {'method': 'POST', 'path': '/api/v1/write'}]}}]}))
            self.assertEqual([r for _, _, r in scan.routes_no_block(own, registry)], ['x: GET /api/v1/lost'])
            # 12-09 (m_01M9DZC1HE): a route a line will not draw was ordered again every round. One the registry says
            # needs none, with why, is left out; one named without a why is still found.
            none = {**registry, 'routes_no_block': [{'route': '/api/v1/lost', 'why': 'fetched by id'}]}
            self.assertEqual(scan.routes_no_block(own, none), [])
            bare = {**registry, 'routes_no_block': [{'route': '/api/v1/lost'}]}
            self.assertEqual(len(scan.routes_no_block(own, bare)), 1)

    def test_routes_said_to_need_no_block_are_routes_of_a_contract(self):
        registry = json.loads(scan.read(os.path.join(scan.PLATFORM, 'console', 'ui-blocks.json')))
        owned = json.loads(scan.read(os.path.join(scan.PLATFORM, 'config', 'domain-ownership.json')))
        gets = {r['path'] for d in owned['domains'] for r in (d.get('contracts') or {}).get('request_response') or [] if r['method'] == 'GET'}
        for r in registry['routes_no_block']:
            self.assertIn(r['route'], gets)
            self.assertTrue(r['why'] and r['line'], r)

    def test_api_imports_of_clients_but_the_engine(self):
        # Found: a view importing an api/ client that requests /api/v1. Left out: the engine client, a client that
        # requests nothing, an import inside api/, a test.
        with tempfile.TemporaryDirectory() as src:
            write(src, 'api/things.ts', "export const get = () => fetch('/api/v1/things')\n")
            write(src, 'api/engine.ts', "export const read = () => fetch('/api/v1/readings')\n")
            write(src, 'api/words.ts', 'export const w = 1\n')
            write(src, 'api/inner.ts', "import { get } from './things'\n")
            write(src, 'pages/a.tsx', "import { get } from '../api/things'\nimport { read } from '../api/engine'\nimport { w } from '@/api/words'\n")
            write(src, 'pages/a.test.tsx', "import { get } from '../api/things'\n")
            self.assertEqual([(os.path.relpath(p, src), n, s) for p, n, s in scan.client_imports(src)], [('pages/a.tsx', 1, '../api/things')])


class Blocks(unittest.TestCase):
    def test_sections_drawn_outside_the_registry(self):
        # Found: an <OpsSection> a page draws. Left out: a test file, a name that only starts the same, and the
        # first sections of a file actionAreas.json lists (where the Owner acts, not a widget).
        with tempfile.TemporaryDirectory() as src:
            write(src, 'pages/a.tsx', '<OpsSection title="x" />\n<OpsSectionHead />\n')
            write(src, 'pages/b.tsx', '<OpsSection />\n<OpsSection />\n')
            write(src, 'pages/a.test.tsx', '<OpsSection />\n')
            found = scan.drawn(src, 'OpsSection', {os.path.join('pages', 'b.tsx'): {'sections': 1}})
            self.assertEqual([(os.path.relpath(p, src), n) for p, n, _ in found], [('pages/a.tsx', 1), ('pages/b.tsx', 2)])

    def test_trade_panels(self):
        with tempfile.TemporaryDirectory() as src:
            write(src, 'features/x/Panel.tsx', 'return <SectionPanel title="x">\n')
            write(src, 'features/x/__tests__/Panel.test.tsx', '<SectionPanel />\n')
            self.assertEqual(len(scan.drawn(src, 'SectionPanel')), 1)

    def test_block_lacks_a_part_and_asks_guessed(self):
        # A block lacking any of four parts is a lack; one with every part whose ask is not the Owner's words is
        # guessed; one with every part and said asks is neither.
        reg = {'blocks': [
            {'id': 'whole', 'families': ['S'], 'summary': {'x': 1}, 'ask': ['q'], 'line': 'l', 'ask_source': 'said'},
            {'id': 'guess', 'families': ['S'], 'summary': {'x': 1}, 'ask': ['q'], 'line': 'l'},
            {'id': 'bare', 'families': ['M'], 'ask': ['q'], 'line': 'l'},
            {'id': 'city', 'kind': 'scene', 'families': ['S'], 'ask': ['q'], 'line': 'l', 'ask_source': 'said'},  # a scene needs no card
        ]}
        with tempfile.TemporaryDirectory() as d:
            p = write(d, 'ui-blocks.json', json.dumps(reg, indent=1))
            lacks, guessed = scan.block_parts(reg, p)
            self.assertEqual([r for _, _, r in lacks], ['bare: no S, no card'])
            self.assertEqual([r for _, _, r in guessed], ['guess: asks guessed'])

    def test_layer_unset_inverted_and_out_of_order(self):
        reg = {'layers': {'ledger': {'parents': {'line': None, 'goal': 'line', 'round': 'goal'}}},
               'blocks': [{'id': 'g', 'shows': 'ledger.goal'}, {'id': 'r', 'shows': 'ledger.round', 'within': 'g'},
                          {'id': 'up', 'shows': 'ledger.line', 'within': 'r'}, {'id': 'none', 'product': 'plan'},
                          # A block of a product of separate answers owes no layer, one that names a wrong one does.
                          {'id': 'free', 'product': 'brief'}, {'id': 'wrong', 'product': 'brief', 'shows': 'ledger.nowhere'}],
               'products': [{'id': 'plan', 'shows': 'ledger.line', 'blocks': ['r', 'g']}, {'id': 'brief', 'blocks': ['free', 'wrong']}]}
        with tempfile.TemporaryDirectory() as d:
            p = write(d, 'ui-blocks.json', json.dumps(reg, indent=1))
            inverted, unset, order = scan.layer_faults(reg, p)
            self.assertEqual([r for _, _, r in unset], ['none', 'wrong'])
            self.assertEqual(scan.layered_blocks(reg), {'g', 'r', 'up', 'none', 'wrong'})
            self.assertEqual([r for _, _, r in inverted], ['up (ledger.line) within r (ledger.round)'])
            self.assertEqual(order, [])  # r sits within g, so the two are not one group
            # A round drawn above its goal in the same group is out of order; the goal first is not.
            reg['blocks'][1].pop('within')
            reg['blocks'][2].pop('within')
            _, _, order = scan.layer_faults(reg, p)
            self.assertEqual([r for _, _, r in order], ['g (ledger.goal) after r (ledger.round) in plan'])
            reg['products'][0]['blocks'] = ['g', 'r']
            _, _, order = scan.layer_faults(reg, p)
            self.assertEqual(order, [])

    def test_hardcoded_seat_and_entry_ids(self):
        # Found: a literal that is a seat id, a literal holding a seat's ledger entry. Left out: a comment, a test,
        # a longer word that only contains a seat id.
        with tempfile.TemporaryDirectory() as src:
            write(src, 'a.ts', "const s = 'ui-console'\nconst e = `see ui-console/I12`\n// 'ui-console'\nconst w = 'ui-console-x'\n")
            write(src, 'a.test.ts', "const s = 'ui-console'\n")
            found = scan.hardcoded_ids([src], {'ui-console'})
            self.assertEqual([(n, r) for _, n, r in found], [(1, 'ui-console'), (2, 'ui-console/I12')])


class Assembly(unittest.TestCase):
    def test_skill_rows_naming_a_block_by_hand(self):
        # Found: a hand-written table row or heading naming a registered block. Left out: the generated catalog,
        # a row naming no block.
        reg = {'blocks': [{'id': 'ci-runs', 'url': '#brief?b=ci-runs'}]}
        with tempfile.TemporaryDirectory() as d:
            write(d, 's/SKILL.md', '| `ci-runs` | x |\n| `other` | y |\n## ci-runs\n')
            write(d, 's/catalog.md', '<!-- generated: gen_catalog.py -->\n| `ci-runs` | x |\n')
            self.assertEqual([(os.path.basename(p), n, r) for p, n, r in scan.ungenerated(d, reg, {'ci-runs'})],
                             [('SKILL.md', 1, 'ci-runs'), ('SKILL.md', 3, 'ci-runs')])


class Sources(unittest.TestCase):
    """events_unseen counts the register; this checks the register holds every type the code declares."""

    def test_event_types_off_the_register(self):
        with tempfile.TemporaryDirectory() as d:
            rocket = write(d, 'rocket.yaml', 'channels:\n  ci.run.finished:\n    x: 1\ncomponents: {}\n')
            write(d, 'api/a/vocab.go', 'package a\nconst TypeDone = "ci.run.finished"\nconst TypeLost = "ci.run.lost"\n')
            write(d, 'api/a/other.go', 'package a\nconst action = "cluster.node.label"\nconst Version = "0.1.0"\n')
            write(d, 'api/a/vocab_test.go', 'package a\nconst TypeFake = "test.only.type"\n')
            self.assertEqual([t for _, _, t in scan.events_off_register(os.path.join(d, 'api'), rocket)], ['ci.run.lost'])

    def test_the_platform_declares_no_event_type_off_the_register(self):
        # The population of events_unseen, on this checkout: a type declared and not registered is one it cannot see.
        api = os.path.join(scan.PLATFORM, 'api')
        rocket = os.path.join(api, 'internal', 'bus', 'registry', 'rocket.yaml')
        self.assertTrue(len(scan.rocket_types(rocket)) > 40)
        self.assertEqual(scan.events_off_register(api, rocket), [])


if __name__ == '__main__':
    unittest.main()
