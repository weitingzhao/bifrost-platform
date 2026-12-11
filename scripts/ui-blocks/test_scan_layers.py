"""Origin: 2026-12-08, the Owner asked for one block per SDK layer (sources, reads, blocks, assembly) that counts
what is wired to the layer above, so nothing goes orphan unseen (sdk-widget-shell/I15). These hold the four
counts scan.py sends as law-scan records to the rule each says, each with a positive control."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scan  # noqa: E402

REGISTRY = {
    'blocks': [
        {'id': 'a-one', 'product': 'brief', 'reads': ['/api/v1/things/<id>', '/api/v1/readings/evaluation?name=seen']},
        {'id': 'a-two', 'product': 'brief', 'reads': []},
        {'id': 'p-one', 'product': 'plan', 'reads': []},
    ],
    'presets': [{'id': 'one', 'blocks': ['a-one']}],
}


def write(d, name, text):
    p = os.path.join(d, name)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8') as f:
        f.write(text)
    return p


class Layers(unittest.TestCase):
    def test_events_whose_ref_no_block_reads(self):
        with tempfile.TemporaryDirectory() as d:
            p = write(d, 'rocket.yaml', 'channels:\n  seen.ev:\n    x-bifrost:\n      ref: "/api/v1/things/{id}"\n'
                                         '      domain: x\n  lost.ev:\n    x-bifrost:\n      ref: "/api/v1/other"\n      domain: y\n')
            self.assertEqual([r for _, _, r in scan.events_unseen(p, REGISTRY)], ['y: lost.ev'])
            self.assertEqual(scan.events_to_see(p, REGISTRY), 2)
            # A block that reads the whole list shows what one of it did.
            whole = {'blocks': [{'id': 'a', 'reads': ['/api/v1/things?status=open']}]}
            self.assertEqual([r for _, _, r in scan.events_unseen(p, whole)], ['y: lost.ev'])
            # Registered as needing none, with why: neither a gap nor in the whole.
            none = {**REGISTRY, 'routes_no_block': [{'route': '/api/v1/other', 'why': 'for programs'}]}
            self.assertEqual([r for _, _, r in scan.events_unseen(p, none)], [])
            self.assertEqual(scan.events_to_see(p, none), 1)
            none['routes_no_block'] = [{'route': '/api/v1/other'}]
            self.assertEqual([r for _, _, r in scan.events_unseen(p, none)], ['y: lost.ev'])

    # Foundation, m_01M9J905PF (2026-12-11): a liveness probe is owed no block, so an event pointing at one is not
    # either; and a ref with a parameter never met the contract's routes, which name each plugin.
    def test_an_event_pointing_at_a_probe_or_at_a_shape(self):
        with tempfile.TemporaryDirectory() as d:
            p = write(d, 'rocket.yaml', 'channels:\n  moved.ev:\n    x-bifrost:\n      ref: "/health"\n      domain: x\n'
                                         '  plug.ev:\n    x-bifrost:\n      ref: "/api/v1/plugs/<plug>/status"\n      domain: y\n')
            own = write(d, 'own.json', json.dumps({'domains': [{'id': 'y', 'contracts': {'request_response': [
                {'method': 'GET', 'path': f'/api/v1/plugs/{x}/status'} for x in ('one', 'two')]}}]}))
            keys = scan.contract_keys(own)
            one = {'blocks': [{'id': 'a', 'reads': ['/api/v1/plugs/one/status']}]}
            self.assertEqual(scan.events_to_see(p, one), 1)
            # One of the two is read, and says nothing of the other.
            self.assertEqual([r for _, _, r in scan.events_unseen(p, one, keys)], ['y: plug.ev'])
            both = {**one, 'routes_no_block': [{'route': '/api/v1/plugs/two/status', 'why': 'read to find a fault'}]}
            self.assertEqual([r for _, _, r in scan.events_unseen(p, both, keys)], [])
            # No contract has the shape: nothing reads it.
            self.assertEqual([r for _, _, r in scan.events_unseen(p, both)], ['y: plug.ev'])

    def test_readings_no_block_names(self):
        with tempfile.TemporaryDirectory() as d:
            p = write(d, 'evalreadings.go', 'for _, name := range append([]string{"seen", "lost"}, more()...) {')
            self.assertEqual([r for _, _, r in scan.readings_no_block(p, REGISTRY)], ['lost'])
            self.assertEqual(scan.reading_names(p, REGISTRY), 2)
            # Registered as needing none, with why: neither a gap nor in the whole.
            none = {**REGISTRY, 'readings_no_block': [{'name': 'lost', 'why': 'for programs'}]}
            self.assertEqual((scan.readings_no_block(p, none), scan.reading_names(p, none)), ([], 1))
            self.assertEqual(len(scan.readings_no_block(p, {**REGISTRY, 'readings_no_block': [{'name': 'lost'}]})), 1)

    def test_routes_no_tool_calls(self):
        with tempfile.TemporaryDirectory() as d:
            own = write(d, 'own.json', json.dumps({'domains': [{'id': 'x', 'contracts': {'request_response': [
                {'method': 'GET', 'path': '/api/v1/things/{id}'}, {'method': 'GET', 'path': '/api/v1/lost'},
                {'method': 'GET', 'path': '/healthz'}, {'method': 'POST', 'path': '/api/v1/write'}]}}]}))
            tools = write(d, 'tools.json', json.dumps({'tools': [{'name': 't', 'route': '/api/v1/things/{name}'}]}))
            lost = lambda reg: [r for _, _, r in scan.routes_no_tool(own, tools, reg)]
            none = {'blocks': []}
            self.assertEqual(lost(none), ['x: GET /api/v1/lost'])
            # A block with a text face gives an agent the number, through get_brief b=<block>; a scene has none.
            self.assertEqual(lost({'blocks': [{'id': 'b', 'product': 'brief', 'reads': ['/api/v1/lost?days=7']}]}), [])
            self.assertEqual(lost({'blocks': [{'id': 's', 'product': 'scene', 'reads': ['/api/v1/lost']}]}), ['x: GET /api/v1/lost'])
            # Registered as needing none, with why; what a Console page alone draws is still out of an agent's reach.
            self.assertEqual(lost({**none, 'routes_no_block': [{'route': '/api/v1/lost', 'why': 'for programs'}]}), [])
            self.assertEqual(lost({**none, 'routes_no_block': [{'route': '/api/v1/lost'}]}), ['x: GET /api/v1/lost'])
            self.assertEqual(lost({**none, 'routes_no_block': [{'route': '/api/v1/lost', 'why': 'drawn', 'page_only': True}]}), ['x: GET /api/v1/lost'])

    def test_brief_blocks_no_preset_shows(self):
        with tempfile.TemporaryDirectory() as d:
            p = write(d, 'ui-blocks.json', json.dumps(REGISTRY))
            self.assertEqual([r for _, _, r in scan.blocks_no_summary(REGISTRY, p)], ['no line: a-two'])

    def test_skill_addresses_naming_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            write(d, 's/SKILL.md', '`#brief?b=a-one,gone&preset=one` and `preset=none`, `b=note-abc@x`\n')
            self.assertEqual(sorted(r for _, _, r in scan.skills_dangling(d, REGISTRY)), ['b=gone', 'preset=none'])


class Totals(unittest.TestCase):
    """Each layer's count goes with what it looked at (of), so a card reads wired of all (Brief spec 5a)."""

    def test_reading_names(self):
        with tempfile.TemporaryDirectory() as d:
            p = write(d, 'evalreadings.go', 'for _, name := range append([]string{"seen", "lost"}, more()...) {')
            self.assertEqual(scan.reading_names(p, {}), 2)

    def test_contract_gets_leave_probes_and_writes_out(self):
        with tempfile.TemporaryDirectory() as d:
            own = write(d, 'own.json', json.dumps({'domains': [{'id': 'x', 'contracts': {'request_response': [
                {'method': 'GET', 'path': '/api/v1/a'}, {'method': 'GET', 'path': '/api/v1/b/{id}'},
                {'method': 'GET', 'path': '/healthz'}, {'method': 'POST', 'path': '/api/v1/write'}]}}]}))
            self.assertEqual(scan.contract_gets(own), 2)

    def test_brief_blocks_and_skill_addresses(self):
        self.assertEqual(scan.brief_blocks(REGISTRY), 2)
        with tempfile.TemporaryDirectory() as d:
            write(d, 's/SKILL.md', '`#brief?b=a-one,gone&preset=one` and `b=note-abc@x`\n')
            self.assertEqual(scan.skill_addresses(d), 3)

    def test_records_send_of_only_when_given(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, '.git'))  # a checkout root, with or without git installed (CI has none)
            p = write(d, 'f.json', '{}')
            from unittest import mock
            with mock.patch.object(scan, 'git_head', return_value='0' * 40):
                recs = scan.records({'with': ('k', [(p, 1, 'r')], [d], 7), 'without': ('k', [], [d])}, '2026-12-08T00:00:00Z')
            by = {r['scan']: r for r in recs}
            self.assertEqual((by['with']['count'], by['with']['of']), (1, 7))
            self.assertNotIn('of', by['without'])


if __name__ == '__main__':
    unittest.main()
