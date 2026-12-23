#!/usr/bin/env python3
"""Данные игры для сайта и карты. Работает на игровом сервере, игру не трогает: только читает её файлы и спрашивает «сколько играют».

  tc_data.py live      постоянно: онлайн (раз в 20 с), общий чат и события (раз в 2 с) -> live.json   служба tc-live
  tc_data.py records   рекорды и общие цифры -> records.json                                   таймер tc-records, раз в сутки
  tc_data.py once      один раз собрать live.json и выйти (проверка)

Файлы лежат в /var/lib/tc-site/pub, их отдаёт nginx карты по адресу /tc/. Настройки: /etc/tc-site.json (образец tc-site.example.json).
Скин берём как сам SkinsRestorer: что игрок поставил в игре, потом найденный плагином по нику. Нет ни того, ни другого:
стандартный по uuid, как показывает игра. Лицензия Minecraft для этого не нужна.
"""
import base64
import contextlib
import datetime
import glob
import hashlib
import json
import os
import re
import socket
import struct
import sys
import time
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
CONF = {"server": "/home/minecraft/server", "world": "2025", "out": "/var/lib/tc-site", "host": "127.0.0.1", "port": 20098,
        "jar": "/home/mapper/client/26.3.jar", "textures": "https://textures.minecraft.net/texture/", "hide": [],
        "events": "/var/lib/tc-events/events.json",     # хроника, рыбалка и общий чат Discord, пишет бот Core (feed.py)
        "said": "http://127.0.0.1:8124/said"}            # что игроки написали с карты, отдаёт tc_who.py
MSK = datetime.timezone(datetime.timedelta(hours=3))   # журнал игры ведётся по Москве
NICK = re.compile(r"\.?\w{2,16}")
CHAT_KEEP, EVENT_KEEP, CHAT_HOURS = 120, 40, 24   # события не вытесняют разговор: у них свой предел
EVENTS = (1, 2, 3)             # виды строк: 0 игра, 1 событие из журнала, 2 хроника, 3 рыбалка, 4 Discord
HOLD = 8                       # секунд ждём, не расскажет ли о той же смерти хроника
TOP = 30                       # с запасом: на сайте 9, скрытых убирает админ-панель, следующие поднимаются
DEFAULTS = "alex ari efe kai makena noor steve sunny zuri".split()


def path(*p):
    return os.path.join(CONF["server"], *p)


def pub(*p):
    return os.path.join(CONF["out"], "pub", *p)


def read_json(file):
    try:
        with open(file, encoding="utf8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write(file, data):
    """Сайт никогда не увидит половину файла: пишем рядом и подменяем."""
    raw = data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    with open(file + ".tmp", "wb") as f:
        f.write(raw)
    os.chmod(file + ".tmp", 0o644)
    os.replace(file + ".tmp", file)


# ---------- кого не показываем ----------
class Bans:
    """Действующие баны из базы AdvancedBanX. Перечитываем, только если файлы изменились."""
    def __init__(self):
        self.stamp, self.rows, self.fresh = None, {}, 0

    def set(self, what="BAN"):
        """Ники и uuid с действующим наказанием: BAN или MUTE"""
        files = [path("plugins/AdvancedBanX/data", n) for n in ("storage.script", "storage.log")]
        stamp = [os.stat(f).st_mtime_ns if os.path.exists(f) else 0 for f in files]
        if stamp != self.stamp:
            rows = {}
            for file in files:
                if not os.path.exists(file):
                    continue
                with open(file, encoding="utf8", errors="replace") as f:
                    for line in f:
                        m = re.match(r"INSERT INTO (?:PUBLIC\.)?PUNISHMENTS VALUES\((\d+),'([^']*)','([^']*)',.*,'([A-Z_]+)',(\d+),(-?\d+)", line)
                        if m:
                            rows[m[1]] = (m[2].lower(), m[3].replace("-", "").lower(), m[4], int(m[6]))
                            continue
                        m = re.match(r"DELETE FROM (?:PUBLIC\.)?PUNISHMENTS WHERE ID=(\d+)", line)
                        if m:
                            rows.pop(m[1], None)
            self.stamp, self.rows = stamp, rows
        now = time.time() * 1000
        return {x for nick, uid, kind, end in self.rows.values() if what in kind and (end == -1 or end > now) for x in (nick, uid)}


def hidden(nick):
    low = nick.lower()
    return any(low.startswith(h[:-1]) if h.endswith("*") else low == h for h in map(str.lower, CONF["hide"]))


# ---------- скины ----------
class Skins:
    def __init__(self):
        self.urls, self.stamp, self.failed = {}, None, {}

    def _value(self, ident):
        folder = path("plugins/SkinsRestorer/skins")
        stamp = os.stat(folder).st_mtime_ns if os.path.isdir(folder) else 0
        if stamp != self.stamp:
            found = [read_json(f) or {} for f in glob.glob(folder + "/*.urlskin")]
            self.urls, self.stamp = {d.get("url"): d.get("value") for d in found}, stamp
        if ident in self.urls:
            return self.urls[ident]
        if not re.fullmatch(r"[\w .-]+", ident):
            return None
        for ext in ("playerskin", "customskin"):
            d = read_json(f"{folder}/{ident}.{ext}")
            if d and d.get("value"):
                return d["value"]
        return None

    def _own(self, uid, nick):
        """Скин из SkinsRestorer: сначала поставленный игроком, потом найденный плагином по нику."""
        ids = [((read_json(path("plugins/SkinsRestorer/players", uid + ".player")) or {}).get("skinIdentifier") or {}).get("identifier")]
        if NICK.fullmatch(nick or ""):
            ids += [(read_json(path("plugins/SkinsRestorer/cache", n + ".mojangcache")) or {}).get("uniqueId") for n in dict.fromkeys((nick, nick.lower()))]
        for ident in filter(None, ids):
            try:
                skin = json.loads(base64.b64decode(self._value(str(ident)) or ""))["textures"]["SKIN"]
                m = re.fullmatch(r"https?://textures\.minecraft\.net/texture/([0-9a-f]{20,80})", skin["url"])
                if m:
                    return m[1], (skin.get("metadata") or {}).get("model") == "slim"
            except (ValueError, KeyError, TypeError):
                continue
        return None

    def _file(self, texture):
        """Картинка скина у нас на диске: браузер не ходит за ней на чужой сервер."""
        name = texture[:32] + ".png"
        file = pub("skins", name)
        if os.path.exists(file):
            if time.time() - os.stat(file).st_mtime > 86400:
                with contextlib.suppress(OSError):      # служба входа только читает
                    os.utime(file)      # ещё нужна, уборка её не тронет
            return name
        if self.failed.get(texture, 0) > time.time():
            return None
        try:
            with urllib.request.urlopen(urllib.request.Request(CONF["textures"] + texture, headers={"User-Agent": "Mozilla/5.0"}), timeout=8) as r:
                raw = r.read(65537)
            if raw[:8] != b"\x89PNG\r\n\x1a\n" or len(raw) > 65536 or struct.unpack(">II", raw[16:24]) not in ((64, 64), (64, 32)):
                raise ValueError("не скин")
            write(file, raw)
            return name
        except (OSError, ValueError, struct.error):
            self.failed[texture] = time.time() + 600
            return None

    def of(self, uid, nick, fetch=True):
        """[файл, тонкие руки]. fetch=False: нет картинки на диске, значит стандартный скин, в сеть не ходим"""
        own = self._own(uid, nick)
        name = own and (fetch or os.path.exists(pub("skins", own[0][:32] + ".png"))) and self._file(own[0])
        if name:
            return [name, own[1]]
        x = int(re.sub(r"[^0-9a-f]", "", uid.lower()).rjust(32, "0"), 16)
        h = (x >> 64) ^ (x & (2 ** 64 - 1))
        h = ((h >> 32) ^ h) & 0xffffffff
        i = (h - 2 ** 32 if h >= 2 ** 31 else h) % 18
        return [f"def-{'wide' if i // 9 else 'slim'}-{DEFAULTS[i % 9]}.png", i < 9]


def base_pictures():
    """Стандартные скины и блоки пьедестала достаём из файла игры, который уже лежит для карты."""
    want = {f"assets/minecraft/textures/entity/player/{a}/{n}.png": pub("skins", f"def-{a}-{n}.png") for a in ("slim", "wide") for n in DEFAULTS}
    want.update({f"assets/minecraft/textures/block/{b}.png": pub("blocks", b + ".png") for b in ("gold_block", "iron_block", "copper_block")})
    if all(os.path.exists(f) for f in want.values()):
        return
    with zipfile.ZipFile(CONF["jar"]) as z:
        for inside, file in want.items():
            write(file, z.read(inside))


# ---------- онлайн ----------
def _varint(n):
    n, out = n & 0xffffffff, b""
    while True:
        b, n = n & 127, n >> 7
        out += bytes([b | (128 if n else 0)])
        if not n:
            return out


def status():
    """Обычный запрос списка серверов: спрятавшихся модераторов игра в него не включает."""
    with socket.create_connection((CONF["host"], CONF["port"]), 5) as s:
        s.settimeout(5)
        host = CONF["host"].encode()
        hello = _varint(0) + _varint(-1) + _varint(len(host)) + host + struct.pack(">H", CONF["port"]) + _varint(1)
        s.sendall(_varint(len(hello)) + hello + b"\x01\x00")
        with s.makefile("rb") as f:
            def number():
                n = i = 0
                while True:
                    b = f.read(1)
                    if not b or i > 4:
                        raise OSError("ответ оборвался")
                    n |= (b[0] & 127) << 7 * i
                    i += 1
                    if b[0] < 128:
                        return n
            number(), number()
            size = number()
            if size > 2 ** 20:
                raise OSError("слишком длинный ответ")
            p = json.loads(f.read(size))["players"]
    return int(p["online"]), int(p["max"]), [(x["name"], x["id"]) for x in p.get("sample") or [] if NICK.fullmatch(x.get("name", ""))]


def all_names():
    """Полный список ников (в обычном запросе их не больше 12)."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.settimeout(3)
        to = (CONF["host"], CONF["port"])
        s.sendto(b"\xfe\xfd\x09\x00\x00\x00\x01", to)
        token = int(s.recv(64)[5:].split(b"\0")[0])
        s.sendto(b"\xfe\xfd\x00\x00\x00\x00\x01" + struct.pack(">i", token) + b"\0\0\0\0", to)
        raw = s.recv(65535)
    return [n.decode("latin1") for n in raw.split(b"\x01player_\0\0", 1)[1].split(b"\0") if n]


def offline_uuid(nick):
    h = bytearray(hashlib.md5(("OfflinePlayer:" + nick).encode()).digest())
    h[6], h[8] = h[6] & 15 | 48, h[8] & 63 | 128
    x = h.hex()
    return f"{x[:8]}-{x[8:12]}-{x[12:16]}-{x[16:20]}-{x[20:]}"


def online(skins):
    count, most, seen = status()
    if count > len(seen):
        try:
            full = all_names()
            if len(full) == count:      # числа сошлись: никто не прячется, список можно показать целиком
                known = dict(seen)
                seen = [(n, known.get(n) or offline_uuid(n)) for n in full if NICK.fullmatch(n)]
        except (OSError, ValueError, IndexError):
            pass
    out = [n for n, _ in seen if hidden(n)]
    show = sorted((x for x in seen if x[0] not in out), key=lambda x: x[0].lower())
    return {"online": max(0, count - len(out)), "max": most, "players": [[n] + skins.of(u, n) for n, u in show]}


# ---------- чат ----------
class Words:
    """Достижения и смерти по-русски, как в игре."""
    def __init__(self):
        d = read_json(os.path.join(HERE, "words.json")) or {"titles": {}, "mobs": {}, "deaths": {}}
        self.titles, self.mobs, self.deaths = d["titles"], d["mobs"], []
        for en, ru in sorted(d["deaths"].items(), key=lambda x: -len(x[0])):
            rx = re.escape(en)
            for i in "123":
                rx = rx.replace(re.escape(f"%{i}$s"), rf"(?P<a{i}>{'[^ ]+' if i == '1' else '.+?'})")
            self.deaths.append((re.compile(rx), ru))

    def event(self, text):
        """(ник, что случилось) или None"""
        m = re.fullmatch(r"(\S+) has (made the advancement|completed the challenge|reached the goal) \[(.+)\]", text)
        if m:
            verb = {"made": "получает достижение", "completed": "завершает испытание", "reached": "достигает цели"}[m[2].split()[0]]
            return m[1], f"{verb} «{self.titles.get(m[3], m[3])}»"
        for rx, ru in self.deaths:
            m = rx.fullmatch(text)
            if m:
                g = m.groupdict()
                if any(v and hidden(v) for v in g.values()):
                    return None
                for i in "23":
                    ru = ru.replace(f"%{i}$s", self.mobs.get(g.get("a" + i), g.get("a" + i) or ""))
                return m["a1"], ru.replace("%1$s", "").strip()
        return None


class Chat:
    """Читает журнал игры с того места, где остановился. Показываем только то, что узнали точно: общий чат, достижения, смерти.
    Чат рядом помечен «[Рядом]», личных сообщений и команд здесь нет: их строки выглядят иначе и пропускаются."""
    LINE = re.compile(r"\[(\d\d):(\d\d):(\d\d)\] \[(Async Chat Thread[^\]]*|Server thread)/INFO\]: (.*)")
    SAY = re.compile(r"(?:\[Not Secure\] )?(?:([^\s<>\[\]]{1,12})\.)?<(\.?\w{2,16})> (.+)")

    def __init__(self, clean):
        self.clean, self.words, self.log, self.ino = clean, Words(), None, None
        s = read_json(self.state()) or {}
        self.items, self.last = list({(i[1], i[2], i[4]): i for i in s.get("items", [])}.values()), s.get("last", 0)
        self.start = (s.get("ino"), s.get("pos", 0))
        self.day = None                                      # игровое время, отдаёт tc_who.py
        self.took, self.alive = s.get("took", []), False     # что уже взяли у бота Core; работает ли он сейчас
        self.before = s.get("event", 0)                       # до 23.12.2026 помнили только последний номер
        self.hold, self.died = [], {}
        self.boot, self.heard, self.quiet = s.get("boot"), s.get("heard", 0), 0

    @staticmethod
    def state():
        return os.path.join(CONF["out"], "chat-state.json")

    def poll(self):
        """Дочитать журнал. True, если появилось новое."""
        file, new = path("logs/latest.log"), False
        try:
            st = os.stat(file)
        except OSError:
            return False
        if self.log and (st.st_ino != self.ino or st.st_size < self.log.tell()):   # игра начала новый журнал: старый дочитать до конца
            new = self._read()
            self.log.close()
            self.log = None
        if not self.log:
            self.log, self.ino = open(file, "rb"), st.st_ino
            if self.start[0] == st.st_ino and self.start[1] <= st.st_size:
                self.log.seek(self.start[1])
            self.start = (None, 0)
        new = self._read() or new
        if new:
            self.save()
        return new

    def save(self):
        write(self.state(), {"ino": self.ino, "pos": self.log.tell() if self.log else 0, "last": self.last, "items": self.items, "event": self.before, "took": self.took, "boot": self.boot, "heard": self.heard})

    def more(self):
        """Хроника с рыбалкой и сообщения с карты: в журнал игры они не попадают."""
        new = self._events()
        new = self._said() or new
        if new:
            self.save()
        return new

    def _events(self):
        d, now, new = read_json(CONF["events"]) or {}, time.time(), False
        self.alive = now - d.get("at", 0) < 180
        for i, at, nick, text, kind in d.get("items") or []:
            if i in self.took or i <= self.before and kind != "talk":
                continue
            self.took = (self.took + [i])[-1000:]
            if kind == "talk":                   # человек из Discord. Номер сообщения нужен, чтобы убрать удалённое
                if now - at < CHAT_HOURS * 3600:
                    new = self._add(at, self.clean(nick) or "", "", self.clean(text), 4, i) or new
                continue
            if kind == "death":
                self.died[nick] = now
                self.hold = [h for h in self.hold if h[2] != nick]
            # после перерыва досылаем пропущенное, но не то, о чём уже рассказал журнал игры
            if now - at < CHAT_HOURS * 3600 and not any(j[5] == 1 and j[2] == nick and abs(j[1] - at) < 15 for j in self.items if kind in ("adv", "death")):
                new = self._add(at, nick, "", self.clean(text), 3 if kind == "fish" else 2) or new
        gone = set(d.get("gone") or [])
        left = [i for i in self.items if i[5] != 4 or i[6] not in gone]
        if len(left) != len(self.items):
            self.items, new = left, True
        for h in [h for h in self.hold if h[0] < now]:
            self.hold.remove(h)
            new = self._add(*h[1:]) or new
        self.died = {n: a for n, a in self.died.items() if now - a < 60}
        return new

    def _said(self):
        if time.time() < self.quiet:
            return False
        try:
            with urllib.request.urlopen(CONF["said"], timeout=2) as r:
                d = json.loads(r.read(262144))
        except (OSError, ValueError):
            self.quiet = time.time() + 10       # служба входа перезапускается
            return False
        self.day = d.get("day")
        if d["boot"] != self.boot:
            self.boot, self.heard = d["boot"], 0
        new = False
        for n, at, nick, tag, text in d["items"]:
            if n > self.heard:
                self.heard = n
                if time.time() - at < 300:
                    new = self._add(at, nick, tag, self.clean(text), 0) or new
        return new

    def _add(self, at, nick, tag, text, kind, *more):
        if not text or not (nick if kind == 4 else NICK.fullmatch(nick)) or hidden(nick) or kind in EVENTS and any(map(hidden, NICK.findall(text))):
            return False
        if kind not in EVENTS and any(i[2] == nick and i[4] == text and at - i[1] < 60 for i in self.items[-6:]):
            return False                        # одно и то же подряд
        if any(i[1] == int(at) and i[2] == nick and i[4] == text for i in self.items):
            return False                        # это уже есть, пришло второй раз
        self.last += 1
        self.items.append([self.last, int(at), nick, tag, text, kind, *more])
        for event, keep in ((False, CHAT_KEEP), (True, EVENT_KEEP)):
            same = [i for i in self.items if (i[5] in EVENTS) == event]
            if len(same) > keep:
                self.items.remove(min(same, key=lambda i: i[1]))
        return True

    def _read(self):
        new = False
        while True:
            pos, raw = self.log.tell(), self.log.readline(65536)
            if not raw.endswith(b"\n"):
                self.log.seek(pos)      # строка ещё пишется
                return new
            new = self._line(raw.decode("utf8", "replace").rstrip()) or new

    def _line(self, line):
        m = self.LINE.match(line)
        if not m:
            return False
        if m[4] == "Server thread":
            if not m[5].startswith("System chat: "):
                return False
            found = self.words.event(m[5][13:])
            if not found or not NICK.fullmatch(found[0]):
                return False
            at = self._time(int(m[1]), int(m[2]), int(m[3]))
            if self.alive and re.search(r" has (?:made|completed|reached) the ", m[5]):
                return False                    # о достижениях расскажет хроника, теми же словами, что в Discord
            if self.alive and time.time() - at < HOLD:
                if found[0] not in self.died:
                    self.hold.append((time.time() + HOLD, at, found[0], "", self.clean(found[1]), 1))
                return False
            return self._add(at, found[0], "", self.clean(found[1]), 1)
        else:
            s = self.SAY.fullmatch(m[5])
            if not s:
                return False
            return self._add(self._time(int(m[1]), int(m[2]), int(m[3])), s[2], s[1] or "", self.clean(s[3]), 0)

    @staticmethod
    def _time(h, m, s):
        now = datetime.datetime.now(MSK)
        at = now.replace(hour=h, minute=m, second=s, microsecond=0)
        if at > now + datetime.timedelta(minutes=2):
            at -= datetime.timedelta(days=1)
        return int(at.timestamp())

    def show(self, banned):
        old = time.time() - CHAT_HOURS * 3600
        return [i[:6] for i in sorted(self.items, key=lambda i: i[1]) if i[1] > old and i[2].lower() not in banned and not hidden(i[2]) and not (i[5] in EVENTS and any(w.lower() in banned for w in NICK.findall(i[4])))]


def live(once=False):
    from chat_clean import clean
    base_pictures()
    skins, chat, bans = Skins(), Chat(clean), Bans()
    now, asked, misses, written = {"online": None, "max": None, "players": []}, 0, 0, None
    while True:
        try:
            chat.poll()
            chat.more()
            if time.time() - asked >= 20:
                asked = time.time()
                try:
                    now, misses = online(skins), 0
                except (OSError, ValueError, KeyError, TypeError):
                    misses += 1
                    if misses > 1 or once:      # один пропуск ещё не повод: сервер мог задуматься
                        now = {"online": None, "max": None, "players": []}
            data = dict(now, chat=chat.show(bans.set()), day=chat.day)
            if data != written or asked > time.time() - 2:
                write(pub("live.json"), dict(data, at=int(time.time())))
                written = data
        except Exception as e:                  # служба не падает из-за одной странной строки
            print("ошибка:", type(e).__name__, e, flush=True)
            if once:
                raise
        if once:
            return
        time.sleep(2)


# ---------- рекорды ----------
KINDS = {"hours": ("play_time", 72000), "mined": (None, 1), "fly": ("aviate_one_cm", 100000), "fish": ("fish_caught", 1), "mobs": ("mob_kills", 1), "deaths": ("deaths", 1)}


def records():
    base_pictures()
    people, total = [], {"hours": 0, "mined": 0, "km": 0, "mobs": 0}
    for file in glob.glob(path(CONF["world"], "players/stats/*.json")):
        stats = (read_json(file) or {}).get("stats") or {}
        custom = {k[10:]: v for k, v in (stats.get("minecraft:custom") or {}).items()}
        row = {k: (sum((stats.get("minecraft:mined") or {}).values()) if name is None else custom.get(name, 0)) // unit for k, (name, unit) in KINDS.items()}
        people.append((os.path.basename(file)[:-5], row))
        total["hours"] += custom.get("play_time", 0) / 72000
        total["km"] += sum(v for k, v in custom.items() if k.endswith("_one_cm")) / 100000
        for k in ("mined", "mobs"):
            total[k] += row[k]
    if not people:
        sys.exit("статистики нет, прежний файл оставляем")
    total = {k: int(v) for k, v in total.items()}
    banned, skins, names, faces = Bans().set(), Skins(), {}, {}

    def nick(uid):
        if uid not in names:
            try:
                with open(path("plugins/Essentials/userdata", uid + ".yml"), encoding="utf8", errors="ignore") as f:
                    m = re.search(r"^last-account-name: ['\"]?([^'\"\n]+)", f.read(), re.M)
                names[uid] = m[1].strip() if m else ""
            except OSError:
                names[uid] = ""
        return names[uid]

    top = {}
    for kind in KINDS:
        rows, used = [], set()
        for uid, row in sorted(people, key=lambda p: -p[1][kind]):
            name = nick(uid) if row[kind] > 0 else ""
            if row[kind] <= 0 or len(rows) == TOP:
                break
            if not NICK.fullmatch(name) or hidden(name) or name.lower() in used or name.lower() in banned or uid.replace("-", "") in banned:
                continue
            used.add(name.lower())
            faces.setdefault(uid, None)
            if faces[uid] is None:
                faces[uid] = skins.of(uid, name)
            rows.append([name, row[kind]] + faces[uid])
        top[kind] = rows
    write(pub("records.json"), {"at": int(time.time()), "top": top, "total": total, "people": len(people)})
    for file in glob.glob(pub("skins", "*.png")):      # скины, которые месяц никому не нужны
        if not os.path.basename(file).startswith("def-") and time.time() - os.stat(file).st_mtime > 30 * 86400:
            os.remove(file)
    print("игроков", len(people), {k: len(v) for k, v in top.items()}, total)


if __name__ == "__main__":
    CONF.update(read_json(os.environ.get("TC_CONF", "/etc/tc-site.json")) or {})
    for d in ("skins", "blocks"):
        os.makedirs(pub(d), exist_ok=True)
    {"live": live, "records": records, "once": lambda: live(True)}[sys.argv[1]]()
