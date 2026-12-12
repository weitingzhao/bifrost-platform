"""ask.py: the class and the domain a question opens.

The Owner's own sentences are named by their record (owner_said id) and never written here (the repository is public).
Their words are read from the file OWNER_SAID names, a JSON list of {message_id, text}; without it those cases skip.
"""
import json
import os
import pathlib
import unittest

import ask

REG = ask.registry()
SAID = {  # owner_said id: the classes it asks for, in the order it asks
    'd6ec5d05': 'build', '2775ec6a': 'health', '04361562': 'health', '910de240': 'health', 'f18fbe71': 'health',
    '318cf32d': 'health', '3e240c65': 'health', '1e872f5b': 'health', 'b63a9be7': 'health', 'fda6474a': 'build',
    '9d9f5298': 'health', '3439e660': 'health', 'fedfa9ae': 'health build', '32354024': 'health', '421d012c': 'now build',
    '06746d22': 'now', '8c850f52': 'build now', '37f9a2f3': 'build now', 'a4bbf48a': 'build', '562a39df': 'health',
    '1d4a7020': 'health', 'bf4e90f5': 'health', '1a6b7ed3': 'build', '6b0eae75': 'now', 'd852d43a': 'build',
    'd8405f92': 'build', '7cfacc84': 'build', '5f08e18b': 'build', '31cfac34': 'build', 'f7553721': 'build',
    'f005e9ce': 'build', 'a9c1f2fc': 'build', '36a4d2de': 'health', '53dcf4cc': 'now health', '19367bfb': 'now',
    '8ef62fad': 'build', '43908df6': '', 'c0cd4f23': '', '90c2f72a': '',
    # Not asked of a page: how to do a thing, what the reader would do, a request.
    '11a4270a': '', '6af715ff': '', '7b2176c1': '', 'ceb09bc6': '', '7096061d': '', 'c3e74484': '', 'e16ec8b5': '',
    'bfa92251': '', '9b1d6b08': '', 'e586520c': '', '9275e218': '',
}
SEATS = {  # the thread a sentence was said to: its seat, and the domain its page is of (None: all of them)
    'local_7de640c4': ('3-4-verify-release-ci', 'ci'), 'local_74255995': ('3-4-verify-release-ci', 'ci'),
    'local_27485a24': ('11-station', 'station'), 'local_9f9e1202': ('sdk-map-ui', 'ui'),
    'local_51a4cfcc': ('0-foundation-decouple', 'foundation'), 'local_716b8924': ('ui-chief', 'ui'),
}
NAMED = {'19367bfb': 'bus', '53dcf4cc': 'ui'}  # the sentence names another domain than its seat's


class Said(unittest.TestCase):
    @unittest.skipUnless(os.environ.get('OWNER_SAID'), 'OWNER_SAID names no file')
    def test_the_owners_own_sentences(self):
        rows = json.loads(pathlib.Path(os.environ['OWNER_SAID']).read_text(encoding='utf-8'))
        for said, want in SAID.items():
            text = next(r['text'] for r in rows if r['message_id'].startswith(said))
            with self.subTest(said):
                self.assertEqual(ask.classes_in(REG, text), want.split())

    @unittest.skipUnless(os.environ.get('OWNER_SAID'), 'OWNER_SAID names no file')
    def test_the_domain_each_of_them_opens(self):
        rows = json.loads(pathlib.Path(os.environ['OWNER_SAID']).read_text(encoding='utf-8'))
        asked = 0
        for said, want in SAID.items():
            row = next(r for r in rows if r['message_id'].startswith(said))
            seat, own = SEATS.get(row['thread'].split('-')[0], ('', None))
            if not want or not (seat or said in NAMED):
                continue
            asked += 1
            with self.subTest(said):
                self.assertEqual(ask.ask(REG, row['text'], seat)[1], NAMED.get(said, own))
        self.assertGreaterEqual(asked, 20)


class Five(unittest.TestCase):
    """m_01M9EMFWD8: five kinds asked of one domain open five classes of it."""
    ASKS = {'now': '现在在做什么', 'health': '状态怎么样', 'build': '做到哪了', 'debt': '有什么债', 'history': '说的做到了吗，有没有用'}

    def test_five_questions_five_pages_of_the_seats_own_domain(self):
        for seat, dom in (('3-4-verify-release-ci', 'ci'), ('6-compute', 'compute'), ('0-2-catalog', 'foundation')):
            got = [ask.ask(REG, t, seat) for t in self.ASKS.values()]
            self.assertEqual([g[2] for g in got], list(self.ASKS), seat)
            self.assertEqual({g[1] for g in got}, {dom}, seat)
            self.assertEqual(len({g[0] for g in got}), 5, seat)

    def test_the_words_name_another_domain(self):
        self.assertEqual(ask.ask(REG, 'Compute 怎么样', '3-4-verify-release-ci')[1:], ('compute', 'health'))

    # m_01M9FPZD8G: it opened the domain at no class. The count of releases is on Health (main to PROD), not on History.
    def test_how_often_it_was_released_is_on_health(self):
        self.assertEqual(ask.ask(REG, 'CI 这周发了几次')[1:], ('ci', 'health'))

    def test_every_domain_is_heard_by_its_own_name(self):
        for d in REG['domains']:
            self.assertEqual((ask.domain_in(REG, d['name'] + ' 怎么样') or {}).get('id'), d['id'])

    def test_a_temporary_seat_is_its_inviters_and_one_with_no_domain_opens_all(self):
        self.assertEqual(ask.ask(REG, '做到哪了', 'temp-x', '6-compute')[1], 'compute')
        self.assertEqual(ask.ask(REG, '状态怎么样', 'company-coordinator'), ('#brief?lead=health', None, 'health'))
        self.assertEqual(ask.ask(REG, '状态怎么样', 'no-such-seat')[0], '#brief?preset=plan&line=no-such-seat')

    def test_a_block_of_no_class_says_why(self):
        self.assertTrue(ask.unclassed(REG))
        self.assertEqual([x for x in ask.unclassed(REG) if x.endswith('no reason said')], [])

    # sdk-audit m_01M9KQAW (12-11): the groups are of the map's domains only; the Map is in Foundation, Metrics in Bus.
    def test_no_class_heard_is_all_of_them(self):
        self.assertEqual(ask.ask(REG, '看看 Map', ''), ('#brief?preset=foundation&line=0-foundation-decouple', 'foundation', None))


if __name__ == '__main__':
    unittest.main()
