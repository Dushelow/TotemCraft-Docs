"""Проверка данных для маршрутов: python test_tc_ways.py"""
import io, unittest
from unittest import mock
import tc_ways as w


class Case(unittest.TestCase):
    def test_road_with_gaps_is_one(self):
        self.assertEqual(w.runs({(x, 0) for x in range(200) if x % 40 > 10}), [[0, 11, 199]])
    def test_far_pieces_are_two(self):
        self.assertEqual(len(w.runs({(x, 0) for x in list(range(40)) + list(range(100, 160))})), 2)
    def test_short_ice_is_not_road(self): self.assertEqual(w.runs({(x, 5) for x in range(8)}), [])
    def test_portal_blocks_join(self): self.assertEqual(len(w.groups([(0, 60, 0), (1, 60, 0), (0, 61, 0), (50, 60, 0)])), 2)
    def test_land_byte(self):
        p = w.pack({(-625, -625): (16, 62), (-624, -625): (16, 62), (-625, -624): (16, 62), (-624, -624): (16, 62)})
        self.assertEqual((len(p), p[0] >> 6, 40 + (p[0] & 63) * 4), (625 * 625, 3, 64)); self.assertEqual(p[1] >> 6, 3)   # чего нет в мире, считаем водой
    def test_no_metro_keeps_old_file(self):
        with mock.patch.object(w, 'metro', lambda: []), mock.patch.object(w, 'portals', lambda P: {}), self.assertRaises(SystemExit): w.ways([])
    def test_empty_world_keeps_old_file(self):
        with mock.patch.object(w, 'heights', lambda a, b: {}), mock.patch.object(w.time, 'sleep', lambda s: None), self.assertRaises(SystemExit): w.land()
    def test_places_from_site(self):
        r = io.BytesIO(b'[{"id":"a","x":1,"z":-2,"lishnee":"<b>"}]')
        with mock.patch.object(w.urllib.request, 'urlopen', lambda q, timeout: r): self.assertEqual(w.places(), [{'id': 'a', 'x': 1, 'z': -2}])


if __name__ == '__main__': unittest.main()
