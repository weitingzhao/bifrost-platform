"""ui_api_direct counts code that writes /api/v1, not words about it (12-08 baseline)."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scan  # noqa: E402


class DirectLines(unittest.TestCase):
    def test_comments_and_the_test_helpers_are_left_out(self):
        with tempfile.TemporaryDirectory() as root:
            os.makedirs(os.path.join(root, 'pages'))
            os.makedirs(os.path.join(root, 'test'))
            with open(os.path.join(root, 'pages', 'a.ts'), 'w') as f:
                f.write("// GET /api/v1/x\n/**\n * GET /api/v1/y\n */\nconst p = '/api/v1/z' // read\nconst u = 'http://h/a//b'\n")
            with open(os.path.join(root, 'test', 'engineAnswers.ts'), 'w') as f:
                f.write("const A = '/api/v1/a'\n")
            got = [(os.path.relpath(p, root), n) for p, n in scan.direct_lines(root, True)]
            self.assertEqual(got, [(os.path.join('pages', 'a.ts'), 5)])


if __name__ == '__main__':
    unittest.main()
