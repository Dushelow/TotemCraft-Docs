#!/usr/bin/env python3
"""Итоги года для страницы /year. Считается без людей и ИИ, каждый год одинаково.

  tc_year.py            закрыть год, если он кончился, и обновить файлы для сайта     таймер tc-days, после снимка
  tc_year.py preview    посчитать текущий год по последнему снимку в year-preview.json (на сайт не попадает)

За EARLY дней до конца года итоги уже на сайте: каждый день считаются заново по свежему снимку, а 28 декабря закрываются.
Год идёт от дня рождения сервера до следующего (28 декабря). Первый год это вся статистика, каждый следующий: разница двух снимков.
Закрытый год лежит в /var/lib/tc-site/years/ГОД.json и больше не меняется: через год другие люди и другие рекорды, а эта страница останется.
Для сайта он каждый день выкладывается заново в pub: свежие ники и скины, без забаненных и скрытых.
Титул получают игравшие от трёх часов. Сначала место: десятка сильнейших там, где участников не меньше FIELD. Остальным стиль игры: что человек за час делает чаще других.
"""
import collections
import glob
import datetime
import json
import os
import sys
import time

import tc_data as T
import tc_days as D
import tc_news as N

OPENED = "2025-12-28"
PLACE, FIELD, FLOOR = 10, 20, .5   # до какого места титул; сколько нужно участников; стиль: не меньше, чем у среднего участника
ENOUGH = 3 * 72000                 # тиков: кто играл меньше трёх часов, в титулах не соревнуется и чужие проценты не раздувает
LEAST = 600                        # тиков: меньше полминуты в игре, показывать нечего
SKINS = 60                         # секунд на скачивание новых скинов за один запуск: их тысячи, не успели сегодня, продолжим завтра
EARLY = 7                          # за сколько дней до 28.12 открываются итоги
SLACK = 3                          # снимка ровно за 28.12 нет: берём соседний, не дальше стольких дней
H, S, T3 = "час|часа|часов", "сердце|сердца|сердец", "раз|раза|раз"
# показатель, титул, что посчитано, единица, делитель. На сайте: «Поставлено пластинок: 917», «На лодке: 246 км»
TITLES = [
    ("bell_ring", "Звонарь", "Ударов в колокол", "", 1),
    ("pig_one_cm", "Свинопас", "Верхом на свинье", "км", 1e5),
    ("sleep_in_bed", "Соня", "Ночей в кровати", "", 1),
    ("eat_cake_slice", "Сладкоежка", "Съедено кусков торта", "", 1),
    ("tune_noteblock", "Настройщик", "Настроено нот", "", 1),
    ("boat_one_cm", "Лодочник", "На лодке", "км", 1e5),
    ("horse_one_cm", "Всадник", "На лошади", "км", 1e5),
    ("time_since_death", "Неубиваемый", "Подряд без смерти", H, 72000),
    ("damage_blocked_by_shield", "Щитоносец", "Отбито щитом", S, 20),
    ("+totem", "Тотемщик", "Потрачено тотемов", "", 1),
    ("happy_ghast_one_cm", "Наездник гаста", "На счастливом гасте", "км", 1e5),
    ("strider_one_cm", "Лавоход", "На страйдере", "км", 1e5),
    ("minecart_one_cm", "Машинист", "В вагонетке", "км", 1e5),
    ("traded_with_villager", "Торговец", "Сделок с жителями", "", 1),
    ("animals_bred", "Фермер", "Разведено животных", "", 1),
    ("jump", "Кузнечик", "Прыжков", "", 1),
    ("sneak_time", "Тихоня", "На корточках", H, 72000),
    ("drop", "Растеряша", "Выброшено вещей", "", 1),
    ("open_barrel", "Бочкарь", "Открыто бочек", "", 1),
    ("nautilus_one_cm", "Подводник", "На наутилусе", "км", 1e5),
    ("target_hit", "Снайпер", "Попаданий в мишень", "", 1),
    ("raid_win", "Защитник деревни", "Отбито набегов", "", 1),
    ("+diamond", "Алмазник", "Добыто алмазной руды", "", 1),
    ("+debris", "Незеритчик", "Добыто древних обломков", "", 1),
    ("+adv", "Коллекционер", "Получено достижений", "", 1),
    ("+rocket", "Пиротехник", "Запущено ракет", "", 1),
    ("play_record", "Диджей", "Поставлено пластинок", "", 1),
    ("interact_with_campfire", "Кочегар", "Готовка на костре", T3, 1),
    ("interact_with_brewingstand", "Зельевар", "Варочная стойка", T3, 1),
    ("pot_flower", "Цветочник", "Посажено цветов в горшки", "", 1),
    ("swim_one_cm", "Пловец", "Вплавь", "км", 1e5),
    ("fall_one_cm", "Парашютист", "В падении", "км", 1e5),
    ("climb_one_cm", "Верхолаз", "По лестницам", "км", 1e5),
    ("open_chest", "Кладовщик", "Открыто сундуков", "", 1),
    ("enchant_item", "Чародей", "Зачаровано вещей", "", 1),
    ("leave_game", "Непоседа", "Выходов из игры", "", 1),
    ("damage_taken", "Толстокожий", "Получено урона", S, 20),
    ("walk_one_cm", "Ходок", "Пешком", "км", 1e5),
    ("mob_kills", "Охотник", "Убито мобов", "", 1),
    ("+mined", "Шахтёр", "Добыто блоков", "", 1),
    ("fish_caught", "Рыбак", "Поймано рыбы", "", 1),
    ("aviate_one_cm", "Лётчик", "На элитрах", "км", 1e5),
    ("deaths", "Рисковый", "Смертей", "", 1),
    ("play_time", "Старожил", "В игре", H, 72000),
    ("interact_with_smoker", "Шашлычник", "Коптильня", T3, 1),
    ("interact_with_anvil", "Кузнец", "Наковальня", T3, 1),
    ("interact_with_stonecutter", "Камнерез", "Работа на камнерезе", T3, 1),
    ("talked_to_villager", "Болтун", "Разговоров с жителями", "", 1),
    ("trigger_trapped_chest", "Любопытный", "Открыто сундуков-ловушек", "", 1),
    ("interact_with_loom", "Ткач", "Ткацкий станок", T3, 1)]
# на чём передвигались: счётчики игры, которые складываем в одну строку
WAYS = (("Пешком", "walk sprint crouch"), ("На элитрах", "aviate"), ("На лодке", "boat"), ("На лошади", "horse"), ("В вагонетке", "minecart"), ("Вплавь", "swim walk_on_water walk_under_water"), ("На счастливом гасте", "happy_ghast"),
        ("На наутилусе", "nautilus"), ("На страйдере", "strider"), ("На свинье", "pig"))
NO_STYLE = ("play_time", "time_since_death", "leave_game")


def minus(after, before):
    """Статистика за период: по каждому числу разница, не меньше нуля"""
    out = {}
    for group, vals in after.items():
        old = before.get(group) or {}
        if isinstance(vals, dict):
            d = {k: v - old.get(k, 0) for k, v in vals.items() if isinstance(v, (int, float)) and v > old.get(k, 0)}
            if d:
                out[group] = d
    now, was = (x.get("minecraft:custom") or {} for x in (after, before))
    alive, play = now.get("minecraft:time_since_death", 0), now.get("minecraft:play_time", 0) - was.get("minecraft:play_time", 0)
    if alive and play > 0:                 # «без смерти» это не счётчик, а время с последней: внутри года оно не длиннее самой игры
        out.setdefault("minecraft:custom", {})["minecraft:time_since_death"] = min(alive, play)
    return out


def value(s, key, adv):
    if key[0] != "+":
        return D.custom(s, key)
    mined, used = s.get("minecraft:mined") or {}, s.get("minecraft:used") or {}
    return {"+totem": lambda: used.get("minecraft:totem_of_undying", 0), "+rocket": lambda: used.get("minecraft:firework_rocket", 0), "+adv": lambda: adv, "+mined": lambda: sum(mined.values()),
            "+diamond": lambda: mined.get("minecraft:diamond_ore", 0) + mined.get("minecraft:deepslate_diamond_ore", 0), "+debris": lambda: mined.get("minecraft:ancient_debris", 0)}[key]()


def most(d, names):
    """Три самых частых: [[название, сколько], ...]. Неизвестное новой версии игры пропускаем"""
    return [[names[k[10:]], v] for k, v in sorted((d or {}).items(), key=lambda x: (-x[1], x[0])) if names.get(k[10:])][:3]


def ways(s):
    """На чём прошёл больше всего, километры"""
    out = [[name, round(sum(D.custom(s, k + "_one_cm") for k in keys.split()) / 1e5)] for name, keys in WAYS]
    return sorted((w for w in out if w[1]), key=lambda w: -w[1])[:3]


def count(start, end, stats, got, seen, nick, names):
    """Весь год одним словарём. stats: {uid: статистика за год}, got: [(дата, время, достижение, uid)], seen: {uid: первый день}"""
    adv, year = names.get("adv") or {}, [g for g in got if start <= g[0] < end and g[2] in (names.get("adv") or {})]
    holders, mine = collections.Counter(g[2] for g in got if g[0] < end), collections.defaultdict(list)
    for g in year:
        mine[g[3]].append(g)
    stats = {u: s for u, s in stats.items() if D.custom(s, "play_time") >= LEAST}
    shown = sorted(u for u in stats if nick(u))
    val = {u: [value(stats[u], t[0], len(mine[u])) for t in TITLES] for u in shown}
    strong = [u for u in shown if D.custom(stats[u], "play_time") >= ENOUGH]
    order = [sorted((u for u in strong if val[u][i] > 0), key=lambda u: (-val[u][i], u)) for i in range(len(TITLES))]
    title = {}
    for i, row in enumerate(order):
        if len(row) < FIELD:
            continue
        gap = val[row[0]][i] / max(1, val[row[1]][i])
        for p, u in enumerate(row[:PLACE], 1):         # несколько мест: лучшее, а из первых то, где отрыв больше
            rank = (p, -gap if p == 1 else -len(row), i)
            if u not in title or rank < title[u]:
                title[u] = rank
    title, style = {u: [r[2], r[0], 0] for u, r in title.items()}, {}
    for i, row in enumerate(order):
        if TITLES[i][0] in NO_STYLE or len(row) < FIELD:
            continue
        low = val[row[len(row) - 1 - int(len(row) * FLOOR)]][i]
        for p, u in enumerate(sorted((u for u in row if val[u][i] >= low), key=lambda u: (-val[u][i] / D.custom(stats[u], "play_time"), u))):
            style[u] = min(style.get(u, (9e9, 0)), (p, i))
    for u, (p, i) in style.items():
        title.setdefault(u, [i, 0, int((1 - (p + 1) / len(strong)) * 100)])

    def nice(v, unit):
        v = v / unit
        return round(v, 1) if unit > 1 and v < 100 else int(v)
    people, place = {}, {u: p for p, u in enumerate(order[[t[0] for t in TITLES].index("play_time")], 1)}
    for u in shown:
        s, t = stats[u], title.get(u)
        rare = min(mine[u], key=lambda g: (holders[g[2]], g), default=None)
        people[u] = {k: v for k, v in dict(
            f=min(seen.get(u, end), end), m=D.custom(s, "play_time") // 1200, r=place.get(u), km=round(D.METER["km"](s)), w=ways(s), b=int(D.METER["mined"](s)), bt=most(s.get("minecraft:mined"), names["things"]),
            d=D.custom(s, "deaths"), db=most(s.get("minecraft:killed_by"), names["mobs"]), k=D.custom(s, "mob_kills"), kt=most(s.get("minecraft:killed"), names["mobs"]), a=len(mine[u]),
            ar=[adv[rare[2]][0], holders[rare[2]]] if rare else None, t=t and t + [nice(val[u][t[0]], TITLES[t[0]][4])]).items() if v}
    whole = {k: int(sum(f(s) for s in stats.values())) for k, f in D.METER.items() if k in ("hours", "mined", "km", "mobs", "deaths")}
    whole.update(people=len(stats), cake=sum(D.custom(s, "eat_cake_slice") for s in stats.values()), slept=sum(D.custom(s, "sleep_in_bed") for s in stats.values()), bell=sum(D.custom(s, "bell_ring") for s in stats.values()))
    return {"from": start, "to": end, "at": int(time.time()), "titles": [list(t[1:4]) for t in TITLES], "total": whole, "people": people}


def seen_first():
    """Первый день игрока: самая ранняя отметка в его достижениях, вместе с рецептами. Их игра пишет с первого входа"""
    out = {}
    for file in glob.glob(T.path(T.CONF["world"], "players/advancements/*.json")):
        d = T.read_json(file)
        days = [x[:10] for v in (d if isinstance(d, dict) else {}).values() if isinstance(v, dict) and isinstance(v.get("criteria"), dict) for x in v["criteria"].values() if isinstance(x, str) and D.DAY.fullmatch(x[:10])]
        if days:
            out[os.path.basename(file)[:-5]] = min(days)
    return out


def period(start, end, first):
    """Статистика игроков за год или None, если не хватает снимка"""
    b = D.near(end, back=SLACK, ahead=SLACK)
    a = None if first else D.near(start, back=SLACK, ahead=SLACK)
    if not b or not (a or first):
        print(f"{start} - {end}: нет снимка, год не посчитан", flush=True)
        return None
    old, new = {} if first else D.load(a)["stats"], D.load(b)["stats"]
    return {u: minus(s, old.get(u, {})) for u, s in new.items()}


def shelf(name=""):
    return os.path.join(T.CONF["out"], "years", name)


def close(today):
    """Закрыть все законченные годы, которых ещё нет. Один раз и навсегда"""
    os.makedirs(shelf(), mode=0o750, exist_ok=True)
    y = int(OPENED[:4])
    while f"{y + 1}{OPENED[4:]}" <= today:
        start, end, name = f"{y}{OPENED[4:]}", f"{y + 1}{OPENED[4:]}", f"{y + 1}.json"
        y += 1
        if os.path.exists(shelf(name)):
            continue
        # ровно за этот день снимка нет (сервер лежал): ждём соседний ещё три дня, потом берём ближайший
        if end not in D.days() and today < N.shift(end, SLACK):
            continue
        stats = period(start, end, start == OPENED)
        if stats:
            got = N.achievements()
            data = count(start, end, stats, got, seen_first(), N.nicks(T.Bans().set()), names())
            if data["people"]:
                T.write(shelf(name), data)
                print(name, "закрыт, игроков", len(data["people"]))


def names():
    d = T.read_json(os.path.join(T.HERE, "names.json")) or {}
    return {k: d.get(k) or {} for k in ("adv", "mobs", "things")}


def dress(data, nick, skins):
    """Для сайта: вместо uid сегодняшние ники и скины, без забаненных и скрытых. Два uid с одним ником: остаётся тот, кто играл больше"""
    people, used, stop = {}, set(), time.time() + SKINS
    for u, p in sorted(data["people"].items(), key=lambda x: (-x[1].get("m", 0), x[0])):
        n = nick(u)
        if n and n.lower() not in used:
            used.add(n.lower())
            people[n] = dict(p, s=skins.of(u, n, fetch=time.time() < stop))
    return dict(data, people=people)


def draft(today):
    """Год ещё идёт, но до конца меньше недели: (год, итоги на сегодня). Закрытый год или рано: None. Нет снимка 28.12: прежние числа ждут его"""
    for y in (int(today[:4]) - 1, int(today[:4])):
        start, end = f"{y - 1}{OPENED[4:]}", f"{y}{OPENED[4:]}"
        if start < OPENED or not N.shift(end, -EARLY) <= today <= N.shift(end, SLACK) or os.path.exists(shelf(f"{y}.json")):
            continue
        have = [d for d in D.days() if N.shift(end, -EARLY - SLACK) <= d <= end]
        stats = period(start, have[-1], start == OPENED) if have else None
        if stats:
            data = count(start, min(end, N.shift(today, 1)), stats, N.achievements(), seen_first(), N.nicks(T.Bans().set()), names())
            if data["people"]:
                return y, dict(data, draft=True)
    return None


def publish(now=None):
    nick, skins, years = N.nicks(T.Bans().set()), T.Skins(), []
    for file in sorted(glob.glob(shelf("20*.json"))):
        d, y = T.read_json(file), os.path.basename(file)[:4]
        if isinstance(d, dict) and d.get("people"):
            T.write(T.pub(f"year-{y}.json"), dict(dress(d, nick, skins), year=int(y), at=int(time.time())))
            years.append(int(y))
        else:
            print(file, "не читается, на сайте остаётся прежний")
    if now:
        T.write(T.pub(f"year-{now[0]}.json"), dict(dress(now[1], nick, skins), year=now[0], at=int(time.time())))
        years.append(now[0])
        print(now[0], "ещё идёт, игроков", len(now[1]["people"]))
    if years:
        T.write(T.pub("years.json"), {"at": int(time.time()), "years": years})


def main(what=""):
    today = datetime.datetime.now(T.MSK).date().isoformat()
    if what == "preview":
        last, start = D.days()[-1], max(f"{y}{OPENED[4:]}" for y in range(int(OPENED[:4]), int(today[:4]) + 1) if f"{y}{OPENED[4:]}" <= today)
        d = count(start, N.shift(today, 1), period(start, last, start == OPENED), N.achievements(), seen_first(), N.nicks(T.Bans().set()), names())
        T.write(os.path.join(T.CONF["out"], "year-preview.json"), dict(dress(d, N.nicks(T.Bans().set()), T.Skins()), year=int(start[:4]) + 1))
        return print("игроков", len(d["people"]), d["total"])
    close(today)
    publish(draft(today))


if __name__ == "__main__":
    T.CONF.update(T.read_json(os.environ.get("TC_CONF", "/etc/tc-site.json")) or {})
    main(*sys.argv[1:2])
