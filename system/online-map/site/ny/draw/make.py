"""Из лучей в картинки: make.py <сцена> <ширина> <файл .raw> -> основа и слои света с прозрачностью"""
import sys, numpy as np
from PIL import Image, ImageFilter
scene, W, raw, out = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
a = np.fromfile(raw, 'f4').reshape(-1, W, 16); al = a[..., 3:4]; un = lambda x: x / np.maximum(al, 1e-4)
def tone(x): x = np.maximum(x, 0); y = x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14); return np.clip(y, 0, 1) ** (1 / 2.2)
def img(rgb, alpha): return Image.fromarray((np.concatenate([np.clip(rgb, 0, 1), np.clip(alpha, 0, 1)], -1) * 255 + .5).astype('u1'), 'RGBA')
L = [a[..., 4 + g * 3:7 + g * 3] for g in range(4)]; dim = .12 if scene == 'tree' else 1
base = a[..., :3] * (.6 if scene == 'tree' else .72) + L[3] + sum(L[:3]) * dim
img(tone(un(base)), al).save(out + '.png')
if scene == 'tree':
    b0 = tone(un(base))
    for g in range(3):
        full = tone(un(base + L[g] * 2.6)); d = np.clip(full - b0, 0, 1) * al                      # что добавляет свет этой группы
        hot = np.clip(L[g] * .9, 0, 1) ** (1 / 1.6); bloom = np.zeros_like(hot)
        for r, k in ((W / 80, .75), (W / 26, .7)):
            bloom += k * np.stack([np.asarray(Image.fromarray((hot[..., c] * 255).astype('u1')).filter(ImageFilter.GaussianBlur(r)), 'f4') / 255 for c in range(3)], -1)
        want = np.clip(b0 * al + d + bloom, 0, 1); A = np.clip((want - b0 * al).max(-1, keepdims=True) * 1.15, 0, 1); rgb = (want - b0 * al * (1 - A)) / np.maximum(A, 1e-3)
        img(rgb, A).save(f'{out}-{g + 1}.png')
print(out, al.shape)
