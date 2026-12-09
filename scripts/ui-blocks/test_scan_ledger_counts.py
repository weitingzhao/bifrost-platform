"""Origin: R6 I41 (12-08), the front end does not count the ledger: the ledger read gives delivered, ready-to-close
and share numbers, a page that counts entries itself can draw a number the ledger does not hold. These hold what
scan.ledger_counts counts, with a positive control and the lines it leaves alone."""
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


class LedgerCounts(unittest.TestCase):
    def test_counts_filtered_entries_and_shares_in_ledger_files(self):
        with tempfile.TemporaryDirectory() as d:
            write(d, 'plan.ts', "import type { PlanItem } from './planView'\n"
                                "const n = items.filter(i => i.done).length\n"
                                "const pct = Math.round(done * 100 / total)\n"
                                "if (!items.length) return null\n"
                                "// items.filter(i => i.done).length in a comment\n"
                                "const s = 'items.filter(x).length'\n")
            write(d, 'other.ts', "const n = items.filter(i => i.done).length\n")
            write(d, '__tests__/plan.test.ts', "import type { PlanItem } from './planView'\nitems.filter(i => i).length\n")
            got = [(os.path.basename(p), n, w) for p, n, w in scan.ledger_counts(d)]
            self.assertEqual(got, [('plan.ts', 2, 'count'), ('plan.ts', 3, 'share')])


if __name__ == '__main__':
    unittest.main()
