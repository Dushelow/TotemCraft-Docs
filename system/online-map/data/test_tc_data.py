"""Проверка сборщика на выдуманном сервере: python test_tc_data.py. Боевые файлы не нужны."""
import base64, json, os, shutil, socket, struct, tempfile, threading, time, unittest, zipfile, zlib
import tc_data as t

def png(w=64, h=64):
    part = lambda n, d: struct.pack(">I", len(d)) + n + d + struct.pack(">I", zlib.crc32(n + d))
    return b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + part(b"IDAT", zlib.compress(b"\0" * (w * 4 + 1) * h)) + part(b"IEND", b"")

def skin(tex, slim=False):
    s = {"url": "http://textures.minecraft.net/texture/" + tex}
    if slim: s["metadata"] = {"model": "slim"}
    return base64.b64encode(json.dumps({"textures": {"SKIN": s}}).encode()).decode()

U = [f"{i:08d}-0000-3000-8000-000000000000" for i in range(12)]

class Base(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(); self.addCleanup(shutil.rmtree, self.d, True)
        os.makedirs(self.d + "/tex")
        t.CONF.update(server=self.d + "/srv", out=self.d + "/out", world="w", jar=self.d + "/c.jar", hide=["boss", "test*"], textures="file:///" + (self.d + "/tex/").replace("\\", "/").lstrip("/"))
        for p in ("logs", "w/players/stats", "plugins/SkinsRestorer/skins", "plugins/SkinsRestorer/players", "plugins/SkinsRestorer/cache", "plugins/Essentials/userdata", "plugins/AdvancedBanX/data"): os.makedirs(self.d + "/srv/" + p)
        for p in ("skins", "blocks"): os.makedirs(t.pub(p))
        with zipfile.ZipFile(self.d + "/c.jar", "w") as z:
            for a in ("slim", "wide"):
                for n in t.DEFAULTS: z.writestr(f"assets/minecraft/textures/entity/player/{a}/{n}.png", png())
            for b in ("gold", "iron", "copper"): z.writestr(f"assets/minecraft/textures/block/{b}_block.png", png(16, 16))
    def put(self, name, data):
        with open(self.d + "/srv/" + name, "w", encoding="utf8", newline="\n") as f: f.write(data if isinstance(data, str) else json.dumps(data))
    def texture(self, name, raw=None):
        with open(f"{self.d}/tex/{name}", "wb") as f: f.write(raw or png())

class SkinTest(Base):
    def test_order(self):
        P, S = "plugins/SkinsRestorer/players/", "plugins/SkinsRestorer/skins/"
        A, B, C = "a" * 64, "b" * 64, "c" * 64
        for x in (A, B, C): self.texture(x)
        self.put(S + "own.customskin", {"value": skin(A, True)}); self.put(S + "lic.playerskin", {"value": skin(B)}); self.put(S + "x.urlskin", {"url": "https://ru.namemc.com/skin/1", "value": skin(C)})
        self.put("plugins/SkinsRestorer/cache/nick.mojangcache", {"uniqueId": "lic"})
        self.put(P + U[1] + ".player", {"skinIdentifier": {"identifier": "own", "type": "CUSTOM"}}); self.put(P + U[2] + ".player", {"skinIdentifier": {"identifier": "https://ru.namemc.com/skin/1", "type": "URL"}}); self.put(P + U[3] + ".player", {"dataVersion": 1})
        k = t.Skins()
        self.assertEqual(k.of(U[1], "Nick"), ["a" * 32 + ".png", True], "поставленный в игре важнее найденного по нику")
        self.assertEqual(k.of(U[2], "Nick"), ["c" * 32 + ".png", False], "скин по ссылке")
        self.assertEqual(k.of(U[3], "Nick"), ["b" * 32 + ".png", False], "по нику из кэша плагина")
        self.assertTrue(k.of(U[4], "Other")[0].startswith("def-"), "ничего нет: стандартный")
        self.assertTrue(k.of("caaa8745-8c75-337f-b318-4de3d6a77746", "../../x")[0].startswith("def-"))
    def test_bad_picture(self):
        for tex, raw in (("d" * 64, b"<html>"), ("e" * 64, png(128, 128))):
            self.texture(tex, raw); self.put("plugins/SkinsRestorer/skins/own.customskin", {"value": skin(tex)}); self.put(f"plugins/SkinsRestorer/players/{U[1]}.player", {"skinIdentifier": {"identifier": "own"}})
            self.assertTrue(t.Skins().of(U[1], "Nick")[0].startswith("def-"))
    def test_default_as_in_game(self):
        # java: UUID.hashCode() и Math.floorMod(h, 18)
        self.assertEqual(t.Skins().of("00000000-0000-0000-0000-000000000000", "")[0], "def-slim-alex.png")
        self.assertEqual(t.Skins().of("00000000-0000-0000-0000-000000000009", "")[0], "def-wide-alex.png")
        self.assertEqual(t.Skins().of("00000000-0000-0000-0000-0000ffffffff", "")[0], "def-wide-zuri.png")

class ChatTest(Base):
    def line(self, text, thread="Async Chat Thread - #1", h=None):
        return f"[{h or time.strftime('%H:%M:%S', time.gmtime(time.time() + 3 * 3600))}] [{thread}/INFO]: {text}\n"
    def test_only_public(self):
        c = t.Chat(lambda x: None if "реклама" in x else x)
        self.put("logs/latest.log", self.line("[Not Secure] <Ann> привет") + self.line("[Not Secure] CLAN.<Bob> здравствуй") + self.line("[Not Secure] [Рядом] <Ann> секрет") + self.line("[Not Secure] [Рядом] CLAN.<Bob> секрет")
            + self.line("Ann issued server command: /msg Bob секрет", "Server thread") + self.line("[Not Secure] <Ann> реклама") + self.line("[Not Secure] <Boss> я тут") + self.line("[Not Secure] <Tester01> раз")
            + self.line("System chat: Ann has made the advancement [Stone Age]", "Server thread") + self.line("System chat: Bob was slain by Zombie", "Server thread") + self.line("System chat: Ann joined the game", "Server thread") + self.line("System chat: Bob was slain by Boss", "Server thread")
            + self.line("[Not Secure] <Ann> <Bob> подделка") + self.line("[Not Secure] <Ann> привет"))
        self.assertTrue(c.poll())
        self.assertEqual([i[2:] for i in c.items], [["Ann", "", "привет", 0], ["Bob", "CLAN", "здравствуй", 0], ["Ann", "", "получает достижение «Каменный век»", 1], ["Bob", "", "был убит Зомби", 1], ["Ann", "", "<Bob> подделка", 0]])
        self.assertEqual([i[2] for i in c.show({"ann"})], ["Bob", "Bob"], "забаненного убираем")
    def test_restart_and_new_log(self):
        c = t.Chat(lambda x: x); self.put("logs/latest.log", self.line("<Ann> раз") + "[00:0"); c.poll()
        self.assertEqual(len(c.items), 1, "недописанная строка ждёт")
        c.log.close(); c = t.Chat(lambda x: x); self.put("logs/latest.log", self.line("<Ann> раз") + self.line("<Ann> два")); c.poll()
        self.assertEqual([i[4] for i in c.items], ["раз", "два"], "после перезапуска службы без повторов")
        self.put("logs/latest.log", self.line("<Ann> 3")); c.poll()
        self.assertEqual([i[4] for i in c.items], ["раз", "два", "3"], "игра начала новый журнал"); self.assertEqual([i[0] for i in c.items], [1, 2, 3]); c.log.close()
    def feed(self, *items, at=None): self.put("events.json", {"at": at or time.time(), "items": [list(i) for i in items]}); t.CONF["events"] = self.d + "/srv/events.json"
    def test_chronicle(self):
        now = int(time.time()); c = t.Chat(lambda x: x); c.quiet = now + 999; log = lambda x: self.line("System chat: " + x, "Server thread")
        self.feed((1, now - 90000, "Ann", "позавчера", "other"), (2, now, "Ann", "поймал рыбу: треска, 0,8 кг", "fish"), (3, now, "Boss", "отыскал элитры", "other"), (4, now, "Ann", "пал от руки Boss", "death")); self.assertTrue(c.more())
        self.assertEqual([i[2:] for i in c.items], [["Ann", "", "поймал рыбу: треска, 0,8 кг", 3]]); self.assertFalse(c.more())
        self.put("logs/latest.log", log("Bob has made the advancement [Stone Age]") + log("Bob was slain by Zombie") + log("Cat was slain by Zombie")); c.poll(); self.assertEqual((len(c.items), len(c.hold)), (1, 2))
        self.feed((5, now, "Bob", "пал от руки Cat", "death")); c.more(); self.assertEqual(([i[2:] for i in c.items[1:]], [h[2] for h in c.hold]), ([["Bob", "", "пал от руки Cat", 2]], ["Cat"]))
        c.hold[0] = (0,) + c.hold[0][1:]; self.assertTrue(c.more()); self.assertEqual(c.items[-1][2:], ["Cat", "", "был убит Зомби", 1]); self.assertEqual([i[2] for i in c.show({"cat"})], ["Ann"]); c.log.close()
        c = t.Chat(lambda x: x); c.quiet = now + 999; self.assertFalse(c.more(), "после перезапуска без повторов")
    def test_chronicle_down(self):
        c = t.Chat(lambda x: x); c.quiet = time.time() + 999; self.feed(at=5); c.more(); self.put("logs/latest.log", self.line("System chat: Bob has made the advancement [Stone Age]", "Server thread")); c.poll(); self.assertEqual(len(c.items), 1, "бот не работает: достижения из журнала"); c.log.close()
    def test_missed(self):
        now = int(time.time()); c = t.Chat(lambda x: x); c.quiet = now + 999; c._add(now - 700, "Ann", "", "получает достижение", 1); c._add(now, "Ann", "", "привет", 0)
        self.feed((1, now - 900, "Bob", "поймал рыбу", "fish"), (2, now - 695, "Ann", "свершил подвиг", "adv")); c.more()
        self.assertEqual([i[4] for i in c.show(set())], ["поймал рыбу", "получает достижение", "привет"], "по времени и без повтора")
    def test_discord(self):
        now = int(time.time()); c = t.Chat(lambda x: None if "реклама" in x else x); c.quiet = now + 999
        self.feed((5, now, "@negsg^^", "привет", "talk"), (6, now, "Ann Lee", "реклама", "talk"), (7, now, "реклама", "я тут", "talk"), (8, now, "Boss", "я тут", "talk"), (9, now, "dirt", "Ann где Boss", "talk"), (10, now - 90000, "dirt", "вчера", "talk")); c.more()
        self.assertEqual([i[2:] for i in c.show(set())], [["@negsg^^", "", "привет", 4], ["dirt", "", "Ann где Boss", 4]]); self.assertEqual(len(c.show({"dirt"})), 1); self.assertFalse(c.more(), "без повторов")
        self.feed((4, now, "dirt", "с опозданием", "talk"), (5, now, "@negsg^^", "привет", "talk")); c.more(); self.assertEqual(len(c.items), 3, "меньший номер пришёл позже")
        t.write(t.CONF["events"], {"at": now, "items": [], "gone": [5, 77]}); self.assertTrue(c.more()); self.assertEqual([i[2] for i in c.items], ["dirt", "dirt"], "удалили в Discord: пропало и здесь"); c.save()
        c = t.Chat(lambda x: x); c.quiet = now + 999; self.feed((4, now, "dirt", "с опозданием", "talk")); self.assertFalse(c.more(), "после перезапуска без повторов")
    def test_never_twice(self):
        now = int(time.time()); c = t.Chat(lambda x: x); c.quiet = now + 999; self.feed((1, now, "Ann", "ловко избежал смерти", "other")); c.more()
        for i in range(9): c._add(now, "Bob", "", f"слово {i}", 0)
        c.took = []; c.before = 0; c.more(); self.assertEqual(len(c.items), 10); c.items.append([99, *c.items[0][1:]]); c.save(); self.assertEqual(len(t.Chat(lambda x: x).items), 10)
        c._add(now + 25, "Ann", "", "ловко избежал смерти", 2); self.assertEqual(len(c.items), 12, "второй раз на самом деле: показываем")
    def test_events_do_not_push_talk_out(self):
        c = t.Chat(lambda x: x); c._add(1, "Ann", "", "разговор", 0)
        for i in range(t.EVENT_KEEP + 30): c._add(i * 100, "Bob", "", f"рыба {i}", 3)
        self.assertEqual((len(c.items), c.items[0][4], c.items[1][4]), (t.EVENT_KEEP + 1, "разговор", "рыба 30"))
    def test_said(self):
        c = t.Chat(lambda x: x); f = self.d + "/said"; t.CONF["said"] = "file:" + ("" if f[0] == "/" else "///") + f; now = int(time.time()); say = lambda boot, *i: t.write(f, {"boot": boot, "items": list(i)})
        self.assertFalse(c._said()); c.quiet = 0; say("a", [1, now, "Ann", "RED", "с карты"]); self.assertTrue(c._said()); self.assertFalse(c._said()); say("b", [1, now, "Bob", "", "снова"]); self.assertTrue(c._said()); self.assertEqual([i[2:] for i in c.items], [["Ann", "RED", "с карты", 0], ["Bob", "", "снова", 0]])
    def test_day(self):
        c = t.Chat(lambda x: x); f = self.d + "/said"; t.CONF["said"] = "file:" + ("" if f[0] == "/" else "///") + f; t.write(f, {"boot": "a", "items": [], "day": [5, 6, True]}); c._said(); self.assertEqual(c.day, [5, 6, True])
    def test_yesterday(self):
        late = time.strftime("%H:%M:%S", time.gmtime(time.time() + 3 * 3600 + 1800))
        c = t.Chat(lambda x: x); self.put("logs/latest.log", self.line("<Ann> вчера", h=late)); c.poll(); c.log.close()
        self.assertLess(c.items[0][1], time.time())

class OnlineTest(Base):
    def serve(self, players, online):
        s = socket.create_server(("127.0.0.1", 0)); self.addCleanup(s.close); t.CONF["port"] = s.getsockname()[1]
        body = json.dumps({"players": {"max": 50, "online": online, "sample": players}}).encode(); body = t._varint(0) + t._varint(len(body)) + body
        def run():
            c, _ = s.accept(); c.recv(999); c.sendall(t._varint(len(body)) + body); c.close()
        threading.Thread(target=run, daemon=True).start()
    def test_hidden(self):
        self.serve([{"name": "Zed", "id": U[1]}, {"name": "Boss", "id": U[2]}, {"name": "ann", "id": U[3]}, {"name": "§cбред", "id": U[4]}], 3)
        d = t.online(t.Skins()); self.assertEqual((d["online"], d["max"], [p[0] for p in d["players"]]), (2, 50, ["ann", "Zed"]))
    def test_uuid(self): self.assertEqual(t.offline_uuid("Dark_"), "caaa8745-8c75-337f-b318-4de3d6a77746")
    def test_down(self):
        t.CONF["port"] = 1
        with self.assertRaises(OSError): t.online(t.Skins())

class RecordsTest(Base):
    def test_top(self):
        names = ["Ann", "Boss", "Cheat", None, "Dan", "Tester2"]
        for i, n in enumerate(names):
            self.put(f"w/players/stats/{U[i]}.json", {"stats": {"minecraft:custom": {"minecraft:play_time": 72000 * (10 - i), "minecraft:walk_one_cm": 200000, "minecraft:deaths": 1 if i == 0 else 0}, "minecraft:mined": {"minecraft:stone": 5, "minecraft:dirt": i}}})
            if n: self.put(f"plugins/Essentials/userdata/{U[i]}.yml", f"money: 1\nlast-account-name: {n}\n")
        self.put("w/players/stats/broken.json", "{")
        self.put("plugins/AdvancedBanX/data/storage.script", "INSERT INTO PUNISHMENTS VALUES(1,'Cheat','x1','r','op','BAN',1,-1,'')\nINSERT INTO PUNISHMENTS VALUES(2,'Dan','x2','r','op','BAN',1,-1,'')\n")
        self.put("plugins/AdvancedBanX/data/storage.log", "DELETE FROM PUNISHMENTS WHERE ID=2\nINSERT INTO PUNISHMENTS VALUES(3,'Ann','x3','r','op','TEMP_BAN',1,1000,'')\n")
        t.records(); d = t.read_json(t.pub("records.json"))
        self.assertEqual([r[:2] for r in d["top"]["hours"]], [["Ann", 10], ["Dan", 6]]); self.assertEqual(d["top"]["fish"], []); self.assertEqual([r[:2] for r in d["top"]["deaths"]], [["Ann", 1]])
        self.assertEqual(d["total"]["km"], 12)
    def test_empty_keeps_old(self):
        with self.assertRaises(SystemExit): t.records()
        self.assertFalse(os.path.exists(t.pub("records.json")))

if __name__ == "__main__": unittest.main()
