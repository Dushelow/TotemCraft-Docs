#!/usr/bin/env python3
"""Новости для главной страницы: что было на сервере. Считается раз в сутки после снимка статистики, ИИ не участвует.

  tc_news.py            собрать news.json                 таймер tc-days, после снимка
  tc_news.py show [N]   показать, что вышло бы за последние N дней, ничего не записывая

Как это устроено. Всё, что случилось, превращается в список событий с весом: новичок, первое на сервере достижение, редкость,
место в рекордах, круглое число, лучший за день, необычная смерть. Чем событие старше, тем оно легче (AGE за день), за повтор вес
тоже снижается. Сверху самое весомое, под ним ещё ROWS, один человек только один раз.
Поэтому пустой день не ломает блок. Не было новичков: сверху что-то другое. Не было никого неделю: поднимается то, что есть всегда
(память сервера, вызов дня, общая цель). Каждая строка несёт свою дату, слово «вчера» ставит сайт, когда это правда.
Любой источник может пропасть (журнал, снимок, достижения): остальные работают без него.
"""
import collections
import datetime
import glob
import gzip
import json
import os
import re
import sys
import time

import tc_data as T
import tc_days as D

ROWS, WEEK, AGE = 5, 7, 8          # строк под главной новостью; сколько дней назад смотрим; сколько веса уходит за день
LOW = 15                           # легче этого не показываем
MOON = 384400
GIVEN = 5                          # больше стольких достижений в одну секунду: выданы командой, а не получены в игре
UNIT = {"hours": ("час", "часа", "часов"), "mined": ("блок", "блока", "блоков"), "km": ("километр", "километра", "километров"), "mobs": ("моб", "моба", "мобов"),
        "fish": ("рыба", "рыбы", "рыб"), "trade": ("сделка", "сделки", "сделок"), "bred": ("животное", "животных", "животных"), "adv": ("достижение", "достижения", "достижений"),
        "people": ("игрок", "игрока", "игроков"), "min": ("минута", "минуты", "минут"), "month": ("месяц", "месяца", "месяцев"), "year": ("год", "года", "лет")}
# круглые числа одного игрока: (порог, вес)
ROUND = {"hours": ((50, 44), (100, 60), (250, 66), (500, 74), (1000, 88), (1500, 80), (2000, 90), (3000, 90), (4000, 90), (5000, 92)),
         "mined": ((50000, 44), (100000, 58), (250000, 66), (500000, 76), (1000000, 90), (2000000, 90), (3000000, 90), (5000000, 92)),
         "km": ((500, 44), (1000, 56), (2500, 62), (5000, 70), (10000, 82), (20000, 88), (40000, 92)),
         "mobs": ((10000, 50), (50000, 62), (100000, 72), (250000, 80), (500000, 86), (1000000, 92))}
# Как пишем: «Ник - что произошло», без «получает», «преодолевает» и без рода: мы не знаем, он это или она
DID = {"hours": "{} в игре", "mined": "{} за всё время", "km": "{} за всё время", "mobs": "{} за всё время"}
# лучший за день: сколько нужно, чтобы об этом стоило писать
BEST = {"mined": 3000, "km": 60, "mobs": 800, "fish": 60, "trade": 100, "bred": 40}
FULL = {"mined": ("добытый блок", "добытых блока", "добытых блоков"), "mobs": ("убитый моб", "убитых моба", "убитых мобов"), "fish": ("пойманная рыба", "пойманные рыбы", "пойманных рыб"),
        "trade": ("сделка с жителями", "сделки с жителями", "сделок с жителями"), "bred": ("разведённое животное", "разведённых животных", "разведённых животных")}
RANK = {"hours": "по времени в игре", "mined": "по добыче", "fly": "по полётам", "fish": "по рыбалке", "mobs": "по охоте"}
SHARED = {"mined": (1000000, "добыто"), "hours": (1000, "наиграно"), "km": (10000, "пройдено"), "mobs": (100000, "убито"), "people": (100, "побывало на сервере")}
MONTHS = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split()


def word(n, forms):
    a, b = n % 100, n % 10
    return forms[2] if 10 < a < 20 or b == 0 or b > 4 else forms[0] if b == 1 else forms[1]


def num(n):
    return f"{int(n):,}".replace(",", "\u00a0")


def many(n, kind, forms=None):
    return f"{num(n)} {word(int(n), forms or UNIT[kind])}"


def among(n):
    return f"{num(n)} {'игрока' if n % 10 == 1 and n % 100 != 11 else 'игроков'}"


_SOUND = [("shch", "щ"), ("zh", "ж"), ("kh", "х"), ("ch", "ч"), ("sh", "ш"), ("ts", "ц"), ("yu", "ю"), ("ya", "я")] + list(zip("abcdefghijklmnopqrstuvwxyz", "абкдефгхижклмнопкрстуввхыз"))
_RUDE = re.compile(r"жоп|к[уы]рв|хуй|хуе|хуи|пизд|еба[тнл]|бля[тд]|сука|пид[оа]р|гитлер|hitler|nazi|sex|porn|1488")


def decent(nick):
    """Ник можно вынести на главную. Проверяем и так, как он читается по-русски: латиницей пишут то же самое"""
    low = nick.lower()
    said = low
    for a, b in _SOUND:
        said = said.replace(a, b)
    if any(_RUDE.search(x) for x in (low, said, re.sub(r"[\W_\d]+", "", said))):
        return False
    from chat_clean import _bad
    return not any(_bad(w) for x in (low, said) for w in [x] + re.split(r"[\W_\d]+", x) if w)


def shift(day, n):
    return (datetime.date.fromisoformat(day) + datetime.timedelta(n)).isoformat()


def turn(day):
    """Номер дня: им выбираем, что показать сегодня, чтобы каждый день было другое, а повторный расчёт дал то же самое"""
    return datetime.date.fromisoformat(day).toordinal()


# ---------- события одного дня ----------
class News:
    """Всё, что нужно для расчёта, уже собрано: файлов здесь не читаем, поэтому легко проверить любой случай.
    meters: {дата снимка: {uid: {показатель: число}}}, got: [(дата, время, достижение, uid)], deaths: [(дата, время, ник, текст)],
    adv: {достижение: [название, описание]}, nick(uid): ник или '', если игрока показывать нельзя; old: прошлые выпуски"""
    def __init__(self, day, meters=None, got=(), deaths=(), adv=None, nick=lambda u: "", old=()):
        self.day, self.meters, self.adv, self.nick, self.deaths = day, meters or {}, adv or {}, nick, deaths
        self.old = sorted((o for o in old if o["day"] < day), key=lambda o: o["day"])[-WEEK:]
        self.got = sorted(g for g in got if g[0] <= day)
        self.known = [g for g in self.got if g[2] in self.adv]
        self.holders, self.first = collections.Counter(), {}
        for g in self.known:
            self.holders[g[2]] += 1
            self.first.setdefault(g[2], g)

    def item(self, kind, score, day, text, uid="", at="", label="", nick=None):
        return {"k": kind, "w": score, "d": day, "t": at, "u": uid, "n": self.nick(uid) if nick is None else nick, "h": label, "x": text}

    def achievements(self, day, fresh):
        for d, at, key, uid in self.known:
            if d != day or uid in fresh:
                continue
            title, c = self.adv[key][0], self.holders[key]
            if self.first[key] == (d, at, key, uid):
                yield self.item("first", 100, d, f"достижение «{title}», первое на сервере", uid, at, "Первое на сервере")
            elif c <= 100:
                yield self.item("rare", 88 if c <= 5 else 76 if c <= 25 else 60, d, f"достижение «{title}», есть у {among(c)}", uid, at, "Редкое достижение")
            else:
                yield self.item("adv", 36 if c <= 300 else 26 if c <= 900 else 18, d, f"достижение «{title}»", uid, at, "Достижение")

    def newbies(self, day, a, b):
        fresh = {u: m["hours"] for u, m in b.items() if u not in a and m["hours"] > 0}
        seen = [u for u in fresh if self.nick(u)]
        for u in seen:
            if fresh[u] < .25:                # зашёл и вышел: героем дня не делаем
                continue
            mine = [g for g in self.known if g[3] == u and g[0] <= shift(day, 1)]
            hours = fresh[u]
            spent = many(round(hours), "hours") if hours >= 1.5 else "час" if hours >= .92 else many(round(hours * 60), "min")
            text = f"впервые на сервере, {spent} в игре"
            if mine:
                text += f" и {many(len(mine), 'adv')}"
            yield self.item("new", 78 + min(4, len(mine) / 4) if hours >= 1 or len(mine) >= 3 else 52, day, text, u, label="Новый игрок")
        if len(seen) >= 3:
            yield self.item("newbies", 46, day, f"Новых игроков за день: {num(len(seen))}", nick="", label="Новые игроки")

    def numbers(self, day, a, b, one_day):
        """Круглые числа, места в рекордах, лучшие за день. a, b: снимки до и после"""
        shown = {u: m for u, m in b.items() if self.nick(u)}
        for u, m in shown.items():
            for kind, steps in ROUND.items():
                was = a.get(u, {}).get(kind, 0)
                hit = [s for s in steps if was < s[0] <= m[kind]]
                if hit:
                    yield self.item("round", hit[-1][1], day, DID[kind].format(many(hit[-1][0], kind, FULL.get(kind))), u, label="За всё время")
        for kind, about in RANK.items():
            was = {u: i for i, u in enumerate(sorted((u for u in shown if a.get(u, {}).get(kind, 0) > 0), key=lambda u: -a[u][kind]), 1)}
            for i, u in enumerate(sorted((u for u in shown if shown[u][kind] > 0), key=lambda u: -shown[u][kind])[:10], 1):
                if len(was) >= 20 and i < was.get(u, 999) and shown[u][kind] > a.get(u, {}).get(kind, 0):
                    yield self.item("rank", 96 if i == 1 else 78 if i < 4 else 57, day, f"теперь {i}-е место {about}", u, label="Рекорды")
        if one_day:
            for kind, least in BEST.items():
                best = max(((m[kind] - a.get(u, {}).get(kind, 0), u) for u, m in shown.items()), default=(0, ""))
                if best[0] >= least:
                    yield self.item("best", 40 + min(14, best[0] / least * 2), day, many(best[0], kind, FULL.get(kind)) + " за день", best[1], label="Больше всех за день")
        ta, tb = ({k: len(x) if k == "people" else sum(m.get(k, 0) for m in x.values()) for k in SHARED} for x in (a, b))
        for kind, (step, done) in SHARED.items():
            if tb[kind] // step > ta[kind] // step:
                yield self.item("shared", 68, day, f"{many(tb[kind] // step * step, kind)} {done} за всё время", nick="", label="Весь сервер")
        if ta["km"] // MOON < tb["km"] // MOON:
            n = int(tb["km"] // MOON)
            yield self.item("moon", 120, day, "Всем сервером дошли до Луны" if n == 1 else "Всем сервером вернулись с Луны" if n % 2 == 0 else "Всем сервером снова дошли до Луны", nick="", label="Общий путь")

    def of_day(self, day):
        """Снимок делается утром: день «22-е» лежит между снимками 22-го и 23-го. Пропал снимок: берём ближайший, но не дальше трёх дней"""
        out, fresh = [], set()
        after = next((d for d in (shift(day, 1), shift(day, 2)) if d in self.meters), None)
        before = next((d for d in (day, shift(day, -1), shift(day, -2)) if d in self.meters), None)
        if after and before and (after == shift(day, 1) or shift(day, 1) not in self.meters):
            a, b = self.meters[before], self.meters[after]
            whole = after == shift(day, 1) and before == day
            if b and (whole or after == shift(day, 1)) and sum(m["hours"] for m in b.values()) >= sum(m["hours"] for m in a.values()):
                got = list(self.newbies(day, a, b))
                fresh = {i["u"] for i in got if i["k"] == "new"}
                out += got + list(self.numbers(day, a, b, whole))
        out += self.achievements(day, fresh)
        out += [self.item("death", 37, d, text, at=at, nick=nick, label="Смерть") for d, at, nick, text in self.deaths if d == day]
        return out

    # ---------- то, что есть всегда ----------
    def always(self):
        n, out = turn(self.day), []
        # память сервера: кто и когда первым получил достижение. Сначала ищем ту же дату, иначе берём по очереди
        firsts = [g for g in self.first.values() if self.nick(g[3]) and g[0] <= shift(self.day, -28)]
        same = [g for g in firsts if g[0][8:] == self.day[8:]]
        if firsts:
            exact = [g for g in same if g[0][5:7] == self.day[5:7]]
            g = (exact or same or sorted(firsts))[n % len(exact or same or firsts)]
            months = (int(self.day[:4]) - int(g[0][:4])) * 12 + int(self.day[5:7]) - int(g[0][5:7])
            ago = "" if not same else ("Год" if months == 12 else many(months // 12, "year")) + " назад" if months % 12 == 0 else "Полгода назад" if months == 6 else ("Месяц" if months == 1 else many(months, "month")) + " назад"
            date = f"{int(g[0][8:])} {MONTHS[int(g[0][5:7]) - 1]} {g[0][:4]}"
            out.append(self.item("memory", 34 if exact else 32, "", f"достижение «{self.adv[g[2]][0]}», первое на сервере, {date} года", g[3], label=ago or "Раньше на сервере"))
        # вызов дня: чего ещё никто не добился, а если добились всего, то самое редкое
        never = sorted(set(self.adv) - set(self.holders)) if self.holders else []
        if never:
            t = self.adv[never[n % len(never)]]
            out.append(self.item("quest", 31, "", f"«{t[0]}». {t[1]}", nick="", label="Этого достижения ещё ни у кого нет"))
        elif self.holders:
            key = sorted(self.holders, key=lambda k: (self.holders[k], k))[n % min(10, len(self.holders))]
            out.append(self.item("quest", 31, "", f"«{self.adv[key][0]}», есть у {among(self.holders[key])}. {self.adv[key][1]}", nick="", label="Редкое достижение"))
        # общая цель: до какого круглого числа осталось меньше всего
        last = self.meters.get(max(self.meters)) if self.meters else None
        if last:
            goals = []
            for kind, (step, done) in SHARED.items():
                have = len(last) if kind == "people" else sum(m.get(kind, 0) for m in last.values())
                goals.append((have % step / step, kind, int(step - have % step), int(have // step * step + step), int(have)))
            _, kind, left, goal, have = max(goals)
            whom = {"mined": "Блоков добыто", "hours": "Часов наиграно", "km": "Километров пройдено", "mobs": "Мобов убито", "people": "Игроков побывало на сервере"}[kind]
            out.append(self.item("goal", 30, "", f"{whom}: {num(have)}. До {num(goal)} осталось {num(max(1, left))}", nick="", label="Весь сервер за всё время"))
        return out

    # ---------- выбор ----------
    def compose(self):
        shown = {(i["k"], i["u"], i["x"]) for o in self.old for i in [o["lead"]] + o["rows"] if i and i["d"]}
        leads = [o["lead"] for o in self.old if o["lead"]]
        pool = []
        for back in range(WEEK):
            for i in self.of_day(shift(self.day, -back)):
                i["w"] -= AGE * back + (25 if back and (i["k"], i["u"], i["x"]) in shown else 0)
                pool.append(i)
        pool += self.always()
        pool = [i for i in pool if i["w"] >= LOW and (not i["u"] or i["n"])]

        def order(i):                        # одинаковый вес: сначала свежее, потом по тексту, чтобы ответ не зависел от порядка файлов
            return -i["w"], i["d"] or "0", i["t"], i["n"], i["x"]

        def as_lead(i):                      # один и тот же человек или повод наверху каждый день скучен
            minus = 25 * (bool(i["n"]) and i["n"] in [l["n"] for l in leads[-3:]]) + 12 * (bool(leads) and leads[-1]["k"] == i["k"])
            minus += 40 * (i["k"] in ("death", "newbies"))
            return (-(i["w"] - minus),) + order(i)
        lead = min(pool, key=as_lead, default=None)
        rows, people, kinds = [], {lead["n"]} if lead else set(), collections.Counter([lead["k"]] if lead else [])
        for i in sorted(pool, key=order):
            limit = 1 if i["k"] in ("memory", "quest", "goal", "newbies", "moon", "death") else 2
            if i is lead or len(rows) == ROWS or kinds[i["k"]] >= limit or (i["n"] and i["n"] in people):
                continue
            rows.append(i)
            kinds[i["k"]] += 1
            people.add(i["n"])
        # свежее сверху, внутри дня по времени, вечное внизу
        rows.sort(key=lambda i: (-(turn(i["d"]) if i["d"] else 0), i["t"] or "99", -i["w"]))
        return {"day": self.day, "lead": lead, "rows": rows}


# ---------- сбор данных ----------
def meters(day):
    d = D.load(day)
    return {u: {k: f(s) for k, f in D.METER.items()} for u, s in d["stats"].items()} if d else None


def achievements():
    """Дату каждого достижения игра пишет сама. Выданные командой (пачкой в одну секунду) не считаем"""
    got = []
    for file in glob.glob(T.path(T.CONF["world"], "players/advancements/*.json")):
        d, uid = T.read_json(file), os.path.basename(file)[:-5]
        for key, v in (d if isinstance(d, dict) else {}).items():
            try:
                if "recipes/" in key or not v.get("done"):
                    continue
                at = max(datetime.datetime.strptime(x, "%Y-%m-%d %H:%M:%S %z") for x in v["criteria"].values()).astimezone(T.MSK)
                got.append((at.date().isoformat(), at.strftime("%H:%M:%S"), key, uid))
            except (AttributeError, ValueError, KeyError, TypeError):
                continue
    burst = collections.Counter((g[0], g[1], g[3]) for g in got)
    return [(d, t[:5], k, u) for d, t, k, u in got if burst[d, t, u] <= GIVEN]


def deaths(since, banned):
    """Смерти из журнала игры. Журнала нет или строка странная: просто пропускаем"""
    words, out = T.Words(), []
    today = datetime.datetime.now(T.MSK).date().isoformat()
    for file in sorted(glob.glob(T.path("logs/20*-*.log.gz"))) + [T.path("logs/latest.log")]:
        day = os.path.basename(file)[:10] if file.endswith(".gz") else today
        if day < since:
            continue
        try:
            with (gzip.open if file.endswith(".gz") else open)(file, "rb") as f:
                for raw in f:
                    if b"System chat: " not in raw:
                        continue
                    m = T.Chat.LINE.match(raw.decode("utf8", "replace").rstrip())
                    if not m or m[4] != "Server thread" or not m[5].startswith("System chat: ") or "[" in m[5]:
                        continue
                    text = m[5][13:]
                    e = words.event(text)
                    if e and T.NICK.fullmatch(e[0]) and not T.hidden(e[0]) and decent(e[0]) and not any(w.strip(".,!").lower() in banned for w in text.split()):
                        out.append((day, f"{m[1]}:{m[2]}", e[0], e[1]))
        except (OSError, EOFError):
            continue
    return out


def nicks(banned):
    """uid -> ник, а для скрытых, забаненных и странных пустая строка"""
    names = {}

    def nick(uid):
        if uid not in names:
            name = ""
            try:
                with open(T.path("plugins/Essentials/userdata", uid + ".yml"), encoding="utf8", errors="ignore") as f:
                    m = re.search(r"^last-account-name: ['\"]?([^'\"\n]+)", f.read(), re.M)
                name = m[1].strip() if m else ""
            except OSError:
                pass
            ok = T.NICK.fullmatch(name) and not T.hidden(name) and name.lower() not in banned and uid.replace("-", "") not in banned and decent(name)
            names[uid] = name if ok else ""
        return names[uid]
    return nick


def safe(what, fn, empty):
    """Один источник сломался: остальные новости выйдут без него, а в журнале останется, что случилось"""
    try:
        return fn()
    except Exception as e:
        print(f"{what}: {type(e).__name__} {e}", flush=True)
        return empty


def gather(day, back=WEEK):
    # баны обязательны: без них на сайт мог бы попасть забаненный. Не прочитались: выпуск не меняем
    banned = T.Bans().set()
    names = T.read_json(os.path.join(T.HERE, "names.json")) or {}
    have = [d for d in D.days() if shift(day, -back - 2) <= d <= shift(day, 1)]
    snaps = {d: m for d in have for m in [safe("снимок " + d, lambda: meters(d), None)] if m}
    return {"meters": snaps, "got": safe("достижения", achievements, []), "deaths": safe("журнал", lambda: deaths(shift(day, -3), banned), []), "adv": names.get("adv") or {}, "nick": nicks(banned)}


def past():
    return [o for o in map(T.read_json, glob.glob(os.path.join(T.CONF["out"], "news", "*.json"))) if isinstance(o, dict) and "lead" in o and "rows" in o and "day" in o]


def main(day=None):
    day = day or shift(datetime.datetime.now(T.MSK).date().isoformat(), -1)
    out = News(day, old=past(), **gather(day)).compose()
    if not out["lead"]:
        raise SystemExit("показать нечего, прежний выпуск оставляем")
    folder, skins = os.path.join(T.CONF["out"], "news"), T.Skins()
    os.makedirs(folder, mode=0o750, exist_ok=True)
    T.write(os.path.join(folder, day + ".json"), out)
    for f in sorted(glob.glob(folder + "/*.json"))[:-60]:
        os.remove(f)

    def clean(i):
        return {k: i[k] for k in "kdtnhx" if i[k]} | ({"s": skins.of(i["u"] or T.offline_uuid(i["n"]), i["n"])} if i["n"] else {})
    T.write(T.pub("news.json"), {"at": int(time.time()), "day": day, "lead": clean(out["lead"]), "rows": [clean(i) for i in out["rows"]]})
    print(day, out["lead"]["h"], out["lead"]["n"], "| строк", len(out["rows"]))


def show(n):
    last = shift(datetime.datetime.now(T.MSK).date().isoformat(), -1)
    data, old = gather(last, n + WEEK), []
    for back in reversed(range(n)):
        o = News(shift(last, -back), old=old, **data).compose()
        old.append(o)
        print("\n" + o["day"])
        for i in [o["lead"]] + o["rows"]:
            print("  *" if i is o["lead"] else "   ", f"{i['w']:5.0f} {i['d'][5:]:5} {i['t']:5} [{i['h']}] {i['n']} {i['x']}")


if __name__ == "__main__":
    T.CONF.update(T.read_json(os.environ.get("TC_CONF", "/etc/tc-site.json")) or {})
    show(int(sys.argv[2]) if len(sys.argv) > 2 else 3) if sys.argv[1:2] == ["show"] else main()
