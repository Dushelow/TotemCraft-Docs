// Сферическое восприятие (29.11, владелец: «думал, бот видит мир, как роботы Tesla и Boston Dynamics, а он как будто не
// видит; пусть прощупывает мир лучами во все стороны сферой, не только по бокам, но и вверх и вниз, как occupancy-сетка»).
// Раньше тело щупало мир плоско: 8 лучей на уровне головы и столб над головой (scene.js), 16 лучей по земле (steer.js).
// Теперь раз в секунду (и по запросу тела) из блоков, которые бот и так знает (мир mineflayer, без пакетов):
//   1) сетка занятости 17x15x17 вокруг ног: каждая клетка - не прогружено / свободно / твёрдое / вода / опасно (лава,
//      огонь, кактус...) / лестница-лиана / дверь-люк-калитка;
//   2) 128 лучей из глаз равномерно по сфере (спираль Фибоначчи) до 24 бл.: сколько свободно и во что упёрся - как
//      лидар; из лучей - свободно ли по сторонам на трёх ярусах (вниз, прямо, вверх), потолок, пол, видно ли небо,
//      насколько место закрыто;
//   3) движущееся: игроки, мобы, снаряды, транспорт в 24 бл. - клетка, скорость (по прошлому разу), сближается ли и
//      через сколько секунд будет рядом.
// Кто пользуется: тело - перед дальней дорогой из закрытого места сначала выходит наружу (walkTo), «внутри» для
// понимания места (scene.js); нейросеть - строка [вокруг] в каждом сообщении; окно «Жизнь» - state.life.sphere.
// Стоимость: ~4 тыс. клеток сетки и ~2 тыс. шагов лучей по своему кэшу классов - около 1-3 мс раз в секунду.
const { Vec3 } = require('vec3');

const RX = 8, RY_DOWN = 6, RY_UP = 8;            // сетка: x,z от -8 до 8, y от -6 до 8 от ног
const NX = RX * 2 + 1, NY = RY_DOWN + RY_UP + 1, NZ = RX * 2 + 1;
const RAYS = 128, RAY_MAX = 24;
// классы клеток (символ - для журнала и окна «Жизнь»)
// LOW - низкое до 0,6 бл. (полублок, ступень, кровать): на него шагают; тонкое (ковёр, плита, снег) - свободно.
// 29.11 стенд: ковры и полублоки mineflayer числит «полным блоком», и в секретной комнате сфера сказала «ты в яме»
const C = { UNK: 0, FREE: 1, SOLID: 2, WATER: 3, HAZ: 4, CLIMB: 5, GATE: 6, LOW: 7 };
const CH = '?.#~!H+_';
const DIR8 = ['восток', 'юго-восток', 'юг', 'юго-запад', 'запад', 'северо-запад', 'север', 'северо-восток'];
const dir8 = (dx, dz) => DIR8[((Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) % 8) + 8) % 8];

// направления лучей - один раз: спираль Фибоначчи (равномерно по сфере, без сгущения у полюсов)
const DIRS = (() => {
  const out = [], g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < RAYS; i++) {
    const y = 1 - (2 * (i + 0.5)) / RAYS, r = Math.sqrt(1 - y * y), a = g * i;
    out.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  return out;
})();

function classOf(bl, shapes) {
  if (!bl) return C.FREE;
  const n = bl.name;
  if (/^(lava|fire|soul_fire|magma_block|cactus|sweet_berry_bush|powder_snow|wither_rose|campfire|soul_campfire|cobweb|pointed_dripstone)$/.test(n)) return C.HAZ;
  if (/water|bubble_column|kelp|seagrass/.test(n)) return C.WATER;
  if (/^(ladder|vine|scaffolding|twisting_vines|twisting_vines_plant|weeping_vines|weeping_vines_plant|cave_vines|cave_vines_plant)$/.test(n)) return C.CLIMB;
  if (/_door$|_trapdoor$|_fence_gate$/.test(n)) return C.GATE;
  if (bl.boundingBox !== 'block') return C.FREE;
  const top = shapes && shapes.length ? Math.max(...shapes.map((q) => q[4])) : 1;
  return top <= 0.2 ? C.FREE : top <= 0.6 ? C.LOW : C.SOLID;
}

class Sphere {
  /** Класс клетки по stateId (кэш на всё время работы; блоков в игре ~27 тыс. состояний). */
  sphereCls(x, y, z) {
    const b = this.bot;
    const col = b.world.getColumn(Math.floor(x / 16), Math.floor(z / 16));
    if (!col) return C.UNK;
    let id;
    try { id = col.getBlockStateId({ x: ((x % 16) + 16) % 16, y, z: ((z % 16) + 16) % 16 }); } catch { return C.UNK; }
    const K = (this._sphK = this._sphK || new Map());
    let c = K.get(id);
    if (c === undefined) {
      let sh = null;
      try { this._sphBlock = this._sphBlock || require('prismarine-block')(b.registry); sh = this._sphBlock.fromStateId(id, 0).shapes; } catch {}
      c = classOf(b.registry.blocksByStateId[id], sh); K.set(id, c);
    }
    return c;
  }

  /** Полный разбор сферы вокруг (не чаще раза в 0,5 с, иначе последний). */
  sphereNow(force) {
    if (!force && this._sph && Date.now() - this._sph.at < 500) return this._sph;
    const b = this.bot;
    if (!b || !b.entity || !b.world) return null;
    const t0 = Date.now();
    const p = b.entity.position, f = p.floored();
    // 1) сетка занятости
    const grid = new Uint8Array(NX * NY * NZ);
    const gi = (dx, dy, dz) => ((dy + RY_DOWN) * NZ + (dz + RX)) * NX + (dx + RX);
    for (let dy = -RY_DOWN; dy <= RY_UP; dy++) for (let dz = -RX; dz <= RX; dz++) for (let dx = -RX; dx <= RX; dx++) grid[gi(dx, dy, dz)] = this.sphereCls(f.x + dx, f.y + dy, f.z + dz);
    const cell = (x, y, z) => {   // мировая клетка: из сетки, если в ней, иначе из мира
      const dx = x - f.x, dy = y - f.y, dz = z - f.z;
      if (dx >= -RX && dx <= RX && dz >= -RX && dz <= RX && dy >= -RY_DOWN && dy <= RY_UP) return grid[gi(dx, dy, dz)];
      return this.sphereCls(x, y, z);
    };
    // 2) лучи из глаз: шаг по клеткам (DDA), до первой не свободной клетки или 24 бл.
    const ex = p.x, ey = p.y + 1.62, ez = p.z;
    const rays = new Array(RAYS);
    for (let i = 0; i < RAYS; i++) {
      const [dx, dy, dz] = DIRS[i];
      let x = Math.floor(ex), y = Math.floor(ey), z = Math.floor(ez);
      const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
      const tdx = sx ? Math.abs(1 / dx) : Infinity, tdy = sy ? Math.abs(1 / dy) : Infinity, tdz = sz ? Math.abs(1 / dz) : Infinity;
      let tx = sx ? ((sx > 0 ? x + 1 - ex : ex - x) * tdx) : Infinity, ty = sy ? ((sy > 0 ? y + 1 - ey : ey - y) * tdy) : Infinity, tz = sz ? ((sz > 0 ? z + 1 - ez : ez - z) * tdz) : Infinity;
      let t = 0, hit = C.FREE;
      while (t < RAY_MAX) {
        if (tx < ty && tx < tz) { x += sx; t = tx; tx += tdx; } else if (ty < tz) { y += sy; t = ty; ty += tdy; } else { z += sz; t = tz; tz += tdz; }
        if (t >= RAY_MAX) break;
        const c = cell(x, y, z);
        if (c !== C.FREE && c !== C.CLIMB) { hit = c; break; }
      }
      rays[i] = { d: Math.min(t, RAY_MAX), hit, x, y, z };
    }
    // по сторонам на трёх ярусах: средняя свободная дальность лучей (вниз - ниже -25°, прямо, вверх - выше 25°)
    const band = (dy) => (dy < -0.42 ? 0 : dy > 0.42 ? 2 : 1);
    const sect = Array.from({ length: 3 }, () => Array.from({ length: 8 }, () => ({ n: 0, sum: 0, max: 0 })));
    let close = 0, skyRays = 0, upN = 0;
    for (let i = 0; i < RAYS; i++) {
      const [dx, dy, dz] = DIRS[i], r = rays[i];
      const s = sect[band(dy)][((Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) % 8) + 8) % 8];
      s.n++; s.sum += r.d; s.max = Math.max(s.max, r.d);
      if (r.d < 6 && r.hit !== C.UNK) close++;
      if (dy > 0.42) { upN++; if (r.hit === C.FREE && r.d >= RAY_MAX) skyRays++; }
    }
    // потолок и пол - точно по столбу
    let ceil = null, floor = null;
    for (let dy = 2; dy <= 24; dy++) { const c = cell(f.x, f.y + dy, f.z); if (c === C.SOLID || c === C.GATE || c === C.LOW) { ceil = dy - 2; break; } if (c === C.UNK) break; }
    for (let dy = 1; dy <= 24; dy++) { const c = cell(f.x, f.y - dy, f.z); if (c !== C.FREE && c !== C.UNK) { floor = { d: dy - 1, c }; break; } if (c === C.UNK) break; }
    // опасное и обрывы рядом: по сетке, ближе 5 бл. на уровне ног и ниже
    const haz = [], drops = [];
    for (let dz = -5; dz <= 5; dz++) for (let dx = -5; dx <= 5; dx++) {
      const d = Math.hypot(dx, dz); if (d > 5) continue;
      for (let dy = -2; dy <= 1; dy++) if (grid[gi(dx, dy, dz)] === C.HAZ) { haz.push({ dx, dy, dz, d }); break; }
      // обрыв: клетка рядом свободна на уровне ног и под ней пусто 4+ бл.
      if (d >= 1 && d <= 3 && grid[gi(dx, 0, dz)] === C.FREE && grid[gi(dx, -1, dz)] === C.FREE) {
        let n = 1; while (n < RY_DOWN && grid[gi(dx, -1 - n, dz)] === C.FREE) n++;
        if (n >= 4) drops.push({ dx, dz, d, h: n >= RY_DOWN ? '6+' : n });
      }
    }
    haz.sort((u, v) => u.d - v.d); drops.sort((u, v) => u.d - v.d);
    // яма или узкий проход: вокруг ног стены, над головой открыто. Высота края по 8 сторонам (сколько клеток подряд
    // занято от уровня ног) - выпрыгнуть можно только туда, где край в 1 бл. и над ним свободно на 2
    // (28.11 23:39 у дома: упал в яму у края на 2 бл. и прыгал в него с земли 90 с)
    let pit = null;
    {
      // клетки, куда можно пройти на уровне ног (свободно, под ними опора), заливкой до 4 бл.: дошла до края - не яма
      const free = (dx, dy, dz) => { const c = grid[gi(dx, dy, dz)]; return c === C.FREE || c === C.CLIMB || c === C.GATE || (dy === 0 && c === C.LOW); };
      const seen = new Set(['0,0']), q = [[0, 0]], N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      let escaped = false;
      while (q.length && !escaped) {
        const [x, z] = q.shift();
        for (const [dx, dz] of N4) {
          const nx = x + dx, nz = z + dz, k = nx + ',' + nz;
          if (seen.has(k) || !free(nx, 0, nz) || !free(nx, 1, nz)) continue;
          if (Math.abs(nx) >= 4 || Math.abs(nz) >= 4) { escaped = true; break; }
          seen.add(k); q.push([nx, nz]);
        }
      }
      if (!escaped && (ceil === null || ceil >= 2)) {
        // края ямы: соседние клетки снаружи заливки - сколько занято от уровня ног вверх; выпрыгнуть - где край 1 бл.
        const rim = [];
        for (const k of seen) {
          const [x, z] = k.split(',').map(Number);
          for (const [dx, dz] of N4) {
            const nx = x + dx, nz = z + dz; if (seen.has(nx + ',' + nz)) continue;
            let h = 0; while (h < 4 && !free(nx, h, nz)) h++;
            rim.push({ dx: nx, dz: nz, h, out: h === 1 && free(nx, 1, nz) && free(nx, 2, nz) && ceil === null });
          }
        }
        if (rim.length) pit = { cells: seen.size, rim, deep: Math.min(...rim.map((r) => r.h)), out: rim.filter((r) => r.out) };
      }
    }
    // 3) движущееся: клетка, скорость по прошлому разу, сближение
    const now = Date.now(), prev = this._sphMov || new Map(), next = new Map(), moving = [];
    for (const e of Object.values(b.entities || {})) {
      if (e === b.entity || !e.position || e.type === 'orb' || e.name === 'item' || e.name === 'experience_orb') continue;
      const rx = e.position.x - p.x, ry = e.position.y - p.y, rz = e.position.z - p.z, d = Math.hypot(rx, ry, rz);
      if (d > RAY_MAX) continue;
      const o = prev.get(e.id), dt = o ? Math.max(0.05, (now - o.at) / 1000) : 0;
      let vx = 0, vy = 0, vz = 0;
      if (o && dt < 3) { vx = (e.position.x - o.x) / dt; vy = (e.position.y - o.y) / dt; vz = (e.position.z - o.z) / dt; }
      else if (e.velocity && /arrow|trident|fireball|snowball|egg|potion|wind_charge|shulker_bullet/.test(e.name || '')) { vx = e.velocity.x * 20; vy = e.velocity.y * 20; vz = e.velocity.z * 20; }
      next.set(e.id, { x: e.position.x, y: e.position.y, z: e.position.z, at: now });
      const sp = Math.hypot(vx, vy, vz);
      const closing = d > 0.01 ? -(rx * vx + ry * vy + rz * vz) / d : 0;   // бл./с к боту
      moving.push({ id: e.id, name: e.username || e.name || e.type, kind: e.type === 'player' ? 'игрок' : e.type, x: Math.floor(e.position.x), y: Math.floor(e.position.y), z: Math.floor(e.position.z), d, sp, closing, tta: closing > 0.3 ? Math.max(0, d - 1.5) / closing : null });
    }
    this._sphMov = next;
    moving.sort((u, v) => u.d - v.d);
    const S = {
      at: now, ms: 0, pos: [f.x, f.y, f.z], dim: b.game && b.game.dimension,
      grid, rays, sect, ceil, floor, pit, haz: haz.slice(0, 6), drops: drops.slice(0, 6), moving: moving.slice(0, 12),
      closed: close / RAYS,                     // доля лучей, что упираются ближе 6 бл.
      sky: upN ? skyRays / upN : 0,             // доля лучей вверх, что ушли в небо
    };
    S.ms = Date.now() - t0;
    this._sph = S;
    return S;
  }

  /** Закрытое место: почти все лучи упираются рядом, над головой твёрдое, неба не видно (пещера, подвал, секретная комната). */
  sphereEnclosed(S = this.sphereNow()) {
    return !!S && S.closed >= 0.8 && S.ceil !== null && S.sky < 0.05;
  }

  /** Коротко для нейросети: что вокруг сферой - открыто или закрыто, куда свободно, потолок, пол, опасное, движущееся. */
  sphereText() {
    const S = this.sphereNow(); if (!S) return '';
    const parts = [];
    const enc = this.sphereEnclosed(S);
    parts.push(enc ? `закрыто со всех сторон (${Math.round(S.closed * 100)}% лучей упираются ближе 6 бл.), неба не видно`
      : S.sky > 0.5 ? (/overworld/.test(S.dim || 'overworld') ? 'открытое место, над головой небо' : 'открытое место, над головой пусто') : S.closed > 0.6 ? `тесно (${Math.round(S.closed * 100)}% лучей упираются ближе 6 бл.)${S.sky > 0.05 ? ', небо видно в просветах' : ', неба не видно'}` : 'просторно');
    parts.push(S.ceil === null ? 'над головой свободно' : S.ceil === 0 ? 'потолок вплотную над головой (прыгать некуда)' : `потолок в ${S.ceil} бл. над головой`);
    if (!S.floor) parts.push('под ногами пусто 24+ бл.');
    else if (S.floor.d > 0) parts.push(`под ногами пусто ${S.floor.d} бл.${S.floor.c === C.WATER ? ', внизу вода' : S.floor.c === C.HAZ ? ', внизу ОПАСНО (лава/огонь)' : ''}`);
    // свободно прямо по сторонам: где лучи уходят дальше 10 бл.
    const lvl = S.sect[1].map((s, i) => ({ i, m: s.n ? s.sum / s.n : 0, max: s.max })).filter((s) => s.max >= 10).sort((u, v) => v.max - u.max);
    const near = S.sect[1].map((s, i) => ({ i, max: s.max })).filter((s) => s.max > 0 && s.max < 3).map((s) => DIR8[s.i]);
    if (S.pit) { /* в яме лучи «прямо» уходят поверх края - не путать */ } else if (lvl.length) parts.push('свободно прямо: ' + lvl.slice(0, 4).map((s) => `${DIR8[s.i]} ${Math.round(s.max)}${s.max >= RAY_MAX ? '+' : ''} бл.`).join(', '));
    else parts.push('прямо по сторонам всё близко (дальше 10 бл. не уйти)');
    if (near.length >= 2 && near.length < 8 && !S.pit) parts.push('стена вплотную: ' + near.join(', '));
    if (S.pit) {
      const jump = [...new Set(S.pit.out.map((r) => dir8(r.dx, r.dz)))];
      parts.push(jump.length ? `ты в яме (${S.pit.cells} кл.): край в 1 бл., выпрыгнуть можно на ${jump.join(', ')}`
        : `ты в яме (${S.pit.cells} кл.) глубже прыжка (края 2+ бл.) - выбраться только по лестнице, блоком под себя или ступенями`);
    }
    const up = S.sect[2].map((s, i) => ({ i, max: s.max })).filter((s) => s.max >= RAY_MAX).map((s) => DIR8[s.i]);
    if (up.length && up.length < 8 && S.sky < 0.6) parts.push('вверх открыто на ' + up.slice(0, 3).join(', '));
    const down = S.sect[0].map((s, i) => ({ i, max: s.max })).filter((s) => s.max >= 8).map((s) => DIR8[s.i]);
    if (down.length) parts.push('вниз далеко видно на ' + down.slice(0, 3).join(', ') + ' (склон, обрыв или яма)');
    if (S.drops.length) { const d = S.drops[0]; parts.push(`обрыв ${d.h} бл. в ${Math.round(d.d)} бл. на ${dir8(d.dx, d.dz)}`); }
    if (S.haz.length) { const h = S.haz[0]; const k = this.bot.blockAt(new Vec3(S.pos[0] + h.dx, S.pos[1] + h.dy, S.pos[2] + h.dz)); parts.push(`${k ? k.name : 'опасное'} в ${Math.max(1, Math.round(h.d))} бл. на ${dir8(h.dx, h.dz)}`); }
    // движущееся: что сближается - первым
    const mv = S.moving.filter((m) => m.sp > 0.6).sort((u, v) => (v.closing > 0.3) - (u.closing > 0.3) || u.d - v.d).slice(0, 3);
    if (mv.length) {
      const me = this.bot.entity.position;
      parts.push('движется: ' + mv.map((m) => `${m.name} ${Math.round(m.d)} бл. на ${dir8(m.x + 0.5 - me.x, m.z + 0.5 - me.z)}${Math.abs(m.y - S.pos[1]) > 3 ? (m.y > S.pos[1] ? ' выше' : ' ниже') : ''}, ${m.closing > 0.3 ? `ко мне ${m.closing.toFixed(1)} бл/с${m.tta !== null && m.tta < 10 ? `, рядом через ${Math.max(1, Math.round(m.tta))} с` : ''}` : m.closing < -0.3 ? 'от меня' : 'мимо'}`).join('; '));
    }
    return parts.join('; ');
  }

  /** Для окна «Жизнь» (state.life.sphere): формат - в docs/STATUS.md §Сферическое восприятие. */
  sphereView(fresh) {
    const S = fresh && this._sph && Date.now() - this._sph.at > fresh ? this.sphereNow(true) : this.sphereNow(); if (!S) return null;
    let g = '';
    for (let i = 0; i < S.grid.length; i++) g += CH[S.grid[i]];
    return {
      at: S.at, ms: S.ms, pos: S.pos, size: [NX, NY, NZ], origin: [-RX, -RY_DOWN, -RX], grid: g, legend: CH,
      rays: S.rays.map((r, i) => [+DIRS[i][0].toFixed(3), +DIRS[i][1].toFixed(3), +DIRS[i][2].toFixed(3), +r.d.toFixed(1), CH[r.hit]]),
      closed: +S.closed.toFixed(2), sky: +S.sky.toFixed(2), enclosed: this.sphereEnclosed(S), ceil: S.ceil, floor: S.floor ? S.floor.d : null,
      moving: S.moving.map((m) => ({ name: m.name, kind: m.kind, x: m.x, y: m.y, z: m.z, d: +m.d.toFixed(1), sp: +m.sp.toFixed(1), closing: +m.closing.toFixed(1), tta: m.tta === null ? null : +m.tta.toFixed(1) })),
      text: this.sphereText(),
    };
  }
}

module.exports = { Sphere, SPHERE_CLASSES: C, SPHERE_DIRS: DIRS };
