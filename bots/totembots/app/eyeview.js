// Живой вид глазами бота для окна «Жизнь» (22.11: «центральный вьюпорт игры - не нарисованная картинка»).
// Лучи из её глаз по блокам мира, который бот и так знает (mineflayer), с настоящими текстурами (mctex.js): свет неба
// и факелов из чанков, тени граней, туман вдали, небо по времени суток.
// 29.11 («фонари, горшки сломанные; люди линией - странно; для слабых компьютеров»):
//  - не целые блоки - по их настоящей форме (коробки из prismarine-block: фонарь, горшок, ступени, забор, ковёр);
//    растения и факелы - крестом из двух плоскостей, как в игре; рельсы, нажимные плиты - плоско у пола;
//  - люди и человекоподобные мобы - фигурой (голова, тело, ноги), ники - подписями поверх кадра (tags);
//  - дешевле: кадр 192x108 (было 256x144, лучей на 44% меньше), не чаще раза в 0,5 с, кусками по 4 мс между тиками
//    бота, и только пока окно «Жизнь» смотрят (кадр просили в последние 3 с).
const { nativeImage } = require('electron');

const W = 192, H = 108;
const AIR = /^(air|cave_air|void_air|light|barrier|structure_void)$/;
const CROSS = /short_grass|tall_grass|fern|flower|poppy|dandelion|tulip|orchid|allium|bluet|daisy|cornflower|lily_of|rose|peony|lilac|sunflower|sapling|torch|mushroom$|fungus$|dead_bush|sugar_cane|wheat|carrots|potatoes|beetroots|sweet_berry|seagrass|kelp|cobweb|roots$|sprouts|pitcher|torchflower|bamboo_sapling|azalea$|cave_vines|weeping_vines|twisting_vines|glow_lichen|hanging_roots|spore_blossom|small_dripleaf/;
const FLAT = /rail$|pressure_plate|tripwire$|lily_pad|redstone_wire/;
const HUMAN = /^(player|zombie|husk|drowned|skeleton|stray|wither_skeleton|villager|wandering_trader|witch|pillager|vindicator|evoker|illusioner|piglin|piglin_brute|zombified_piglin|enderman|zombie_villager|iron_golem|snow_golem|bogged|creaking)$/;
const MOB_COL = { zombie: [70, 120, 70], skeleton: [200, 200, 200], creeper: [80, 170, 70], spider: [60, 50, 45], enderman: [25, 20, 30], villager: [150, 110, 80], cow: [90, 70, 50], sheep: [230, 230, 230], pig: [235, 160, 160], chicken: [240, 240, 240], horse: [140, 100, 60], wolf: [210, 210, 210], cat: [200, 160, 90], iron_golem: [200, 195, 185] };
const FULL = (s) => s.length === 1 && s[0][0] === 0 && s[0][1] === 0 && s[0][2] === 0 && s[0][3] === 1 && s[0][4] === 1 && s[0][5] === 1;

class EyeView {
  constructor(tex) { this.tex = tex; this.job = null; this.last = null; this.wantAt = 0; this.ids = new Map(); this.Block = null; }

  /** Последний готовый кадр { img: data:URL PNG, w, h, tags: [{ x, y, name }] } и запуск следующего, если ещё не идёт. */
  frame(body) {
    this.wantAt = Date.now();
    if (!this.job && body && body.bot && body.bot.entity) this.start(body);
    return this.last;
  }

  info(b, id) {
    let v = this.ids.get(id);
    if (v) return v;
    const bl = b.registry.blocksByStateId[id], name = bl ? bl.name : 'air';
    let shapes = null;
    try { if (!this.Block) this.Block = require('prismarine-block')(b.registry); shapes = this.Block.fromStateId(id, 0).shapes || []; } catch { shapes = bl && bl.boundingBox === 'empty' ? [] : [[0, 0, 0, 1, 1, 1]]; }
    // видимая форма: коробки не выше клетки (забор - 1,5 только для столкновений)
    shapes = shapes.map((s) => [s[0], s[1], s[2], s[3], Math.min(1, s[4]), s[5]]).filter((s) => s[4] > s[1]);
    const kind = AIR.test(name) ? 'air' : shapes.length && FULL(shapes) ? 'full' : shapes.length ? 'shape'
      : CROSS.test(name) ? 'cross' : FLAT.test(name) ? 'flat' : 'none';
    // текстура: горшок с растением - горшок; настенный факел - факел
    const tex = /^potted_/.test(name) ? 'flower_pot' : name.replace(/(^|_)wall_(torch)$/, '$1$2');
    v = { name, tex, kind, shapes: kind === 'flat' ? [[0, 0, 0, 1, 0.0625, 1]] : shapes, water: /^water$|bubble_column/.test(name), lava: name === 'lava', low: /torch/.test(name) ? 0.625 : 1 };
    if (v.kind === 'flat') v.kind = 'shape';
    this.ids.set(id, v);
    return v;
  }

  start(body) {
    const b = body.bot, e = b.entity;
    const fov = 72 * Math.PI / 180, aspect = W / H, tf = Math.tan(fov / 2);
    const eye = e.position.offset(0, 1.62, 0), yaw = e.yaw, pitch = Math.max(-0.5, Math.min(0.5, e.pitch));
    const fx = -Math.sin(yaw) * Math.cos(pitch), fy = Math.sin(pitch), fz = -Math.cos(yaw) * Math.cos(pitch);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
    const t = b.time ? ((b.time.timeOfDay % 24000) + 24000) % 24000 : 6000;
    const nether = /nether/.test(String(b.game.dimension)), end = /end/.test(String(b.game.dimension));
    const day = nether || end ? 0.8 : t < 12000 ? 1 : t < 13800 ? 1 - (t - 12000) / 1800 * 0.8 : t < 22200 ? 0.2 : 0.2 + (t - 22200) / 1800 * 0.8;
    const skyTop = nether ? [70, 18, 18] : end ? [20, 16, 30] : [Math.round(40 + 80 * day), Math.round(60 + 110 * day), Math.round(110 + 135 * day)];
    const skyLow = nether ? [120, 40, 25] : end ? [40, 34, 60] : [Math.round(70 + 140 * day), Math.round(80 + 150 * day), Math.round(110 + 140 * day)];
    const buf = Buffer.alloc(W * H * 4), zb = new Float32Array(W * H).fill(1e9);
    const col = new Map();
    const colAt = (x, z) => { const k = (x >> 4) + ',' + (z >> 4); if (!col.has(k)) col.set(k, b.world.getColumn(x >> 4, z >> 4) || null); return col.get(k); };
    const idAt = (x, y, z) => { const c = colAt(x, z); if (!c) return null; try { return c.getBlockStateId({ x: x & 15, y, z: z & 15 }); } catch { return null; } };
    const lightAt = (x, y, z) => { const c = colAt(x, z); if (!c) return 1; try { const s = c.getSkyLight({ x: x & 15, y, z: z & 15 }), bl = c.getBlockLight({ x: x & 15, y, z: z & 15 }); return Math.max(s * day, bl) / 15; } catch { return day; } };
    const sample = (bmp, u, v) => { const px = Math.min(bmp.w - 1, Math.max(0, Math.floor(u * bmp.w))), py = Math.min(bmp.h - 1, Math.max(0, Math.floor(v * bmp.h))), i = (py * bmp.w + px) * 4; return [bmp.px[i], bmp.px[i + 1], bmp.px[i + 2], bmp.px[i + 3]]; };
    const SHADE = [0.78, 1, 0.88];
    // попадание в клетку (x, y, z) между t0 и t1: { c (цвет с альфой), t, axis, top } или null
    const hitCell = (v, x, y, z, dx, dy, dz, t0, t1, axisIn) => {
      if (v.kind === 'full') {
        const hx = eye.x + dx * t0, hy = eye.y + dy * t0, hz = eye.z + dz * t0;
        let u, w;
        if (axisIn === 0) { u = hz - z; w = 1 - (hy - y); } else if (axisIn === 1) { u = hx - x; w = hz - z; } else { u = hx - x; w = 1 - (hy - y); }
        const bmp = this.tex && this.tex.bitmap(v.tex, axisIn === 1 ? (dy < 0 ? 'top' : 'bottom') : 'side');
        const c = bmp ? sample(bmp, u, w) : [128, 128, 128, 255];
        return c[3] < 100 ? null : { c, t: t0, axis: axisIn, top: dy < 0 };
      }
      const ox = eye.x - x, oy = eye.y - y, oz = eye.z - z;
      if (v.kind === 'shape') {
        let best = null;
        for (const s of v.shapes) {
          let tn = -1e9, tfar = 1e9, ax = 0;
          const o = [ox, oy, oz], d = [dx, dy, dz], lo = [s[0], s[1], s[2]], hi = [s[3], s[4], s[5]];
          let miss = false;
          for (let k = 0; k < 3 && !miss; k++) {
            if (Math.abs(d[k]) < 1e-9) { if (o[k] < lo[k] || o[k] > hi[k]) miss = true; continue; }
            let a = (lo[k] - o[k]) / d[k], c2 = (hi[k] - o[k]) / d[k]; if (a > c2) { const q = a; a = c2; c2 = q; }
            if (a > tn) { tn = a; ax = k; } if (c2 < tfar) tfar = c2;
          }
          if (miss || tn > tfar || tn < t0 - 1e-6 || tn > t1 + 1e-6) continue;
          if (best && best.t <= tn) continue;
          const lx = ox + dx * tn, ly = oy + dy * tn, lz = oz + dz * tn;
          const u = ax === 0 ? lz : lx, w = ax === 1 ? lz : 1 - ly;
          const bmp = this.tex && this.tex.bitmap(v.tex, ax === 1 ? (dy < 0 ? 'top' : 'bottom') : 'side');
          const c = bmp ? sample(bmp, u, w) : [128, 128, 128, 255];
          if (c[3] < 100) continue;
          best = { c, t: tn, axis: ax, top: dy < 0 };
        }
        return best;
      }
      if (v.kind === 'cross') {
        // две вертикальные плоскости по диагоналям клетки: lx - lz = 0 и lx + lz = 1
        let best = null;
        for (const [p, q] of [[1, -1], [1, 1]]) {
          const den = p * dx + q * dz; if (Math.abs(den) < 1e-9) continue;
          const tt = ((q > 0 ? 1 : 0) - p * ox - q * oz) / den;
          if (tt < t0 - 1e-6 || tt > t1 + 1e-6 || (best && best.t <= tt)) continue;
          const lx = ox + dx * tt, ly = oy + dy * tt;
          if (lx < 0 || lx > 1 || ly < 0 || ly > v.low) continue;
          const bmp = this.tex && this.tex.bitmap(v.tex, 'side');
          if (!bmp) continue;
          const c = sample(bmp, lx, 1 - ly); if (c[3] < 100) continue;
          best = { c, t: tt, axis: 2, top: false };
        }
        return best;
      }
      return null;
    };
    const ray = (dx, dy, dz) => {
      let x = Math.floor(eye.x), y = Math.floor(eye.y), z = Math.floor(eye.z);
      const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
      const tdx = Math.abs(1 / dx), tdy = Math.abs(1 / dy), tdz = Math.abs(1 / dz);
      let tx = (sx > 0 ? x + 1 - eye.x : eye.x - x) * tdx, ty = (sy > 0 ? y + 1 - eye.y : eye.y - y) * tdy, tz = (sz > 0 ? z + 1 - eye.z : eye.z - z) * tdz;
      let axis = 0, d = 0, acc = null, accA = 0;
      for (let i = 0; i < 160 && d < 56; i++) {
        if (tx < ty && tx < tz) { x += sx; d = tx; tx += tdx; axis = 0; } else if (ty < tz) { y += sy; d = ty; ty += tdy; axis = 1; } else { z += sz; d = tz; tz += tdz; axis = 2; }
        const id = idAt(x, y, z);
        if (id === null) break;
        const v = this.info(b, id);
        if (v.kind === 'air' || v.kind === 'none') continue;
        const h = hitCell(v, x, y, z, dx, dy, dz, d, Math.min(tx, ty, tz), axis);
        if (!h) continue;
        // свет: у целого блока - из клетки перед гранью, у фонаря, горшка, цветка - из своей клетки
        const lx = h.axis === 0 && v.kind === 'full' ? x - sx : x, ly = h.axis === 1 && v.kind === 'full' ? y - sy : y, lz = h.axis === 2 && v.kind === 'full' ? z - sz : z;
        const lt = v.kind === 'full' ? lightAt(lx, ly, lz) : Math.max(lightAt(x, y, z), lightAt(x - sx, y, z));
        const shade = (h.axis === 1 ? (h.top ? 1 : 0.55) : SHADE[h.axis]) * (0.18 + 0.82 * lt);
        let rgb = v.lava || /torch|lantern|glowstone|sea_lantern|shroomlight|lamp/.test(v.name) ? [h.c[0], h.c[1], h.c[2]] : [h.c[0] * shade, h.c[1] * shade, h.c[2] * shade];
        // вода - полупрозрачная: запомнить и смотреть сквозь
        if (v.water && accA < 0.7) { const k = 0.55; acc = acc ? acc.map((q, j) => q + rgb[j] * k * (1 - accA)) : rgb.map((q) => q * k); accA += k * (1 - accA); continue; }
        if (acc) rgb = rgb.map((q, j) => acc[j] + q * (1 - accA));
        return { rgb, d: h.t };
      }
      if (acc) return { rgb: acc.map((q, j) => q + skyLow[j] * (1 - accA)), d: 56 };
      return null;
    };
    let row = 0;
    const step = () => {
      if (!b.entity) { this.job = null; return; }
      const t0 = Date.now();
      while (row < H && Date.now() - t0 < 4) {
        const py = row++;
        for (let px = 0; px < W; px++) {
          const sxp = (2 * (px + 0.5) / W - 1) * tf * aspect, syp = (1 - 2 * (py + 0.5) / H) * tf;
          let dx = fx + rx * sxp + ux * syp, dy = fy + uy * syp, dz = fz + rz * sxp + uz * syp;
          const len = Math.hypot(dx, dy, dz); dx /= len; dy /= len; dz /= len;
          const h = ray(dx, dy, dz), i = (py * W + px) * 4;
          const sk = Math.max(0, Math.min(1, dy * 1.6 + 0.3)), skyc = skyLow.map((q, j) => q + (skyTop[j] - q) * sk);
          let c = skyc;
          if (h) { const f = Math.min(1, Math.pow(h.d / 52, 1.6)); c = h.rgb.map((q, j) => q * (1 - f) + skyLow[j] * f); zb[py * W + px] = h.d; }
          buf[i] = c[2]; buf[i + 1] = c[1]; buf[i + 2] = c[0]; buf[i + 3] = 255;
        }
      }
      if (row < H) { this.job = setImmediate(step); return; }
      const tags = this.living(b, e, eye, { fx, fy, fz, rx, rz, ux, uy, uz, tf, aspect }, buf, zb, lightAt);
      try { this.last = { img: nativeImage.createFromBitmap(buf, { width: W, height: H }).toDataURL(), w: W, h: H, tags }; } catch {}
      this.job = null;
      // следующий кадр - пока окно смотрят (просили последние 3 с)
      if (Date.now() - this.wantAt < 3000) this.job = setTimeout(() => { this.job = null; this.start(body); }, 500);
    };
    this.job = setImmediate(step);
  }

  /** Люди и мобы поверх кадра с учётом глубины. Возвращает подписи (ники игроков, имена мобов вблизи). */
  living(b, e, eye, cam, buf, zb, lightAt) {
    const { fx, fy, fz, rx, rz, ux, uy, uz, tf, aspect } = cam, tags = [];
    const rect = (x0, y0, x1, y1, f, colr, k) => {
      for (let yy = Math.max(0, Math.floor(y0)); yy < Math.min(H, Math.ceil(y1)); yy++) for (let xx = Math.max(0, Math.floor(x0)); xx < Math.min(W, Math.ceil(x1)); xx++) {
        if (zb[yy * W + xx] < f) continue;
        const i = (yy * W + xx) * 4; buf[i] = Math.min(255, colr[2] * k); buf[i + 1] = Math.min(255, colr[1] * k); buf[i + 2] = Math.min(255, colr[0] * k);
      }
    };
    for (const x of Object.values(b.entities)) {
      if (x === e || !x.position || x.name === 'item' || x.type === 'object' || x.type === 'orb' || x.type === 'projectile') continue;
      const hgt = x.height || 1.8, wid = x.width || 0.6;
      const v = x.position.offset(0, hgt / 2, 0).minus(eye), f = v.x * fx + v.y * fy + v.z * fz;
      if (f <= 0.6 || f > 48) continue;
      const sx0 = (v.x * rx + v.z * rz) / f / tf / aspect, sy0 = (v.x * ux + v.y * uy + v.z * uz) / f / tf;
      const cx = (sx0 + 1) / 2 * W, cy = (1 - sy0) / 2 * H, hh = hgt / f / tf / 2 * H, ww = wid / f / tf / aspect / 2 * W;
      if (cx + ww < 0 || cx - ww > W || cy + hh < 0 || cy - hh > H) continue;
      const lt = 0.3 + 0.7 * lightAt(Math.floor(x.position.x), Math.floor(x.position.y + 1), Math.floor(x.position.z));
      const top = cy - hh / 2, isP = x.type === 'player';
      if (isP || HUMAN.test(x.name || '')) {
        // фигура: голова (четверть роста), тело с руками (вдвое шире головы), ноги; не уже 2 пикселей
        const hd = Math.max(2, hh * 0.25), body = MOB_COL[x.name] || (isP ? [60, 100, 190] : [150, 140, 120]);
        const skin = isP ? [205, 160, 125] : x.name === 'skeleton' || x.name === 'stray' ? [215, 215, 210] : body.map((q) => q * 1.15);
        const legs = isP ? [45, 50, 110] : body.map((q) => q * 0.7);
        rect(cx - hd / 2, top, cx + hd / 2, top + hd, f, skin, lt);
        rect(cx - hd, top + hd, cx + hd, top + hh * 0.625, f, body, lt);
        const gap = Math.max(0, hd * 0.08);
        rect(cx - hd / 2, top + hh * 0.625, cx - gap, top + hh, f, legs, lt);
        rect(cx + gap, top + hh * 0.625, cx + hd / 2, top + hh, f, legs, lt);
      } else {
        // животные и прочие - тело с головой спереди-сверху (силуэт, а не полоска)
        const colr = MOB_COL[x.name] || [160, 140, 110], bw = Math.max(3, ww * 1.4);
        rect(cx - bw / 2, cy - hh * 0.15, cx + bw / 2, cy + hh / 2, f, colr, lt * 0.9);
        rect(cx - bw / 2 - Math.max(1, bw * 0.15), cy - hh / 2, cx - bw / 2 + Math.max(2, bw * 0.3), cy, f, colr, lt * 1.05);
      }
      const name = isP ? (x.username || '') : f < 12 ? String(x.displayName || x.name || '').replace(/_/g, ' ') : '';
      if (name && zb[Math.max(0, Math.min(H - 1, Math.floor(top))) * W + Math.max(0, Math.min(W - 1, Math.floor(cx)))] >= f - 0.5) tags.push({ x: +(cx / W).toFixed(4), y: +(Math.max(0, top - 2) / H).toFixed(4), name: name.slice(0, 16), p: isP });
    }
    return tags;
  }
}

module.exports = { EyeView };
