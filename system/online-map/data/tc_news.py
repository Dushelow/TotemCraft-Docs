#!/usr/bin/env python3
"""Новости для главной страницы: что было на сервере. Считается раз в сутки после снимка статистики, ИИ не участвует.

  tc_news.py            собрать news.json                 таймер tc-days, после снимка
  tc_news.py show [N]   показать, что вышло бы за последние N дней, ничего не записывая

Как это устроено. Всё, что случилось, превращается в список событий с весом, рубрик несколько десятков: новичок, первое на сервере
достижение, место в рекордах, круглое число, больше всех за день или неделю (список DAY), босс, возвращение после перерыва, что
добывали и кого убивали всем сервером, онлайн, смерть. Чем событие старше, тем оно легче (AGE за день). Рубрика, которая была вчера,
сегодня уступает другой (TIRED). Сверху самое весомое, под ним ещё ROWS, один человек только один раз.
Поэтому пустой день не ломает блок. Не было новичков: сверху что-то другое. Не было никого неделю: поднимается то, что есть всегда
(память сервера, рекорды за всё время, чего ещё никто не добился, общая цель). Каждая строка несёт свою дату и название рубрики, слово
«вчера» ставит сайт, когда это правда. Любой источник может пропасть (журнал, снимок, достижения): остальные работают без него.
Новая рубрика «больше всех»: одна строка в DAY, она сама появится за день, за неделю, за всё время и для всего сервера.
"""
import collections
import datetime
import glob
import gzip
import json
import math
import os
import re
import sys
import time

import tc_data as T
import tc_days as D

ROWS, WEEK, AGE = 5, 7, 14         # строк под главной новостью; сколько дней назад смотрим; сколько веса уходит за день
TIRED = (24, 16, 10, 6, 3)         # на сколько легче рубрика, если она была вчера, позавчера и так далее
EVENTS = {"first": 0, "moon": 0, "shared": 0, "round": .3, "rank": .3, "rare": .3, "new": .4, "boss": .5, "back": .5}      # редкое само по себе: устаёт меньше
ALONE = {"memory", "quest", "goal", "newbies", "moon", "death", "mix", "peak", "week", "record", "sum", "back"}            # не больше одной такой строки
BREAK = 31                         # столько дней не заходил и вернулся: это новость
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
DID = {"hours": "{} в игре", "mined": "{}", "km": "{} пути", "mobs": "{}"}
FULL = {"mined": ("добытый блок", "добытых блока", "добытых блоков"), "mobs": ("убитый моб", "убитых моба", "убитых мобов")}


def km(tail, *names):
    return ("километр " + tail, "километра " + tail, "километров " + tail), lambda s: sum(D.custom(s, n + "_one_cm") for n in names) / 1e5


def did(name, *forms):
    return forms, lambda s: D.custom(s, name)


def of(group, names, *forms):
    names = {"minecraft:" + n for n in names}
    return forms, lambda s: sum(v for k, v in (s.get("minecraft:" + group) or {}).items() if k in names)


BLOCKS = frozenset((T.read_json(os.path.join(T.HERE, "names.json")) or {}).get("blocks") or ())

# Больше всех: (сколько нужно за день, чтобы об этом стоило писать, (слово, как посчитать))
DAY = {
    "mined": (3000, (FULL["mined"], D.METER["mined"])), "placed": (2500, of("used", BLOCKS, "поставленный блок", "поставленных блока", "поставленных блоков")),
    "mobs": (800, (FULL["mobs"], D.METER["mobs"])), "hours": (6, (("час в игре", "часа в игре", "часов в игре"), D.METER["hours"])),
    "fly": (90, km("на элитрах", "aviate")), "walk": (12, km("пешком", "walk", "sprint", "crouch")), "boat": (4, km("на лодке", "boat")), "horse": (3, km("на лошади", "horse")),
    "cart": (2, km("в вагонетке", "minecart")), "ghast": (2, km("на счастливом гасте", "happy_ghast")), "strider": (1, km("на страйдере", "strider")), "pig": (1, km("верхом на свинье", "pig")),
    "nautilus": (1, km("на наутилусе", "nautilus")), "swim": (3, km("вплавь", "swim", "walk_under_water", "walk_on_water")),
    "fish": (40, did("fish_caught", "пойманная рыба", "пойманные рыбы", "пойманных рыб")), "trade": (100, did("traded_with_villager", "сделка с жителями", "сделки с жителями", "сделок с жителями")),
    "bred": (20, did("animals_bred", "разведённое животное", "разведённых животных", "разведённых животных")), "notes": (50, did("tune_noteblock", "настроенная нота", "настроенные ноты", "настроенных нот")),
    "disc": (8, did("play_record", "поставленная пластинка", "поставленные пластинки", "поставленных пластинок")), "cake": (4, did("eat_cake_slice", "съеденный кусок торта", "съеденных куска торта", "съеденных кусков торта")),
    "jump": (7000, did("jump", "прыжок", "прыжка", "прыжков")), "enchant": (8, did("enchant_item", "зачарованная вещь", "зачарованные вещи", "зачарованных вещей")),
    "target": (20, did("target_hit", "попадание в мишень", "попадания в мишень", "попаданий в мишень")), "bell": (20, did("bell_ring", "удар в колокол", "удара в колокол", "ударов в колокол")),
    "raid": (1, did("raid_win", "отбитый набег", "отбитых набега", "отбитых набегов")), "flower": (8, did("pot_flower", "цветок, посаженный в горшок", "цветка, посаженных в горшки", "цветков, посаженных в горшки")),
    "diamond": (40, of("mined", ("diamond_ore", "deepslate_diamond_ore"), "блок алмазной руды", "блока алмазной руды", "блоков алмазной руды")),
    "debris": (4, of("mined", ("ancient_debris",), "добытый древний обломок", "добытых древних обломка", "добытых древних обломков")),
    "rocket": (800, of("used", ("firework_rocket",), "запущенная ракета", "запущенные ракеты", "запущенных ракет")),
    "totem": (5, of("used", ("totem_of_undying",), "потраченный тотем", "потраченных тотема", "потраченных тотемов")),
    "pearl": (60, of("used", ("ender_pearl",), "брошенная эндер-жемчужина", "брошенные эндер-жемчужины", "брошенных эндер-жемчужин")),
}
# боссы: вес и слово. Убийство каждого само по себе событие
BOSS = {"ender_dragon": (72, ("эндер-дракон", "эндер-дракона", "эндер-драконов")), "warden": (66, ("хранитель", "хранителя", "хранителей")), "wither": (58, ("визер", "визера", "визеров")),
        "elder_guardian": (50, ("древний страж", "древних стража", "древних стражей"))}
# что делали всем сервером: три самых частых за день
MIX = {"mined": ("Добыто за день", "things", 42), "killed": ("Убито за день", "mobs", 39), "crafted": ("Создано за день", "things", 36)}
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
    adv: {достижение: [название, описание]}, nick(uid): ник или '', если игрока показывать нельзя; old: прошлые выпуски,
    mix: {дата снимка: {что делали: {блок или моб: сколько всего}}}, names: русские названия, peaks: {дата: (сколько, время)},
    ages: {дата давнего снимка: {uid: часов}}"""
    def __init__(self, day, meters=None, got=(), deaths=(), adv=None, nick=lambda u: "", old=(), mix=None, names=None, peaks=None, ages=None):
        self.day, self.meters, self.adv, self.nick, self.deaths = day, meters or {}, adv or {}, nick, deaths
        self.mix, self.names, self.peaks, self.ages = mix or {}, names or {}, peaks or {}, ages or {}
        self.old = sorted((o for o in old if o["day"] < day), key=lambda o: o["day"])[-WEEK:]
        self.got = sorted(g for g in got if g[0] <= day)
        self.known = [g for g in self.got if g[2] in self.adv]
        self.holders, self.first = collections.Counter(), {}
        for g in self.known:
            self.holders[g[2]] += 1
            self.first.setdefault(g[2], g)

    def item(self, kind, score, day, text, uid="", at="", label="", nick=None, sub=""):
        """r: рубрика. «Больше всех на лодке» и «больше всех пластинок» это разные рубрики одного вида"""
        return {"k": kind, "r": kind + sub, "w": score, "d": day, "t": at, "u": uid, "n": self.nick(uid) if nick is None else nick, "h": label, "x": text}

    def achievements(self, day, fresh):
        for d, at, key, uid in self.known:
            if d != day or uid in fresh:
                continue
            title, c = self.adv[key][0], self.holders[key]
            if self.first[key] == (d, at, key, uid):
                yield self.item("first", 100, d, f"достижение «{title}»", uid, at, "Первое на сервере")
            elif c <= 100:
                yield self.item("rare", 88 if c <= 5 else 76 if c <= 25 else 60, d, f"«{title}», есть у {among(c)}", uid, at, "Редкое достижение")
            else:
                yield self.item("adv", 36 if c <= 300 else 26 if c <= 900 else 18, d, f"«{title}»", uid, at, "Достижение")

    def newbies(self, day, a, b):
        fresh = {u: m["hours"] for u, m in b.items() if u not in a and m["hours"] > 0}
        seen = [u for u in fresh if self.nick(u)]
        for u in seen:
            if fresh[u] < .25:                # зашёл и вышел: героем дня не делаем
                continue
            mine = [g for g in self.known if g[3] == u and g[0] <= shift(day, 1)]
            hours = fresh[u]
            spent = many(round(hours), "hours") if hours >= 1.5 else "час" if hours >= .92 else many(round(hours * 60), "min")
            text = f"{spent} в игре"
            if mine:
                text += f" и {many(len(mine), 'adv')}"
            yield self.item("new", 72 + min(6, len(mine) / 3) if hours >= 1 or len(mine) >= 3 else 52, day, text, u, label="Новый игрок")
        if len(seen) >= 3:
            yield self.item("newbies", 46, day, f"Впервые зашли за день: {num(len(seen))}", nick="", label="Новые игроки")

    def numbers(self, day, a, b, one_day):
        """Круглые числа, места в рекордах, лучшие за день. a, b: снимки до и после"""
        shown = {u: m for u, m in b.items() if self.nick(u)}
        for u, m in shown.items():
            for kind, steps in ROUND.items():
                was = a.get(u, {}).get(kind, 0)
                hit = [s for s in steps if was < s[0] <= m[kind]]
                if hit:
                    yield self.item("round", hit[-1][1], day, DID[kind].format(many(hit[-1][0], kind, FULL.get(kind))), u, label="За всё время", sub=kind)
        for kind, about in RANK.items():
            was = {u: i for i, u in enumerate(sorted((u for u in shown if a.get(u, {}).get(kind, 0) > 0), key=lambda u: -a[u][kind]), 1)}
            for i, u in enumerate(sorted((u for u in shown if shown[u][kind] > 0), key=lambda u: -shown[u][kind])[:10], 1):
                if len(was) >= 20 and i < was.get(u, 999) and shown[u][kind] > a.get(u, {}).get(kind, 0):
                    yield self.item("rank", 96 if i == 1 else 78 if i < 4 else 57, day, f"теперь {i}-е место {about}", u, label="Рекорды", sub=kind)
        if one_day:
            for kind, (least, (forms, _)) in DAY.items():
                best = max(((m.get(kind, 0) - a.get(u, {}).get(kind, 0), u) for u, m in shown.items()), default=(0, ""))
                if best[0] >= least:
                    yield self.item("best", 34 + min(20, 9 * math.log2(best[0] / least)), day, many(best[0], kind, forms), best[1], label="Больше всех за день", sub=kind)
        for boss, (score, forms) in BOSS.items():
            for u, m in shown.items():
                n = m.get(boss, 0) - a.get(u, {}).get(boss, 0)
                if n > 0:
                    yield self.item("boss", score, day, f"убит {forms[0]}" if n == 1 else f"убито {forms[2]}: {num(n)}", u, label="Босс", sub=boss)
        ta, tb = ({k: len(x) if k == "people" else sum(m.get(k, 0) for m in x.values()) for k in SHARED} for x in (a, b))
        for kind, (step, done) in SHARED.items():
            if tb[kind] // step > ta[kind] // step:
                yield self.item("shared", 68, day, f"{many(tb[kind] // step * step, kind)} {done} за всё время", nick="", label="Весь сервер")
        if ta["km"] // MOON < tb["km"] // MOON:
            n = int(tb["km"] // MOON)
            yield self.item("moon", 120, day, "Всем сервером дошли до Луны" if n == 1 else "Всем сервером вернулись с Луны" if n % 2 == 0 else "Всем сервером снова дошли до Луны", nick="", label="Общий путь")

    def returned(self, day, before, a, b):
        """Кто вернулся. Последний снимок, где у человека уже было столько же часов, говорит, с какого дня его не было"""
        for u, m in b.items():
            had = a.get(u, {}).get("hours", 0)
            if had < 5 or m["hours"] - had < .25 or not self.nick(u):
                continue
            since = min((d for d, all_ in self.ages.items() if d <= before and abs(all_.get(u, -1) - had) < 1e-6), default=before)
            gone = turn(before) - turn(since)
            if gone >= BREAK:
                months = min(6, gone // 30)
                yield self.item("back", 50 + 2 * months, day, "перерыв больше " + ("года" if gone > 365 else ("месяца", "двух месяцев", "трёх месяцев", "четырёх месяцев", "пяти месяцев", "полугода")[months - 1]), u, label="Снова на сервере")

    def together(self, day, a, b):
        """Что добывали, кого убивали и что создавали всем сервером"""
        for kind, (label, names, score) in MIX.items():
            was, names = (a or {}).get(kind) or {}, self.names.get(names) or {}
            top = sorted(((n - was.get(k, 0), names[k]) for k, n in ((b or {}).get(kind) or {}).items() if k in names and n > was.get(k, 0)), key=lambda x: (-x[0], x[1]))[:3]
            if len(top) == 3 and top[0][0] >= 100:
                text = ", ".join(f"{name if not i else name[0].lower() + name[1:]} {num(n)}" for i, (n, name) in enumerate(top))
                yield self.item("mix", score, day, text, nick="", label=label, sub=kind)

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
                out += got + list(self.numbers(day, a, b, whole)) + list(self.returned(day, before, a, b))
                if whole:
                    out += self.together(day, self.mix.get(before), self.mix.get(after))
        out += self.achievements(day, fresh)
        out += [self.item("death", 37, d, text, at=at, nick=nick, label="Смерть") for d, at, nick, text in self.deaths if d == day and not text.startswith("был")]      # «был убит Зомби»: игра не склоняет
        if day in self.peaks and self.peaks[day][0] >= 5:
            n, at = self.peaks[day]
            week = [self.peaks[d][0] for d in (shift(day, -i) for i in range(1, WEEK)) if d in self.peaks]
            top = len(week) == WEEK - 1 and n > max(week)
            out.append(self.item("peak", 54 if top else 37, day, f"{many(n, 'people')} одновременно в {at}, больше всего за {'неделю' if top else 'день'}", nick="", label="Онлайн"))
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
            out += self.champions(n, last)
            goals = []
            for kind, (step, done) in SHARED.items():
                have = len(last) if kind == "people" else sum(m.get(kind, 0) for m in last.values())
                goals.append((have % step / step, kind, int(step - have % step), int(have // step * step + step), int(have)))
            _, kind, left, goal, have = max(goals)
            whom = {"mined": "Блоков добыто", "hours": "Часов наиграно", "km": "Километров пройдено", "mobs": "Мобов убито", "people": "Игроков побывало на сервере"}[kind]
            out.append(self.item("goal", 30, "", f"{whom}: {num(have)}. До {num(goal)} осталось {num(max(1, left))}", nick="", label="Общий счёт"))
        return out

    def champions(self, n, last):
        """Рекорды по кругу: каждый день другой показатель. За неделю, за всё время и для всего сервера"""
        kinds = list(DAY)

        def turned(start, fn):               # первый подходящий, начиная с сегодняшнего
            return next((x for i in range(len(kinds)) for x in [fn(kinds[(start + i) % len(kinds)])] if x), None)

        def leader(kind, least, was):
            best = max(((m.get(kind, 0) - was.get(u, {}).get(kind, 0), u) for u, m in last.items() if self.nick(u)), default=(0, ""))
            return (kind, *best) if best[0] >= least else None
        out, week = [], self.meters.get(shift(self.day, 1 - WEEK))
        if week and shift(self.day, 1) in self.meters:
            got = turned(n * 7, lambda kind: leader(kind, DAY[kind][0] * 2, week))
            if got:
                out.append(self.item("week", 35, "", many(got[1], got[0], DAY[got[0]][1][0]), got[2], label="Больше всех за неделю"))
        got = turned(n * 11 + 5, lambda kind: leader(kind, DAY[kind][0] * 2, {}))
        if got:
            out.append(self.item("record", 33, "", many(got[1], got[0], DAY[got[0]][1][0]), got[2], label="Больше всех за всё время"))
        got = turned(n * 13 + 9, lambda kind: next(((kind, x) for x in [sum(m.get(kind, 0) for m in last.values())] if x >= DAY[kind][0] * 10 and kind not in SHARED), None))
        if got:
            out.append(self.item("sum", 29, "", many(got[1], got[0], DAY[got[0]][1][0]), nick="", label="Весь сервер за всё время"))
        return out

    # ---------- выбор ----------
    def compose(self):
        def same(i):                         # та же новость, даже если число в ней уже другое
            return i.get("r"), i["u"], i["d"], i["x"] if i["t"] else ""
        shown = {same(i) for o in self.old for i in [o["lead"]] + o["rows"] if i and i["d"]}
        leads = [o["lead"] for o in self.old if o["lead"]]
        tired = {}                           # рубрика: насколько она надоела
        for o in self.old:
            back = turn(self.day) - turn(o["day"])
            if back <= len(TIRED):
                for i in [o["lead"]] + o["rows"]:
                    if i:
                        tired[i.get("r")] = max(tired.get(i.get("r"), 0), TIRED[back - 1])
        pool = []
        for back in range(WEEK):
            for i in self.of_day(shift(self.day, -back)):
                i["w"] -= AGE * back + (60 if back and same(i) in shown else 0)
                pool.append(i)
        pool += self.always()
        pool = [i for i in pool if i["w"] >= LOW and (not i["u"] or i["n"])]
        for i in pool:
            i["w"] = round(i["w"] - tired.get(i["r"], 0) * EVENTS.get(i["k"], 1), 2)

        def order(i):                        # одинаковый вес: сначала свежее, потом по тексту, чтобы ответ не зависел от порядка файлов
            return -i["w"], i["d"] or "0", i["t"], i["n"], i["x"]

        def as_lead(i):                      # один и тот же человек или повод наверху каждый день скучен
            minus = 25 * (bool(i["n"]) and i["n"] in [l["n"] for l in leads[-3:]])
            minus += next((m for l, m in zip(reversed(leads), (45, 35, 25, 12)) if l["k"] == i["k"]), 0) + 40 * (i["k"] in ("death", "newbies"))
            return (-(i["w"] - minus),) + order(i)
        lead = min(pool, key=as_lead, default=None)
        rows, people, kinds, said = [], {lead["n"]} if lead else set(), collections.Counter([lead["k"]] if lead else []), {lead["x"]} if lead else set()
        while len(rows) < ROWS:              # каждая следующая строка того же вида должна быть заметно весомее, поэтому рубрики чередуются
            free = [i for i in pool if i is not lead and i not in rows and kinds[i["k"]] < (1 if i["k"] in ALONE else 2) and not (i["n"] and i["n"] in people) and i["x"] not in said]
            if len(rows) == ROWS - 1 and all(i["d"] for i in rows):      # последняя строка не про вчера: рекорд, память сервера, цель
                free = [i for i in free if not i["d"]] or free
            else:                            # пока вчерашнего хватает, позавчерашнее не нужно
                free = [i for i in free if i["d"] == self.day] or free
            if not free:
                break
            i = min(free, key=lambda i: (-(i["w"] - 18 * kinds[i["k"]]),) + order(i))
            rows.append(i)
            kinds[i["k"]] += 1
            people.add(i["n"])
            said.add(i["x"])
        # свежее сверху, внутри дня по времени, вечное внизу
        rows.sort(key=lambda i: (-(turn(i["d"]) if i["d"] else 0), i["t"] or "99", -i["w"]))
        return {"day": self.day, "lead": lead, "rows": rows}


# ---------- сбор данных ----------
def meters(day):
    """Снимок одного дня: числа каждого игрока (нули не держим, их большинство) и общий счёт блоков, мобов и вещей"""
    d = D.load(day)
    if not d:
        return None
    count = {**{k: f for k, (_, (_, f)) in DAY.items()}, **D.METER, **{b: lambda s, b=b: (s.get("minecraft:killed") or {}).get("minecraft:" + b, 0) for b in BOSS}}
    keep, mix = set(D.METER), {k: collections.Counter() for k in MIX}
    people = {}
    for u, s in d["stats"].items():
        people[u] = {k: v for k, f in count.items() for v in [f(s)] if v or k in keep}
        for k in MIX:
            for name, n in (s.get("minecraft:" + k) or {}).items():
                mix[k][name[10:]] += n
    return people, mix


def ages(day):
    """Часы игроков в нескольких давних снимках: по ним видно, кто вернулся после перерыва"""
    out = {}
    for back in (31, 45, 62, 92, 183, 366):
        old = D.near(shift(day, -back), back=6)
        if old and old not in out:
            out[old] = {u: D.METER["hours"](s) for u, s in D.load(old)["stats"].items()}
    return out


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


def journal(since, banned):
    """Из журнала игры: смерти и сколько человек играли сразу. Журнала нет или строка странная: просто пропускаем"""
    words, dead, peaks, here, today = T.Words(), [], {}, set(), datetime.datetime.now(T.MSK).date().isoformat()
    for file in sorted(glob.glob(T.path("logs/20*-*.log.gz")), key=lambda f: (os.path.basename(f)[:10], int(re.sub(r"\D", "", os.path.basename(f)[11:]) or 0))) + [T.path("logs/latest.log")]:
        day = os.path.basename(file)[:10] if file.endswith(".gz") else today
        if day < since:
            continue
        try:
            with (gzip.open if file.endswith(".gz") else open)(file, "rb") as f:
                for raw in f:
                    if b"Starting minecraft server" in raw:
                        here = set()
                    if b"System chat: " not in raw:
                        continue
                    m = T.Chat.LINE.match(raw.decode("utf8", "replace").rstrip())
                    if not m or m[4] != "Server thread" or not m[5].startswith("System chat: ") or "[" in m[5]:
                        continue
                    text, at = m[5][13:], f"{m[1]}:{m[2]}"
                    move = re.fullmatch(r"(\S+) (joined|left) the game", text)
                    if move and T.NICK.fullmatch(move[1]) and not T.hidden(move[1]):
                        (here.add if move[2] == "joined" else here.discard)(move[1])
                        if len(here) > peaks.get(day, (0,))[0]:
                            peaks[day] = (len(here), at)
                        continue
                    e = words.event(text)
                    if e and T.NICK.fullmatch(e[0]) and not T.hidden(e[0]) and decent(e[0]) and not any(w.strip(".,!").lower() in banned for w in text.split()):
                        dead.append((day, at, e[0], e[1]))
        except (OSError, EOFError):
            continue
    return dead, peaks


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
    dead, peaks = safe("журнал", lambda: journal(shift(day, -back - 1), banned), ([], {}))
    return {"meters": {d: m[0] for d, m in snaps.items()}, "mix": {d: m[1] for d, m in snaps.items()}, "got": safe("достижения", achievements, []), "deaths": dead, "peaks": peaks,
            "ages": safe("давние снимки", lambda: ages(day), {}), "names": names, "adv": names.get("adv") or {}, "nick": nicks(banned)}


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
