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

    def test_readings_no_block_names(self):
        with tempfile.TemporaryDirectory() as d:
            p = write(d, 'evalreadings.go', 'for _, name := range append([]string{"seen", "lost"}, more()...) {')
            self.assertEqual([r for _, _, r in scan.readings_no_block(p, REGISTRY)], ['lost'])

    def test_routes_no_tool_calls(self):
        with tempfile.TemporaryDirectory() as d:
            own = write(d, 'own.json', json.dumps({'domains': [{'id': 'x', 'contracts': {'request_response': [
                {'method': 'GET', 'path': '/api/v1/things/{id}'}, {'method': 'GET', 'path': '/api/v1/lost'},
                {'method': 'GET', 'path': '/healthz'}, {'method': 'POST', 'path': '/api/v1/write'}]}}]}))
            tools = write(d, 'tools.json', json.dumps({'tools': [{'name': 't', 'route': '/api/v1/things/{name}'}]}))
            self.assertEqual([r for _, _, r in scan.routes_no_tool(own, tools)], ['x: GET /api/v1/lost'])

    def test_brief_blocks_no_preset_shows(self):
        with tempfile.TemporaryDirectory() as d:
            p = write(d, 'ui-blocks.json', json.dumps(REGISTRY))
            self.assertEqual([r for _, _, r in scan.blocks_no_summary(REGISTRY, p)], ['no line: a-two'])

    def test_skill_addresses_naming_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            write(d, 's/SKILL.md', '`#brief?b=a-one,gone&preset=one` and `preset=none`, `b=note-abc@x`\n')
            self.assertEqual(sorted(r for _, _, r in scan.skills_dangling(d, REGISTRY)), ['b=gone', 'preset=none'])


if __name__ == '__main__':
    unittest.main()
