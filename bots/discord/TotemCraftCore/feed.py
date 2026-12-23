"""Хроника и рыбалка для чата на сайте. Их знает только DiscordSRV: в журнал игры эти события не пишутся, а в Discord приходят карточками.

Бот пересказывает карточку одной строкой и держит последние в файле. Читает его служба tc-live (system/online-map/data/tc_data.py).
"""
import json
import os
import re
import time

KEEP = 150
DEATH = 0x5A0000                       # цвет карточек о смерти в alerts.yml


def _plain(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[*_`]{2}", "", text or "")).strip()


def _low(text: str) -> str:
    return text[:1].lower() + text[1:]


def line(author: str, title: str, description: str, footer: str, color: int = 0):
    """(ник, что случилось, вид) или None. Вид: fish, adv, death, other"""
    author, title, footer = (author or "").strip(), _plain(title), re.sub(r"^\W+", "", footer or "").strip()
    if not author:                                       # «Реликвия Края»: ник внутри описания
        m = re.match(r"\*\*(\S+)\*\* (.+)", description or "")
        return (m[1], _plain(m[2]).rstrip("!") + (": " + _low(footer) if footer else ""), "other") if m else None
    nick, _, what = author.partition(" ")
    what = what.strip().rstrip("!")
    if not what:
        return None
    if what.startswith("поймал"):
        weight = re.search(r"Вес:\*\*\s*([\d.]+)", description or "")
        first = re.match(r"\*\*([^*:]+)\*\*", description or "")
        name = title or (first[1] if first else "")
        return nick, what + (": " + _low(name) if name else "") + (f", {weight[1].replace('.', ',')} кг" if weight else ""), "fish"
    if title:                                            # достижение
        return nick, f"{what}: «{title}»", "adv"
    extra = _plain(description)
    return nick, what + (": " + _low(extra) if extra else ""), "death" if color == DEATH else "other"


class Feed:
    def __init__(self, file: str):
        self.file, self.items = file, {}

    def add(self, message_id: int, at: float, embed) -> bool:
        """embed: discord.Embed или None"""
        if embed is None or message_id in self.items:
            return False
        got = line(embed.author.name, embed.title, embed.description, embed.footer.text, embed.color.value if embed.color else 0)
        if not got:
            return False
        self.items[message_id] = [message_id, int(at), *got]
        for old in sorted(self.items)[:-KEEP]:
            del self.items[old]
        return True

    def write(self):
        """Время в файле говорит сайту, что бот жив, поэтому пишем и без новостей."""
        data = {"at": int(time.time()), "items": [self.items[i] for i in sorted(self.items)]}
        with open(self.file + ".tmp", "w", encoding="utf8") as f:
            json.dump(data, f, ensure_ascii=False)
        os.chmod(self.file + ".tmp", 0o644)
        os.replace(self.file + ".tmp", self.file)
