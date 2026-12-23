"""Край мира на онлайн-карте: ниже поверхности всё закрашено фоном, чтобы на срезе не было видно руду, пещеры и данжи.

Лежит в /home/mapper/overviewer/overviewer_core/, вызывается из tileset.py (edge.patch) до сохранения картинки, поэтому на диск срез не попадает.
  python -m overviewer_core.tc_edge heights          прочитать высоту земли вдоль края (запускать при смене границы карты)
  python -m overviewer_core.tc_edge fix [папка]      закрасить уже готовые картинки на всех масштабах, прежние сложить в папку
Нет файла высот или он от другой границы: ошибка, картинка не сохраняется, на карте остаётся прежняя.
"""
import os
import shutil
import sys

import numpy as np
from PIL import Image

HOME = "/home/mapper"
OUT, WORLD, FILE = HOME + "/out-smooth/totemcraft", HOME + "/world/dimensions/minecraft/overworld/region", HOME + "/edge.npz"
DEEP, SIZE = 11, 384                       # самый крупный масштаб, сторона картинки
BG = (0x1a, 0x1a, 0x1a)                    # как bgcolor в config.py
U0, V0 = 393216, 396966                    # точка блока 0 0 0 на самом крупном масштабе
_line = None


def last_chunk(crop=10000):
    return crop // 16 - 5                  # CroppedRegionSet.MARGIN


def line():
    """Для каждого столбика вдоль края: откуда вниз закрашивать. Слева от угла южная сторона, справа восточная"""
    global _line
    if _line is None:
        d = np.load(FILE)
        far, south, east = int(d["far"]), d["south"], d["east"]            # south[i], east[i]: высота i-го от угла столбика
        if far != (last_chunk() + 1) * 16:
            raise RuntimeError("tc_edge: высоты сняты для другой границы")
        n = np.arange(len(south))
        def top(h):
            return V0 + 6 * (far * 2 - n) - 12 * h.astype(int)
        # столбик 12 точек шириной, его верх наклонён на 6: берём верхнюю точку, запас в пользу закраски
        _line = (U0 - 12 * len(n), np.concatenate([(top(south) - 6)[::-1], top(east) - 6]))
    return _line


def cut(img, z, tx, ty):
    """Закрасить срез на картинке. Возвращает, было ли что закрашивать"""
    left, tops = line()
    k = 2 ** (DEEP - z)
    a = (np.arange(SIZE) + tx * SIZE) * k - left
    c0, c1 = np.floor_divide(a, 12), np.floor_divide(a + k - 1, 12)
    ok = (c1 >= 0) & (c0 < len(tops))
    if not ok.any():
        return False
    first = np.full(SIZE, 1 << 40)
    for i in np.nonzero(ok)[0]:
        first[i] = tops[max(0, c0[i]):min(len(tops), c1[i] + 1)].min()
    rows = (np.arange(SIZE) + ty * SIZE + 1) * k - 1
    mask = rows[:, None] >= first[None, :]
    if not mask.any():
        return False
    img.paste(BG + (255,) if img.mode == "RGBA" else BG, (0, 0), Image.fromarray(mask.astype(np.uint8) * 255))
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
    from overviewer_core import nbt
    last = last_chunk(); far = (last + 1) * 16; regions = {}

    def chunk(cx, cz):
        r = (cx >> 5, cz >> 5)
        if r not in regions:
            regions[r] = nbt.load_region("%s/r.%d.%d.mca" % ((WORLD,) + r))
        got = regions[r].load_chunk(cx, cz)
        d = got[1] if got else {}
        d = d.get("Level", d); m = (d.get("Heightmaps") or {}).get("MOTION_BLOCKING_NO_LEAVES")
        if m is None:
            return None
        low = d.get("yPos", -4) * 16
        return np.array([(int(m[i // 7]) & (1 << 64) - 1) >> (i % 7 * 9) & 511 for i in range(256)]).reshape(16, 16) + low - 1  # [z][x]
    south, east, miss = [], [], 0
    for c in range(last, -last - 1, -1):
        s, e = chunk(c, last), chunk(last, c)
        miss += (s is None) + (e is None)
        south.append(np.full(16, 320) if s is None else s[15][::-1])
        east.append(np.full(16, 320) if e is None else e[:, 15][::-1])
    south, east = np.concatenate(south), np.concatenate(east)
    def pick(v, n, how):                   # самое низкое или высокое среди n соседей
        return how(np.lib.stride_tricks.sliding_window_view(np.pad(v, n // 2, "edge"), n), 1)
    whole = np.concatenate([south[::-1], east])
    whole = pick(pick(whole, 9, np.min), 9, np.max)        # стволы и столбы уже девяти блоков не земля: под ними оставалась щель
    whole = pick(pick(whole, 65, np.max), 65, np.min)      # ямы и овраги уже 65 блоков закрываем по краям: в них виден срез
    south, east = whole[:len(south)][::-1], whole[len(south):]
    np.savez(FILE + ".new.npz", far=far, south=south, east=east); os.replace(FILE + ".new.npz", FILE)
    print("столбиков", len(south) * 2, "без данных чанков", miss, "высоты", south.min(), south.max(), east.min(), east.max())


def edge_tiles(z):
    left, tops = line(); k = 2 ** (DEEP - z); S = SIZE * k
    for tx in range(left // S, (left + 12 * len(tops)) // S + 1):
        part = tops[max(0, (tx * S - left) // 12 - 1):max(0, ((tx + 1) * S - left) // 12 + 2)]
        if len(part):
            for ty in range(int(part.min()) // S, int(part.max() + 12 * 400) // S + 1):
                yield tx, ty


def fix(keep=None):
    total = 0
    for z in range(DEEP, 0, -1):
        n = 0
        for tx, ty in edge_tiles(z):
            f = OUT + name(z, tx, ty)
            if not os.path.exists(f):
                continue
            old = Image.open(f).convert("RGB"); new = old.copy()
            if not cut(new, z, tx, ty) or np.abs(np.asarray(old, int) - np.asarray(new, int)).max() < 24:
                continue
            st = os.stat(f)
            if keep:
                b = keep + name(z, tx, ty); os.makedirs(os.path.dirname(b), exist_ok=True)
                if not os.path.exists(b):
                    shutil.copy2(f, b)
            new.save(f + ".tmp", "jpeg", quality=85, subsampling=0); os.utime(f + ".tmp", (st.st_atime, st.st_mtime)); os.replace(f + ".tmp", f); n += 1
        total += n; print("масштаб", z, "закрашено", n, flush=True)
    print("всего", total)


if __name__ == "__main__":
    {"heights": heights, "fix": fix}[sys.argv[1]](*sys.argv[2:3])
