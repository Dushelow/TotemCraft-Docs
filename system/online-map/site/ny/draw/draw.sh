#!/bin/bash
# Нарисовать ёлку заново: bash draw.sh. Нужны node и python (numpy, pillow), около двух минут. Готовое ложится в ../img
set -e; cd "$(dirname "$0")"; T=$(mktemp -d)
for x in "body 140 280" "arm 140 280" "tree 70 420"; do set -- $x; node draw.mjs $1 $2 $3 "$T/$1.raw"; python make.py $1 $3 "$T/$1.raw" "$T/$1"; done
python - "$T" <<'P'
import sys; from PIL import Image
for a, b in (('body', 'totem'), ('arm', 'hand'), ('tree', 'tree')): Image.open(f'{sys.argv[1]}/{a}.png').save(f'../img/ny-{b}.webp', quality=86, alpha_quality=92, method=6)
for n in (1, 2, 3):  # свет мягкий: хватает меньшего размера, а едва заметную рябь убираем, она только весит
    im = Image.open(f'{sys.argv[1]}/tree-{n}.png').resize((336, 448), Image.LANCZOS); r, g, b, a = im.split(); a = a.point(lambda v: 0 if v < 14 else min(255, round((v - 14) * 255 / 241)))
    out = Image.new('RGBA', im.size, (0, 0, 0, 0)); out.paste(Image.merge('RGBA', (r, g, b, a)), (0, 0), a.point(lambda v: 255 if v else 0)); out.save(f'../img/ny-light-{n}.webp', quality=68, alpha_quality=70, method=6)
P
rm -r "$T"
