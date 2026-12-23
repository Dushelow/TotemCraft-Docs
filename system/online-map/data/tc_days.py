#!/usr/bin/env python3
"""Память сервера: каждый день сохраняем статистику всех игроков. Из разницы двух снимков получаются день, месяц и год.

  tc_days.py save                     снимок за сегодня                       таймер tc-days, 05:25 МСК, после перезапуска и рекордов
  tc_days.py save force               то же, но без защиты от уменьшившейся статистики (только если проверили сами)
  tc_days.py list                     какие снимки есть
  tc_days.py add ГГГГ-ММ-ДД < tar.gz  добавить снимок из резервной копии (папка players/stats)

Снимки лежат в /var/lib/tc-site/days, наружу не отдаются. Внутри статистика целиком, как её пишет игра: придумаем новый рейтинг,
посчитаем его и за прошлое. Храним KEEP последних дней, первое число каждого месяца и день рождения сервера навсегда.
"""
import datetime
import glob
import gzip
import json
import os
import re
import sys
import tarfile
import time

import tc_data as T

KEEP = 100                   # дней подряд; старше остаются только опорные
BIRTHDAY = "12-28"           # сервер открылся 28.12.2025, год считаем от этого дня
UID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
DAY = re.compile(r"\d{4}-\d\d-\d\d")


def folder():
    return os.path.join(T.CONF["out"], "days")


def file_of(day):
    return os.path.join(folder(), day + ".json.gz")


def days():
    """Даты снимков по порядку"""
    return sorted(n[:10] for n in map(os.path.basename, glob.glob(folder() + "/*.json.gz")) if DAY.fullmatch(n[:10]) and n[10:] == ".json.gz")


def load(day):
    """{"day", "at", "stats": {uid: статистика}} или None, если снимка нет или файл испорчен"""
    try:
        with gzip.open(file_of(day), "rt", encoding="utf8") as f:
            d = json.load(f)
        return d if isinstance(d.get("stats"), dict) and d["stats"] else None
    except (OSError, ValueError, EOFError, AttributeError):
        return None


def near(day, back=0, ahead=0):
    """Ближайший целый снимок к дате: сама дата, потом раньше (до back дней), потом позже (до ahead)"""
    have, at = set(days()), datetime.date.fromisoformat(day)
    for step in [0] + [-i for i in range(1, back + 1)] + list(range(1, ahead + 1)):
        d = (at + datetime.timedelta(step)).isoformat()
        if d in have and load(d):
            return d
    return None


def played(stats):
    """Всего тиков игры у всех: по этому числу видно, что статистика не потерялась"""
    return sum((s.get("minecraft:custom") or {}).get("minecraft:play_time", 0) for s in stats.values())


def put(day, stats, at):
    if not DAY.fullmatch(day) or not stats:
        raise SystemExit(f"{day}: пустая статистика, снимок не записан")
    os.makedirs(folder(), mode=0o750, exist_ok=True)
    raw = gzip.compress(json.dumps({"day": day, "at": int(at), "stats": stats}, separators=(",", ":")).encode(), 6, mtime=0)
    T.write(file_of(day), raw)
    if not load(day):                      # прочитали то, что записали
        raise SystemExit(f"{day}: снимок записался с ошибкой")
    print(f"{day}: игроков {len(stats)}, {played(stats) // 72000} часов, {len(raw) // 1024} КБ")


def current():
    """Статистика сейчас. Файл, который не прочитался, берём из прошлого снимка: игрок не должен пропасть из-за одного сбоя"""
    out, bad = {}, []
    for file in glob.glob(T.path(T.CONF["world"], "players/stats/*.json")):
        uid = os.path.basename(file)[:-5]
        if not UID.fullmatch(uid):
            continue
        d = T.read_json(file)
        if isinstance(d, dict) and isinstance(d.get("stats"), dict):
            out[uid] = d["stats"]
        else:
            bad.append(uid)
    return out, bad


def save(today=None, force=False):
    today = today or datetime.datetime.now(T.MSK).date().isoformat()
    stats, bad = current()
    last = next((d for d in map(load, reversed([d for d in days() if d < today])) if d), None)
    if last:
        for uid in bad:
            if uid in last["stats"]:
                stats[uid] = last["stats"][uid]
        # Статистика только растёт. Стало заметно меньше: диск, перенос мира или ошибка, такой снимок испортит все сравнения
        if not force and (len(stats) < len(last["stats"]) * .9 or played(stats) < played(last["stats"]) * .98):
            raise SystemExit(f"{today}: статистики стало меньше, чем {last['day']} (игроков {len(last['stats'])} -> {len(stats)}), снимок не записан. Так и должно быть: tc_days.py save force")
    if bad:
        print("не прочитались файлы:", len(bad))
    put(today, stats, time.time())
    trim(today)


def trim(today):
    """Старые дни убираем, опорные оставляем. Нет снимка за первое число: опорой служит ближайший за три дня до или после"""
    old = (datetime.date.fromisoformat(today) - datetime.timedelta(KEEP)).isoformat()
    have, hold = days(), set()
    years = range(int(have[0][:4]), int(have[-1][:4]) + 1) if have else ()
    for mark in [f"{y}-{m:02d}-01" for y in years for m in range(1, 13)] + [f"{y}-{BIRTHDAY}" for y in years]:
        at = datetime.date.fromisoformat(mark)
        for step in range(0, 4):
            got = {(at + datetime.timedelta(k)).isoformat() for k in (step, -step)} & set(have)
            if got:
                hold |= got
                break
    for d in have:
        if d < old and d not in hold:
            os.remove(file_of(d))


def add(day):
    """Снимок из резервной копии. Уже есть за этот день: не трогаем"""
    if day in days():
        raise SystemExit(f"{day}: снимок уже есть")
    out = {}
    with tarfile.open(fileobj=sys.stdin.buffer, mode="r|*") as t:
        for m in t:
            uid = os.path.basename(m.name)[:-5]
            if m.isfile() and m.name.endswith(".json") and "advancements" not in m.name and UID.fullmatch(uid):
                try:
                    out[uid] = json.load(t.extractfile(m))["stats"]
                except (ValueError, KeyError, TypeError):
                    continue
    put(day, out, datetime.datetime.fromisoformat(day + "T05:00:00+03:00").timestamp())


# ---------- показатели: одна таблица на месяц, год и новости ----------
def custom(s, name):
    return (s.get("minecraft:custom") or {}).get("minecraft:" + name, 0)


METER = {
    "hours": lambda s: custom(s, "play_time") / 72000,
    "mined": lambda s: sum((s.get("minecraft:mined") or {}).values()),
    "km": lambda s: sum(v for k, v in (s.get("minecraft:custom") or {}).items() if k.endswith("_one_cm")) / 1e5,
    "fly": lambda s: custom(s, "aviate_one_cm") / 1e5,
    "mobs": lambda s: custom(s, "mob_kills"),
    "fish": lambda s: custom(s, "fish_caught"),
    "trade": lambda s: custom(s, "traded_with_villager"),
    "bred": lambda s: custom(s, "animals_bred"),
    "deaths": lambda s: custom(s, "deaths"),
}


def grown(kind, before, after):
    """{uid: прирост} между снимками. Новый игрок считается с нуля, убыль (сброс, перенос) считается нулём"""
    f = METER[kind]
    out = {}
    for uid, s in after.items():
        v = f(s) - (f(before[uid]) if uid in before else 0)
        if v > 0:
            out[uid] = v
    return out


if __name__ == "__main__":
    T.CONF.update(T.read_json(os.environ.get("TC_CONF", "/etc/tc-site.json")) or {})
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    if what == "save":
        save(force="force" in sys.argv)
    elif what == "add" and len(sys.argv) == 3:
        add(sys.argv[2])
    elif what == "list":
        for d in days():
            s = load(d)
            print(d, f"игроков {len(s['stats'])}, {played(s['stats']) // 72000} часов" if s else "ИСПОРЧЕН", os.path.getsize(file_of(d)) // 1024, "КБ")
    else:
        sys.exit(__doc__)
