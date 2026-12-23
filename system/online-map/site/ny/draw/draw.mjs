// Новогодняя сцена из кубиков: трассировка лучей без библиотек. node draw.mjs <сцена> <проходов> <ширина> <куда>
// Сцены: tree (ёлка и подарки), body (тотем без руки), arm (рука отдельно). На выходе .rgba: обычный свет и по слою на каждую группу игрушек.
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), lin = h => [0, 2, 4].map(i => ((parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2));
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const hash = (a, b, c) => { let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 2147483647 - 77) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
// ---------- модели ----------
class Box { // кубики одного предмета: свои размеры, место и поворот
  constructor(nx, ny, nz, size, pos, yaw) { Object.assign(this, { nx, ny, nz, size, pos, c: Math.cos(yaw), s: Math.sin(yaw), m: new Uint8Array(nx * ny * nz) }); }
  at(x, y, z) { return x < 0 || y < 0 || z < 0 || x >= this.nx || y >= this.ny || z >= this.nz ? 0 : this.m[x + this.nx * (y + this.ny * z)]; }
  set(x, y, z, v) { if (x >= 0 && y >= 0 && z >= 0 && x < this.nx && y < this.ny && z < this.nz) this.m[x + this.nx * (y + this.ny * z)] = v; }
  world(x, y, z) { const a = (x - this.nx / 2) * this.size, b = (z - this.nz / 2) * this.size; return [this.pos[0] + a * this.c + b * this.s, this.pos[1] + y * this.size, this.pos[2] - a * this.s + b * this.c]; }
}
const MAT = [null], mat = (hex, o = {}) => { MAT.push({ col: lin(hex), vary: .12, gloss: 0, group: -1, glow: 0, ...o }); return MAT.length - 1; };
function lampsOf(b, list) { return list.map(([x, y, z, m, r = 1, p = 1]) => ({ p: b.world(x, y, z), col: MAT[m].col, g: MAT[m].group, r: r * b.size, w: p })); }
function tree() {
  const objs = [], lamps = [], G = ['0f4a2a', '14592f', '1b6a38', '0c3d24'].map(h => mat(h, { vary: .22 })), tip = ['2f8a4a', '3a9a55'].map(h => mat(h, { vary: .18 })), snow = mat('eef5ff', { vary: .04 }), trunk = mat('5a3a20', { vary: .2 });
  const toys = [['ff1a1a', 0], ['ffb200', 1], ['1583ff', 2], ['ff3ab8', 0], ['ff6a00', 1], ['7a3dff', 2]].map(([h, g]) => mat(h, { group: g, glow: .95, gloss: .16, vary: 0 })), bulb = [0, 1, 2].map(g => mat('ffb54a', { group: g, glow: 1.7, vary: 0 })), star = mat('ffb81c', { group: 3, glow: .5, gloss: .2, vary: .06 });
  const N = 33, H = 46, t = new Box(N, H, N, 1.42, [0, 1, 0], .42), c = N / 2;
  for (let y = 0; y < 6; y++) for (let x = -2; x <= 1; x++) for (let z = -2; z <= 1; z++) t.set(Math.floor(c) + x + 1, y, Math.floor(c) + z + 1, trunk);
  // ярусы: низ, верх, ширина внизу и вверху. Каждый следующий заметно уже, иначе в маленьком размере ёлка сливается в конус
  const tiers = [[3, 13, 14.6, 6.4], [11, 21, 12, 4.8], [19, 28, 9.4, 3.6], [26, 34, 6.9, 2.3], [32, 41, 4.6, .5]];
  const wave = (a, i) => .75 * Math.cos(a * (8 - i) + i * 1.7) + .35 * Math.cos(a * 13 + i), tierR = (i, y, a) => { const [y0, y1, rb, rt] = tiers[i], j = wave(a, i); if (y < y0 + (j < -.2 ? 1 : 0) || y > y1) return -1; const f = (y - y0) / (y1 - y0); return rt + (rb - rt) * (1 - f) ** 1.05 + j * (1 - f); };
  const radius = (y, a) => Math.max(...tiers.map((_, i) => tierR(i, y, a)));
  for (let y = 3; y < H; y++) for (let x = 0; x < N; x++) for (let z = 0; z < N; z++) {
    const dx = x + .5 - c, dz = z + .5 - c, d = Math.hypot(dx, dz), a = Math.atan2(dz, dx), r = radius(y, a); if (d > r) continue;
    const i = tiers.findIndex((_, k) => d <= tierR(k, y, a)), low = y - tiers[i][0]; let m = G[Math.floor(hash(x, y, z) * 4)]; if (d > r - 1.3 && low < 2 && hash(x, z, y) < .65) m = tip[hash(z, y, x) < .5 ? 0 : 1];
    if (d > radius(y + 1, a) && low > 0 && low < 6 && Math.sin(a * 4 + i * 2.1) + .7 * Math.sin(a * 7 + i) > .25) m = snow; t.set(x, y, z, m);
  }
  for (const [x, z] of [[0, 0], [-1, 0], [0, -1], [1, 0], [0, 1]]) t.set(Math.floor(c) + x, 41, Math.floor(c) + z, G[1]);
  // гирлянда по спирали и шары по краям ярусов
  const lampAt = [], put = (x, y, z, m, w) => { for (let X = 0; X < w; X++) for (let Y = 0; Y < w; Y++) for (let Z = 0; Z < w; Z++) { if (w === 3 && [X, Y, Z].every(v => v !== 1)) continue; t.set(x + X, y + Y, z + Z, m); } };
  for (let i = 0; i < 46; i++) { const f = i / 46, y = Math.round(6 + 31 * f ** .9), a = i * .74 + .3, r = radius(y, a); if (r < 1.5) continue; const x = Math.floor(c + Math.cos(a) * (r + .2)), z = Math.floor(c + Math.sin(a) * (r + .2)); t.set(x, y, z, bulb[i % 3]); lampAt.push([x + .5, y + .5, z + .5, bulb[i % 3], .7, .5]); }
  let k = 0; tiers.forEach(([y0, , rb], i) => { const n = [9, 8, 6, 5, 3][i], w = i < 3 ? 3 : 2; for (let j = 0; j < n; j++) { const a = (j + (i % 2) / 2) / n * 6.2832 + .5 + i * .2, y = y0 + (j % 2 ? 2 : 0), r = tierR(i, y0 + 2, a) - (j % 2 ? .6 : 0) + (w === 3 ? .3 : 0), x = Math.round(c + Math.cos(a) * r - w / 2), z = Math.round(c + Math.sin(a) * r - w / 2), m = toys[k++ % 6];
    put(x, y, z, m, w); lampAt.push([x + w / 2, y + w / 2, z + w / 2, m, w / 2 + .1, w === 3 ? 3 : 2]); } });
  objs.push(t); lamps.push(...lampsOf(t, lampAt));
  // звезда смотрит прямо на нас
  const st = new Box(13, 13, 3, 1, [0, 58, 0], 0), P = ['......#......', '......#......', '.....###.....', '.....###.....', '#############', '.###########.', '..#########..', '...#######...', '...#######...', '..####.####..', '..##.....##..', '.##.......##.', '.............'];
  P.forEach((row, j) => [...row].forEach((ch, x) => { if (ch === '#') for (let z = 0; z < 3; z++) if (z === 1 || (x > 3 && x < 9 && j > 2 && j < 9)) st.set(x, 12 - j, z, star); })); objs.push(st); lamps.push(...lampsOf(st, [[6.5, 6.5, 4.5, star, 2, 4]]));
  // подарки: коробка, лента крестом, бант
  const gift = (w, h, d, box, rib, pos, yaw, size = 1) => { const b = new Box(w, h + 4, d, size, pos, yaw), B = mat(box, { vary: .05 }), L = mat(rib, { vary: .04, gloss: .12 }), mx = (w - 1) / 2, mz = (d - 1) / 2; for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) for (let z = 0; z < d; z++) b.set(x, y, z, Math.abs(x - mx) <= 1 || Math.abs(z - mz) <= 1 ? L : B);
    for (const [x, y] of [[-3, 1], [-2, 2], [-3, 2], [-2, 0], [-1, 0], [-1, 1], [0, 0], [1, 0], [1, 1], [2, 0], [2, 2], [3, 1], [3, 2]]) for (let z = -1; z <= 0; z++) b.set(Math.round(mx) + x, h + y, Math.round(mz) + z, L); objs.push(b); };
  gift(11, 9, 11, 'c81e2b', 'ffd35a', [-15.5, 2, 15], .35); gift(9, 7, 9, '2a62c9', 'f4f7ff', [-3.5, 2, 21.5], -.25); gift(12, 6, 10, '7a35c4', 'ffcf4d', [10, 2, 19], .28); gift(8, 11, 8, '17805a', 'ff4b4b', [20, 2, 11], -.45); gift(8, 6, 8, 'e08a1c', 'ffffff', [-23, 2, 7], -.2);
  // сугроб
  const g = new Box(64, 3, 64, 1, [0, -1, 2], 0); for (let x = 0; x < 64; x++) for (let z = 0; z < 64; z++) { const a = Math.atan2(z - 31.5, x - 31.5), d = Math.hypot(x - 31.5, z - 31.5) + 1.1 * Math.cos(a * 5 + 1) + .7 * Math.cos(a * 9); for (let y = 0; y < 3; y++) if (d < 29.5 - y * y * .9) g.set(x, y, z, snow); } objs.push(g);
  return { objs, lamps, view: { w: 63, h: 84, cx: 0, cy: 30.5, pitch: .3 } };
}
function totem(part) {
  const T = JSON.parse(fs.readFileSync(path.join(HERE, 'totem.json'), 'utf8')), W = 14, seen = {}, M = h => seen[h] ||= mat(h, { vary: 0, gloss: .1, ...(/^0[0-9a-f]|^1[0-9a-f]|^2[0-9a-f]|^3[0-9a-f]/.test(h) ? { glow: .5, group: 0 } : {}) });
  const b = new Box(W + 8, 26, 9, 1, [0, 0, 0], .32), arm = x => x < 3 || x > 10, ox = 4;
  const red = mat('d3202c', { vary: .06 }), white = mat('f6f8ff', { vary: .03 }), fill = (x0, x1, y0, y1, z0, z1, m) => { for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) b.set(x + ox, y, z, m); };
  if (part === 'arm') { // поднята вверх, качает её уже сайт
    fill(0, 2, 5, 9, 3, 5, M('9d5c20')); fill(1, 1, 6, 8, 5, 5, M('eddc7f')); fill(-1, 3, 10, 10, 2, 6, white); fill(-1, 2, 11, 14, 2, 5, red); fill(0, 1, 15, 15, 3, 4, red); fill(3, 3, 11, 12, 3, 4, red);
  } else T.forEach((row, j) => row.forEach((h, x) => { if (!h) return; const y = 14 - j, side = (x < 3 || x > 10) && j >= 6 && j <= 10; if (side && x < 3) return; const deep = side ? [3, 5] : j < 12 ? [1, 6] : [2, 5]; for (let z = deep[0]; z <= deep[1]; z++) b.set(x + ox, y, z, M(h)); }));
  if (part !== 'arm') {
    for (const [x, j] of [[6, 5], [7, 5], [6, 6], [7, 6], [6, 7], [7, 7]]) if (T[j][x]) b.set(x + ox, 14 - j, 7, M(T[j][x]));
    fill(14, 14, 4, 8, 2, 6, white); fill(15, 17, 5, 8, 2, 5, red); // варежка
    for (let x = 2; x <= 11; x++) for (let z = 0; z <= 7; z++) { b.set(x + ox, 14, z, white); b.set(x + ox, 15, z, white); }
    [[3, 10, 1, 6], [3, 10, 1, 6], [4, 10, 1, 6], [5, 11, 2, 5], [7, 12, 2, 5], [9, 13, 3, 4]].forEach(([a, e, f, g], i) => { for (let x = a; x <= e; x++) for (let z = f; z <= g; z++) b.set(x + ox, 16 + i, z, red); });
    for (let x = 13; x <= 15; x++) for (let y = 18; y <= 20; y++) for (let z = 2; z <= 4; z++) b.set(x + ox, y, z, white);
  }
  return { objs: [b], lamps: [], view: { w: 28, h: 25, cx: 0, cy: 10.6, pitch: .16 } };
}
const SCENES = { tree, body: () => totem('body'), arm: () => totem('arm') };
// ---------- луч ----------
function hit(objs, o, d, max) {
  let best = max, res = null;
  for (const b of objs) {
    const px = o[0] - b.pos[0], pz = o[2] - b.pos[2], O = [(px * b.c - pz * b.s) / b.size + b.nx / 2, (o[1] - b.pos[1]) / b.size, (px * b.s + pz * b.c) / b.size + b.nz / 2], D = [(d[0] * b.c - d[2] * b.s) / b.size, d[1] / b.size, (d[0] * b.s + d[2] * b.c) / b.size], n = [b.nx, b.ny, b.nz];
    let t0 = 0, t1 = best, ax = -1; for (let i = 0; i < 3; i++) { if (Math.abs(D[i]) < 1e-9) { if (O[i] < 0 || O[i] > n[i]) { t1 = -1; break; } continue; } let a = -O[i] / D[i], e = (n[i] - O[i]) / D[i]; if (a > e) [a, e] = [e, a]; if (a > t0) { t0 = a; ax = i; } if (e < t1) t1 = e; } if (t0 >= t1) continue;
    const p = [0, 1, 2].map(i => Math.min(n[i] - 1, Math.max(0, Math.floor(O[i] + D[i] * (t0 + 1e-6))))), st = D.map(v => v > 0 ? 1 : -1), dt = D.map(v => Math.abs(1 / v)), nx = [0, 1, 2].map(i => ((D[i] > 0 ? p[i] + 1 : p[i]) - O[i]) / D[i]).map(v => Number.isFinite(v) ? v : 1e9); let t = t0;
    for (;;) { const m = b.m[p[0] + b.nx * (p[1] + b.ny * p[2])]; if (m) { if (t < best && t > 1e-5) { best = t; res = { t, b, p: [...p], ax, sg: -st[ax], m, O, D }; } break; } ax = nx[0] < nx[1] ? (nx[0] < nx[2] ? 0 : 2) : (nx[1] < nx[2] ? 1 : 2); t = nx[ax]; if (t > t1) break; p[ax] += st[ax]; if (p[ax] < 0 || p[ax] >= n[ax]) break; nx[ax] += dt[ax]; }
  }
  if (res) { const b = res.b, n = [0, 0, 0]; if (res.ax < 0) res.ax = 1; n[res.ax] = res.sg; res.n = [n[0] * b.c + n[2] * b.s, n[1], -n[0] * b.s + n[2] * b.c]; }
  return res;
}
const SUN = (() => { const v = [-.55, .95, .75], l = Math.hypot(...v); return v.map(x => x / l); })(), sky = d => { const k = Math.max(0, d[1] * .5 + .5); return [.42 + .34 * k, .47 + .38 * k, .58 + .44 * k]; };
function part({ scene, spp, W, y0, y1, seed }) {
  const { objs, lamps, view: v } = SCENES[scene](), H = Math.round(W * v.h / v.w), GR = 4, R = rng(seed), out = new Float32Array(W * (y1 - y0) * (4 + GR * 3)), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch), F = [0, -sp, -cp], U = [0, cp, -sp];
  const around = n => { const a = R() * 6.28318, z = 2 * R() - 1, r = Math.sqrt(1 - z * z), d = [n[0] + r * Math.cos(a), n[1] + r * Math.sin(a), n[2] + z], l = Math.hypot(...d) || 1; return d.map(x => x / l); };
  const see = [0, 0, 0], L = new Float32Array(GR * 3);
  for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) {
    const at = (x + W * (y - y0)) * (4 + GR * 3);
    for (let s = 0; s < spp; s++) {
      const sx = ((x + R()) / W - .5) * v.w + v.cx, sy = (.5 - (y + R()) / H) * v.h; let o = [sx, v.cy + sy * U[1] + 90 * sp, sy * U[2] + 90 * cp], d = F, thr = [1, 1, 1]; see.fill(0); L.fill(0); let got = false;
      for (let k = 0; k < 4; k++) {
        const h = hit(objs, o, d, 1e9); if (!h) { if (k) { const c = sky(d); for (let i = 0; i < 3; i++) see[i] += thr[i] * c[i]; } break; } got = true;
        const M = MAT[h.m], q = [0, 1, 2].map(i => o[i] + d[i] * h.t + h.n[i] * 1e-3); let f = 1 + (hash(h.p[0], h.p[1] + 91, h.p[2]) - .5) * 2 * M.vary;
        if (!k) for (let i = 0; i < 3; i++) if (i !== h.ax) { const u = h.O[i] + h.D[i] * h.t - h.p[i], e = u < .07 ? -1 : u > .93 ? 1 : 0; if (e) { const c = [...h.p]; c[i] += e; if (!h.b.at(...c)) f *= 1.22; } }
        if (M.group >= 0) { const e = M.glow * (k ? .5 : 1); for (let i = 0; i < 3; i++) L[M.group * 3 + i] += thr[i] * M.col[i] * e; }
        if (R() < M.gloss) { const dn = 2 * (d[0] * h.n[0] + d[1] * h.n[1] + d[2] * h.n[2]), r = around([0, 0, 0]); d = [0, 1, 2].map(i => d[i] - dn * h.n[i] + r[i] * .18); const l = Math.hypot(...d); d = d.map(a => a / l); thr = thr.map((a, i) => a * (.5 + .5 * M.col[i])); o = q; continue; }
        thr = thr.map((a, i) => a * M.col[i] * f);
        const nl = h.n[0] * SUN[0] + h.n[1] * SUN[1] + h.n[2] * SUN[2]; if (nl > 0) { const r = around([0, 0, 0]), sd = SUN.map((a, i) => a + r[i] * .09), l = Math.hypot(...sd); if (!hit(objs, q, sd.map(a => a / l), 1e9)) { see[0] += thr[0] * nl * 1.5; see[1] += thr[1] * nl * 1.38; see[2] += thr[2] * nl * 1.18; } }
        if (k < 2) for (const l of lamps) { const X = l.p[0] - q[0], Y = l.p[1] - q[1], Z = l.p[2] - q[2]; if (X * X + Y * Y + Z * Z > 170 || (k && R() > .34)) continue; const boost = k ? 2.94 : 1, r = around([0, 0, 0]), e = [0, 1, 2].map(i => l.p[i] + r[i] * l.r * 1.25 - q[i]), dd = e[0] * e[0] + e[1] * e[1] + e[2] * e[2]; if (dd > 170) continue; const D = Math.sqrt(dd), w = e.map(a => a / D), c = w[0] * h.n[0] + w[1] * h.n[1] + w[2] * h.n[2]; if (c <= 0) continue; const s2 = hit(objs, q, w, D - l.r * 1.3); if (s2) continue; const p = boost * l.w * 3.2 * c / (dd + 2.5) * (1 - dd / 170); for (let i = 0; i < 3; i++) L[l.g * 3 + i] += thr[i] * l.col[i] * p * 3; }
        o = q; d = around(h.n);
      }
      if (got) { out[at + 3]++; for (let i = 0; i < 3; i++) out[at + i] += Math.min(see[i], 6); for (let i = 0; i < GR * 3; i++) out[at + 4 + i] += Math.min(L[i], 8); }
    }
    for (let i = 0; i < 4 + GR * 3; i++) out[at + i] /= spp;
  }
  return out;
}
if (isMainThread) {
  const [scene, spp, W, to] = [process.argv[2], +process.argv[3], +process.argv[4], process.argv[5]], v = SCENES[scene]().view, H = Math.round(W * v.h / v.w), N = 10, step = 12, jobs = []; for (let y = 0; y < H; y += step) jobs.push([y, Math.min(H, y + step)]);
  const all = new Float32Array(W * H * 16); let left = jobs.length; const t = Date.now();
  await Promise.all(Array.from({ length: N }, () => new Promise((ok, no) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { scene, spp, W } }); const next = () => { const j = jobs.shift(); if (j) w.postMessage(j); else { w.terminate(); ok(); } }; w.on('message', ([y0, buf]) => { all.set(buf, y0 * W * 16); left--; next(); }); w.on('error', no); next(); })));
  fs.writeFileSync(to, Buffer.from(all.buffer)); console.log(scene, W, H, ((Date.now() - t) / 1000).toFixed(1) + ' с');
} else parentPort.on('message', ([y0, y1]) => parentPort.postMessage([y0, part({ ...workerData, y0, y1, seed: 1000 + y0 })]));
