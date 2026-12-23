import json
import os
import sys
import tempfile
import unittest
from types import SimpleNamespace as N

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import feed


class FeedTest(unittest.TestCase):
    def test_lines(self):
        for given, want in (
            (("igorek отыскал элитры", None, None, None), ("igorek", "отыскал элитры", "other")),
            (("Ann свершил подвиг!", "Романтический ужин", "Сведите пару животных", "✦ Достижение разблокировано"), ("Ann", "свершил подвиг: «Романтический ужин»", "adv")),
            (("Dark_ - последний полёт оказался слишком низким", None, None, None, feed.DEATH), ("Dark_", "- последний полёт оказался слишком низким", "death")),
            (("_ShadowRide_ пал от руки genqri", None, None, None, feed.DEATH), ("_ShadowRide_", "пал от руки genqri", "death")),
            ((None, "Реликвия Края", "**Prince_Z** узрел редчайшее из чудес!", "✦ Драконье яйцо"), ("Prince_Z", "узрел редчайшее из чудес: драконье яйцо", "other")),
            (("Ann одолел чудовище", None, "**Визера**", None), ("Ann", "одолел чудовище: визера", "other")),
            (("Ann впервые ступает на земли ТотемКрафта!", None, None, "Добро пожаловать!"), ("Ann", "впервые ступает на земли ТотемКрафта", "other")),
            (("Ann поймал рыбу", None, "**Треска** • **Вес:** 0.8 кг", "Обычный улов"), ("Ann", "поймал рыбу: треска, 0,8 кг", "fish")),
            (("Ann поймал легендарную рыбу", "Трофейный лосось", "**Вес:** 11.6 кг\n**Биом:** Река", "⭐ Легендарный улов!"), ("Ann", "поймал легендарную рыбу: трофейный лосось, 11,6 кг", "fish")),
            (("Ann поймал сокровище", None, "**Зачарованную книгу**", None), ("Ann", "поймал сокровище: зачарованную книгу", "fish")),
            ((None, None, "просто текст", None), None), (("Ann", None, None, None), None), ((None, None, None, None), None)):
            self.assertEqual(feed.line(*given), want)

    def test_file(self):
        with tempfile.TemporaryDirectory() as d:
            f = feed.Feed(os.path.join(d, "events.json"))
            e = N(author=N(name="Ann отыскал элитры"), title=None, description=None, footer=N(text=None), color=None)
            self.assertTrue(f.add(5, 100.7, e)); self.assertFalse(f.add(5, 100, e)); self.assertFalse(f.add(6, 1, None))
            for i in range(10, 10 + feed.KEEP):
                f.add(i, 200, e)
            f.write()
            got = json.load(open(f.file, encoding="utf8"))
            self.assertEqual((len(got["items"]), got["items"][0][0]), (feed.KEEP, 10)); self.assertGreater(got["at"], 10 ** 9)

    def test_talk(self):
        with tempfile.TemporaryDirectory() as d:
            f = feed.Feed(os.path.join(d, "events.json"))
            self.assertTrue(f.talk(1, 100, " Ann \n Lee ", "**привет**\nвсем <:kek:123> `код` ||тайна||"))
            self.assertEqual(f.items[1], [1, 100, "Ann Lee", "привет всем :kek: код тайна", "talk"])
            self.assertTrue(f.talk(2, 100, "Ann", "", 1)); self.assertEqual(f.items[2][3], "(картинка)"); self.assertFalse(f.talk(3, 100, "Ann", " "))
            self.assertTrue(f.drop([1, 99])); self.assertFalse(f.drop([99])); self.assertFalse(f.talk(1, 100, "Ann", "снова"), "удалённое не вернётся")
            f._put([4, 1, "Ann", "отыскал элитры", "other"], feed.KEEP)
            for i in range(10, 10 + feed.SAID_KEEP):
                f.talk(i, 200, "Bob", "слово")
            f.write(); got = json.load(open(f.file, encoding="utf8"))
            self.assertEqual((got["gone"], len(got["items"]), got["items"][0][0]), ([1], feed.SAID_KEEP + 1, 4))


if __name__ == "__main__":
    unittest.main()
