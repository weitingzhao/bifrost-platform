"""Origin: 2026-12-08 evening, the Owner on the SDK page: its total did not add up with the layer cards under it, the
checks were classed by hand in several places, and one defect was counted by two checks. console/sdk-checks.json is
the one definition: every scan record this scanner sends is a check of the book or named outside it with why, every
check of the book is a scan it sends, each in one cell, and no clause is counted twice."""
import json
import os
import re
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import scan  # noqa: E402

PLATFORM = os.path.dirname(os.path.dirname(HERE))
BOOK = json.load(open(os.path.join(PLATFORM, 'console', 'sdk-checks.json'), encoding='utf-8'))
SENT = set(re.findall(r"'(ui_[a-z_]+)': \(", open(os.path.join(HERE, 'scan.py'), encoding='utf-8').read()))


class Book(unittest.TestCase):
    def test_every_record_sent_is_in_the_book_or_outside_it_with_why(self):
        checks = {c['reading'] for c in BOOK['checks'] if c.get('from') != 'map'}
        outside = {o['reading'] for o in BOOK['outside']}
        self.assertFalse(checks & outside)
        self.assertEqual({f'law_scan_{s}' for s in SENT}, checks | outside)
        self.assertTrue(all(o['why'] for o in BOOK['outside']))

    def test_each_check_sits_in_one_cell_of_a_counted_question(self):
        layers = {l['id'] for l in BOOK['layers']}
        counted = {q['id'] for q in BOOK['questions'] if q['counted']}
        readings = [c['reading'] for c in BOOK['checks']]
        self.assertEqual(len(readings), len(set(readings)))
        for c in BOOK['checks']:
            self.assertIn(c['layer'], layers, c['reading'])
            self.assertIn(c['question'], counted, c['reading'])
            self.assertIn(c['effort'], ('quick', 'rework', 'build'), c['reading'])
            self.assertTrue(c['fix'] and c['unit'] and c['short'], c['reading'])
            self.assertTrue(c.get('wired') and c.get('gap') if c['question'] == 'connected' else c.get('rule'), c['reading'])

    def test_the_standard_clauses_are_the_scans_and_none_is_another_checks(self):
        std = next(c for c in BOOK['checks'] if c['reading'] == 'law_scan_ui_block_standard')
        self.assertEqual(list(std['clauses']), list(scan.STANDARD))
        self.assertNotIn('in-summary', scan.STANDARD)

    def test_every_probe_test_named_exists(self):
        for c in BOOK['checks']:
            path, name = c['probe']['test'].split('::')
            text = open(os.path.join(PLATFORM, path), encoding='utf-8').read()
            self.assertIn(f'func {name}(' if path.endswith('.go') else f'def {name}(', text, c['reading'])


if __name__ == '__main__':
    unittest.main()
