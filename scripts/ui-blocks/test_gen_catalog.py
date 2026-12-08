#!/usr/bin/env python3
"""gen_catalog.py follows the block registry: change one entry, rerun, and the catalog changes there and
nowhere else; --check then says the old catalog differs. Run: python3 scripts/ui-blocks/test_gen_catalog.py

Origin: LANE-BLOCK-REGISTRY acceptance (10-cockpit/I23, 2026-12-06): the catalog is generated from the
registry, never kept by hand, and no run had shown that an edit to the registry reaches it.
"""

import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import gen_catalog  # noqa: E402

REGISTRY = os.path.join(os.path.dirname(os.path.dirname(HERE)), 'console', 'ui-blocks.json')
COMMIT, AT = 'a' * 40, '2026-12-06T00:00:00Z'


def drawn(reg):
    """The first block a product lists: the generator draws it under its product."""
    ids = {b['id'] for b in reg['blocks']}
    for p in reg['products']:
        for bid in p.get('blocks', []):
            if bid in ids:
                return bid
    raise AssertionError('no product lists a registered block')


class CatalogFollowsRegistry(unittest.TestCase):
    def setUp(self):
        with open(REGISTRY, encoding='utf-8') as f:
            self.reg = json.load(f)
        self.bid = drawn(self.reg)

    def edited(self, **fields):
        reg = copy.deepcopy(self.reg)
        next(b for b in reg['blocks'] if b['id'] == self.bid).update(fields)
        return reg

    def test_one_entry_changed_changes_only_its_lines(self):
        before = gen_catalog.render(self.reg, COMMIT, AT).split('\n')
        after = gen_catalog.render(self.edited(answers='Edited answer for the test'), COMMIT, AT).split('\n')
        self.assertEqual(len(before), len(after))
        changed = [(a, b) for a, b in zip(before, after) if a != b]
        self.assertEqual(len(changed), 1, changed)
        self.assertTrue(changed[0][1].startswith('Edited answer for the test · '), changed[0][1])

    # 2026-12-08, Brief spec v1 W6 (sdk-widget-shell): an ask copied from the Owner's words (ask_source said) is
    # marked in the catalog, so an agent tells his words from a guess.
    def test_said_asks_are_marked_and_guessed_are_not(self):
        said = gen_catalog.render(self.edited(ask=['CI 怎么样啊'], ask_source='said'), COMMIT, AT)
        guessed = gen_catalog.render(self.edited(ask=['CI 怎么样啊'], ask_source='guessed'), COMMIT, AT)
        self.assertIn('问（原话）：CI 怎么样啊', said)
        self.assertNotIn('问（原话）：CI 怎么样啊', guessed)
        self.assertIn('问：CI 怎么样啊', guessed)

    def test_renamed_entry_changes_its_heading(self):
        after = gen_catalog.render(self.edited(name='Renamed block'), COMMIT, AT)
        self.assertIn(f'#### `{self.bid}` · Renamed block', after)

    def test_check_says_the_old_catalog_differs_and_the_new_one_agrees(self):
        script = os.path.join(HERE, 'gen_catalog.py')
        with tempfile.TemporaryDirectory() as d:
            old, reg2 = os.path.join(d, 'catalog.md'), os.path.join(d, 'reg.json')
            subprocess.run([sys.executable, script, '--from', REGISTRY, '--commit', COMMIT, '--at', AT, '--out', old],
                           check=True, capture_output=True)
            with open(reg2, 'w', encoding='utf-8') as f:
                json.dump(self.edited(answers='Edited answer for the test'), f, ensure_ascii=False)

            def check(reg):
                out = subprocess.run([sys.executable, script, '--from', reg, '--commit', COMMIT, '--check', old],
                                     check=True, capture_output=True, text=True).stdout
                return out.strip()

            self.assertTrue(check(REGISTRY).endswith('agrees with the registry'))
            self.assertTrue(check(reg2).endswith('differs from the registry; regenerate with '
                                                 'bifrost-platform/scripts/ui-blocks/gen_catalog.py --out'))
            # Regenerated from the edited registry, the catalog agrees again.
            subprocess.run([sys.executable, script, '--from', reg2, '--commit', COMMIT, '--at', AT, '--out', old],
                           check=True, capture_output=True)
            self.assertTrue(check(reg2).endswith('agrees with the registry'))


class RegistryListsEveryBlock(unittest.TestCase):
    """Origin: 2026-12-06, seven blocks (plan-push-today, plan-verifying, audit-*) named their product but no
    product's blocks listed them, so the catalog drew them under no product."""

    def test_every_block_is_listed_by_its_product(self):
        with open(REGISTRY, encoding='utf-8') as f:
            reg = json.load(f)
        listed = {(p['id'], b) for p in reg['products'] for b in p.get('blocks', [])}
        missing = [b['id'] for b in reg['blocks'] if b.get('product') and (b['product'], b['id']) not in listed]
        self.assertEqual(missing, [])

    def test_control_an_unlisted_block_is_caught(self):
        # Positive control for test_every_block_is_listed_by_its_product: the same rule on a registry with one
        # block dropped from its product's list finds that block.
        with open(REGISTRY, encoding='utf-8') as f:
            reg = json.load(f)
        bid = drawn(reg)
        for p in reg['products']:
            p['blocks'] = [b for b in p.get('blocks', []) if b != bid]
        listed = {(p['id'], b) for p in reg['products'] for b in p.get('blocks', [])}
        missing = [b['id'] for b in reg['blocks'] if b.get('product') and (b['product'], b['id']) not in listed]
        self.assertEqual(missing, [bid])


if __name__ == '__main__':
    unittest.main()
