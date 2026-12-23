"""Проверка новостей: python test_tc_news.py. Обычные случаи по одному и тысяча случайных поломок подряд."""
import contextlib, datetime, io, os, random, re, unittest
import tc_data as t, tc_days as d, tc_news as n
from test_tc_data import Base, U
from test_tc_days import st

DAY = "2026-12-22"
ADV = {f"a{i}": [f"Дело {i}", f"Сделайте {i}"] for i in range(12)}
NAME = {f"u{i}": f"Player{i}" for i in range(60)}
def m(**k): return {**{x: 0 for x in d.METER}, **k}
def base(add=0): return {f"u{i}": m(hours=30 + i / 10, mined=1000 * i + add, km=5 * i) for i in range(40)}
def make(day=DAY, **k):
    k = {"meters": {DAY: base(), n.shift(DAY, 1): base()}, "adv": ADV, "nick": lambda u: NAME.get(u, ""), "got": [("2026-01-05", "10:00", f"a{i}", f"u{i}") for i in range(8)], **k}
    return n.News(day, **k)
def every(o): return [o["lead"]] + o["rows"]
def kinds(o): return [i["k"] for i in every(o)]

class Case(unittest.TestCase):
    def test_usual_day(self):
        after = base(); after["u50"] = m(hours=1.2); after["u3"]["hours"] = 100.5
        o = make(meters={DAY: base(), n.shift(DAY, 1): after}, got=[("2026-01-05", "10:00", "a1", "u1"), (DAY, "13:00", "a1", "u50"), (DAY, "14:00", "a2", "u5")]).compose()
        self.assertEqual((o["lead"]["k"], o["lead"]["n"]), ("first", "Player5")); self.assertIn("new", kinds(o)); self.assertEqual([i["n"] for i in o["rows"] if i["k"] == "rank"], ["Player3"]); self.assertIn("round", [i["k"] for i in make(meters={DAY: base(), n.shift(DAY, 1): after}).of_day(DAY)])
        self.assertIn("впервые на сервере, час в игре и 1 достижение", [i["x"] for i in every(o) if i["k"] == "new"][0])
    def test_no_newbies(self):
        o = make(got=[("2026-01-05", "10:00", "a1", "u1"), (DAY, "14:00", "a1", "u5")]).compose()
        self.assertEqual(o["lead"]["k"], "rare"); self.assertNotIn("new", kinds(o)); self.assertGreaterEqual(len(o["rows"]), 3)
    def test_no_achievements(self):
        after = base(); after["u7"]["mined"] += 20000
        o = make(meters={DAY: base(), n.shift(DAY, 1): after}).compose(); self.assertEqual((o["lead"]["k"], o["lead"]["n"]), ("best", "Player7")); self.assertIn("20\u00a0000 добытых блоков за день", o["lead"]["x"])
    def test_nobody_yesterday(self):
        two = n.shift(DAY, -2); o = make(got=[("2026-01-05", "10:00", "a1", "u1"), (two, "14:00", "a2", "u5")]).compose()
        self.assertEqual((o["lead"]["k"], o["lead"]["d"]), ("first", two), "берём позавчерашнее со своей датой")
    def test_nobody_for_weeks(self):
        leads = []; old = []
        for i in range(20):
            o = make(n.shift("2027-03-01", i), old=old).compose(); old.append(o); leads.append((o["lead"]["k"], o["lead"]["x"])); self.assertGreaterEqual(len(every(o)), 3); self.assertTrue(all(not x["d"] for x in every(o)), "старое за новость не выдаём")
        self.assertTrue(all(a != b for a, b in zip(leads, leads[1:])), "каждый день другое"); self.assertGreater(len({k for k, _ in leads}), 1)
    def test_first_day_of_new_server(self):
        o = make(meters={}, got=[]).compose(); self.assertEqual(o, {"day": DAY, "lead": None, "rows": []})
        o = make(meters={DAY: {}, n.shift(DAY, 1): {"u1": m(hours=2)}}, got=[]).compose(); self.assertEqual(o["lead"]["k"], "new")
    def test_lost_snapshot(self):
        after = base(9000); self.assertNotIn("best", kinds(make(meters={n.shift(DAY, -2): base(), n.shift(DAY, 1): after}).compose()), "за три дня нельзя назвать «за день»")
        o = make(meters={DAY: base()}).compose(); self.assertIn("goal", kinds(o)); o = make(meters={}).compose(); self.assertIn("quest", kinds(o)); self.assertNotIn("goal", kinds(o))
    def test_everything_done(self):
        o = make(got=[("2026-01-05", "10:00", a, "u1") for a in ADV]).compose(); self.assertIn("есть у 1 игрока", " ".join(i["x"] for i in every(o) if i["k"] == "quest"))
    def test_unknown_achievement(self): make(got=[(DAY, "10:00", "новое из 27.1", "u1")]).compose()
    def test_moon(self):
        a, b = base(), base(); a["u1"]["km"] = n.MOON - 5000; b["u1"]["km"] = n.MOON
        self.assertEqual(make(meters={DAY: a, n.shift(DAY, 1): b}).compose()["lead"]["x"], "Всем сервером дошли до Луны")
    def test_hidden(self):
        got = [(DAY, "14:00", "a9", "u5")]; o = make(got=got, nick=lambda u: "" if u == "u5" else NAME.get(u, "")).compose(); self.assertNotIn("a9", str(o)); self.assertFalse([i for i in every(o) if i["u"] == "u5"])
    def test_no_repeat(self):
        got = [("2026-01-05", "10:00", f"a{i}", f"u{i}") for i in range(8)] + [(n.shift(DAY, i), "14:00", "a1", "u5") for i in (0,)] + [(DAY, "15:00", "a2", "u6")]
        a = make(got=got).compose(); b = make(n.shift(DAY, 1), got=got + [(n.shift(DAY, 1), "15:00", "a3", a["lead"]["u"]), (n.shift(DAY, 1), "15:01", "a3", "u9")], old=[a]).compose(); self.assertNotEqual(a["lead"]["n"], b["lead"]["n"])
    def test_memory(self):
        for day, want in (("2026-02-05", "Месяц назад"), ("2026-07-05", "Полгода назад"), ("2026-03-05", "2 месяца назад"), ("2027-01-05", "Год назад"), ("2028-01-05", "2 года назад"), ("2027-03-05", "14 месяцев назад"), ("2026-07-06", "Раньше на сервере")):
            self.assertIn(want, [i["h"] for i in make(day, meters={}).compose()["rows"] + [make(day, meters={}).compose()["lead"]]])
    def test_words(self):
        self.assertEqual([n.many(x, "hours") for x in (1, 2, 5, 11, 21, 112, 1000)], ["1 час", "2 часа", "5 часов", "11 часов", "21 час", "112 часов", "1\u00a0000 часов"]); self.assertEqual([n.among(x) for x in (1, 2, 11, 21, 111)], ["1 игрока", "2 игроков", "11 игроков", "21 игрока", "111 игроков"])
    def test_nicks(self):
        for bad in ("Bobr_kyrva2270_2", "Zhopnyj_pryshch", "x_hui_x", "Pizdec228", "suka_1", "Adolf_Hitler", "blyat", "Ebanat"): self.assertFalse(n.decent(bad), bad)
        for good in ("LAVeBlaze", "Vi1oR", "_ShadowRide_", "PrinceZeam", "negsg", "Ter_Vort1", "genqri", "hat_330", "nbulat890", "pokasushka", "xizo48", "CaptianRage", "KAPYBARA1", "Moda_na_solntse", "friedchiken228", "kirskywallker", ".SakuraVirus6310", "igorek", "Valghard", "P0R05EN0K", "Azro2", "Simons"): self.assertTrue(n.decent(good), good)

class Storm(unittest.TestCase):
    """Случайный сервер, случайные потери. Что бы ни пропало, выпуск либо честный, либо никакого"""
    def test_storm(self):
        for seed in range(1000):
            r = random.Random(seed); day = n.shift(DAY, r.randrange(400)); quiet = r.random() < .3; snaps, now = {}, {f"u{i}": m(hours=r.random() * 900, mined=r.randrange(900000), km=r.random() * 4000, fly=r.random() * 900, mobs=r.randrange(90000)) for i in range(r.choice((0, 1, 15, 40)))}
            for b in range(-9, 2):
                now = {u: dict(x) for u, x in now.items()}
                if not quiet:
                    for u in list(now):
                        if r.random() < .3:
                            for k, v in (("hours", 9), ("mined", 40000), ("km", 200), ("mobs", 3000), ("fish", 200)): now[u][k] += r.random() * v
                    if r.random() < .5: now[f"u{r.randrange(60)}"] = m(hours=r.random() * 4)
                if r.random() < .05: now = {u: x for u, x in now.items() if r.random() < .5}       # статистика потерялась
                if r.random() < .8: snaps[n.shift(day, b)] = now
            got = [(n.shift(day, -r.randrange(3 if r.random() < .3 and not quiet else 500)), "12:00", r.choice(list(ADV) + ["чужое"]), f"u{r.randrange(60)}") for _ in range(r.choice((0, 3, 80)))]
            hide = {f"u{r.randrange(60)}" for _ in range(20)}; nick = lambda u: "" if u in hide else NAME.get(u, ""); old = []
            for back in range(r.choice((0, 3)), -1, -1):
                D = n.shift(day, -back); src = dict(meters={k: v for k, v in snaps.items() if k <= n.shift(D, 1)}, got=got, adv=ADV if r.random() < .95 else {}, nick=nick, deaths=[(D, "10:00", "Player1", "падает")] if r.random() < .3 else [])
                o = n.News(D, old=old, **src).compose(); again = n.News(D, old=old, **{**src, "got": r.sample(got, len(got))}).compose(); self.assertEqual(o, again, "повторный расчёт даёт то же самое"); old.append(o)
                if not o["lead"]: self.assertFalse(o["rows"]); self.assertTrue(not got or not src["adv"] or not src["meters"]); continue
                L = every(o); names = [i["n"] for i in L if i["n"]]
                self.assertEqual(len(names), len(set(names)), "один человек один раз"); self.assertLessEqual(len(L), 1 + n.ROWS); self.assertFalse({i["u"] for i in L} & hide)
                for i in L:
                    self.assertTrue(i["x"] and i["h"]); self.assertFalse(re.search(r"None|nan|\{|-\d", i["x"]), i["x"]); self.assertTrue(i["d"] == "" or n.shift(D, -n.WEEK) < i["d"] <= D, (D, i)); self.assertTrue(i["n"] or not i["u"])
                    if i["k"] == "best": self.assertEqual({i["d"], n.shift(i["d"], 1)} - set(src["meters"]), set())
                if got and src["adv"] and any(k in ADV and nick(u) for _, _, k, u in got): self.assertGreaterEqual(len(L), 2)

class Files(Base):
    """Настоящий запуск на выдуманной папке сервера: источники пропадают по одному"""
    def test_run(self):
        real = n.gather; self.addCleanup(setattr, n, "gather", real)
        for i in range(4):
            self.put(f"w/players/stats/{U[i]}.json", {"stats": st(20 + i)}); self.put(f"plugins/Essentials/userdata/{U[i]}.yml", f"last-account-name: {['Ann', 'Boss', 'Cheat', 'Zhopa1'][i]}\n")
        os.makedirs(self.d + "/srv/w/players/advancements"); self.put("plugins/AdvancedBanX/data/storage.script", "INSERT INTO PUNISHMENTS VALUES(1,'Cheat','x1','r','op','BAN',1,-1,'')\n")
        today = datetime.datetime.now(t.MSK).date().isoformat(); y = n.shift(today, -1); done = lambda *ts: {"done": True, "criteria": {str(i): x for i, x in enumerate(ts)}}; K = "minecraft:nether/ride_strider"
        with contextlib.redirect_stdout(io.StringIO()) as log:
            d.save(y); d.save(today)
            for i in range(4): self.put(f"w/players/advancements/{U[i]}.json", {K: done(f"{y} 1{i}:00:00 +0300"), "minecraft:recipes/x": done(f"{y} 10:00:00 +0300"), "DataVersion": 1})
            self.put(f"w/players/advancements/{U[5]}.json", "{"); self.put(f"w/players/advancements/{U[6]}.json", "[1]"); self.put(f"w/players/advancements/{U[7]}.json", {K: done("вчера"), "minecraft:x": 5})
            keys = list(n.T.read_json(t.HERE + "/names.json")["adv"])[:9]; self.put(f"w/players/advancements/{U[0]}.json", {**{k: done("2026-01-01 10:00:00 +0300") for k in keys}, K: done(f"{y} 10:00:00 +0300")})
            n.main(); o = t.read_json(t.pub("news.json"))
            self.assertEqual((o["lead"]["n"], o["lead"]["k"], o["lead"]["d"], o["lead"]["t"]), ("Ann", "first", y, "10:00")); self.assertEqual(len(o["lead"]["s"]), 2); self.assertFalse(re.search("Boss|Cheat|Zhopa", str(o))); self.assertNotIn("u", o["lead"])
            self.assertFalse(any(g[2] in keys for g in n.achievements()), "выдано командой")
            n.main(); self.assertEqual({k: v for k, v in t.read_json(t.pub("news.json")).items() if k != "at"}, {k: v for k, v in o.items() if k != "at"}, "второй запуск то же самое")
            for f in ("Words", ):
                keep = t.Words; t.Words = None; n.main(); t.Words = keep; self.assertIn("журнал: TypeError", log.getvalue())
            with open(d.file_of(y), "wb") as f: f.write(b"x")
            n.main(); before = t.read_json(t.pub("news.json"))
            keep = t.Bans.set; t.Bans.set = lambda s: 1 / 0; self.addCleanup(setattr, t.Bans, "set", keep)
            with self.assertRaises(ZeroDivisionError): n.main()
            self.assertEqual(before, t.read_json(t.pub("news.json")), "без списка банов выпуск не меняем")

if __name__ == "__main__": unittest.main()
