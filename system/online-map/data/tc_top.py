#!/usr/bin/env python3
"""Страница рекордов: месяцы, необычные рекорды, достижения, кланы, общий путь. Раз в сутки после снимка, людей и ИИ не нужно.

  tc_top.py             посчитать top.json и ranks.json      таймер tc-days, после снимка

Месяц это разница двух снимков. Кончился месяц: его победители ложатся в /var/lib/tc-site/months/ГГГГ-ММ.json и больше не меняются.
Ни дат, ни ников, ни кланов здесь нет: месяцы берутся из снимков, названия из файлов игры, кланы из базы SimpleClans.
"""
import collections
import datetime
import glob
import os
import sqlite3
import time

import tc_data as T
import tc_days as D
import tc_news as N
import tc_year as Y

LEAST, CARDS, KEEP = 5, 6, 30      # участников, чтобы показать категорию; категорий на странице; строк про запас: скрытых заменят следующие
MONTHS, SLACK = 12, 3              # сколько месяцев на странице; на сколько дней может промахнуться снимок
SKINS = 60                         # секунд на скачивание новых скинов
# категории месяца по порядку: не набралось участников, на её место встаёт следующая
F = {"hours": ("Время в игре", D.METER["hours"], ("час", "часа", "часов")), "mined": ("Добыто блоков", D.METER["mined"], ("блок", "блока", "блоков")),
     "placed": ("Поставлено блоков", N.DAY["placed"][1][1], ("блок", "блока", "блоков")), "fly": ("На элитрах", D.METER["fly"], ("км", "км", "км")),
     "mobs": ("Убито мобов", D.METER["mobs"], ("моб", "моба", "мобов")), "adv": ("Получено достижений", None, ("достижение", "достижения", "достижений")),
     "trade": ("Сделок с жителями", D.METER["trade"], ("сделка", "сделки", "сделок")), "bred": ("Разведено животных", D.METER["bred"], ("животное", "животных", "животных")),
     "fish": ("Поймано рыбы", D.METER["fish"], ("рыба", "рыбы", "рыб"))}
CLAN = ("hours", "placed", "mobs")
TABS = ("play_time", "+mined", "aviate_one_cm", "fish_caught", "mob_kills", "deaths")   # это уже есть в главных рекордах


def following(month):
    y, m = int(month[:4]), int(month[5:])
    return f"{y + m // 12}-{m % 12 + 1:02d}"


def numbers(day):
    """Числа каждого игрока в снимке. Сам снимок тяжёлый, в памяти его не держим"""
    d = D.load(day)
    return {u: {k: f(s) for k, (_, f, _) in F.items() if f} for u, s in d["stats"].items()} if d else {}


def grown(a, b, got, month):
    """{категория: {uid: сколько прибавилось}}"""
    out = {k: {u: int(n[k] - a.get(u, {}).get(k, 0)) for u, n in b.items()} for k, (_, f, _) in F.items() if f}
    out["adv"] = dict(collections.Counter(u for d, _, _, u in got if d[:7] == month))
    return {k: {u: n for u, n in v.items() if n > 0} for k, v in out.items()}


def shelf(name=""):
    return os.path.join(T.CONF["out"], "months", name)


def months(today, got, read):
    """Новые сверху. Каждый: {id, closed, rows: {категория: [[uid, сколько], ...]}, people: {категория: участников}}"""
    have, out = D.days(), []
    if not have:
        return out
    os.makedirs(shelf(), mode=0o755, exist_ok=True)
    month = have[0][:7]
    while month <= today[:7]:
        m, nxt = month, following(month)
        month, start, end = nxt, m + "-01", nxt + "-01"
        kept = T.read_json(shelf(m + ".json"))
        if kept:
            out.append(kept)
            continue
        a, over = D.near(start, back=SLACK, ahead=SLACK), today >= end
        # снимка за первое число нет: ждём соседний, потом берём ближайший
        done = over and (end in have or today >= N.shift(end, SLACK))
        b = D.near(end, back=SLACK, ahead=SLACK) if done else max((d for d in have if d < end or over), default=None)
        if not a or not b or b <= a:
            continue
        g = grown(read(a), read(b), got, m)
        rows = {k: sorted(v.items(), key=lambda x: (-x[1], x[0])) for k, v in g.items()}
        data = {"id": m, "closed": done, "rows": rows}
        if done:
            data["rows"] = {k: [list(r) for r in v[:KEEP * 3]] for k, v in rows.items()}
        data["people"] = {k: len(v) for k, v in rows.items()}
        if done:
            T.write(shelf(m + ".json"), data)
            print("месяц закрыт:", m)
        out.append(data)
    return out[::-1][:MONTHS]


def cards(month, nick):
    out = []
    for k, (name, _, unit) in F.items():
        top = [[nick(u), n] for u, n in month["rows"].get(k, []) if nick(u)][:KEEP]
        if month["people"].get(k, 0) >= LEAST and len(top) >= 3 and len(out) < CARDS:
            out.append({"k": k, "name": name, "unit": unit, "top": top})
    return out


def odd(stats, adv, nick):
    """Необычные рекорды: где первый сильнее всего оторвался от второго. На человека не больше одного"""
    found, used, out = [], set(), []
    for key, title, label, unit, div in Y.TITLES:
        if key in TABS:
            continue
        top = sorted(((Y.value(s, key, adv.get(u, 0)), u) for u, s in stats.items() if nick(u)), key=lambda x: (-x[0], x[1]))
        if len(top) >= LEAST and top[LEAST - 1][0] > 0:
            v = top[0][0] / div
            found.append((top[0][0] / max(1, top[1][0]), top[0][1], [title, label, unit, nick(top[0][1]), round(v, 1) if div > 1 and v < 100 else int(v)]))
    for _, u, row in sorted(found, key=lambda x: (-x[0], x[2][0])):
        if u not in used and row[4] > 0:
            used.add(u)
            out.append(row)
    return out


def advancements(got, adv, nick):
    known = sorted(g for g in got if g[2] in adv)
    count, first, who = collections.Counter(g[2] for g in known), {}, collections.Counter(g[3] for g in known if nick(g[3]))
    for g in known:
        first.setdefault(g[2], g)
    rare = sorted(count, key=lambda k: (count[k], adv[k][0]))[:6]
    return {"have": len(count), "all": len(adv), "rare": [{"t": adv[k][0], "d": adv[k][1], "n": count[k], "who": nick(first[k][3]), "at": first[k][0]} for k in rare],
            "none": [{"t": adv[k][0], "d": adv[k][1]} for k in sorted(set(adv) - set(count), key=lambda k: adv[k][0])], "most": [[nick(u), n] for u, n in sorted(who.items(), key=lambda x: (-x[1], x[0]))[:KEEP]]}


def clans(month, nick):
    """Все участники клана вместе за месяц"""
    c = sqlite3.connect("file:" + T.path("plugins/SimpleClans/SimpleClans.db") + "?mode=ro", uri=True, timeout=5)
    try:
        names = dict(c.execute("SELECT tag, name FROM sc_clans"))
        of = {n.lower(): t for n, t in c.execute("SELECT name, tag FROM sc_players WHERE tag <> ''")}
    finally:
        c.close()
    sums = collections.defaultdict(collections.Counter)
    for k in CLAN:
        for u, n in month["rows"].get(k, []):
            tag = of.get(nick(u).lower())
            if tag in names and N.decent(names[tag]):
                sums[tag][k] += n
    return sorted(([names[t]] + [s[k] for k in CLAN] for t, s in sums.items() if s["hours"]), key=lambda r: (-r[1], r[0]))[:15]


def main(today=None):
    today = today or datetime.datetime.now(T.MSK).date().isoformat()
    last = next((d for d in reversed(D.days()) if D.load(d)), None)
    if not last:
        return print("снимков нет, на сайте остаётся прежнее")
    nick, skins, adv, cache = N.nicks(T.Bans().set()), T.Skins(), Y.names()["adv"], {}

    def read(day):
        if day not in cache:
            cache[day] = numbers(day)
        return cache[day]
    got = N.safe("достижения", N.achievements, [])
    all_months = months(today, got, read)
    cache.clear()
    shown = [{"id": m["id"], "closed": m["closed"], "cards": c} for m in all_months for c in [cards(m, nick)] if c]
    now = next((m for m in all_months if m["id"] == shown[0]["id"]), None) if shown else None
    # закрытый месяц хранит только первые строки, кланам нужны все: считаем их, пока месяц идёт
    keep = os.path.join(T.CONF["out"], "clans.json")
    row = {"month": now["id"], "rows": N.safe("кланы", lambda: clans(now, nick), [])} if now and not now["closed"] else T.read_json(keep) or {}
    if row.get("rows"):
        T.write(keep, row)
    stats = D.load(last)["stats"]
    mine = collections.Counter(g[3] for g in got if g[2] in adv)
    km = sum(D.METER["km"](s) for s in stats.values())
    ranks = {}
    for k, (name, unit) in T.KINDS.items():
        rows = {}
        for u, s in stats.items():
            n = int((D.METER["mined"](s) if name is None else D.custom(s, name)) // unit)
            if n > 0 and nick(u):
                rows[nick(u)] = max(n, rows.get(nick(u), 0))
        ranks[k] = sorted(([n, v] for n, v in rows.items()), key=lambda r: (-r[1], r[0].lower()))
    strange = odd(stats, mine, nick)
    del stats
    past = D.near(N.shift(last, -30), back=15, ahead=20)
    was = sum(D.METER["km"](s) for s in D.load(past)["stats"].values()) if past and past < last else km
    rate = max(0, (km - was) / max(1, N.turn(last) - N.turn(past or last)))
    data = {"at": int(time.time()), "months": shown, "odd": strange, "adv": advancements(got, adv, nick), "clans": row, "km": int(km), "rate": round(rate)}
    uid, stop = {}, time.time() + SKINS
    for u in {g[3] for g in got} | {os.path.basename(f)[:-5] for f in glob.glob(T.path(T.CONF["world"], "players/stats/*.json"))}:
        if nick(u):
            uid[nick(u)] = u
    need = [r[0] for m in shown for c in m["cards"] for r in c["top"]] + [o[3] for o in strange] + [r[0] for r in data["adv"]["most"]] + [r[0] for r in ranks["fly"][:KEEP]]
    data["skins"] = {n: skins.of(uid[n], n, fetch=time.time() < stop) for n in dict.fromkeys(need) if n in uid}
    T.write(T.pub("top.json"), data)
    T.write(T.pub("ranks.json"), {"at": int(time.time()), "top": ranks, "skins": {n: skins.of(uid[n], n, fetch=False) for n in {r[0] for v in ranks.values() for r in v} if n in uid}})
    print("месяцы:", [(m["id"], len(m["cards"]), "закрыт" if m["closed"] else "идёт") for m in shown], "| необычных:", len(strange), "| кланов:", len(row.get("rows") or []), "| км в день:", round(rate))


if __name__ == "__main__":
    T.CONF.update(T.read_json(os.environ.get("TC_CONF", "/etc/tc-site.json")) or {})
    main()
