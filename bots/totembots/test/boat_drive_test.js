// Езда на лодке без сервера (19.12): настоящий руль бота (drive, rideTick, waterRoute) в выдуманном мире, время
// поддельное - сотня заездов за секунды. Миры: льдины вровень с водой, тоннель изо льда, ручей, пруд с пузырьками и
// гейзерами, уступ. Помехи как на стенде: толчок, замирания. node test/boat_drive_test.js [заходов на мир=40] [мир]
// SEED=число - набор; ONE=номер - один заход со следом. Провал: дальше 4,5 бл. от цели (или от места рядом), дольше 45 с (jam - раздвигать чужие лодки на дороге в 3 бл. - 80 с).
const RDN = Date.now, realImm = setImmediate;
let now = 1e12, seq = 0; const T = new Map();
Date.now = () => now;
// решение руля на стенде - раз в 60-190 мс, а не в 50 (таймер Windows, расчёт): к каждой паузе добавка до 80 мс
let jit = 1; const JIT = () => { jit = (jit * 48271) % 2147483647; return (jit / 2147483647) * Number(process.env.JIT || 80); };
global.setTimeout = (f, ms = 0) => { const id = ++seq; T.set(id, { at: now + Math.max(0, ms) + (ms >= 20 && ms <= 100 ? JIT() : 0), f }); return id; };
global.setInterval = (f, ms) => { const id = ++seq; T.set(id, { at: now + ms, f, ms }); return id; };
global.clearTimeout = global.clearInterval = (id) => T.delete(id);
const pump = async (done) => {
  while (!done()) {
    let id = null, m = null; for (const [k, t] of T) if (!m || t.at < m.at) { m = t; id = k; }
    if (!m) { await new Promise((r) => realImm(r)); if (!T.size) break; continue; }
    now = Math.max(now, m.at); if (m.ms) m.at = now + m.ms; else T.delete(id);
    m.f(); await new Promise((r) => realImm(r));
  }
};
const { EventEmitter } = require('events');
const { Vec3 } = require('vec3');
const Block = require('prismarine-block')('26.3');
const { Vehicles } = require('../app/vehicles');
const { Mechanics } = require('../app/mechanics');
const BC = new Map(), mk = (n, p) => { const k = n + JSON.stringify(p || {}); if (!BC.has(k)) BC.set(k, Block.fromProperties(n, p || {}, 0)); return BC.get(k); };
const N = Number(process.argv[2] || 40), ONLY = process.argv[3], SEED = Number(process.env.SEED || 1), ONE = Number(process.env.ONE || 0);
const rng = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
let R_BAD = [];
class Bot {}
for (const M of [Vehicles, Mechanics]) for (const k of Object.getOwnPropertyNames(M.prototype)) if (k !== 'constructor') Bot.prototype[k] = M.prototype[k];

const W = {
  floe(rnd, ri, set, fill) {
    fill(-2, 57, -2, 62, 64, 42, 'stone'); fill(0, 59, 0, 60, 64, 40, 'air'); fill(0, 59, 0, 60, 60, 40, 'water');
    const ice = new Set(), put = (x, z) => { set(x, 60, z, 'ice'); ice.add(x + ',' + z); };
    for (const x of [14, 28, 42]) { const g = ri(4, 36); for (let z = 0; z <= 40; z++) if (Math.abs(z - g) > 1) { put(x, z); put(x + 1, z); } }
    for (let k = 0; k < 40; k++) { const x = ri(2, 56), z = ri(2, 38); if ([14, 28, 42].some((q) => x >= q - 4 && x <= q + 5)) continue; const n = ri(0, 2), m = ri(0, 1); for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) put(x + i, z + j); }
    const spot = (x0, x1) => { for (;;) { const x = ri(x0, x1), z = ri(3, 37); let ok = true; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (ice.has((x + i) + ',' + (z + j))) ok = false; if (ok) return [x + 0.5, z + 0.5]; } };
    const a = spot(2, 10), b = spot(47, 57); return rnd() < 0.5 ? [a, b, 60.5233] : [b, a, 60.5233];
  },
  ledge(rnd, ri, set, fill) {
    fill(-2, 50, -2, 72, 62, 12, 'stone'); fill(0, 60, 0, 25, 62, 10, 'air'); fill(0, 60, 0, 25, 60, 10, 'water');
    fill(26, 57, 0, 70, 62, 10, 'air'); fill(26, 57, 0, 70, 57, 10, 'water');
    for (let k = 0; k < 6; k++) set(ri(6, 22), 60, ri(0, 10), 'ice');   // верхний пруд подмёрз
    set(4, 60, 5, 'water');
    for (let i = 3; i <= 5; i++) for (let j = 4; j <= 6; j++) set(i, 60, j, 'water');
    return [[4.5, 5.5], [ri(40, 65) + 0.5, ri(2, 8) + 0.5], 60.5233];
  },
  ice(rnd, ri, set, fill, kind = 'packed_ice') {
    fill(-2, 59, -2, 102, 63, 102, 'netherrack'); fill(0, 60, 0, 100, 60, 2, kind); fill(0, 61, 0, 100, 62, 2, 'air'); fill(98, 60, 0, 100, 60, 101, kind); fill(98, 61, 0, 100, 62, 101, 'air');
    const pt = () => { const u = ri(0, 196); return u <= 98 ? [1.5 + u, 1.5] : [99.5, 2.5 + u - 98]; }; let a, b; do { a = pt(); b = pt(); } while (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) < 30); return [a, b, 61];
  },
  blue(rnd, ri, set, fill) { return W.ice(rnd, ri, set, fill, 'blue_ice'); },
  open(rnd, ri, set, fill) {
    fill(-50, 55, -50, 50, 60, 50, 'water'); fill(6, 55, -6, 12, 64, 6, 'stone');
    const pt = () => [ri(-36, 36) + 0.5, ri(-36, 36) + 0.5]; let a, b; const bad = (p) => p[0] > 3 && p[0] < 15 && Math.abs(p[1]) < 9; do { a = pt(); b = pt(); } while (bad(a) || bad(b) || Math.hypot(a[0] - b[0], a[1] - b[1]) < 25); return [a, b, 60.5233];
  },
  // пруд со столбами пузырьков 2x2 (вверх и вниз), цель через раз на столбе: встать рядом и не над столбом
  pool(rnd, ri, set, fill) {
    fill(-2, 55, -2, 42, 63, 32, 'stone'); fill(0, 57, 0, 40, 63, 30, 'air'); fill(0, 57, 0, 40, 60, 30, 'water'); const cols = [];
    for (const [cx, cz, up] of [[10, 10, 1], [25, 20, 1], [30, 8, 0], [15, 23, 0]]) { cols.push([cx + 1, cz + 1]); for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { set(cx + i, 56, cz + j, up ? 'soul_sand' : 'magma_block'); for (let yy = 57; yy <= 60; yy++) set(cx + i, yy, cz + j, 'bubble_column', { drag: !up }); } }
    const any = () => [ri(3, 37) + 0.5, ri(3, 27) + 0.5]; let a, b; do { a = any(); b = rnd() < 0.5 ? cols[ri(0, 3)] : any(); } while (Math.hypot(a[0] - b[0], a[1] - b[1]) < 18); return [a, b, 60.5233];
  },
  // ледяная дорога в 3 бл. без стен над лавой: не упасть; и площадка, за которой лава до цели: отказаться и остаться
  bridge(rnd, ri, set, fill) {
    fill(-6, 45, -6, 106, 45, 106, 'lava'); fill(0, 60, 0, 100, 60, 2, 'packed_ice'); fill(98, 60, 0, 100, 60, 101, 'packed_ice');
    const pt = () => { const u = ri(0, 196); return u <= 98 ? [1.5 + u, 1.5] : [99.5, 2.5 + u - 98]; }; let a, b; do { a = pt(); b = pt(); } while (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) < 30); return [a, b, 61];
  },
  cliff(rnd, ri, set, fill) { fill(-6, 50, -6, 70, 50, 14, 'lava'); fill(0, 60, 0, 30, 60, 6, 'packed_ice'); return [[ri(2, 12) + 0.5, ri(1, 5) + 0.5], [ri(50, 65) + 0.5, ri(1, 5) + 0.5], 61]; },
  // чужие лодки и коровы на открытой воде и на узкой ледяной дороге (19.12: твёрдые для лодки, раздвигаются)
  traffic(rnd, ri, set, fill) { const r = W.open(rnd, ri, set, fill); r.push([...Array(14)].map(() => [ri(-30, 30), ri(-30, 30)])); return r; },
  jam(rnd, ri, set, fill) { const r = W.ice(rnd, ri, set, fill, 'blue_ice'); r.push([...Array(6)].map(() => { const u = ri(4, 190); return u <= 96 ? [u, ri(8, 22) / 10] : [98 + ri(8, 22) / 10, u - 94]; })); return r; },
};

async function one(name, n) {
  jit = SEED * 1000 + n * 17 + 1; const rnd = rng(SEED * 1000 + n * 17 + name.length), ri = (a, b) => Math.floor(a + rnd() * (b - a + 1));
  const m = new Map(), key = (x, y, z) => x + ',' + y + ',' + z, set = (x, y, z, w, pr) => m.set(key(x, y, z), mk(w, pr));
  const fill = (x0, y0, z0, x1, y1, z1, w) => { const bl = mk(w); for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) m.set(key(x, y, z), bl); };
  const [A, B, y, others] = W[name](rnd, ri, set, fill);
  const b = new EventEmitter(); b._client = new EventEmitter(); b._client.write = () => {};
  const ctl = {}; b.getControlState = (k) => !!ctl[k]; b.setControlState = (k, v) => { ctl[k] = v; }; b.clearControlStates = () => { for (const k in ctl) ctl[k] = false; };
  b.entity = { position: new Vec3(A[0], y, A[1]), yaw: 0, id: 1 }; b.moveVehicle = () => {}; b.look = async (w) => { b.entity.yaw = w; }; b.findBlocks = () => [];
  const AIR = mk('air'); b.blockAt = (v) => { const k = m.get(key(Math.floor(v.x), Math.floor(v.y), Math.floor(v.z))); const o = Object.create(k || AIR); o.position = new Vec3(Math.floor(v.x), Math.floor(v.y), Math.floor(v.z)); return o; };
  b.vehicle = { id: 2, name: 'oak_boat', position: new Vec3(A[0], y, A[1]), yaw: rnd() * 6.28, passengers: [b.entity] };
  b.entities = {}; (others || []).forEach(([ex, ez], i) => {
    if (Math.hypot(ex - A[0], ez - A[1]) < 4 || Math.hypot(ex - B[0], ez - B[1]) < 4) return;
    const cow = i % 4 === 3; b.entities[100 + i] = { id: 100 + i, name: cow ? 'cow' : 'oak_boat', type: cow ? 'animal' : 'other', width: cow ? 0.9 : 1.375, height: cow ? 1.4 : 0.5625, position: new Vec3(ex, y, ez), vx: 0, vz: 0 };
  });
  // сервер раздвигает: каждый такт толкает всех ближе 0,2 бл. от лодки (Entity.push), дальше - трение; стены держат
  const free = (x, z, r) => [[-r, -r], [r, -r], [-r, r], [r, r]].every(([i, j]) => { const k = m.get(key(Math.floor(x + i), Math.floor(y + 0.01), Math.floor(z + j))); return !k || k.boundingBox !== 'block'; });
  setInterval(() => { const p = b.vehicle.position; for (const e of Object.values(b.entities)) {
    const q = e.position, r = e.width / 2 + 0.6875 + 0.2; let dx = q.x - p.x, dz = q.z - p.z;
    if (Math.abs(dx) < r && Math.abs(dz) < r) { let d = Math.max(Math.abs(dx), Math.abs(dz)); if (d >= 0.01) { d = Math.sqrt(d); const s = Math.min(1, 1 / d) * 0.05 / d; e.vx += dx * s; e.vz += dz * s; } }
    const hw = e.width / 2; if (free(q.x + e.vx, q.z, hw)) q.x += e.vx; else e.vx = 0; if (free(q.x, q.z + e.vz, hw)) q.z += e.vz; else e.vz = 0; e.vx *= 0.9; e.vz *= 0.9;
  } }, 50);
  const tb = new Bot(); tb.bot = b; tb.check = () => {}; const LOG = [], TR = []; const t0 = now; tb.log = (t) => LOG.push(((now - t0) / 1000).toFixed(1) + ' ' + t);
  tb.rideStart(); let col = 0;
  const H = { bump: rnd() < 0.6 ? 1500 + rnd() * 4000 : 0, ba: rnd() * 6.28, lag: rnd() < 0.5 ? [150 + rnd() * 350, 1500 + rnd() * 3000] : null };
  if (H.bump) setTimeout(() => { const R = tb._ride; if (R && tb._driving) { const F = name === 'bridge' ? 0.05 : 0.35; R.vx += Math.cos(H.ba) * F; R.vz += Math.sin(H.ba) * F; tb.log('ПОМЕХА толчок'); } }, H.bump);
  if (H.lag) setInterval(() => { now += H.lag[0]; }, H.lag[1]);
  if (ONE) setInterval(() => { const R = tb._ride, S = R && R.S, a = tb._boatAim; if (S) TR.push(`${((now - t0) / 1000).toFixed(1)} ${S.x.toFixed(1)} ${S.y.toFixed(2)} ${S.z.toFixed(1)} курс ${S.yaw.toFixed(0)} v${Math.hypot(S.vx, S.vz).toFixed(2)}${R.blockedAt ? ' упёрлась' : ''}${a ? ` руль ${a.deg.toFixed(0)}${a.go ? ' газ' : ''}${a.brake ? ' тормоз' : ''} к ${a.tx} ${a.tz}` : ''}`); }, 400);
  let res = null; tb.drive({ x: B[0], z: B[1], seconds: 90 }, 0).then((r) => { res = r; }, (e) => { res = 'ошибка: ' + e.stack; });
  await pump(() => res !== null || now - t0 > 100000);
  const sec = (now - t0) / 1000, tEnd = now; await pump(() => now - tEnd > (name === 'pool' ? 6000 : 3000)); const over = tb._ride && tb._ride.S && tb._ride.S.aboveCol;
  tb.rideStop(); T.clear();
  const p = b.vehicle.position, rs = LOG.map((l) => /встану рядом: (-?[\d.]+) (-?[\d.]+)/.exec(l)).filter(Boolean).pop(), d = rs ? Math.hypot(p.x - rs[1], p.z - rs[2]) : Math.hypot(p.x - B[0], p.z - B[1]);
  const hits = LOG.filter((l) => /лодка упёрлась/.test(l)).length;
  const fell = /bridge|cliff/.test(name) && p.y < 60.5;
  const ok = !fell && !over && (name === 'cliff' ? /обрыв/.test(res || '') : d <= 4.5) && sec < (name === 'jam' || name === 'bridge' ? 80 : 45) && !/ошибка/.test(res || '');
  if (!ok) R_BAD.push(n);
  if ((!ok && R_BAD.length <= 4) || ONE) { console.log(`${ok ? 'ДА ' : 'НЕТ'} ${name} #${n}: ${sec.toFixed(1)} с, до цели ${d.toFixed(1)}, ${A} -> ${B} | ${res}`); if (ONE || process.env.VERBOSE) { LOG.forEach((l) => console.log('   ' + l)); TR.forEach((l) => console.log('     ' + l)); } }
  return { ok, sec, hits };
}
(async () => {
  let bad = 0, tot = 0;
  for (const name of Object.keys(W)) {
    if (ONLY && ONLY !== name) continue;
    R_BAD = []; const R = []; for (let n = 1; n <= N; n++) if (!ONE || ONE === n) R.push(await one(name, n));
    const s = R.map((r) => r.sec).sort((a, b) => a - b); bad += R.filter((r) => !r.ok).length; tot += R.length;
    console.log(`мир ${name}: ${R.filter((r) => r.ok).length} из ${R.length}, время ${s[0].toFixed(0)}-${s[s.length - 1].toFixed(0)} с (середина ${s[s.length >> 1].toFixed(0)}), касаний ${R.reduce((q, r) => q + r.hits, 0)}`);
  }
  console.log(`--- езда на лодке без сервера: ${tot - bad} из ${tot}, SEED=${SEED}`);
  process.exit(bad ? 1 : 0);
})();
