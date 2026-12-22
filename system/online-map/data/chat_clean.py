"""Что из общего чата игры можно показать на сайте.

clean(текст) возвращает текст для показа (брань закрыта звёздочками) или None, если сообщение показывать нельзя.
Реклама, ссылки, политика и вражда: правила ботов guard.py и lexicon.py, их нет в git. Нет правил: чат не показываем совсем.
"""
import re
import unicodedata

try:
    import guard
    _judge = guard.Guard()
except Exception:  # без правил ботов чат наружу не выпускаем
    guard = None

_LINK = re.compile(r"https?:|www\.|t\.me|discord\.gg|(?<![\w.])[\w-]{2,}\.(?:com|net|org|ru|by|ua|kz|su|io|gg|xyz|top|pro|club|site|online|shop|store|fun|link|cc|info|me|tv|рф)(?!\w)", re.I)
_CONTACT = re.compile(r"(?<!\w)@\w{3,}|\d{1,3}(?:\.\d{1,3}){3}|(?<!\d)\+?\d(?:[\s()-]*\d){9,}")
_SECRET = re.compile(r"^\s*(?:[/\\|]|[.,]\w)|xaero-waypoint|\[x:|(?:^|\W)(?:login|register|reg|логин|пароль\w*|password|дщпшт)\W+\S", re.I)
_COORDS = re.compile(r"(?<![\w-])-?\d{2,5}(?:[\s,;:/xyzхуз=]+-?\d{1,5}){1,2}(?!\w)", re.I)

_LAT = str.maketrans("aeopcxykmthb3046@$", "аеорсхукмтнвзочбас")
_RU = re.compile("|".join((
    r"^(?:н[ао]|п[ао]|д[ао]|а|о|о[тх]|н[иеы]|при|за|вы|рас|раз|под|пере|недо|одно|в|е|и|с|ах|ли[шж]ь)*ху(?:[йияеюё]|$)", r"^н?а?х+у?й+$", r"^нах$",
    r"п[ие]зд", r"^п+з+д", r"^(?:за|на|вы|п[ао]|д[ао]|от|про|пере|при|под|раз|рас|у|с[ьъ]|об|об[ьъ]|в[ьъ]|из[ьъ]|раз[ьъ]|под[ьъ]|от[ьъ]|недо|мудо|не|ни|зло|с[ъь])*[её]б(?:а|у|л|ё|е|и|н|т|ы|о|$)",
    r"^(?:за|на|у|вы)иб(?:а|и)[лнс]", r"д[оа]лб[оа]?[её]б", r"^бля|^(?:вы|у)бля(?:$|[тдь])", r"^бле?[ая]?[тд]ь?$", r"^с+у+ч?к(?:а|и|у|е|ой|ою|ами|ин\w*|аа+)?$", r"^суч(?:к|ар|ь|ий)",
    r"^муд(?:ак|ил|ач|о[зе])", r"^п[иеы]д[оаие]?р(?:$|[аоыуиюенсчш])", r"^пед(?:ик|рил)", r"г[ао]ндон", r"залуп", r"шлюх", r"шалав", r"пр[ао]ститут", r"дроч", r"^минет", r"^сперм",
    r"^кончен(?:ый|ая|ые|ыи)", r"^(?:на|п[оа]|до|ни)?хер(?:$|а$|у$|ом$|ня|ню|ни|ов|ач)", r"говн", r"дерьм", r"жоп", r"^(?:на|об[оа]|за|по)?ср(?:а[лтн]|у$|ё?шь)", r"^(?:об|за|по)с+с[аы]",
    r"^чмо(?:$|ш|шн|ри)", r"ублюд", r"вы[бп]ляд", r"ни[гк]+ер", r"^негр", r"^ге[йи](?:$|с|е|я|ск|и|ч)", r"^г[оа]м(?:ик|ос)", r"лесб", r"^порн", r"^секс", r"сиськ|сисек", r"^(?:от|вы)?трах[ан]", r"вагин", r"^пис(?:ь?ка|ю)",
    r"^анал(?:$|ь)", r"изнасил", r"^к[оөу]т[аоеэ][кқ]", r"қотақ", r"^с[иі][кг]т[иі]р", r"^амын", r"^ж[ае]лаб", r"^[её]п(?:т|тв)", r"^ху[её]")), re.I)
_EN = re.compile(r"f+u+c+k|\bfck|\bshit|bitch|nigg|\bcunt|\bdick|pussy|whore|\bass(?:hole)?\b|faggot|porn|bl[iy]a(?:t|d|\b)|\b[sc]u[kc]+a\b|\bcyka|pizd|\b(?:na|po|o|ni)?[hx]u[yij]|\bna[hx]\b|\b(?:za|na|vi|vy|po|u|ot)?[ey]b(?:a[tnl]|u\b|lan)|pid[oa]r|mudak|gandon|dolb[oa]", re.I)
_TOKEN = re.compile(r"[\w@$*]+(?:[*'’.\-_][\w@$*]+)*")


def _bad(word: str) -> bool:
    low = unicodedata.normalize("NFKC", word).lower().replace("ё", "е")
    if low.isdigit():
        return False
    if _EN.search(low):
        return True
    views = {low}
    if re.search(r"[а-яіқө]", low):  # латиница и цифры внутри русского слова: «xyй», «6ля»
        views.add(low.translate(_LAT))
    for v in list(views):
        views.add(re.sub(r"[\W_]+", "", v))
    for v in list(views):
        views.add(re.sub(r"(.)\1+", r"\1", v))
    return any(_RU.search(v) for v in views)


def _mask(text: str) -> str:
    out = _TOKEN.sub(lambda m: "***" if _bad(m[0]) else m[0], text)
    # по буквам: «х у й»
    return re.sub(r"(?<!\w)(?:\w[\s.\-_*]+){2,}\w(?!\w)", lambda m: "***" if _bad(re.sub(r"[\W_]+", "", m[0])) else m[0], out)


def _place(m) -> str:
    """Координаты чужих баз наружу не отдаём. Время «10:30» и число «10 000» не трогаем."""
    if ":" in m[0] and not re.search(r"[a-zа-я]", m[0], re.I) or re.fullmatch(r"\d{1,3}(?: 000)+", m[0]) or not re.search(r"\d{3}", m[0]):
        return m[0]
    return "(координаты)"


def clean(text: str):
    if guard is None:
        return None
    text = re.sub(r"\s+", " ", re.sub(r"[\u00a7&][0-9a-fk-orx]", "", text, flags=re.I))
    text = "".join(c for c in text if unicodedata.category(c)[0] != "C").strip()[:256]
    if not text or _SECRET.search(text) or _CONTACT.search(text):
        return None
    if _LINK.search(re.sub(r"(?:[\w-]+\.)*totemcraft\.net", "", text, flags=re.I)):
        return None
    if _judge._content(guard.Msg(id=0, channel=0, author=0, ts=0, text=text, known=0), True):
        return None
    return _mask(_COORDS.sub(_place, text))
