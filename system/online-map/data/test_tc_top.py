"""Проверка страницы рекордов: python test_tc_top.py"""
import contextlib, io, os, sqlite3, unittest
import tc_data as t, tc_days as d, tc_top as p
from test_tc_data import Base
from test_tc_days import st

UID = [f"{i:08x}-0000-3000-8000-000000000000" for i in range(8)]
NAME = ["Ann", "Bob", "Cat", "Dan", "Eve", "Fox", "Boss", "Zoe"]     # Boss скрыт настройкой

class Top(Base):
    def setUp(self):
        super().setUp(); self.log = io.StringIO(); o = contextlib.redirect_stdout(self.log); o.__enter__(); self.addCleanup(o.__exit__, None, None, None); os.makedirs(self.d + "/srv/w/players/advancements"); os.makedirs(self.d + "/srv/plugins/SimpleClans")
        for u, n in zip(UID, NAME): self.put(f"plugins/Essentials/userdata/{u}.yml", f"last-account-name: {n}\n"); self.put(f"w/players/stats/{u}.json", {"stats": st(1)})
        c = sqlite3.connect(self.d + "/srv/plugins/SimpleClans/SimpleClans.db"); c.execute("CREATE TABLE sc_clans (tag, name)"); c.execute("CREATE TABLE sc_players (name, tag)"); c.execute("INSERT INTO sc_clans VALUES ('aa', 'Alpha')"); c.executemany("INSERT INTO sc_players VALUES (?, ?)", [("Ann", "aa"), ("Bob", "aa"), ("Cat", "")]); c.commit(); c.close()
    def snap(self, day, hours, **k): d.put(day, {u: st(h, **k) for u, h in zip(UID, hours)}, 0)
    def top(self): return t.read_json(t.pub("top.json"))
    def test_months(self):
        self.snap("2026-10-31", [1] * 8); self.snap("2026-11-20", [2, 3, 4, 5, 6, 7, 99, 1]); p.main("2026-11-20"); m = self.top()["months"]
        self.assertEqual([(x["id"], x["closed"]) for x in m], [("2026-11", False)]); self.assertEqual(m[0]["cards"][0]["top"][:2], [["Fox", 6], ["Eve", 5]], "скрытого нет, Zoe не играла")
        self.assertEqual(self.top()["clans"], {"month": "2026-11", "rows": [["Alpha", 3, 0, 0]]})
        self.snap("2026-12-01", [20, 3, 4, 5, 6, 7, 99, 1]); p.main("2026-12-01"); m = self.top()["months"]; self.assertEqual([(x["id"], x["closed"]) for x in m], [("2026-11", True)]); self.assertEqual(m[0]["cards"][0]["top"][0], ["Ann", 19]); self.assertTrue(self.top()["clans"]["rows"], "таблица кланов не пропадает первого числа")
        self.snap("2026-12-05", [21, 9, 9, 9, 9, 9, 99, 9]); p.main("2026-12-05"); m = self.top()["months"]; self.assertEqual([x["id"] for x in m], ["2026-12", "2026-11"]); self.assertEqual(m[1]["cards"][0]["top"][0], ["Ann", 19], "закрытый месяц не меняется"); self.assertEqual(m[0]["cards"][0]["top"][0], ["Zoe", 8])
    def test_missed_first_day(self):
        self.snap("2026-11-02", [1] * 8); self.snap("2026-11-30", [5] * 8); p.main("2026-12-01"); self.assertFalse(self.top()["months"][0]["closed"], "ждём снимок"); p.main("2026-12-04"); self.assertTrue(self.top()["months"][0]["closed"])
    def test_few_people(self): self.snap("2026-10-31", [1] * 8); self.snap("2026-11-20", [5, 5, 5, 1, 1, 1, 1, 1]); p.main("2026-11-20"); self.assertEqual(self.top()["months"], [], "трое это не соревнование")
    def test_ranks(self):
        self.snap("2026-11-20", [2, 9, 4, 5, 6, 7, 99, 1]); p.main("2026-11-20"); r = t.read_json(t.pub("ranks.json")); self.assertEqual(r["top"]["hours"][:2], [["Bob", 9], ["Fox", 7]]); self.assertNotIn("Boss", str(r)); self.assertIn("Zoe", r["skins"])
    def test_odd_one_each(self):
        s = {u: st(5, jump=10 + i, bell_ring=5) for i, u in enumerate(UID)}; s[UID[0]] = st(5, jump=9000, bell_ring=900, fish_caught=9999); o = p.odd(s, {}, lambda u: NAME[UID.index(u)]); self.assertEqual([x[0] for x in o if x[3] == "Ann"], ["Кузнечик"]); self.assertEqual(len({x[3] for x in o}), len(o))
    def test_nothing(self): p.main("2026-11-20"); self.assertFalse(os.path.exists(t.pub("top.json"))); self.assertIn("снимков нет", self.log.getvalue())
    def test_no_clan_base(self): os.remove(self.d + "/srv/plugins/SimpleClans/SimpleClans.db"); self.snap("2026-10-31", [1] * 8); self.snap("2026-11-20", [5] * 8); p.main("2026-11-20"); self.assertTrue(self.top()["months"]); self.assertEqual(self.top()["clans"].get("rows"), [])

if __name__ == "__main__": unittest.main()
