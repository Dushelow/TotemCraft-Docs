"""python test_map_watch.py: логика оповещений без сети."""
import unittest

from map_watch import decide, good


def site(*wait, places=1):
    return {'format': 1, 'places': [{'id': 'a'}] * places, 'queue': [{'id': i, 'status': 'wait'} for i in wait]}


class Watch(unittest.TestCase):
    def test_new_request_once(self):
        s, say = decide({}, site('u1'))
        self.assertEqual(len(say), 1)
        s, say = decide(s, site('u1'))
        self.assertEqual(say, [])
        s, say = decide(s, site('u1', 'u2'))
        self.assertIn('Новых заявок на карту сайта: 1. Всего ждут решения владельца: 2.', say)

    def test_down_and_up_once(self):
        s, sent = {'seen': ['u1']}, []
        for _ in range(6):
            s, say = decide(s, None)
            sent += say
        self.assertEqual(len(sent), 1)
        s, say = decide(s, site('u1'))
        self.assertEqual(say, ['Сайт totemcraft.net снова работает.'])

    def test_short_failure_is_silent(self):
        s, a = decide({}, None)
        s, b = decide(s, None)
        s, c = decide(s, site())
        self.assertEqual(a + b + c, [])

    def test_bad_copy(self):
        self.assertTrue(good(site()))
        for bad in (None, [], {}, site(places=0), {'format': 2, 'places': [1], 'queue': []}):
            self.assertFalse(good(bad))


if __name__ == '__main__':
    unittest.main()
