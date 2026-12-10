"""Origin: 2026-12-08 evening, BRIEF-SPEC 5m: a count of what breaks a rule says nothing without what was looked at.
Every rule's record sends of, the whole it looked at in that repository (the platform sums of over repositories); a
code rule counts the files that break it, of the files it read, while its places stay one a line."""
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scan  # noqa: E402


class Whole(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name
        os.makedirs(os.path.join(self.root, '.git'))  # a checkout root, with or without git installed (CI has none)
        head = mock.patch.object(scan, 'git_head', return_value='0' * 40)
        head.start()
        self.addCleanup(head.stop)
        for rel, text in [('a.ts', "fetch('/api/v1/a')\nfetch('/api/v1/b')\n"), ('b.ts', 'const x = 1\n'), ('api/c.ts', "'/api/v1/c'\n"),
                          ('__tests__/d.test.ts', "'/api/v1/d'\n")]:
            os.makedirs(os.path.dirname(os.path.join(self.root, rel)), exist_ok=True)
            with open(os.path.join(self.root, rel), 'w') as f:
                f.write(text)

    def tearDown(self):
        self.tmp.cleanup()

    def test_view_files_leaves_tests_and_api_out(self):
        self.assertEqual(scan.view_files(self.root, True), 2)
        self.assertEqual(scan.view_files(self.root, False), 3)

    def test_a_code_rule_counts_files_of_the_files_read_and_lists_each_line(self):
        places = [(p, n, '/api/v1') for p, n in scan.direct_lines(self.root, True)]
        rec, = scan.records({'ui_api_direct': ('direct-api-v1', places, [self.root], lambda r: scan.view_files(r, True), 'file')}, 'now')
        # One record per file (its first line): the platform takes exactly count records (12-09: 202 lines for 92 files, 400).
        self.assertEqual((rec['count'], rec['of'], len(rec['records'])), (1, 2, 1))

    def test_a_registry_rule_counts_places_of_a_number(self):
        # A ref longer than the platform takes is cut, not sent whole (12-10: ui_page_logic refused, 400).
        rec, = scan.records({'ui_page_logic': ('page-logic-v1', [(os.path.join(self.root, 'b.ts'), 1, '数' * 60)], [self.root])}, 'now')
        self.assertEqual(rec['records'][0]['ref'], '数' * 39 + '…')
        rec, = scan.records({'ui_layer_unset': ('layer-unset', [(os.path.join(self.root, 'b.ts'), 1, 'x')], [self.root], 7)}, 'now')
        self.assertEqual((rec['count'], rec['of']), (1, 7))


if __name__ == '__main__':
    unittest.main()
