"""Проверка входа игроков и «Где я»: python test_tc_who.py. Всё выдуманное: базы, пароли, игра. Нужны bcrypt и cryptography."""
import hashlib, json, os, socket, sqlite3, struct, threading, time, unittest, urllib.error, urllib.request
import bcrypt
import tc_data as t, tc_who as w
from test_tc_data import Base

KEY = bytes(range(32))
def sha(p, salt="ab12"): return f"$SHA${salt}$" + hashlib.sha256((hashlib.sha256(p.encode()).hexdigest() + salt).encode()).hexdigest()
def bc(p): return bcrypt.hashpw(p.encode(), bcrypt.gensalt(4)).decode()


class Game(threading.Thread):
    """RCON как у игры: пароль, один пакет за раз, длинный ответ кусками по 4096."""
    def __init__(self):
        super().__init__(daemon=True)
        self.rays = []; self.l = socket.create_server(("127.0.0.1", 0)); self.port = self.l.getsockname()[1]
        self.here, self.asked, self.opened, self.live, self.heard, self.hid, self.dead, self.inv, self.sneak, self.wall, self.turn, self.aim = {}, 0, 0, [], [], set(), set(), set(), set(), set(), {}, set()   # hid: под крышей, sneak: присел, inv: невидим, wall: пары, между которыми стена
    def run(self):
        while True:
            try: s, _ = self.l.accept()
            except OSError: return
            self.opened += 1; self.live.append(s); threading.Thread(target=self.talk, args=(s,), daemon=True).start()
    def talk(self, s):
        f = s.makefile("rb")
        def say(i, text): b = struct.pack("<ii", i, 0) + text.encode() + b"\0\0"; s.sendall(struct.pack("<i", len(b)) + b)
        try:
            while True:
                n = struct.unpack("<i", f.read(4))[0]; b = f.read(n); kind, text = struct.unpack("<i", b[4:8])[0], b[8:-2].decode()
                if kind == 3: say(7 if text == "se:cret" else -1, ""); continue
                if "Rotation" in text: say(7, "".join(f"{n} has the following entity data: [{y}f, {p}f]" for n in self.here for y, p in [self.turn.get(n, (0.0, 0.0))])); continue
                if "looking_at" in text: say(7, "".join(f"{n} has the following entity data: [0.0d, 0.0d, 0.0d]" for n in self.aim)); continue
                if " facing entity " in text: a, b = text.split()[2], text.split(" facing entity ")[1].split()[0]; self.rays.append((a, b, text.count("if block"))); say(7, "" if (a, b) in self.wall else f"{a} has the following entity data: [0.0d, 0.0d, 0.0d]"); continue
                if text.startswith("execute") and "gamemode" in text:
                    self.asked += 1; dim = text.split(" in ")[1].split(" ")[0] if " in " in text else ""; gone = self.dead | (self.inv if "invisibility" in text else set()) | (self.sneak if "is_sneaking" in text else set())
                    say(7, "".join(f"{n} has the following entity data: [{x}d, {y}d, {z}d]" for n, (d, x, y, z) in self.here.items() if n not in gone and (not dim or d == dim and n not in self.hid))); continue
                if " in " not in text or text.startswith(("minecraft:tellraw", "discord ")): self.heard.append(text); say(7, ""); continue
                self.asked += 1; dim = text.split(" in ")[1].split(" ")[0]
                o = "".join(f"{n} has the following entity data: [{x}d, {y}d, {z}d]" for n, (d, x, y, z) in self.here.items() if d == dim)
                while True:
                    say(7, o[:4096]); o = o[4096:]
                    if not o: break
        except (OSError, struct.error, IndexError): pass
    def drop(self):
        for s in self.live: s.shutdown(socket.SHUT_RDWR); s.close()
        self.live = []
    def stop(self):
        try: self.l.shutdown(socket.SHUT_RDWR)   # иначе ждущий поток примет ещё одного
        except OSError: pass
        self.l.close(); self.drop()


class Case(Base):
    PEOPLE = {"Ann": ("red", bc("ann-pass")), "Bob": ("red", sha("bob-pass")), "Cat": ("blue", bc("cat-pass")), "Dan": ("", bc("dan-pass")), "Oper": ("", bc("oper-pass")), "Sly": ("red", bc("sly-pass")), ".Bed": ("", bc("bed-pass"))}
    def setUp(self):
        super().setUp(); S = self.d + "/srv/"
        for p in ("plugins/AuthMe", "plugins/SimpleClans", "plugins/AdvancedBanX/data", "w/players/data"): os.makedirs(S + p, exist_ok=True)
        self.a = sqlite3.connect(S + "plugins/AuthMe/authme.db"); self.a.execute("CREATE TABLE authme (username, realname, password, x DEFAULT 0, y DEFAULT 0, z DEFAULT 0, world DEFAULT 'world', lastlogin DEFAULT 5000)")
        c = sqlite3.connect(S + "plugins/SimpleClans/SimpleClans.db"); c.execute("CREATE TABLE sc_players (name, tag, uuid)"); c.execute("CREATE TABLE sc_clans (tag, packed_allies)"); c.executemany("INSERT INTO sc_clans VALUES (?,?)", [("red", ""), ("blue", None)])
        for n, (tag, p) in self.PEOPLE.items(): self.a.execute("INSERT INTO authme (username, realname, password) VALUES (?,?,?)", (n.lower(), n, p)); c.execute("INSERT INTO sc_players VALUES (?,?,'')", (n, tag))
        self.a.commit(); c.commit(); c.close(); self.addCleanup(self.a.close)
        self.g = Game(); self.g.start(); self.addCleanup(self.g.stop)
        self.put("server.properties", f"motd=x\nrcon.port={self.g.port}\nrcon.password=se\\:cret\n"); self.put("ops.json", [{"name": "Oper", "level": 4}])
        t.CONF.update(host="127.0.0.1"); t.CONF.pop("admins", None)
        O, N, E = w.WORLDS["over"], w.WORLDS["nether"], w.WORLDS["end"]
        self.g.here = {"Ann": (O, 1.25, 64.0, -2.5), "[red] Bob": (N, 10.0, 31.0, 20.0), "Cat": (O, 500.0, 70.0, 500.0), "Oper": (E, 1.0, 60.0, 1.0), "red.Sly": (O, 5.0, 5.0, 5.0), ".Bed": (O, 7007.0, 7.0, 7.0)}
        self.public("Ann", "Bob", "Cat", ".Bed"); self.w = w.Who(KEY); self.addCleanup(self.w.rcon.close)
    def public(self, *n): t.write(t.pub("live.json"), {"players": [[x, "s.png", False] for x in n]})
    def see(self, nick, **k):
        v = self.w.login(nick, nick.lower().strip(".") + "-pass").get("v"); return {p["nick"]: p for p in self.w.seen(nick, v, **k)["seen"]}

    def test_login(self):
        r = self.w.login("ann", "ann-pass"); self.assertEqual((r["me"]["nick"], r["me"]["clan"], r["me"]["admin"]), ("Ann", "red", False)); self.assertTrue(r["me"]["skin"])
        self.assertEqual(self.w.login("BOB", "bob-pass")["me"]["nick"], "Bob"); self.assertTrue(self.w.login("Oper", "oper-pass")["me"]["admin"]); self.assertEqual(self.w.login(".Bed", "bed-pass")["me"]["nick"], ".Bed")
        for n, p in (("Ann", "ann-pasS"), ("Ann", ""), ("Nobody", "ann-pass"), ("Bob", "x"), ("Ann' OR 1=1 --", "x"), ("Ann", "я" * 60), (None, "x"), ("Ann", 5), ("Ann", ["ann-pass"])): self.assertEqual(self.w.login(n, p), {"error": "no"}, (n, p))
    def test_strange_hash(self):
        for h in ("", "ann-pass", "$SHA$x", "$2a$99$bad", "$argon2id$v=19$x"): self.assertFalse(w.matches("ann-pass", h), h)
    def test_too_many(self):
        for _ in range(w.TRIES): self.w.login("Ann", "bad")
        self.assertEqual(self.w.login("ANN", "ann-pass"), {"error": "wait"}); self.assertIn("me", self.w.login("Cat", "cat-pass"))   # чужие попытки другому не мешают
        self.w.fails["ann"] = [time.time() - w.WINDOW - 1]; self.assertIn("me", self.w.login("Ann", "ann-pass")); self.assertNotIn("ann", self.w.fails)
    def test_ban(self):
        v = self.w.login("Ann", "ann-pass")["v"]; self.put("plugins/AdvancedBanX/data/storage.log", "INSERT INTO PUNISHMENTS VALUES(1,'Ann','ann','x','CONSOLE','BAN',1,-1,'')\n")
        self.assertEqual(self.w.login("Ann", "ann-pass"), {"error": "ban"}); self.assertEqual(self.w.login("Ann", "x"), {"error": "no"}); self.assertEqual(self.w.seen("Ann", v), {"gone": True})

    def test_clan_sees_clan(self):
        s = self.see("Ann"); self.assertEqual({k: p["rel"] for k, p in s.items()}, {"Ann": "me", "Bob": "clan"})   # Sly в клане, но спрятался
        self.assertEqual((s["Bob"]["where"], s["Bob"]["x"], s["Ann"]["x"], s["Ann"]["on"]), ("nether", 10.0, 1.2, True))
    def test_alone(self): self.assertEqual(set(self.see("Cat")), {"Cat"}); self.assertEqual(set(self.see(".Bed")), {".Bed"})
    def ally(self, **k):
        c = sqlite3.connect(self.d + "/srv/plugins/SimpleClans/SimpleClans.db"); [c.execute("UPDATE sc_clans SET packed_allies=? WHERE tag=?", (a, t_)) for t_, a in k.items()]; c.commit(); c.close(); self.w.tags_at = 0
    def rel(self, nick): self.w.at = -9; return {k: p["rel"] for k, p in self.see(nick).items()}
    def test_allies(self):
        self.ally(red="blue|old", blue=""); self.assertNotIn("Cat", self.rel("Ann"), "союз признаёт только один"); self.ally(blue="RED"); self.assertEqual(self.rel("Ann"), {"Ann": "me", "Bob": "clan", "Cat": "ally"})
        self.assertEqual(self.rel("Cat"), {"Cat": "me", "Ann": "ally", "Bob": "ally"}, "Sly прячется и от союзников"); self.assertEqual(self.rel("Oper")["Cat"], "all")
    def test_near(self):
        O, N = w.WORLDS["over"], w.WORLDS["nether"]; h = self.g.here; h.clear(); h.update({"Ann": (O, 0.0, 64.0, 0.0), "[red] Bob": (N, 0.0, 64.0, 0.0), "Cat": (O, 60.4, 70.0, 0.0), ".Bed": (N, 30.0, 64.0, 0.0), "Oper": (O, 9.0, 64.0, 0.0)}); self.g.turn = {"[red] Bob": (-90.0, 0.0)}; self.public("Ann", "Bob", "Cat", ".Bed")
        self.w.at = -9; s = self.see("Ann"); self.assertEqual({k: p["rel"] for k, p in s.items()}, {"Ann": "me", "Bob": "clan", "Cat": "near", ".Bed": "near"}, "Oper скрыт на сайте")
        self.assertEqual([(s[n]["x"], s[n]["by"], s[n]["old"], s[n]["fade"]) for n in ("Cat", ".Bed")], [(60, "", 0, 1), (30, "Bob", 0, 1)]); self.assertEqual(self.rel("Cat"), {"Cat": "me", "Ann": "near"})
        for n, p in (("Cat", (O, 65.0, 64.0, 0.0)), (".Bed", (N, 65.0, 64.0, 0.0))): h[n] = p
        self.w.saw = {}; self.assertEqual(self.rel("Ann"), {"Ann": "me", "Bob": "clan"}, "дальше обзора"); h["Cat"] = (O, 25.0, 64.0, 0.0); self.g.hid = {"Cat"}; self.assertNotIn("Cat", self.rel("Ann"), "под крышей, а Ann смотрит в другую сторону")
        self.assertEqual(self.rel("Cat"), {"Cat": "me", "Ann": "near"}, "а сам видит"); t.CONF["sight"] = 0; self.addCleanup(t.CONF.pop, "sight", None); self.w.saw = {}; self.assertNotIn("Ann", self.rel("Cat"))
    def test_eyes(self):
        O = w.WORLDS["over"]; h = self.g.here; h.clear(); h.update({"Ann": (O, 5000.0, 64.0, 0.0), "Bob": (O, 0.0, 20.0, 0.0), "Cat": (O, 0.0, 22.0, 50.3)}); self.g.hid = {"Bob", "Cat"}
        self.w.at = -9; p = self.see("Ann")["Cat"]; self.assertEqual((p["rel"], p["by"], p["z"]), ("near", "Bob", 50)); self.assertEqual(self.g.rays, [("Bob", "Cat", 40), ("Bob", "Cat", 10)], "луч в два захода, Cat спиной")
        def seen(): self.w.saw = {}; return "Cat" in self.rel("Ann")
        self.g.wall = {("Bob", "Cat")}; self.assertFalse(seen(), "стена"); self.g.aim = {"Bob"}; self.assertTrue(seen(), "через стекло, прицелом"); self.g.aim = set(); self.g.wall = set()
        self.g.turn = {"Bob": (50.0, 0.0)}; self.assertTrue(seen()); self.g.turn = {"Bob": (70.0, 0.0)}; self.assertFalse(seen(), "смотрит мимо"); self.g.turn = {"Bob": (0.0, 80.0)}; self.assertFalse(seen(), "смотрит под ноги")
        self.g.turn = {}; self.g.inv = {"Cat"}; self.assertFalse(seen(), "зелье невидимости"); self.g.inv = set(); self.g.dead = {"Bob"}; self.assertFalse(seen()); self.g.dead = set(); self.assertTrue(seen())
        h.update({f"P{i}": (O, i / 10, 20.0, 10.0) for i in range(30)}); [self.a.execute("INSERT INTO authme (username, realname, password) VALUES (?,?,'')", (f"p{i}", f"P{i}")) for i in range(30)]; self.a.commit(); self.g.hid |= set(h); self.g.sneak = set(h); self.public(*h); self.g.rays = []; self.rel("Ann"); self.assertLessEqual(len(self.g.rays), w.RAYS)
    def test_close(self):
        N = w.WORLDS["nether"]; h = self.g.here; h.clear(); h.update({"Ann": (N, 0.0, 40.0, 0.0), "Cat": (N, 0.0, 28.0, -10.0)}); self.g.wall = {("Ann", "Cat")}; self.assertEqual(self.rel("Ann")["Cat"], "near", "за стеной и за спиной, но рядом")
        def seen(): self.w.saw = {}; return "Cat" in self.rel("Ann")
        self.g.sneak = {"Cat"}; self.assertFalse(seen(), "присел за стеной"); self.g.sneak = set(); self.g.inv = {"Cat"}; self.assertFalse(seen()); self.g.inv = set(); h["Cat"] = (N, 0.0, 28.0, -12.0); self.assertFalse(seen(), "дальше 16 блоков")
    def test_angle(self):
        for turn, b, want in (((0, 0), (0, 0, 5), 0), ((90, 0), (-5, 0, 0), 0), ((-90, 0), (5, 0, 0), 0), ((180, 0), (0, 0, -5), 0), ((0, 90), (0, -5, 0), 0), ((0, 0), (5, 0, 0), 90), ((0, 0), (0, 0, 0), 0)): self.assertAlmostEqual(w.angle(turn, (0, 0, 0), b), want, 3)
    def back(self, sec): self.w.saw = {k: (v[0] - sec, *v[1:]) for k, v in self.w.saw.items()}
    def test_near_fades(self):
        O = w.WORLDS["over"]; h = self.g.here; h.clear(); h.update({"Ann": (O, 0.0, 64.0, 0.0), "Bob": (O, 900.0, 64.0, 0.0), "Cat": (O, 930.0, 64.0, 0.0)}); self.assertEqual(self.rel("Ann")["Cat"], "near")
        h["Cat"] = (O, 5000.0, 64.0, 0.0); self.back(5); self.w.at = -9; p = self.see("Ann")["Cat"]; self.assertEqual((p["x"], p["old"], p["fade"]), (930, 5, .75), "где видели, а не где он сейчас"); self.back(16); self.assertNotIn("Cat", self.rel("Ann"))
        h["Cat"] = (O, 930.0, 64.0, 0.0); self.rel("Ann"); self.g.dead = {"Bob"}; self.back(9); self.w.at = -9; self.assertEqual(self.see("Ann")["Cat"]["old"], 9, "союзник погиб: недолго помним"); self.back(12); self.assertNotIn("Cat", self.rel("Ann"))
    def test_no_clan_is_not_a_clan(self): self.assertEqual(set(self.see("Dan")), set())     # Dan и Bed оба без клана
    def test_hidden_sees_himself(self): self.assertEqual({k: p["rel"] for k, p in self.see("Sly").items()}, {"Sly": "me", "Ann": "clan", "Bob": "clan"})
    def test_admin_sees_all(self):
        s = self.see("Oper"); self.assertEqual(set(s), {"Ann", "Bob", "Cat", "Oper", "Sly", ".Bed"}); self.assertEqual((s["Oper"]["rel"], s["Oper"]["where"], s["Cat"]["rel"]), ("me", "end", "all"))
        self.assertEqual(len(self.w.seen(None, None, True)["seen"]), 6); self.assertEqual(self.w.seen(None, None), {"gone": True}); self.assertEqual(len(self.see("Ann", panel=True)), 6)
    def test_clan_left(self):
        c = sqlite3.connect(self.d + "/srv/plugins/SimpleClans/SimpleClans.db"); c.execute("UPDATE sc_players SET tag='' WHERE name='Ann'"); c.commit(); c.close(); self.assertEqual(set(self.see("Ann")), {"Ann"})
    def test_clan_base_lost(self): os.remove(self.d + "/srv/plugins/SimpleClans/SimpleClans.db"); self.assertEqual(set(self.see("Ann")), {"Ann"})
    def test_out_of_game(self):
        self.assertEqual(self.see("Dan"), {})     # места выхода ещё нет
        self.a.execute("UPDATE authme SET x=100.5, y=64, z=-7, world='w_nether' WHERE username='dan'"); self.a.commit(); self.assertEqual(self.see("Dan")["Dan"]["at"], 5)
        open(self.w.file(t.offline_uuid("Dan")), "wb").close()     # от файла игрока нужно только время
        p = self.see("Dan")["Dan"]; self.assertEqual((p["on"], p["where"], p["x"], p["z"], p["rel"]), (False, "nether", 100.5, -7.0, "me")); self.assertLess(abs(p["at"] - time.time()), 60)
        self.a.execute("UPDATE authme SET world='lobby' WHERE username='dan'"); self.a.commit(); self.assertEqual(self.see("Dan"), {})
    def test_new_password_closes_login(self):
        v = self.w.login("Ann", "ann-pass")["v"]; self.a.execute("UPDATE authme SET password=? WHERE username='ann'", (bc("new"),)); self.a.commit()
        self.assertEqual(self.w.seen("Ann", v), {"gone": True}); self.assertEqual(self.w.seen("Ann", None), {"gone": True}); self.assertEqual(self.w.seen("Ghost", v), {"gone": True}); self.assertEqual(self.w.seen(["Ann"], v), {"gone": True})
    def test_op_taken(self): v = self.w.login("Oper", "oper-pass")["v"]; self.put("ops.json", []); self.assertEqual([p["nick"] for p in self.w.seen("Oper", v)["seen"]], ["Oper"])

    def test_game_asked_once(self):
        T = [threading.Thread(target=self.w.people) for _ in range(20)]; [x.start() for x in T]; [x.join() for x in T]; self.assertEqual((self.g.asked, self.g.opened), (7, 1))
    def test_game_restarted(self): self.w.people(); self.g.drop(); self.w.at = 0; self.assertEqual(len(self.w.people()), 6); self.assertEqual(self.g.opened, 2)
    def test_long_answer(self):
        for i in range(90): self.a.execute("INSERT INTO authme (username, realname, password) VALUES (?,?,'')", (f"player_{i}", f"Player_{i}")); self.g.here[f"Player_{i}"] = (w.WORLDS["over"], i + .5, 64.0, 0.0)
        self.a.commit(); self.assertEqual(len(self.w.people()), 96)
    def test_wrong_rcon_password(self):
        self.put("server.properties", f"rcon.port={self.g.port}\nrcon.password=no\n")
        with self.assertRaises(OSError): self.w.people()

    def talk(self, nick="Ann", text="привет", v=None):
        return self.w.say(nick, v or self.w.mark(self.w.account(nick)[1]), text)
    def rules(self): old = w.clean; w.clean = lambda x: None if "реклама" in x or x[0] == "/" else x.replace("брань", "***"); self.addCleanup(setattr, w, "clean", old)
    def test_say(self):
        self.rules(); t.CONF["discord"] = "77"; self.addCleanup(t.CONF.pop, "discord"); r = self.talk(text="  брань\n %server_x% @everyone \\n <@1> *жирно* \u00a7c\"к\" "); self.assertEqual(r["ok"], True); self.assertIn("***", r["text"])
        a, b = self.g.heard; self.assertEqual(json.loads(a.split(" @a ")[1])[4]["text"], 'Ann » брань %server_x% @everyone \\n <@1> *жирно* c"к"'); self.assertTrue(b.startswith("discord broadcast #77 **[Онлайн-карта]** Ann » брань "))
        for bad in ("%server", "@e", "<@", "\\n", " *ж"): self.assertNotIn(bad, b)
        self.assertEqual([x[2:4] for x in self.w.said], [["Ann", self.w.clans().get("ann")]])
    def test_say_refused(self):
        self.rules(); self.assertEqual(self.w.say("Ann", "x", "привет"), {"gone": True}); self.assertEqual(self.w.say(None, None, "привет"), {"gone": True})
        for text, why in (("", "empty"), (None, "empty"), (["x"], "empty"), (" \n ", "empty"), ("реклама", "bad"), ("/login x", "bad")): self.assertEqual(self.talk(text=text), {"error": why})
        self.assertIn("ok", self.talk()); self.assertEqual(self.talk(text="ещё"), {"error": "fast"}); self.w.told["Ann"] = [(time.time() - 9, "привет")]; self.assertEqual(self.talk(), {"error": "same"})
        self.w.told["Ann"] = [(time.time() - 50 + i, str(i)) for i in range(w.SAY_MINUTE)]; self.assertEqual(self.talk(text="ещё"), {"error": "fast"}); self.assertIn("ok", self.talk("Cat")); self.assertEqual(len(self.g.heard), 2)
    def test_mute(self):
        self.rules(); f = "INSERT INTO PUNISHMENTS VALUES(1,'%s','%s','x','CONSOLE','%s',1,%d,'')\n"
        self.put("plugins/AdvancedBanX/data/storage.log", f % ("Ann", "ann", "TEMP_MUTE", (time.time() + 99) * 1000)); self.assertEqual(self.talk(), {"error": "mute"}); self.assertIn("me", self.w.login("Ann", "ann-pass"))
        self.put("plugins/AdvancedBanX/data/storage.log", f % ("Ann", "ann", "TEMP_MUTE", 5) + " "); self.assertIn("ok", self.talk())
        self.put("plugins/AdvancedBanX/data/storage.log", f % ("Ann", "ann", "BAN", -1) + "  "); self.assertEqual(self.talk(text="ещё"), {"gone": True})
    def test_say_without_rules(self): old = w.clean; w.clean = lambda x: None; self.addCleanup(setattr, w, "clean", old); self.assertEqual(self.talk(), {"error": "bad"}); self.assertEqual(self.g.heard, [])
    def test_day(self):
        self.w.clock.ask = lambda c: "Timeline minecraft:day is at 16685 tick(s)"; self.w.day_at = time.time(); self.w._day(); self.assertEqual(self.w.day()[::2], [16685, True])
        self.w._day(); self.assertFalse(self.w.sun[2])      # тик не сдвинулся: на сервере пусто, время стоит
        self.w.clock.ask = lambda c: "Can't find element"; self.w._day(); self.assertEqual(self.w.sun[0], 16685)
        self.w.sun[1] -= 100; self.assertIsNone(self.w.day())
    def test_say_game_down(self): self.rules(); self.g.stop(); self.assertRaises(OSError, self.talk); self.assertFalse(self.w.said)

    def test_through_the_door(self):
        class D(w.Door): who = self.w
        s = w.ThreadingHTTPServer(("127.0.0.1", 0), D); threading.Thread(target=s.serve_forever, daemon=True).start(); self.addCleanup(s.server_close); self.addCleanup(s.shutdown); url = f"http://127.0.0.1:{s.server_port}/who"
        def post(raw):
            with urllib.request.urlopen(url, raw, timeout=9) as r: return r.read()
        def ask(q, k=KEY): raw = w.seal(k, {"t": time.time(), **q}, b"tc-who-q1"); return w.unseal(KEY, post(raw), b"tc-who-a1" + raw[:12])
        r = ask({"do": "login", "nick": "Ann", "password": "ann-pass"}); self.assertEqual(r["me"]["nick"], "Ann"); self.assertEqual(len(ask({"do": "seen", "nick": "Ann", "v": r["v"]})["seen"]), 2)
        self.assertEqual(ask({"do": "login", "nick": "Ann", "password": "ann-pass", "t": time.time() - 300}), {"error": "time"}); self.assertEqual(ask({"do": "x"}), {"error": "what"}); self.rules(); self.assertIn("ok", ask({"do": "say", "nick": "Ann", "v": r["v"], "text": "привет"}))
        with urllib.request.urlopen(url.replace("/who", "/said")) as x: self.assertEqual(json.load(x)["items"][0][4], "привет")
        self.assertEqual(ask({"do": "seen", "panel": "yes"}), {"gone": True})
        for raw in (b"x" * 100, b"{}", b"x" * 5000, w.seal(bytes(32), {"do": "seen", "panel": True, "t": time.time()}, b"tc-who-q1")):
            with self.assertRaises(urllib.error.HTTPError): post(raw)
        self.g.stop(); self.w.at = 0; self.assertEqual(ask({"do": "seen", "panel": True}), {"error": "down"})   # игра лежит: ошибка, а не пустая карта


if __name__ == "__main__": unittest.main()
