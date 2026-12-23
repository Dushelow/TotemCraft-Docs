#!/usr/bin/env python3
"""Вход игроков на сайт и «Где я» на онлайн-карте. Работает на игровом сервере, базы игры только читает.

  tc_who.py          служба tc-who: слушает 127.0.0.1:8124, наружу её отдаёт nginx карты по адресу /who, только серверу сайта
  Здесь же чат с карты: сообщение вошедшего игрока уходит в игру (tellraw через RCON) и в Discord (команда DiscordSRV), как это делает DiscordSRV.
  Мут и бан действуют, ссылки, реклама и политика не проходят (chat_clean.py), кто и что написал, видно в journalctl -u tc-who.

  tc_who.py check    всё ли на месте: базы, RCON, сколько игроков видно. Ников и мест не печатает

Кто кого видит, решается здесь, а не в браузере: игрок видит себя, соклановцев и союзные кланы (SimpleClans), оператор сервера всех.
Обзор: ещё видно чужих, которые сейчас рядом с кем-то из своих, и LINGER секунд после, на том месте, где их видели. Под открытым небом
хватает расстояния, 64 блока, как у таблички с ником. Совсем рядом, до 16 блоков, видно и сквозь стены
(кроме присевшего). Дальше под крышей, под землёй, в Незере и присевшего видно, только если свой смотрит в ту сторону и между ними нет блоков:
иначе карта выдавала бы базы. Зелье невидимости прячет всегда.
Соклановец, который спрятался (SimpleVanish) или скрыт на сайте (tc-site.json), не показывается: берём только тех, кто есть в live.json.

Разговор с сайтом зашифрован общим ключом (ChaCha20-Poly1305, /etc/tc-who.key здесь, who.key на сайте), потому что пароль идёт
между серверами. Пароль нигде не хранится и в журнал не пишется. Отпечаток v меняется вместе с паролем: сменили пароль в игре,
и вход на сайте закрылся. Места игроков спрашиваем у игры через RCON одной командой на мир и только пока кто-то смотрит.
"""
import collections
import hashlib
import hmac
import json
import math
import os
import re
import socket
import sqlite3
import struct
import sys
import threading
import time
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import bcrypt
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305

import tc_data as T

try:
    from chat_clean import clean
except Exception:               # без правил чат с карты не работает, вход и места работают
    def clean(_):
        return None

PORT = int(os.environ.get("TC_WHO_PORT", 8124))
FRESH = 1.5                     # секунд держим места: сколько бы людей ни смотрело, игру спрашиваем не чаще
TRIES, WINDOW = 10, 900         # неудачных попыток на один ник за 15 минут. На адрес считает сайт
SIGHT, CLOSE, LINGER = 64, 16, 20   # блоков обзора; блоков, на которых видно и сквозь стены (в tc-site.json: "sight", 0 выключает), секунд памяти
ANGLE, RAYS = 60, 24            # на сколько градусов от прицела ещё видно; сколько взглядов проверяем за раз, ближние первыми
IF = 'if predicate {"type":"minecraft:entity_properties","entity":"this","predicate":{%s}}'
ALIVE = "gamemode=!spectator,nbt=!{Health:0.0f}"
SNEAK = '"flags":{"is_sneaking":false}'
AIM = '"minecraft:type_specific/player":{"looking_at":{"minecraft:entity_type":"minecraft:player"}}'
BARE = ALIVE + ',nbt=!{active_effects:[{id:"minecraft:invisibility"}]}'
SAY_LONG, SAY_GAP, SAY_MINUTE = 200, 3, 8   # знаков в сообщении, секунд между сообщениями, сообщений в минуту
WORLDS = {"over": "minecraft:overworld", "nether": "minecraft:the_nether", "end": "minecraft:the_end"}
SPOT = re.compile(r" has the following entity data: \[(-?[\d.E+-]+)d, (-?[\d.E+-]+)d, (-?[\d.E+-]+)d\]")
TURN = re.compile(r" has the following entity data: \[(-?[\d.E+-]+)f, (-?[\d.E+-]+)f\]")
WORD = re.compile(r"\.?\w{2,16}")
DUMMY = bcrypt.hashpw(b"-", bcrypt.gensalt(12))   # незнакомый ник проверяется столько же времени, сколько знакомый


# ---------- шифр ----------
def seal(key, data, aad):
    n = os.urandom(12)
    return n + ChaCha20Poly1305(key).encrypt(n, json.dumps(data, ensure_ascii=False).encode(), aad)


def unseal(key, raw, aad):
    return json.loads(ChaCha20Poly1305(key).decrypt(raw[:12], raw[12:], aad))


# ---------- игра ----------
class Rcon:
    """Одно постоянное соединение: на каждое новое игра пишет строку в журнал."""
    def __init__(self):
        self.s = None

    def _exact(self, n):
        out = b""
        while len(out) < n:
            b = self.s.recv(n - len(out))
            if not b:
                raise OSError("RCON закрыл соединение")
            out += b
        return out

    def _send(self, kind, text):
        body = struct.pack("<ii", 7, kind) + text.encode() + b"\0\0"
        self.s.sendall(struct.pack("<i", len(body)) + body)

    def _read(self):
        size = struct.unpack("<i", self._exact(4))[0]
        if not 10 <= size <= 65536:
            raise OSError("непонятный ответ RCON")
        b = self._exact(size)
        return struct.unpack("<i", b[:4])[0], b[8:-2].decode("utf8", "replace")

    def _open(self):
        conf = {}
        with open(T.path("server.properties"), encoding="utf8", errors="replace") as f:
            for line in f:
                k, eq, v = line.rstrip("\n").partition("=")
                if eq and k.startswith("rcon."):
                    conf[k] = re.sub(r"\\(.)", r"\1", v)
        self.s = socket.create_connection((T.CONF["host"], int(conf.get("rcon.port", 25575))), 3)
        self.s.settimeout(3)
        self._send(3, conf.get("rcon.password", ""))
        if self._read()[0] == -1:
            raise OSError("RCON не принял пароль")

    def close(self):
        if self.s:
            self.s.close()
        self.s = None

    def _once(self, cmd):
        if not self.s:
            self._open()
        self._send(2, cmd)
        out = part = self._read()[1]
        while len(part) >= 4096:        # длинный ответ игра режет на куски по 4096 знаков
            try:
                part = self._read()[1]
            except TimeoutError:
                break
            out += part
        return out

    def ask(self, cmd):
        for last in (False, True):      # игра перезапускалась: соединение старое, пробуем ещё раз
            try:
                return self._once(cmd)
            except (OSError, struct.error):
                self.close()
                if last:
                    raise


def angle(turn, a, b):
    """Сколько градусов между взглядом игрока в точке a и точкой b"""
    yaw, pitch = map(math.radians, turn)
    look = (-math.sin(yaw) * math.cos(pitch), -math.sin(pitch), math.cos(yaw) * math.cos(pitch))
    way = [q - p for p, q in zip(a, b)]
    return math.degrees(math.acos(max(-1, min(1, sum(x * y for x, y in zip(look, way)) / (math.hypot(*way) or 1))))) if any(way) else 0


def spots(text, what=SPOT):
    """«Ник has the following entity data: [x, y, z]» подряд, без переносов. Перед ником может стоять приставка."""
    at = 0
    for m in what.finditer(text):
        yield [x for w in WORD.findall(text[at:m.start()]) for x in ((w[1:], w) if w[0] == "." else (w,))], [round(float(v), 1) for v in m.groups()]
        at = m.end()


class Base:
    """Читает чужую базу: коротко, только на чтение."""
    def __init__(self, *file):
        self.file = T.path(*file)

    def rows(self, sql, *args):
        c = sqlite3.connect(f"file:{self.file}?mode=ro", uri=True, timeout=2)
        try:
            return c.execute(sql, args).fetchall()
        finally:
            c.close()


def matches(password, stored):
    """Как проверяет AuthMe: новые записи BCRYPT, старые $SHA$соль$sha256(sha256(пароль)+соль)."""
    raw = password.encode()
    if stored.startswith("$SHA$"):
        _, _, salt, want = (stored.split("$") + [""] * 4)[:4]
        got = hashlib.sha256((hashlib.sha256(raw).hexdigest() + salt).encode()).hexdigest()
        return bool(want) and hmac.compare_digest(got, want)
    if not re.match(r"\$2[abxy]\$\d\d\$.{53}$", stored):
        return False
    return bcrypt.checkpw(raw, stored.encode())


def quiet(text):
    """Для Discord: разметка не срабатывает, упоминаний нет, а «%...%», «@a» и «\\n» плагин не принимает за свои команды."""
    return re.sub(r"[*_~`|>@%<#\\]", lambda m: ("\\" if m[0] in "*_~`|>" else "") + m[0] + ("\u200b" if m[0] in "@%<#\\" else ""), text)


class Who:
    def __init__(self, key):
        self.key, self.rcon, self.skins, self.bans = key, Rcon(), T.Skins(), T.Bans()
        self.auth, self.clan = Base("plugins/AuthMe/authme.db"), Base("plugins/SimpleClans/SimpleClans.db")
        self.fails, self.hash, self.look, self.side = collections.defaultdict(list), threading.Lock(), threading.Lock(), threading.Lock()
        self.now, self.at, self.tags, self.tags_at, self.allies, self.saw = [], 0, {}, 0, {}, {}
        self.clock, self.sun, self.day_at = Rcon(), None, 0
        self.boot, self.said, self.told = os.urandom(6).hex(), collections.deque(maxlen=50), collections.defaultdict(list)

    # ---------- игровое время ----------
    def day(self):
        """[тик суток, когда спросили, идёт ли время]. Спрашивает игру раз в 20 секунд в стороне, чтобы чат не ждал ответа"""
        if time.time() - self.day_at > 20:
            self.day_at = time.time()
            threading.Thread(target=self._day, daemon=True).start()
        return self.sun if self.sun and time.time() - self.sun[1] < 60 else None

    def _day(self):
        try:
            m = re.search(r" is at (\d+) tick", self.clock.ask("minecraft:time query day"))
        except (OSError, struct.error):
            return
        if m:
            t, was = int(m[1]) % 24000, self.sun
            self.sun = [t, int(time.time()), not was or was[0] != t]

    # ---------- кто это ----------
    def account(self, nick):
        r = self.auth.rows("SELECT realname, password FROM authme WHERE username = ?", nick.lower())
        return r[0] if r else None

    def mark(self, stored):
        return hmac.new(self.key, stored.encode(), "sha256").hexdigest()[:24]

    def op(self, nick):
        ops = T.read_json(T.path("ops.json")) or []
        return any(o.get("name") == nick for o in ops) or nick in T.CONF.get("admins", [])

    def clans(self):
        with self.side:
            if time.time() - self.tags_at > 20:
                try:
                    self.tags = {n.lower(): t for n, t in self.clan.rows("SELECT name, tag FROM sc_players WHERE tag <> ''")}
                    self.tags_at = time.time()
                except sqlite3.Error:
                    self.tags = {}      # не узнали клан: лучше не показать никого, чем показать чужим
                try:
                    a = {t.lower(): {x.strip().lower() for x in (p or "").split("|") if x.strip()} for t, p in self.clan.rows("SELECT tag, packed_allies FROM sc_clans")}
                    self.allies = {t: {x for x in f if t in a.get(x, ())} for t, f in a.items()}   # союз, если его признают оба
                except sqlite3.Error:
                    self.allies = {}
            return self.tags

    def uid(self, nick):
        for u in [T.offline_uuid(nick)] + [str(x.get("uuid")) for x in T.read_json(T.path("usercache.json")) or [] if x.get("name") == nick]:
            if os.path.exists(self.file(u)):
                return u
        return T.offline_uuid(nick)

    @staticmethod
    def file(uid):
        return T.path(T.CONF["world"], "players/data", uid + ".dat")

    def skin(self, uid, nick):
        with self.side:
            return self.skins.of(uid, nick, False)[0]

    def card(self, nick):
        return {"nick": nick, "clan": self.clans().get(nick.lower(), ""), "admin": self.op(nick), "skin": self.skin(self.uid(nick), nick)}

    def banned(self, nick):
        with self.side:
            b = self.bans.set()
        return nick.lower() in b or T.offline_uuid(nick).replace("-", "") in b

    # ---------- вход ----------
    def login(self, nick, password):
        if not isinstance(nick, str) or not isinstance(password, str) or not T.NICK.fullmatch(nick) or not 0 < len(password.encode()) <= 72:
            return {"error": "no"}
        low, now = nick.lower(), time.time()
        with self.side:
            for k in [k for k, v in self.fails.items() if v[-1] < now - WINDOW]:
                del self.fails[k]
            recent = [t for t in self.fails.get(low, []) if t > now - WINDOW]
            if len(recent) >= TRIES:
                return {"error": "wait"}
            self.fails[low] = recent + [now]        # считаем до проверки: сто запросов сразу не проскочат
        if not self.hash.acquire(timeout=3):        # по одному паролю за раз: игре процессор нужнее
            return {"error": "busy"}
        try:
            row = self.account(nick)
            good = matches(password, row[1]) if row else bcrypt.checkpw(password.encode(), DUMMY) and False
        finally:
            self.hash.release()
        if not good:
            return {"error": "no"}
        with self.side:
            self.fails.pop(low, None)
        if self.banned(row[0]):
            return {"error": "ban"}
        return {"me": self.card(row[0]), "v": self.mark(row[1])}

    # ---------- где кто ----------
    def people(self):
        """Все, кто в игре: [(ник, мир, x, y, z)]. Один ответ на всех смотрящих."""
        with self.look:
            if time.monotonic() - self.at < FRESH:
                return self.now
            get = " run data get entity @s Pos"
            found = [(where, words, xyz) for where, dim in WORLDS.items() for words, xyz in spots(self.rcon.ask(f"execute in {dim} as @a[distance=0..]" + get))]
            ask = list({w.lower() for _, words, _ in found for w in words})
            real = {r[0] for r in self.auth.rows(f"SELECT realname FROM authme WHERE username IN ({','.join('?' * len(ask))})", *ask)} if ask else set()
            out = []
            for where, words, xyz in found:
                nick = next((w for w in reversed(words) if w in real), None)
                if nick:
                    out.append((nick, where, *xyz))
            self.now, self.at = out, time.monotonic()
            self.watch(real, get)
            return out

    def watch(self, real, get):
        """Кто кого сейчас видит: self.saw[(кто, кого)] = когда и где. Помним LINGER секунд"""
        now, sight = time.monotonic(), T.CONF.get("sight", SIGHT)
        self.saw = {k: v for k, v in self.saw.items() if now - v[0] < LINGER}
        if not sight or len(self.now) < 2:
            return
        def names(q, get=get):
            return {next((w for w in reversed(words) if w in real), None) for words, _ in spots(self.rcon.ask(q + get))}
        eyes, bare = names(f"execute as @a[{ALIVE}]"), names(f"execute as @a[{BARE}]")
        out = names(f"execute in {WORLDS['over']} as @a[distance=0..,{BARE}] at @s {IF % SNEAK} positioned over motion_blocking_no_leaves if entity @s[dy=400]")
        stand = names(f"execute as @a[{BARE}] at @s {IF % SNEAK}")
        public, hard = self.public(), []
        for b, where, *q in self.now:
            if b not in bare or b not in public or where == "end":
                continue
            for a, there, *p in self.now:
                far = math.dist(p, q) if a != b and a in eyes and there == where else sight + 1
                if far <= sight:
                    if b in out or far <= CLOSE and b in stand:
                        self.saw[a, b] = (now, where, q, a in public)
                    else:
                        hard.append((far, a, b, where, p, q))
        # под крышей, под землёй, присел или в Незере: только если на него правда смотрят
        if not hard:
            return
        turn = {next((w for w in reversed(words) if w in real), None): r for words, r in spots(self.rcon.ask("execute as @a run data get entity @s Rotation"), TURN)}
        aim, near = names(f"execute as @a {IF % AIM}"), {}
        hard = sorted(h for h in hard if h[1] in turn and angle(turn[h[1]], h[4], h[5]) <= ANGLE)[:RAYS]
        for a in {h[1] for h in hard} & aim:        # игра сама говорит, что он смотрит прямо на игрока: на того, кто ближе всех к прицелу
            me = next(p for p in self.now if p[0] == a)
            near[a] = min((p for p in self.now if p[0] != a and p[1] == me[1]), key=lambda p: angle(turn[a], me[2:], p[2:]))[0]
        for far, a, b, where, p, q in hard:
            if near.get(a) == b or self.clear(a, b, far):
                self.saw[a, b] = (now, where, q, a in public)

    def clear(self, a, b, far):
        """Луч от глаз к глазам: через каждый блок пусто (воздух, вода, трава). Стекло и забор лучу мешают, тогда выручает прицел."""
        end = math.ceil(far)
        for i in range(1, end, 40):                 # длиннее команду игра не примет
            ray = "".join(f" if block ^ ^ ^{n} #replaceable" for n in range(i, min(i + 40, end)))
            if "entity data" not in self.rcon.ask(f"execute as {a} at @s anchored eyes facing entity {b} eyes{ray} run data get entity @s Pos"):
                return False
        return True

    @staticmethod
    def public():
        """Кого показывает сайт: без спрятавшихся и скрытых"""
        return {p[0] for p in (T.read_json(T.pub("live.json")) or {}).get("players") or []}

    def left(self, nick):
        """Где вышел из игры: записывает AuthMe (SaveQuitLocation). Сами файлы игроков игра закрывает от чужих, от них берём только время."""
        r = self.auth.rows("SELECT x, y, z, world, lastlogin FROM authme WHERE username = ?", nick.lower())
        ends = {T.CONF["world"]: "over", T.CONF["world"] + "_nether": "nether", T.CONF["world"] + "_the_end": "end"}
        if not r or r[0][3] not in ends or not (r[0][0] or r[0][2]):
            return None
        x, y, z, world, at = r[0]
        try:
            at = os.stat(self.file(self.uid(nick))).st_mtime
        except OSError:
            at = (at or 0) / 1000
        return {"nick": nick, "where": ends[world], "x": round(x, 1), "y": round(y, 1), "z": round(z, 1), "on": False, "at": int(at), "rel": "me"}

    def known(self, nick, v):
        """Ник вошедшего или None: сменил пароль, забанен"""
        row = self.account(nick) if isinstance(nick, str) else None
        return row[0] if row and hmac.compare_digest(self.mark(row[1]), str(v)) and not self.banned(row[0]) else None

    # ---------- чат с карты ----------
    def say(self, nick, v, text):
        nick = self.known(nick, v)
        if not nick:
            return {"gone": True}
        text = "".join(c for c in re.sub(r"\s+", " ", text if isinstance(text, str) else "").replace("\u00a7", "") if unicodedata.category(c)[0] != "C").strip()[:SAY_LONG]
        if not text:
            return {"error": "empty"}
        with self.side:
            muted = self.bans.set("MUTE")
        if nick.lower() in muted or T.offline_uuid(nick).replace("-", "") in muted:
            return {"error": "mute"}
        shown = clean(text)
        if shown is None:
            return {"error": "bad"}
        now = time.time()
        with self.side:
            last = [x for x in self.told[nick] if x[0] > now - 60]
            if last and (now - last[-1][0] < SAY_GAP or len(last) >= SAY_MINUTE):
                return {"error": "fast"}
            if any(x[1] == text for x in last):
                return {"error": "same"}
            self.told[nick] = last + [(now, text)]
        tag = self.clans().get(nick.lower(), "")
        line = ["", "[", {"text": "Онлайн-карта", "color": "aqua"}, "] ", {"text": f"{nick} » {text}"}]
        with self.look:
            self.rcon.ask("minecraft:tellraw @a " + json.dumps(line, ensure_ascii=False, separators=(",", ":")))
            print(f"чат с карты: {nick}: {text}", flush=True)
            if T.CONF.get("discord"):
                try:
                    out = self.rcon.ask(f"discord broadcast #{T.CONF['discord']} **[Онлайн-карта]** {quiet(nick)} » {quiet(text)}")
                    if out.strip():
                        print("Discord ответил:", out.strip()[:200], flush=True)
                except (OSError, struct.error) as e:    # в игру уже ушло, повторять нельзя
                    print("в Discord не ушло:", type(e).__name__, flush=True)
        with self.side:
            self.said.append([self.said[-1][0] + 1 if self.said else 1, int(now), nick, tag, text])
        return {"ok": True, "text": shown}

    def seen(self, nick, v, panel=False):
        me = None
        if nick:
            nick = self.known(nick, v)
            if not nick:
                return {"gone": True}
            me = self.card(nick)
        elif not panel:
            return {"gone": True}
        everyone, clans = panel or me["admin"], self.clans()
        public, out = self.public(), []
        mine = me["clan"].lower() if me else ""
        friends = self.allies.get(mine, set()) if mine else set()
        for who, where, x, y, z in self.people():
            clan = clans.get(who.lower(), "")
            rel = "me" if me and who == me["nick"] else "" if who not in public and not everyone else "clan" if mine and clan.lower() == mine else "ally" if clan.lower() in friends else "all" if everyone else ""
            if rel:
                out.append({"nick": who, "clan": clan, "where": where, "x": x, "y": y, "z": z, "on": True, "rel": rel, "skin": self.skin(self.uid(who), who)})
        shown, last = {p["nick"] for p in out}, {}
        for (a, b), (at, where, q, open_) in list(self.saw.items()) if me and not everyone else ():
            side = clans.get(a.lower(), "").lower()
            if b not in shown and (a == me["nick"] or open_ and side and (side == mine or side in friends)) and at >= last.get(b, (0,))[0]:
                last[b] = (at, where, q, a)
        now = time.monotonic()
        for b, (at, where, (x, y, z), a) in last.items():
            old = 0 if at >= self.at - .5 else now - at
            if old < LINGER:
                out.append({"nick": b, "clan": clans.get(b.lower(), ""), "where": where, "x": round(x), "y": round(y), "z": round(z), "on": True, "rel": "near", "skin": self.skin(self.uid(b), b),
                            "by": "" if a == me["nick"] else a, "old": round(old), "fade": round(1 - old / LINGER, 2)})
        if me and not any(p["rel"] == "me" for p in out):
            p = self.left(me["nick"])
            if p:
                out.append({**p, "clan": me["clan"], "skin": me["skin"]})
        return {"me": me, "seen": out}

    def answer(self, q):
        if abs(time.time() - float(q.get("t", 0))) > 60:
            return {"error": "time"}
        if q.get("do") == "login":
            return self.login(q.get("nick"), q.get("password"))
        if q.get("do") == "seen":
            return self.seen(q.get("nick"), q.get("v"), q.get("panel") is True)
        if q.get("do") == "say":
            return self.say(q.get("nick"), q.get("v"), q.get("text"))
        return {"error": "what"}


class Door(BaseHTTPRequestHandler):
    who, timeout = None, 10

    def do_GET(self):
        """Сообщения с карты для tc_data.py. Наружу не видно: nginx пропускает только /who"""
        if self.path != "/said":
            return self.send_error(404)
        with self.who.side:
            body = json.dumps({"boot": self.who.boot, "items": list(self.who.said), "day": self.who.day()}, ensure_ascii=False).encode()
        self.reply(body, "application/json")

    def do_POST(self):
        try:
            size = int(self.headers.get("Content-Length") or 0)
            if self.path != "/who" or not 28 < size <= 4096:
                return self.send_error(404)
            raw = self.rfile.read(size)
            q = unseal(self.who.key, raw, b"tc-who-q1")
        except (ValueError, InvalidTag, OSError):
            return self.send_error(403)
        try:
            a = self.who.answer(q)
        except Exception as e:          # в журнал только вид ошибки: в запросе мог быть пароль
            print("ошибка:", type(e).__name__, flush=True)
            a = {"error": "down"}
        self.reply(seal(self.who.key, a, b"tc-who-a1" + raw[:12]), "application/octet-stream")

    def reply(self, body, kind):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


def key():
    with open(os.path.join(os.environ.get("CREDENTIALS_DIRECTORY", "/etc"), "tc-who.key")) as f:
        k = bytes.fromhex(f.read().strip())
    if len(k) != 32:
        raise SystemExit("ключ должен быть 32 байта: openssl rand -hex 32")
    return k


def check():
    w = Who(os.urandom(32))
    print("записей в AuthMe:", w.auth.rows("SELECT count(*) FROM authme")[0][0], "| в кланах:", len(w.clans()), "| операторов:", len(T.read_json(T.path("ops.json")) or []))
    a = time.monotonic()
    n = w.people()
    print(f"в игре видно: {len(n)}, ответ за {(time.monotonic() - a) * 1000:.0f} мс, по мирам: {dict(collections.Counter(p[1] for p in n))}")
    print("мест выхода записано:", w.auth.rows("SELECT count(*) FROM authme WHERE x <> 0 OR z <> 0")[0][0])


if __name__ == "__main__":
    T.CONF.update(T.read_json(os.environ.get("TC_CONF", "/etc/tc-site.json")) or {})
    if sys.argv[1:] == ["check"]:
        check()
    else:
        Door.who = Who(key())
        s = ThreadingHTTPServer((os.environ.get("TC_WHO_HOST", "127.0.0.1"), PORT), Door)
        s.daemon_threads = True
        s.serve_forever()
