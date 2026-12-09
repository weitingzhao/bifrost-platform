"""Origin: 2026-12-08, the Owner: set the rules before the lines build on them (sdk-widget-shell/I16 item 2): a block is
made by one command from its id, line and readings, so no line lays its wiring out by hand. These hold that the command
writes the four places a block lives in, each still well formed, and that a refusal writes nothing.
Run: python3 scripts/ui-blocks/test_new_block.py (the console's vitest run checks the made block itself)."""
import json
import os
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import new_block  # noqa: E402
import scan  # noqa: E402

PLATFORM = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ARGS = ['--id', 'try-queue', '--line', 'seat-a', '--owner', 'ui', '--name', 'Queue', '--answers', 'How long work waits',
        '--ask', '排队怎么样', '--readings', 'brief_block_reads,law_scan_ui_widgets_outside', '--preset', 'sdk', '--goal', 'Nothing waits over an hour', '--made', '2026-12-08']


class NewBlock(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        for rel in ('console/ui-blocks.json', 'console/src/pages/brief/blockModules.ts', 'config/domain-ownership.json'):
            os.makedirs(os.path.dirname(os.path.join(self.root, rel)), exist_ok=True)
            shutil.copy(os.path.join(PLATFORM, rel), os.path.join(self.root, rel))
        brief = os.path.join(PLATFORM, 'console/src/pages/brief')
        for f in os.listdir(brief):
            if f.endswith('.ts') and f != 'blockModules.ts':
                shutil.copy(os.path.join(brief, f), os.path.join(self.root, 'console/src/pages/brief', f))
        os.makedirs(os.path.join(self.root, 'console/src/pages/brief/__tests__'))
        shutil.copytree(os.path.join(PLATFORM, 'api/internal/evalreadings'), os.path.join(self.root, 'api/internal/evalreadings'))

    def tearDown(self):
        shutil.rmtree(self.root)

    def read(self, rel):
        with open(os.path.join(self.root, rel)) as f:
            return f.read()

    def run_it(self, extra=()):
        return new_block.main([*ARGS, *extra, '--root', self.root])

    def test_writes_the_four_places(self):
        before = json.loads(self.read('console/ui-blocks.json'))
        self.assertEqual(self.run_it(), 0)
        reg = json.loads(self.read('console/ui-blocks.json'))
        self.assertEqual(len(reg['blocks']), len(before['blocks']) + 1)
        b = reg['blocks'][-1]
        self.assertEqual((b['id'], b['line'], b['families'], b['url']), ('try-queue', 'seat-a', ['S', 'XL'], '#brief?b=try-queue'))
        self.assertEqual(b['reads'], ['/api/v1/readings/evaluation?name=brief_block_reads', '/api/v1/readings/evaluation?name=law_scan_ui_widgets_outside'])
        self.assertEqual(set(b['summary']), {'main', 'say', 'state', 'exceptions', 'reads', 'chart', 'size', 'goal'})
        self.assertIn('try-queue', next(p for p in reg['presets'] if p['id'] == 'sdk')['blocks'])
        self.assertIn('try-queue', next(p for p in reg['products'] if p['id'] == 'brief')['blocks'])  # 12-08: the scaffold left it out
        self.assertTrue(b['own_card'])  # 12-09: left out, registryOwnCard.test failed on every made block
        mod = self.read('console/src/pages/brief/blockModules.ts')
        self.assertIn("import { TRY_QUEUE } from './tryQueueBlock'\n", mod)
        self.assertRegex(mod, r'export const MODULES = \[\n(  [A-Z0-9_]+,\n)+\] as const')
        self.assertIn('\n  TRY_QUEUE,\n', mod)
        block = self.read('console/src/pages/brief/tryQueueBlock.ts')
        self.assertIn("defineBlocks('try-queue')", block)
        self.assertIn("{ 'try-queue': ['brief_block_reads', 'law_scan_ui_widgets_outside'] }", block)
        self.assertIn('2026-12-08, seat-a', self.read('console/src/pages/brief/__tests__/tryQueueBlock.test.ts'))

    def test_the_registry_keeps_its_layout(self):
        # Rewriting the file through json.dumps would re-indent every inline families list (2,000 lines of noise in
        # one diff); the command inserts text instead. Every line of the file as it was stays, a comma at most added.
        before = self.read('console/ui-blocks.json').splitlines()
        self.run_it()
        after = self.read('console/ui-blocks.json').splitlines()
        rest = iter(l.rstrip(',') for l in after)
        self.assertTrue(all(l.rstrip(',') in rest for l in before), 'a line of the file as it was is gone or moved')
        self.assertEqual(len(after) - len(before), len(json.dumps(json.loads('\n'.join(after))['blocks'][-1], indent=2).splitlines()) + 2)  # the entry, its comma, its product's line
        # Positive control: a rewrite through json.dumps fails the same check.
        rewritten = json.dumps(json.loads('\n'.join(before)), ensure_ascii=False, indent=2).splitlines()
        rest = iter(rewritten)
        self.assertFalse(all(l in rest for l in before))

    def test_a_refusal_writes_nothing(self):
        before = {rel: self.read(rel) for rel in ('console/ui-blocks.json', 'console/src/pages/brief/blockModules.ts')}
        bad = ['--id', 'widget-inventory', '--line', 'x', '--owner', 'no-such-domain', '--name', 'n', '--answers', 'a',
               '--ask', 'q', '--readings', 'no_such_reading_anywhere']
        self.assertEqual(new_block.main([*bad, '--root', self.root]), 2)
        for rel, text in before.items():
            self.assertEqual(self.read(rel), text)
        self.assertFalse(os.path.exists(os.path.join(self.root, 'console/src/pages/brief/widgetInventoryBlock.ts')))
        # Positive control: the same arguments with a free id, a known domain and a served reading are written.
        good = ['--id', 'try-other', '--line', 'x', '--owner', 'ui', '--name', 'n', '--answers', 'a', '--ask', 'q', '--readings', 'brief_block_reads', '--preset', 'sdk', '--goal', 'All of it']
        self.assertEqual(new_block.main([*good, '--root', self.root]), 0)

    def test_a_source_block_declares_its_own_source(self):
        # sdk-widget-shell/I36: a block reading its line's own route touches no framework file either.
        src = ['--id', 'try-desk', '--line', 'seat-a', '--owner', 'ui', '--name', 'Desk', '--answers', 'What waits',
               '--ask', '桌上有什么', '--source', '/api/v1/approvals/readings', '--engine', 'agents.approval-readings', '--preset', 'sdk', '--goal', 'All of it', '--made', '2026-12-09']
        self.assertEqual(new_block.main([*src, '--root', self.root]), 0)
        b = json.loads(self.read('console/ui-blocks.json'))['blocks'][-1]
        self.assertEqual((b['reads'], b['own_card']), (['/api/v1/approvals/readings'], True))
        block = self.read('console/src/pages/brief/tryDeskBlock.ts')
        self.assertIn("engine: { group: 'agents', name: 'approval-readings', params: {} }", block)
        self.assertIn('source: TRY_DESK_SOURCE', block)
        self.assertIn("import { TRY_DESK } from './tryDeskBlock'\n", self.read('console/src/pages/brief/blockModules.ts'))

    def test_a_source_without_an_engine_read_is_refused(self):
        # ZONE-2: a view reads only through the engine, so a source names the engine read or nothing is written.
        before = self.read('console/ui-blocks.json')
        base = ['--id', 'try-desk', '--line', 'x', '--owner', 'ui', '--name', 'n', '--answers', 'a', '--ask', 'q', '--preset', 'sdk', '--goal', 'All of it', '--root', self.root]
        self.assertEqual(new_block.main([*base, '--source', '/api/v1/x']), 2)
        self.assertEqual(new_block.main([*base, '--source', 'http://elsewhere/x', '--engine', 'agents.x']), 2)
        self.assertEqual(new_block.main([*base, '--source', '/api/v1/x', '--engine', 'not a read']), 2)
        self.assertEqual(self.read('console/ui-blocks.json'), before)
        # Positive control: the same with an engine read is written.
        self.assertEqual(new_block.main([*base, '--source', '/api/v1/x', '--engine', 'agents.x']), 0)

    def test_a_route_that_answers_one_object_gets_a_card_that_is_not_clear_until_filled(self):
        # sdk-widget-shell/I17 pilot (pg-backups): the list skeleton read a status object as 0 rows, all clear.
        src = ['--id', 'try-status', '--line', 'seat-a', '--owner', 'ui', '--name', 'Status', '--answers', 'Is it fine',
               '--ask', '好不好', '--source', '/api/v1/cluster/postgres/backup-status', '--engine', 'infra.cluster.postgres-backup',
               '--shape', 'object', '--preset', 'sdk', '--goal', 'All of it', '--made', '2026-12-09']
        self.assertEqual(new_block.main([*src, '--root', self.root]), 0)
        block = self.read('console/src/pages/brief/tryStatusBlock.ts')
        self.assertIn("engine: { group: 'infra', name: 'cluster.postgres-backup', params: {} }", block)
        self.assertIn("columns: ['What', 'Value']", block)
        self.assertNotIn("state: 'clear'", block)
        self.assertIn('TODO: the field of the answer', json.loads(self.read('console/ui-blocks.json'))['blocks'][-1]['summary']['main'])

    def test_a_list_skeleton_refuses_what_it_does_not_know(self):
        src = ['--id', 'try-desk', '--line', 'seat-a', '--owner', 'ui', '--name', 'Desk', '--answers', 'What waits',
               '--ask', '桌上有什么', '--source', '/api/v1/x', '--engine', 'agents.x', '--preset', 'sdk', '--goal', 'All of it', '--made', '2026-12-09']
        self.assertEqual(new_block.main([*src, '--root', self.root]), 0)
        block = self.read('console/src/pages/brief/tryDeskBlock.ts')
        # The refusals themselves are sourceBlock.ts's answerRows (sourceBlock.test.ts).
        self.assertIn("=> answerRows(body, 'Desk')", block)
        self.assertNotIn('filter(', block)

    # Origin: 12-09, the Owner: is the code reused. Seventeen blocks made here each carried their own copy of the failed
    # read, the card's frame and the module, so a fix to any of them was seventeen edits; the framework has them now.
    def test_a_made_source_block_copies_nothing_the_framework_has(self):
        for id_, shape in (('try-list', 'list'), ('try-object', 'object')):
            src = ['--id', id_, '--line', 'seat-a', '--owner', 'ui', '--name', 'Desk', '--answers', 'What waits', '--ask', 'q',
                   '--source', '/api/v1/x', '--engine', 'agents.x', '--shape', shape, '--preset', 'sdk', '--goal', 'All of it']
            self.assertEqual(new_block.main([*src, '--root', self.root]), 0)
            block = self.read(f'console/src/pages/brief/{new_block.camel(id_)}Block.ts')
            for copied in ('plainReason', 'READ_MISS_TEXT', 'new Map(UI_BLOCKS', 'const isObj', "every: '60 s'", 'blockModule('):
                self.assertNotIn(copied, block)
            self.assertIn('= sourceBlock({', block)

    def test_a_readings_card_takes_the_all_row(self):
        self.assertEqual(self.run_it(), 0)
        block = self.read('console/src/pages/brief/tryQueueBlock.ts')
        self.assertIn(".includes('all')", block)
        self.assertIn('takes the all row', self.read('console/src/pages/brief/__tests__/tryQueueBlock.test.ts'))

    def test_a_long_name_needs_a_tab(self):
        base = ['--id', 'try-long', '--line', 'x', '--owner', 'ui', '--name', 'A name past fourteen', '--answers', 'a',
                '--ask', 'q', '--readings', 'brief_block_reads', '--preset', 'sdk', '--goal', 'All of it', '--root', self.root]
        self.assertEqual(new_block.main(base), 2)
        self.assertEqual(new_block.main([*base, '--tab', 'far too long a tab']), 2)
        self.assertEqual(new_block.main([*base, '--tab', 'Long']), 0)
        self.assertEqual(json.loads(self.read('console/ui-blocks.json'))['blocks'][-1]['tab'], 'Long')

    # Origin: 12-09, sdk-widget-shell/I17 round two: bus.problems was warned of as unknown, though the fixture lists it
    # in one spread line with its group's other reads.
    def test_reads_listed_in_one_line_are_known(self):
        known = new_block.engine_reads_known('export const ENGINE_READ_PATHS: X = {\n  bus: {\n'
            "    ...Object.fromEntries(['clients', 'problems'].map(r => [r, at(`/x/${r}`)])),\n    evaluation: at('/y'),\n  },\n}\n")
        self.assertEqual(known, {'bus': {'clients', 'problems', 'evaluation'}})

    # Origin: 12-09, the Owner: a new block is aligned when it is made (sdk-widget-shell/I40). In a day blocks in no
    # summary rose 17 to 26, every one of them new; this holds that a made block adds nothing to what the scan counts.
    def misses(self):
        path = os.path.join(self.root, 'console/ui-blocks.json')
        reg = json.loads(self.read('console/ui-blocks.json'))
        _, unset, _ = scan.layer_faults(reg, path)
        return {'standard': [r for _, _, r in scan.block_standard(reg, path)[0]],
                'no summary': [r for _, _, r in scan.blocks_no_summary(reg, path)], 'layer': [r for _, _, r in unset]}

    def test_a_made_block_misses_nothing(self):
        before = self.misses()
        self.assertEqual(self.run_it(), 0)
        self.assertEqual(self.misses(), before)
        # Positive control: the same block taken out of its summary is a miss.
        reg = json.loads(self.read('console/ui-blocks.json'))
        for p in reg['presets']:
            p['blocks'] = [b for b in p['blocks'] if b != 'try-queue']
        with open(os.path.join(self.root, 'console/ui-blocks.json'), 'w') as f:
            json.dump(reg, f)
        self.assertIn('seat-a: try-queue', self.misses()['no summary'])

    def test_a_block_says_where_it_is_read(self):
        bare = ARGS[:ARGS.index('--preset')] + ['--root', self.root]
        before = self.read('console/ui-blocks.json')
        self.assertEqual(new_block.main(bare), 2)
        self.assertEqual(new_block.main([*bare, '--no-summary', ' ']), 2)
        self.assertEqual(self.read('console/ui-blocks.json'), before)
        was = self.misses()
        self.assertEqual(new_block.main([*bare, '--no-summary', 'asked alone, at a release']), 0)
        self.assertEqual(self.misses(), was)

    # Origin: 12-09, the Owner: a summary opens with its goal, and every widget under it has one (sdk-widget-shell/I44).
    def test_a_block_in_a_summary_with_a_goal_says_its_own(self):
        i = ARGS.index('--goal')
        bare = [*ARGS[:i], *ARGS[i + 2:], '--root', self.root]
        before = self.read('console/ui-blocks.json')
        for extra in ([], ['--goal', ' '], ['--counted-in', 'no-such-block'], ['--goal', 'All', '--counted-in', 'sdk-conclusion']):
            self.assertEqual(new_block.main([*bare, *extra]), 2)
        self.assertEqual(self.read('console/ui-blocks.json'), before)
        # Positive control: a summary with no goal asks for none, and another cut of a counted block is written so.
        none = next(p['id'] for p in json.loads(before)['presets'] if not p.get('goal'))
        free = [*bare, '--preset', none, '--id', 'try-free']
        self.assertEqual(new_block.main(free), 0)
        self.assertEqual(new_block.main([*bare, '--counted-in', 'sdk-conclusion']), 0)
        made = {b['id']: b.get('summary', {}) for b in json.loads(self.read('console/ui-blocks.json'))['blocks']}
        self.assertNotIn('goal', made['try-free'])
        self.assertEqual(made['try-queue']['counted_in'], 'sdk-conclusion')

    # Origin: 12-09, foundation and CI: every line added its block at the same end of the registry and the module list,
    # so nearly every landing conflicted, and one line hid three blocks inside another module to stay out of it.
    def test_two_lines_edit_different_places(self):
        for line, id_ in (('3-4-verify-release-ci', 'try-a'), ('sdk-widget-shell', 'try-b'), ('6-compute', 'try-c')):
            args = ['--id', id_, '--line', line, *ARGS[4:], '--root', self.root]
            self.assertEqual(new_block.main(args), 0)
        ids = [b['id'] for b in json.loads(self.read('console/ui-blocks.json'))['blocks']]
        lines = {b['id']: b['line'] for b in json.loads(self.read('console/ui-blocks.json'))['blocks']}
        self.assertEqual(lines[ids[ids.index('try-b') - 1]], 'sdk-widget-shell')
        self.assertEqual(lines[ids[ids.index('try-c') - 1]], '6-compute')
        mods = scan.re.findall(r'^  ([A-Z0-9_]+),$', self.read('console/src/pages/brief/blockModules.ts'), scan.re.M)
        self.assertNotEqual(mods[-3:], ['TRY_A', 'TRY_B', 'TRY_C'])
        self.assertEqual(len(mods), len(set(mods)))

    def test_a_name_the_code_cannot_quote_is_refused(self):
        i = ARGS.index('Queue')
        self.assertEqual(new_block.main([*ARGS[:i], "Line's queue", *ARGS[i + 1:], '--root', self.root]), 2)

    def test_the_same_id_twice_is_refused(self):
        self.assertEqual(self.run_it(), 0)
        self.assertEqual(self.run_it(), 2)


if __name__ == '__main__':
    unittest.main()
