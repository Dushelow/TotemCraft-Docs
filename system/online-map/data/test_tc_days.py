"""Проверка снимков на выдуманном сервере: python test_tc_days.py"""
import contextlib, datetime, gzip, io, json, os, sys, tarfile, unittest
from unittest import mock
import tc_data as t, tc_days as d
from test_tc_data import Base, U

def st(hours=1, **k):
    c = {"minecraft:play_time": hours * 72000}; c.update({"minecraft:" + n: v for n, v in k.items() if n != "mined"})
    return {"minecraft:custom": c, "minecraft:mined": {"minecraft:stone": k.get("mined", 0)}}

class DaysTest(Base):
    def setUp(self):
        super().setUp(); o = contextlib.redirect_stdout(io.StringIO()); o.__enter__(); self.addCleanup(o.__exit__, None, None, None)
    def world(self, **k):
        for f in os.listdir(self.d + "/srv/w/players/stats"): os.remove(self.d + "/srv/w/players/stats/" + f)
        for i, s in k.items(): self.put(f"w/players/stats/{U[int(i[1:])]}.json", s if isinstance(s, str) else {"stats": s})
    def test_save_and_diff(self):
        self.world(p0=st(10, mined=5)); d.save("2026-12-01"); self.world(p0=st(12, mined=9), p1=st(3)); d.save("2026-12-02")
        a, b = d.load("2026-12-01")["stats"], d.load("2026-12-02")["stats"]
        self.assertEqual(d.grown("hours", a, b), {U[0]: 2, U[1]: 3}); self.assertEqual(d.grown("mined", a, b), {U[0]: 4}); self.assertEqual(d.grown("hours", b, a), {}, "убыль не показываем")
        self.assertFalse(os.path.exists(t.pub("days")), "наружу не отдаём")
    def test_same_day_again(self):
        self.world(p0=st(1)); d.save("2026-12-01"); self.world(p0=st(2)); d.save("2026-12-01"); self.assertEqual(d.days(), ["2026-12-01"]); self.assertEqual(d.played(d.load("2026-12-01")["stats"]), 144000)
    def test_lost_statistics(self):
        self.world(p0=st(100), p1=st(50)); d.save("2026-12-01")
        for w in ({}, {"p0": st(100)}, {"p0": st(10), "p1": st(50)}):
            self.world(**w)
            with self.assertRaises(SystemExit): d.save("2026-12-02")
        self.assertEqual(d.days(), ["2026-12-01"]); d.save("2026-12-02", True); self.assertEqual(len(d.days()), 2, "человек проверил и велел записать")
    def test_broken_player_file(self):
        self.world(p0=st(100), p1=st(1)); d.save("2026-12-01"); self.world(p0=st(101), p1="{\"stats\":"); d.save("2026-12-02")
        self.assertEqual(set(d.load("2026-12-02")["stats"]), {U[0], U[1]}, "взяли прошлое значение")
        self.world(p0=st(102), p1="[]"); d.save("2026-12-03"); self.assertEqual(len(d.load("2026-12-03")["stats"]), 2)
    def test_broken_snapshot(self):
        self.world(p0=st(1)); d.save("2026-12-01"); d.save("2026-12-02")
        with open(d.file_of("2026-12-02"), "r+b") as f: f.truncate(30)
        self.assertIsNone(d.load("2026-12-02")); self.assertEqual(d.near("2026-12-02", back=3), "2026-12-01"); self.assertIsNone(d.near("2026-12-20", back=3)); d.save("2026-12-03")
        open(d.folder() + "/мусор.json.gz", "w").close(); self.assertEqual(d.days(), ["2026-12-01", "2026-12-02", "2026-12-03"])
    def test_keep(self):
        one = datetime.date(2026, 1, 1); s = {U[0]: st(1)}
        for i in range(0, 720):
            if i % 365 not in (31, 32): d.put((one + datetime.timedelta(i)).isoformat(), s, 0)      # 1 и 2 февраля сервер лежал
        d.trim("2027-12-22"); have = d.days(); old = [x for x in have if x < "2027-09-13"]
        self.assertTrue({"2026-01-01", "2026-03-01", "2026-12-28", "2027-01-01"} <= set(old)); self.assertTrue({"2026-01-31", "2026-02-03"} & set(old), "вместо первого числа ближайший"); self.assertLess(len(old), 32); self.assertEqual(len([x for x in have if x >= "2027-09-13"]), 100)
        d.trim("2027-12-22"); self.assertEqual(d.days(), have, "второй раз ничего не удаляет")
    def test_add(self):
        b = io.BytesIO()
        with tarfile.open(fileobj=b, mode="w:gz") as z:
            for n, x in ((f"2025/players/stats/{U[0]}.json", {"stats": st(7)}), (f"2025/players/stats/{U[1]}.json", []), ("2025/players/stats/../../x.json", {"stats": st(7)}), (f"2025/players/advancements/{U[2]}.json", {"stats": st(7)})):
                raw = json.dumps(x).encode(); i = tarfile.TarInfo(n); i.size = len(raw); z.addfile(i, io.BytesIO(raw))
        with mock.patch.object(sys, "stdin", mock.Mock(buffer=io.BytesIO(b.getvalue()))): d.add("2026-11-30")
        self.assertEqual(set(d.load("2026-11-30")["stats"]), {U[0]})
        with self.assertRaises(SystemExit): d.add("2026-11-30")

if __name__ == "__main__": unittest.main()
