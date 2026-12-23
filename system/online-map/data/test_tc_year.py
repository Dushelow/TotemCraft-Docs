"""Проверка итогов года: python test_tc_year.py"""
import contextlib, io, json, os, unittest
import tc_data as t, tc_days as d, tc_news as n, tc_year as y
from test_tc_data import Base, U
from test_tc_days import st

NAMES = {"adv": {"minecraft:nether/ride_strider": ["Двуногая лодка", ""], "minecraft:x/rare": ["Редкость", ""]}, "mobs": {"zombie": "Зомби"}, "things": {"stone": "Камень"}}
UID = [f"{i:08x}-0000-3000-8000-000000000000" for i in range(60)]

class Count(unittest.TestCase):
    def run_year(self, stats, got=(), seen=None, nick=None): return y.count("2025-12-28", "2026-12-28", stats, sorted(got), seen or {}, nick or (lambda u: "P" + u[6:8]), NAMES)
    def test_difference(self):
        a = {"minecraft:custom": {"minecraft:play_time": 100, "minecraft:deaths": 5, "minecraft:time_since_death": 90}, "minecraft:mined": {"minecraft:stone": 3}}
        b = {"minecraft:custom": {"minecraft:play_time": 160, "minecraft:deaths": 5, "minecraft:time_since_death": 150}, "minecraft:mined": {"minecraft:stone": 1, "minecraft:dirt": 4}}
        self.assertEqual(y.minus(b, a), {"minecraft:custom": {"minecraft:play_time": 60, "minecraft:time_since_death": 60}, "minecraft:mined": {"minecraft:dirt": 4}}); self.assertEqual(y.minus(b, {}), b); self.assertEqual(y.minus(b, b), {}); self.assertEqual(y.minus({"minecraft:custom": None}, a), {})
    def test_titles(self):
        stats = {u: st(10 + i, fish_caught=i * i, jump=5000 if i == 3 else 10) for i, u in enumerate(UID[:40])}; stats[UID[50]] = st(1, fish_caught=99999); r = self.run_year(stats); P = r["people"]
        self.assertEqual(r["titles"][P[UID[3]]["t"][0]][0], "Кузнечик"); self.assertEqual(P[UID[39]]["t"][1], 1); self.assertNotIn("t", P[UID[50]], "час игры: не соревнуется"); self.assertNotIn("r", P[UID[50]])
        self.assertTrue(all(0 <= p["t"][2] < 100 and p["t"][1] <= y.PLACE for p in P.values() if "t" in p)); self.assertEqual(P[UID[39]]["r"], 1)
    def test_small_server(self):
        r = self.run_year({u: st(10 + i, fish_caught=i) for i, u in enumerate(UID[:5])}); self.assertFalse([p for p in r["people"].values() if "t" in p], "первое место из пяти титула не даёт"); self.assertEqual(r["total"]["people"], 5)
    def test_guests_and_unknown(self):
        s = st(5, deaths=2); s["minecraft:mined"] = {"minecraft:из_27.1": 900, "minecraft:stone": 5}; s["minecraft:killed_by"] = {"minecraft:неведомое": 3}; r = self.run_year({UID[0]: s, UID[1]: {"minecraft:custom": {"minecraft:play_time": 100}}, UID[2]: {}}, got=[("2026-02-01", "10:00", "minecraft:из/27.1", UID[0])])
        p = r["people"][UID[0]]; self.assertEqual(p["bt"], [["Камень", 5]]); self.assertNotIn("db", p); self.assertNotIn("a", p); self.assertEqual(list(r["people"]), [UID[0]])
    def test_year_borders(self):
        K, X = "minecraft:nether/ride_strider", "minecraft:x/rare"; got = [("2025-12-27", "1", X, UID[0]), ("2026-05-01", "1", K, UID[0]), ("2026-12-28", "1", X, UID[0]), ("2026-05-01", "1", K, UID[1])]; p = self.run_year({UID[0]: st(5)}, got)["people"][UID[0]]; self.assertEqual((p["a"], p["ar"]), (1, ["Двуногая лодка", 2]))
    def test_hidden(self): self.assertEqual(self.run_year({UID[0]: st(5), UID[1]: st(6)}, nick=lambda u: "" if u == UID[0] else "A")["people"].keys(), {UID[1]})

class Life(Base):
    """Три года подряд на выдуманном сервере"""
    def setUp(self):
        super().setUp(); self.log = io.StringIO(); o = contextlib.redirect_stdout(self.log); o.__enter__(); self.addCleanup(o.__exit__, None, None, None); os.makedirs(self.d + "/srv/w/players/advancements")
        for i, name in enumerate(["Ann", "Bob", "Boss", "Zoe"]): self.put(f"plugins/Essentials/userdata/{U[i]}.yml", f"last-account-name: {name}\n")
    def snap(self, day, **h): d.put(day, {U[int(k[1:])]: st(v) for k, v in h.items()}, 0)
    def pub(self, year): return t.read_json(t.pub(f"year-{year}.json"))
    def test_years(self):
        self.snap("2026-12-20", p0=50); y.close("2026-12-27"); y.publish(); self.assertFalse(os.path.exists(t.pub("years.json")), "рано")
        self.snap("2026-12-28", p0=60, p1=10, p2=5); y.close("2026-12-28"); y.publish(); one = self.pub(2026); self.assertEqual({k: v["m"] for k, v in one["people"].items()}, {"Ann": 3600, "Bob": 600}, "скрытого нет"); self.assertEqual(one["total"]["hours"], 75)
        frozen = open(y.shelf("2026.json"), "rb").read(); self.snap("2027-12-28", p0=61, p1=10, p2=5, p3=40); y.close("2027-12-28"); y.publish()
        self.assertEqual({k: v["m"] for k, v in self.pub(2027)["people"].items()}, {"Zoe": 2400, "Ann": 60}, "другие люди, Bob не играл"); self.assertEqual(open(y.shelf("2026.json"), "rb").read(), frozen); self.assertEqual(t.read_json(t.pub("years.json"))["years"], [2026, 2027])
        self.put("plugins/Essentials/userdata/" + U[0] + ".yml", "last-account-name: Anna\n"); self.put("plugins/AdvancedBanX/data/storage.script", "INSERT INTO PUNISHMENTS VALUES(1,'Bob','x1','r','op','BAN',1,-1,'')\n"); y.publish(); self.assertEqual(list(self.pub(2026)["people"]), ["Anna"], "новый ник, забаненного нет")
    def test_early(self):
        go = lambda day: (y.close(day), y.publish(y.draft(day)))
        self.snap("2026-12-20", p0=50); go("2026-12-20"); self.assertFalse(os.path.exists(t.pub("years.json")), "рано")
        go("2026-12-21"); one = self.pub(2026); self.assertTrue(one["draft"]); self.assertEqual(one["people"]["Ann"]["m"], 3000); self.assertFalse(os.listdir(y.shelf()), "год не закрыт")
        self.snap("2026-12-22", p0=55); go("2026-12-22"); self.assertEqual(self.pub(2026)["people"]["Ann"]["m"], 3300, "пересчитано")
        go("2026-12-28"); self.assertEqual(t.read_json(t.pub("years.json"))["years"], [2026], "снимка за 28.12 нет: прежние итоги не пропадают")
        self.snap("2026-12-28", p0=60); go("2026-12-29"); self.assertNotIn("draft", self.pub(2026)); self.assertEqual(self.pub(2026)["people"]["Ann"]["m"], 3600); go("2027-06-01"); self.assertEqual(self.pub(2026)["people"]["Ann"]["m"], 3600)
        self.snap("2027-12-21", p0=70); go("2027-12-21"); self.assertEqual(t.read_json(t.pub("years.json"))["years"], [2026, 2027]); self.assertEqual(self.pub(2027)["people"]["Ann"]["m"], 600, "второй год: только разница")
    def test_server_was_down(self):
        self.snap("2026-12-26", p0=60); y.close("2026-12-28"); self.assertFalse(os.listdir(y.shelf()), "ждём снимок"); y.close("2026-12-31"); self.assertEqual(os.listdir(y.shelf()), ["2026.json"])
    def test_no_snapshot(self): y.close("2027-01-20"); self.assertFalse(os.listdir(y.shelf())); self.assertIn("нет снимка", self.log.getvalue()); y.publish(); self.assertFalse(os.path.exists(t.pub("years.json")))
    def test_broken_shelf(self):
        self.snap("2026-12-28", p0=60); y.close("2026-12-28"); y.publish(); good = self.pub(2026)
        with open(y.shelf("2026.json"), "w") as f: f.write("{")
        y.publish(); self.assertEqual(self.pub(2026), good, "на сайте остаётся прежний")
    def test_no_network_for_skins(self):
        self.snap("2026-12-28", p0=60); y.close("2026-12-28"); asked = []; keep = t.Skins._file; t.Skins._file = lambda s, x: asked.append(x); self.addCleanup(setattr, t.Skins, "_file", keep); self.addCleanup(setattr, y, "SKINS", y.SKINS); y.SKINS = -1
        from test_tc_data import skin
        self.put("plugins/SkinsRestorer/skins/own.customskin", {"value": skin("a" * 64)}); self.put(f"plugins/SkinsRestorer/players/{U[0]}.player", {"skinIdentifier": {"identifier": "own"}}); y.publish(); self.assertEqual(asked, []); self.assertTrue(self.pub(2026)["people"]["Ann"]["s"][0].startswith("def-")); y.SKINS = 9; y.publish(); self.assertEqual(len(asked), 1)

if __name__ == "__main__": unittest.main()
