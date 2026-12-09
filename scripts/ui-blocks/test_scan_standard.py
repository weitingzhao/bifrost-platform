"""Origin: 2026-12-08, BRIEF-SPEC 5k: aligning every line's blocks to a standard that keeps getting finer is long work,
so the daily scan checks each brief block against each clause and names the place <line>/<block>: <clause>. Each
clause has a block that keeps it and one that misses it (a positive control)."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scan  # noqa: E402

GOOD = {'id': 'good', 'product': 'brief', 'line': 'x-line', 'name': 'Short', 'families': ['S', 'M'], 'summary': {'main': 'n'},
        'ask': ['q'], 'ask_source': 'said', 'own_card': True}
BAD = {'id': 'bad', 'product': 'brief', 'name': 'A name far longer than any tab', 'families': ['M']}
FRAME = {**GOOD, 'id': 'frame', 'own_card': False, 'tab': 'Frame'}
REGISTRY = {'blocks': [GOOD, BAD, FRAME, {'id': 'plan-x', 'product': 'plan'}], 'presets': [{'id': 'p', 'blocks': ['good', 'frame']}]}


class BlockStandard(unittest.TestCase):
    def setUp(self):
        self.path = os.path.join(tempfile.mkdtemp(), 'ui-blocks.json')
        open(self.path, 'w').write('{"blocks": [{"id": "good"}, {"id": "bad"}, {"id": "frame"}]}')

    def test_names_each_miss_by_line_block_and_clause(self):
        places, of = scan.block_standard(REGISTRY, self.path)
        refs = [r for _, _, r in places]
        self.assertEqual(of, 3 * len(scan.STANDARD))
        self.assertFalse([r for r in refs if r.startswith('x-line/good')])
        self.assertEqual(sorted(r.split(': ')[1] for r in refs if '/bad:' in r), sorted(scan.STANDARD))
        self.assertTrue(all(r.startswith('-/bad') for r in refs if '/bad:' in r))
        self.assertEqual(sorted(r for r in refs if '/frame:' in r), ['x-line/frame: big', 'x-line/frame: own-card'])

    def test_a_short_tab_keeps_a_long_name(self):
        long_named = {**GOOD, 'id': 'tabbed', 'name': 'A name far longer than any tab', 'tab': 'Tabbed'}
        places, _ = scan.block_standard({'blocks': [long_named], 'presets': [{'blocks': ['tabbed']}]}, self.path)
        self.assertEqual(places, [])


if __name__ == '__main__':
    unittest.main()
