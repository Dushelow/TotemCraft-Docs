"""Край мира на онлайн-карте: настоящий срез закрыт нарисованной стенкой до дна, чтобы не было видно руду, пещеры и данжи.

Лежит в /home/mapper/overviewer/overviewer_core/, вызывается из tileset.py (edge.patch) до сохранения картинки, поэтому на диск срез не попадает.
Из мира берутся только высота земли, глубина воды и дно. Остальное (земля, камень, сланец, бедрок) узор по номеру блока, с миром не связан.
Граница, программа игры с текстурами и папка карты читаются из config.py.
  python -m overviewer_core.tc_edge refresh          перечитать край и перерисовать стенку там, где он изменился (tc-map.service перед каждой отрисовкой)
  python -m overviewer_core.tc_edge refresh папка    то же для всего края, поверхность взять из прежних картинок в папке, если они свежие
Нет файла высот или он от другой границы: ошибка, картинка не сохраняется, на карте остаётся прежняя.
"""
import io
import os
import re
import sys
import zipfile
from multiprocessing import Pool

import numpy as np
from PIL import Image

HOME = "/home/mapper"
CONFIG, FILE, RENDER = HOME + "/config.py", HOME + "/edge.npz", "totemcraft"
SIZE = 384                                 # сторона картинки
BLOCK = 12                                 # ширина и высота блока на самом крупном масштабе, скос грани вдвое меньше
BELOW = 3750                               # насколько блок 0 0 0 ниже середины карты
LIGHT = (0.9, 0.8)                         # яркость южной и восточной граней, как у блоков на карте
WATER = (0x3f, 0x76, 0xe4)                 # цвет воды в игре, текстура воды в файле серая
_cache = {}


def once(make):
    def get():
        if make.__name__ not in _cache:
            _cache[make.__name__] = make()
        return _cache[make.__name__]
    return get


@once
def config():
    c = {"worlds": {}, "renders": {}}
    exec(open(CONFIG, encoding="utf8").read(), c)
    return c


@once
def bounds():
    """Крайние чанки карты: xmin, zmin, xmax, zmax"""
    from overviewer_core.world import CroppedRegionSet
    s = CroppedRegionSet(None, *config()["renders"][RENDER]["crop"])
    return s.xmin, s.zmin, s.xmax, s.zmax


@once
def line():
    """Столбики вдоль края слева направо: южная сторона до угла, дальше восточная"""
    d = np.load(FILE)
    if tuple(d["bounds"]) != bounds():
        raise RuntimeError("tc_edge: высоты сняты для другой границы")
    x0, z0, x1, z1 = bounds(); fx, fz = (x1 + 1) * 16, (z1 + 1) * 16
    south = (x1 - x0 + 1) * 16; n = np.arange(len(d["top"])) - south
    # столбик BLOCK точек шириной, его верх наклонён: берём верхнюю точку, запас в пользу закраски
    edge = BELOW + BLOCK // 2 * (fx + fz - np.where(n < 0, -n - 1, n))
    return {"left": BLOCK * (fx - fz - south), "south": south, "edge": edge, "start": edge - BLOCK * d["top"].astype(int) - BLOCK // 2,
            "top": d["top"].astype(int), "floor": d["floor"].astype(int), "low": int(d["low"])}


@once
def blocks():
    """Текстуры из самой игры, уменьшенные до размера блока на карте: земля, камень, сланец, бедрок, вода"""
    out = []
    with zipfile.ZipFile(config()["texturepath"]) as jar:
        for n in ("dirt", "stone", "deepslate", "bedrock", "water_still"):
            t = Image.open(io.BytesIO(jar.read("assets/minecraft/textures/block/%s.png" % n))).convert("RGBA").convert("RGB")
            out.append(np.asarray(t.crop((0, 0, t.width, t.width)).resize((BLOCK, BLOCK), Image.LANCZOS), float))
    out[4] = out[4] * np.array(WATER) / 255 * .65 + 26        # приглушаем: на карте вода полупрозрачная
    return np.stack(out)


def noise(a, b):
    """Случайное на вид, но всегда одинаковое число 0..1 для блока"""
    h = (a * 374761393 + b * 668265263) & 0xffffffff
    h = ((h ^ (h >> 13)) * 1274126177) & 0xffffffff
    return ((h ^ (h >> 16)) & 0xffff) / 65536


def cut(img, deep, tx, ty):
    """Нарисовать стенку на картинке самого крупного масштаба. Возвращает, было ли что рисовать"""
    e = line(); half = SIZE * 2 ** (deep - 1)
    u = np.arange(SIZE) + tx * SIZE - half - e["left"]
    c = np.floor_divide(u, BLOCK); ok = (c >= 0) & (c < len(e["top"]))
    if not ok.any():
        return False
    c = c.clip(0, len(e["top"]) - 1)
    v = (np.arange(SIZE) + ty * SIZE - half)[:, None]
    mask = ok & (v >= e["start"][c])
    if not mask.any():
        return False
    side = (c >= e["south"]).astype(int); sx = u % BLOCK
    # глубина от нулевой высоты вдоль наклонной грани: на юге низ уходит вправо, на востоке влево
    down = v - e["edge"][c] - np.where(side, -(sx // 2), sx // 2 - BLOCK // 2) - BLOCK // 2
    y = -np.floor_divide(down, BLOCK) - 1; sy = down % BLOCK
    r = noise(c, y); top, low = e["top"][c], e["low"]
    kind = np.where(y > np.minimum(top, e["floor"][c]) - 4 - (noise(c, np.zeros_like(c)) > .5), 0, 1)
    kind = np.where((kind == 1) & (y < 8 * r), 2, kind)
    kind = np.where(y < low + 1 + 4 * r, 3, kind)
    kind = np.where((y > e["floor"][c]) & (y <= top), 4, kind)
    deepness = ((top - y) / (top - low + 1)).clip(0, 1)
    pic = blocks()[kind, sy, np.broadcast_to(sx, y.shape)] * (np.array(LIGHT)[side] * (1 - .35 * deepness))[..., None]
    pic[y < low] = Image.new("RGB", (1, 1), config()["renders"][RENDER]["bgcolor"]).getpixel((0, 0))
    img.paste(Image.fromarray(pic.clip(0, 255).astype(np.uint8)), (0, 0), Image.fromarray(mask.astype(np.uint8) * 255))
    return True


def place(path):
    """Номер картинки по цифрам пути: [3, 0, 2] -> масштаб, x, y"""
    x = y = 0
    for d in path:
        x, y = x * 2 + (int(d) & 1), y * 2 + (int(d) >> 1)
    return len(path), x, y


def name(z, x, y):
    return "".join("/%d" % ((x >> n & 1) + 2 * (y >> n & 1)) for n in range(z - 1, -1, -1)) + ".jpg"


def heights():
    """Прочитать край из мира. Возвращает, какие столбики изменились"""
    from overviewer_core import nbt
    c = config(); r = c["renders"][RENDER]; x0, z0, x1, z1 = bounds(); regions = {}; low = []; miss = 0
    path = "%s/dimensions/minecraft/%s/region/r.%%d.%%d.mca" % (c["worlds"][r["world"]], r["dimension"])

    def chunk(cx, cz):
        k = (cx >> 5, cz >> 5)
        if k not in regions:
            regions[k] = nbt.load_region(path % k)
        got = regions[k].load_chunk(cx, cz); d = got[1] if got else {}
        d = d.get("Level", d); maps = d.get("Heightmaps") or {}; got = []
        for n in ("MOTION_BLOCKING_NO_LEAVES", "OCEAN_FLOOR"):
            if n not in maps:
                return None
            m = maps[n]; got.append(np.array([(int(m[i // 7]) & (1 << 64) - 1) >> (i % 7 * 9) & 511 for i in range(256)]).reshape(16, 16) + d["yPos"] * 16 - 1)
        low.append(d["yPos"] * 16)
        return np.array(got)               # [поверхность, дно][z][x]
    part = []
    for a in [(x, z1) for x in range(x0, x1 + 1)] + [(x1, z) for z in range(z1, z0 - 1, -1)]:
        h = chunk(*a); south = len(part) <= x1 - x0; miss += h is None
        part.append(np.full((2, 16), 320) if h is None else h[:, 15, :] if south else h[:, ::-1, 15])
    raw, floor = np.concatenate(part, 1)

    def pick(v, n, how):                   # самое низкое или высокое среди n соседей
        return how(np.lib.stride_tricks.sliding_window_view(np.pad(v, n // 2, "edge"), n), 1)

    def smooth(v):
        v = pick(pick(v, 9, np.min), 9, np.max)            # стволы и столбы уже девяти блоков не земля: под ними оставалась щель
        return pick(pick(v, 65, np.max), 65, np.min)       # ямы и овраги уже 65 блоков закрываем по краям: в них виден срез
    top = smooth(raw)
    floor = np.minimum(top, smooth(np.where((floor < raw) & (abs(top - raw) < 2), floor, top)))
    old = dict(np.load(FILE)) if os.path.exists(FILE) else {}
    new = {"bounds": np.array(bounds()), "top": top, "floor": floor, "low": np.array(min(low))}
    np.savez(FILE + ".new.npz", **new); os.replace(FILE + ".new.npz", FILE); _cache.pop("line", None)
    same = all(k in old for k in new) and all(np.array_equal(old[k], new[k]) for k in ("bounds", "low"))
    print("столбиков", len(top), "без данных чанков", miss, "высоты", top.min(), top.max(), "дно", min(low), flush=True)
    return (old["top"] != top) | (old["floor"] != floor) if same else np.ones(len(top), bool)


def tiles(changed, deep):
    """Картинки самого крупного масштаба, где видны эти столбики"""
    e = line(); half = SIZE * 2 ** (deep - 1); out = set()
    for i in np.nonzero(changed)[0]:
        u = half + e["left"] + BLOCK * int(i); a = half + int(e["start"][i]) - 65 * BLOCK; b = half + int(e["edge"][i]) - BLOCK * (e["low"] - 2)
        out.update((x, y) for x in {u // SIZE, (u + BLOCK - 1) // SIZE} for y in range(a // SIZE, b // SIZE + 1))
    return out


def out_dir():
    return config()["outputdir"] + "/" + RENDER


def save(img, f, st):
    img.convert("RGB").save(f + ".tmp", "jpeg", quality=config()["renders"][RENDER]["imgquality"], subsampling=0)
    os.utime(f + ".tmp", (st.st_atime, st.st_mtime)); os.replace(f + ".tmp", f)       # время прежнее: отрисовка сама решает, что устарело


def paint(job):
    deep, x, y, keep = job; f = out_dir() + name(deep, x, y)
    if not os.path.exists(f):
        return 0
    st = os.stat(f); src = keep + name(deep, x, y) if keep else f
    if not os.path.exists(src) or int(os.stat(src).st_mtime) != int(st.st_mtime):
        src = f
    img = Image.open(src).convert("RGB")
    if not cut(img, deep, x, y):
        return 0
    save(img, f, st)
    return 1


def join(job):
    """Собрать картинку из четырёх более крупных, как это делает сама программа карты"""
    from overviewer_core.c_overviewer import resize_half
    z, x, y = job; f = out_dir() + name(z, x, y) if z else out_dir() + "/base.jpg"
    if not os.path.exists(f):
        return 0
    bg = config()["renders"][RENDER]["bgcolor"]; img = Image.new("RGBA", (SIZE, SIZE), bg); half = SIZE // 2
    for q in range(4):
        part = out_dir() + name(z + 1, x * 2 + (q & 1), y * 2 + (q >> 1))
        if os.path.exists(part):
            quad = Image.new("RGBA", (half, half), bg); resize_half(quad, Image.open(part).convert("RGB")); img.paste(quad, ((q & 1) * half, (q >> 1) * half))
    save(img, f, os.stat(f))
    return 1


def refresh(keep=None):
    todo = FILE + ".todo"; broken = os.path.exists(todo); open(todo, "w").close()       # остался с прошлого раза: перерисовка оборвалась, повторяем всю
    changed = heights()
    if keep or broken:
        changed[:] = True
    deep = int(re.search(r'"zoomLevels":\s*(\d+)', open(config()["outputdir"] + "/overviewerConfig.js", encoding="utf8").read()).group(1))
    now = tiles(changed, deep); line(); blocks()
    with Pool(config().get("processes", 1)) as pool:
        print("изменилось столбиков", int(changed.sum()), "картинок со стенкой", sum(pool.imap_unordered(paint, [(deep, x, y, keep) for x, y in now], 20)), flush=True)
        for z in range(deep - 1, -1, -1):
            now = {(x // 2, y // 2) for x, y in now}
            n = sum(pool.imap_unordered(join, [(z, x, y) for x, y in now], 10)); print("масштаб", z, "обновлено", n, flush=True)
    os.remove(todo)


if __name__ == "__main__":
    {"heights": heights, "refresh": refresh}[sys.argv[1]](*sys.argv[2:3])
