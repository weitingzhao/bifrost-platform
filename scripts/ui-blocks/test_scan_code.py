"""Origin: 2026-12-09, the Owner: the SDK page has to show and score whether the code is reused or written again, and
whether the page works out what belongs behind the API (sdk-widget-shell/I43)."""
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import scan  # noqa: E402

PLATFORM = os.path.dirname(os.path.dirname(HERE))
# 60 tokens that repeat nothing: more than a run, so two files holding it are copies.
RUN = ' '.join(f'a{i} = f{i}({i});' for i in range(10))


class Code(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root = d.name

    def put(self, name, text):
        p = os.path.join(self.root, name)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'w') as f:
            f.write(text)
        return p

    def test_a_run_in_two_files(self):
        self.put('a.ts', f"import {{ x }} from './x'\n// {RUN}\n{RUN}\n")
        self.put('b.ts', f'const own = 1\n{RUN}\n')
        self.put('c.ts', f'// only said in a comment: {RUN}\n/* {RUN} */\nconst c = 1\n')
        self.put('d.ts', ' '.join(f'b{i} = g{i}({i});' for i in range(10)))
        self.put('__tests__/e.test.ts', RUN)
        places, n = scan.copied(self.root, ('.ts',))
        self.assertEqual(n, 4)
        self.assertEqual([(os.path.basename(p), line) for p, line, _ in places], [('a.ts', 3), ('b.ts', 2)])
        self.assertIn('also in b.ts', places[0][2])

    def test_the_same_twice_in_one_file_is_not_a_copy_of_another(self):
        self.put('a.go', f'{RUN}\n{RUN}\n')
        self.assertEqual(scan.copied(self.root, ('.go',)), ([], 1))

    def test_an_entry_counts_while_its_code_stands(self):
        self.put('console/src/x.ts', 'a\nexport function late(')
        entry = {'file': 'console/src/x.ts', 'what': 'whether it is late'}
        lst = self.put('console/page-logic.json', json.dumps({'entries': [
            {**entry, 'id': 'late', 'mark': 'export function late(', 'api': 'x.go'}, {**entry, 'id': 'gone', 'mark': 'export function gone('},
            {**entry, 'id': 'no-file', 'file': 'console/src/none.ts', 'mark': 'x'}]}))
        places, n = scan.page_logic(lst)
        self.assertEqual((len(places), places[0][1], n), (1, 2, 3))
        self.assertIn('late: whether it is late (the platform has it: x.go)', places[0][2])

    def test_the_list_is_whole(self):
        entries = json.load(open(os.path.join(PLATFORM, 'console', 'page-logic.json'), encoding='utf-8'))['entries']
        self.assertEqual(len(entries), len({e['id'] for e in entries}))
        for e in entries:
            self.assertTrue(e['file'].startswith('console/src/') and e['mark'] and e['what'], e['id'])
            if e.get('api'):
                path = e['api'].split(':')[0]
                self.assertTrue(os.path.isfile(os.path.join(PLATFORM, 'api', 'internal', path)), path)


if __name__ == '__main__':
    unittest.main()
