"""Origin: 2026-12-10, m_01M9FKA9JS: two branches each added readings_no_block to ui-blocks.json; git merged both without a
conflict and JSON kept only the last, so one branch's entries were gone and nothing said so."""
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import scan  # noqa: E402


class EqualKeys(unittest.TestCase):
    def test_a_key_written_twice_in_one_object(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, 'r.json')
            with open(p, 'w') as f:
                f.write('{"a": [{"id": 1, "why": "x"}, {"id": 2, "why": "y"}], "b": 1, "a": []}')
            self.assertEqual(scan.equal_keys(p), ['a'])

    def test_the_registry_writes_no_key_twice(self):
        self.assertEqual(scan.equal_keys(os.path.join(os.path.dirname(os.path.dirname(HERE)), 'console', 'ui-blocks.json')), [])


if __name__ == '__main__':
    unittest.main()
