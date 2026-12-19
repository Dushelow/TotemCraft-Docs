// Физика лодки, как в клиенте игры 26.3 (AbstractBoat.tick, floatBoat, controlBoat, Entity.move, течение, пузырьки,
// гейзер). Списано с серверного jar 26.3 (байткод, 19.12.2026), числа сверены со стендом и вики: вода 8 м/с, лёд 40,
// синий лёд 72,73, земля 2, слизь 1,176, песок душ и мёд 1,053; лодка на стоячей воде - на 0,5233 над низом клетки.
//
// Зачем свой расчёт: пока бот сидит в лодке, mineflayer не двигает ничего, а лодку в Minecraft считает сам водитель
// и шлёт серверу её место. Раньше (22.11-19.12) было упрощение: лодка на 0,9 над водой, трение одной клетки,
// столкновения по целым клеткам до 2,4 бл. вверх. Из-за этого бот «упирался» в кувшинки и в потолок ледяного тоннеля
// высотой 2, не знал течения, пузырьков и гейзеров (19.12, проверка механик лодки).
//
// Чистая функция без бота: step(S, input, get) - один такт. get(x, y, z) - блок mineflayer по целым координатам
// (null - не загружен). Так её можно проверять без сервера (test/boat_model_test.js).

const W = 1.375, H = 0.5625, HW = W / 2;
const FRICTION = { ice: 0.98, packed_ice: 0.98, frosted_ice: 0.98, blue_ice: 0.989, slime_block: 0.8 };
const SPEED = { soul_sand: 0.4, honey_block: 0.4 };
const SOURCE_PLANT = /^(kelp|kelp_plant|seagrass|tall_seagrass|bubble_column)$/;

const props = (k) => (k && k.getProperties ? k.getProperties() : {}) || {};
/** Вода в клетке: { amount 1..8, source, falling } или null. Пузырьки, водоросли и затопленные блоки - стоячая вода. */
function fluid(k) {
  if (!k) return null;
  if (k.name === 'water') {
    const L = +props(k).level || 0;
    if (L === 0) return { amount: 8, source: true, falling: false };
    if (L >= 8) return { amount: 8, source: false, falling: true };
    return { amount: 8 - L, source: false, falling: false };
  }
  if (SOURCE_PLANT.test(k.name) || String(props(k).waterlogged) === 'true') return { amount: 8, source: true, falling: false };
  return null;
}
const boxesOf = (k) => (k && k.boundingBox === 'block' && k.shapes ? k.shapes : []);

class World {
  constructor(get) { this.get = get; this.c = new Map(); }
  at(x, y, z) { const key = x + ',' + y + ',' + z; if (this.c.has(key)) return this.c.get(key); const k = this.get(x, y, z); this.c.set(key, k); return k; }
  fluid(x, y, z) { return fluid(this.at(x, y, z)); }
  /** FluidState.getHeight: над водой тоже вода - 1, иначе amount/9. */
  height(x, y, z) { const f = this.fluid(x, y, z); if (!f) return 0; return this.fluid(x, y + 1, z) ? 1 : f.amount / 9; }
  solid(x, y, z) { return boxesOf(this.at(x, y, z)).length > 0; }
  /** FlowingFluid.getFlow: куда течёт вода в клетке (единичный вектор или 0). */
  flow(x, y, z) {
    const f = this.fluid(x, y, z); if (!f) return [0, 0, 0];
    const own = f.amount / 9; let dx = 0, dz = 0;
    for (const [ax, az] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const n = this.at(x + ax, y, z + az), nf = fluid(n);
      if (!nf && boxesOf(n).length) continue;            // не вода и не пусто - на течение не влияет
      let h = nf ? nf.amount / 9 : 0, d = 0;
      if (h === 0) { const bf = this.fluid(x + ax, y - 1, z + az); if (bf) { h = bf.amount / 9; if (h > 0) d = own - (h - 0.8888889); } }
      else d = own - h;
      dx += ax * d; dz += az * d;
    }
    let v = [dx, 0, dz];
    if (f.falling) {
      for (const [ax, az] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        if (this.solid(x + ax, y, z + az) || this.solid(x + ax, y + 1, z + az)) { const l = Math.hypot(dx, dz) || 1; v = [dx / l, -6, dz / l]; break; }
      }
    }
    const l = Math.hypot(v[0], v[1], v[2]);
    return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
  }
}

const bb = (S) => ({ x0: S.x - HW, y0: S.y, z0: S.z - HW, x1: S.x + HW, y1: S.y + H, z1: S.z + HW });

/** AbstractBoat.isUnderwater: вода над верхом лодки. 'flowing' / 'still' / null. */
function underwater(w, S) {
  const b = bb(S), top = b.y1 + 0.001; let still = false;
  for (let x = Math.floor(b.x0); x < Math.ceil(b.x1); x++) for (let y = Math.floor(b.y1); y < Math.ceil(top); y++) for (let z = Math.floor(b.z0); z < Math.ceil(b.z1); z++) {
    const f = w.fluid(x, y, z); if (!f) continue;
    if (top < y + w.height(x, y, z)) { if (!f.source) return 'flowing'; still = true; }
  }
  return still ? 'still' : null;
}
/** AbstractBoat.checkInWater: низ лодки в воде; заодно уровень воды. */
function inWater(w, S) {
  const b = bb(S); let wl = -Infinity, hit = false;
  for (let x = Math.floor(b.x0); x < Math.ceil(b.x1); x++) for (let y = Math.floor(b.y0); y < Math.ceil(b.y0 + 0.001); y++) for (let z = Math.floor(b.z0); z < Math.ceil(b.z1); z++) {
    if (!w.fluid(x, y, z)) continue;
    const top = y + w.height(x, y, z); wl = Math.max(wl, top); if (b.y0 < top) hit = true;
  }
  S.waterLevel = wl; return hit;
}
/** AbstractBoat.getGroundFriction: среднее трение блоков, которых касается низ лодки (кувшинки не в счёт). */
function groundFriction(w, S) {
  const b = bb(S), y0 = b.y0 - 0.001, y1 = b.y0; let f = 0, n = 0;
  for (let x = Math.floor(b.x0) - 1; x < Math.ceil(b.x1) + 1; x++) for (let z = Math.floor(b.z0) - 1; z < Math.ceil(b.z1) + 1; z++) for (let y = Math.floor(y0) - 1; y <= Math.floor(y1); y++) {
    const k = w.at(x, y, z); if (!k || k.name === 'lily_pad') continue;
    if (boxesOf(k).some((s) => x + s[0] < b.x1 && x + s[3] > b.x0 && z + s[2] < b.z1 && z + s[5] > b.z0 && y + s[1] < y1 && y + s[4] > y0)) { f += FRICTION[k.name] || 0.6; n++; }
  }
  return n ? f / n : 0;
}
/** AbstractBoat.getWaterLevelAbove: верх воды над лодкой (для посадки на воду после падения). */
function waterLevelAbove(w, S) {
  const b = bb(S), y1 = Math.ceil(b.y1 - (S.lastYd || 0));
  for (let y = Math.floor(b.y1); y < y1; y++) {
    let f = 0;
    for (let x = Math.floor(b.x0); x < Math.ceil(b.x1); x++) for (let z = Math.floor(b.z0); z < Math.ceil(b.z1); z++) f = Math.max(f, w.height(x, y, z));
    if (f < 1) return y + f;
  }
  return y1 + 1;
}

/** Столкновения как Entity.collide (шаг вверх у лодки 0): сначала Y, потом большая из X/Z. */
function collide(w, S, dx, dy, dz) {
  const b = bb(S), E = 1e-7;
  const ex = { x0: Math.min(b.x0, b.x0 + dx), x1: Math.max(b.x1, b.x1 + dx), y0: Math.min(b.y0, b.y0 + dy), y1: Math.max(b.y1, b.y1 + dy), z0: Math.min(b.z0, b.z0 + dz), z1: Math.max(b.z1, b.z1 + dz) };
  const boxes = [];
  for (let x = Math.floor(ex.x0 - E) - 1; x <= Math.floor(ex.x1 + E); x++) for (let y = Math.floor(ex.y0 - E) - 1; y <= Math.floor(ex.y1 + E); y++) for (let z = Math.floor(ex.z0 - E) - 1; z <= Math.floor(ex.z1 + E); z++) {
    { const bl = w.at(x, y, z); for (const s of boxesOf(bl)) boxes.push({ x0: x + s[0], y0: y + s[1], z0: z + s[2], x1: x + s[3], y1: y + s[4], z1: z + s[5], name: bl && bl.name }); }
  }
  // другие лодки, вагонетки, мобы и игроки - твёрдые для лодки (AbstractBoat.canCollideWith, 19.12)
  for (const e of w.ents || []) if (e.x0 < ex.x1 + E && e.x1 > ex.x0 - E && e.y0 < ex.y1 + E && e.y1 > ex.y0 - E && e.z0 < ex.z1 + E && e.z1 > ex.z0 - E) boxes.push(e);
  const cur = { ...b }; let hit = null;
  const clip = (ax, d) => {
    const [a0, a1] = ax === 'x' ? ['x0', 'x1'] : ax === 'y' ? ['y0', 'y1'] : ['z0', 'z1'];
    const others = ['x', 'y', 'z'].filter((q) => q !== ax);
    for (const k of boxes) {
      if (!others.every((o) => k[o + '1'] - E > cur[o + '0'] && k[o + '0'] + E < cur[o + '1'])) continue;
      if (d > 0 && k[a0] >= cur[a1] - E) { if (k[a0] - cur[a1] < d) { d = k[a0] - cur[a1]; hit = k; } }
      else if (d < 0 && k[a1] <= cur[a0] + E) { if (k[a1] - cur[a0] > d) { d = k[a1] - cur[a0]; hit = k; } }
    }
    if (Math.abs(d) < E) d = 0;
    cur[a0] += d; cur[a1] += d; return d;
  };
  const ry = clip('y', dy);
  let rx, rz;
  if (Math.abs(dx) < Math.abs(dz)) { rz = clip('z', dz); rx = clip('x', dx); } else { rx = clip('x', dx); rz = clip('z', dz); }
  w.lastHit = hit && { x: Math.floor(hit.x0 + 1e-6), y: Math.floor(hit.y0 + 1e-6), z: Math.floor(hit.z0 + 1e-6), name: hit.name };
  return [rx, ry, rz];
}

/** Состояние лодки из того, что знает бот. yaw - градусы игры. */
function newState(x, y, z, yaw) { return { x, y, z, vx: 0, vy: 0, vz: 0, yaw, dRot: 0, status: null, oldStatus: null, waterLevel: 0, landFriction: 0, lastYd: 0, fr: 0.9, onGround: false, hx: false, hz: false, moved: 0, aboveCol: null, ticks: 0 }; }

/**
 * Один такт лодки, которой правит бот. input: { forward, back, left, right }. evt: entity_status от сервера для лодки
 * (71 - затянуло вниз над магмой, 72 - подбросило над песком душ: так клиент игры узнаёт, что 3 с над столбом прошли).
 * ents - коробки тех, в кого лодка упирается (solidEnts). Возвращает S (то же, изменённое).
 */
function step(S, input, get, evt, ents) {
  const w = get instanceof World ? get : new World(get);
  w.ents = ents;
  S.ticks = (S.ticks || 0) + 1;
  // --- статус (getStatus)
  S.oldStatus = S.status;
  const uw = underwater(w, S);
  if (uw) { S.status = uw === 'flowing' ? 'UNDER_FLOWING_WATER' : 'UNDER_WATER'; S.waterLevel = S.y + H; }
  else if (inWater(w, S)) S.status = 'IN_WATER';
  else { const f = groundFriction(w, S); if (f > 0) { S.landFriction = f; S.status = 'ON_LAND'; } else S.status = 'IN_AIR'; }
  // --- течение (Entity.baseTick -> EntityFluidInteraction, 0,014 за такт, у лодки направление без силы)
  {
    const b = bb(S); let cx = 0, cy = 0, cz = 0, n = 0;
    for (let x = Math.floor(b.x0 + 0.001); x < Math.ceil(b.x1 - 0.001); x++) for (let y = Math.floor(b.y0 + 0.001); y < Math.ceil(b.y1 - 0.001); y++) for (let z = Math.floor(b.z0 + 0.001); z < Math.ceil(b.z1 - 0.001); z++) {
      if (!w.fluid(x, y, z)) continue;
      const top = y + w.height(x, y, z); if (top < b.y0 + 0.001) continue;
      const d = top - b.y0; let fl = w.flow(x, y, z); if (d < 0.4) fl = fl.map((q) => q * d);
      cx += fl[0]; cy += fl[1]; cz += fl[2]; n++;
    }
    if (n) { cx /= n; cy /= n; cz /= n; }
    if (cx * cx + cy * cy + cz * cz >= 1e-5) {
      const l = Math.hypot(cx, cy, cz); let px = cx / l * 0.014, py = cy / l * 0.014, pz = cz / l * 0.014;
      if (Math.abs(S.vx) < 0.003 && Math.abs(S.vz) < 0.003 && Math.hypot(px, py, pz) < 0.0045) { const m = Math.hypot(px, py, pz); px = px / m * 0.0045; py = py / m * 0.0045; pz = pz / m * 0.0045; }
      S.vx += px; S.vy += py; S.vz += pz;
    }
  }
  // --- floatBoat
  let g = -0.04, buoy = 0, fr = 0.05;
  if (S.oldStatus === 'IN_AIR' && S.status !== 'IN_AIR' && S.status !== 'ON_LAND') {
    S.waterLevel = S.y + H;
    const h = waterLevelAbove(w, S) - H + 0.101;
    const r = collide(w, S, 0, h - S.y, 0);
    if (Math.abs(r[1] - (h - S.y)) < 1e-6) { S.y = h; S.vy = 0; S.lastYd = 0; }
    S.status = 'IN_WATER'; fr = S.fr;
  } else {
    if (S.status === 'IN_WATER') { buoy = (S.waterLevel - S.y) / H; fr = 0.9; }
    else if (S.status === 'UNDER_FLOWING_WATER') { g = -7e-4; fr = 0.9; }
    else if (S.status === 'UNDER_WATER') { buoy = 0.01; fr = 0.45; }
    else if (S.status === 'IN_AIR') fr = 0.9;
    else if (S.status === 'ON_LAND') fr = S.landFriction;
    S.vx *= fr; S.vy += g; S.vz *= fr; S.dRot *= fr;
    if (buoy > 0) S.vy = (S.vy + buoy * (0.04 / 0.65)) * 0.75;
  }
  S.fr = fr;
  // --- controlBoat
  const I = input || {};
  let f = 0;
  if (I.left) S.dRot -= 1;
  if (I.right) S.dRot += 1;
  if (!!I.right !== !!I.left && !I.forward && !I.back) f += 0.005;
  S.yaw += S.dRot;
  if (I.forward) f += 0.04;
  if (I.back) f -= 0.005;
  const ry = S.yaw * Math.PI / 180;
  S.vx += Math.sin(-ry) * f; S.vz += Math.cos(ry) * f;
  S.paddle = [!!(I.right && !I.left || I.forward), !!(I.left && !I.right || I.forward)];
  // --- move (Entity.move): столкновения, «на земле», слизь, песок душ и мёд
  const x0 = S.x, z0 = S.z;
  const [mx, my, mz] = collide(w, S, S.vx, S.vy, S.vz);
  S.x += mx; S.y += my; S.z += mz;
  S.hit = w.lastHit; S.hx = Math.abs(mx - S.vx) > 1e-7; S.hz = Math.abs(mz - S.vz) > 1e-7;
  const vcol = Math.abs(my - S.vy) > 1e-7;
  S.onGround = vcol && S.vy < 0;
  S.moved = Math.hypot(S.x - x0, S.z - z0);
  if (S.hx) S.vx = 0;
  if (S.hz) S.vz = 0;
  const onK = w.at(Math.floor(S.x), Math.floor(S.y - 0.2), Math.floor(S.z));
  if (vcol) {
    if (S.onGround && onK && onK.name === 'slime_block' && S.vy < 0) S.vy = -S.vy * 0.8;   // лодка не существо - 0,8
    else S.vy = 0;
  }
  if (S.onGround && onK && onK.name === 'slime_block' && Math.abs(S.vy) < 0.1) { const e = 0.4 + Math.abs(S.vy) * 0.2; S.vx *= e; S.vz *= e; }
  {
    const here = w.at(Math.floor(S.x), Math.floor(S.y), Math.floor(S.z));
    let sf = here && /^(water|bubble_column)$/.test(here.name) ? 1 : (here && SPEED[here.name]) || 1;
    if (sf === 1 && !(here && /^(water|bubble_column)$/.test(here.name))) { const u = w.at(Math.floor(S.x), Math.floor(S.y - 0.500001), Math.floor(S.z)); sf = (u && SPEED[u.name]) || 1; }
    S.vx *= sf; S.vz *= sf;
  }
  S.lastYd = S.vy;
  // --- блоки внутри лодки (applyEffectsFromBlocks): пузырьковый столб толкает лодку, если она в нём под водой;
  // на поверхности над столбом лодку не толкает, а через 3 с сервер шлёт событие (71/72), см. evt ниже
  S.aboveCol = null;
  {
    const b = bb(S), e = 1e-5;
    for (let x = Math.floor(b.x0 + e); x <= Math.floor(b.x1 - e); x++) for (let y = Math.floor(b.y0 + e); y <= Math.floor(b.y1 - e); y++) for (let z = Math.floor(b.z0 + e); z <= Math.floor(b.z1 - e); z++) {
      const k = w.at(x, y, z); if (!k || k.name !== 'bubble_column') continue;
      const drag = String(props(k).drag) === 'true', up = w.at(x, y + 1, z);
      if (!boxesOf(up).length && !fluid(up)) { S.aboveCol = drag ? 'down' : 'up'; continue; }
      S.vy = drag ? Math.max(-0.3, S.vy - 0.03) : Math.min(0.7, S.vy + 0.06);
    }
  }
  // --- событие сервера: 3 с над столбом (AbstractBoat.handleBubbleColumnEffect)
  if (evt === 71) S.vy += -0.7;
  else if (evt === 72) S.vy = 0.6;
  // --- гейзер (PotentSulfurBlockEntity, такт блоков после тактов существ): извергается - толкает вверх всё, что не
  // пассажир, в столбе над ним; лодкой правит бот - толкает её он сам (canSimulateMovement)
  geyserPush(w, S);
  return S;
}

/** Гейзеры под лодкой: [{ x, y, z, k (глубина воды 1..4), top (верх столба) , on (извергается) }]. */
function geysersUnder(w, x0, x1, z0, z1, yTop, depth = 26) {
  const out = [];
  for (let x = Math.floor(x0); x <= Math.floor(x1); x++) for (let z = Math.floor(z0); z <= Math.floor(z1); z++) for (let y = Math.floor(yTop); y >= Math.floor(yTop) - depth; y--) {
    const k = w.at(x, y, z); if (!k) break;
    if (k.name !== 'potent_sulfur') { if (boxesOf(k).length && !fluid(k)) break; continue; }
    const st = String(props(k).potent_sulfur_state || '');
    // источник газа: первая клетка над серой, что не стоячая вода, - воздух или проходимая; не дальше 5
    let src = null;
    for (let yy = y + 1; yy <= y + 5; yy++) { const q = w.at(x, yy, z), f = fluid(q); if (f && f.source && q.name === 'water') continue; if (f && f.source && !boxesOf(q).length) continue; if (!q || q.name === 'air' || q.name === 'cave_air' || !boxesOf(q).length) src = yy; break; }
    if (src === null) break;
    const kk = src - y - 1; if (kk < 1) break;
    let n = 0; for (; n < 6 * kk; n++) { const q = w.at(x, y + 1 + n, z); if (q && boxesOf(q).length && q.name !== 'water') break; }
    out.push({ x, y, z, k: kk, top: y + 1 + n, on: /^(erupting|continuous)$/.test(st), state: st });
    break;
  }
  return out;
}
function geyserPush(w, S) {
  const b = bb(S);
  for (const G of geysersUnder(w, b.x0 + 1e-7, b.x1 - 1e-7, b.z0 + 1e-7, b.z1 - 1e-7, b.y1, 26)) {
    if (!G.on || b.y0 >= G.top || b.y1 <= G.y + 1) continue;
    if (S.vy < 0.3 + G.k * 0.1) S.vy += 0.2;
  }
}

/**
 * В кого упирается лодка бота, как в игре: другие лодки, вагонетки, мобы, игроки (AbstractBoat.canVehicleCollide: твёрдый
 * или толкаемый), кроме своих седоков. Лодка с водителем от них не отскакивает, а раздвигает их (толкает сервер).
 * Стенд 19.12: бот чужих лодок не видел, ехал сквозь них, и сервер возвращал лодку назад до 7 раз за заезд.
 */
const NOT_SOLID = /^(armor_stand|bat|mannequin|ender_dragon)$/;
function solidEnts(bot, at, r = 6) {
  const v = bot.vehicle, own = new Set([bot.entity, v, ...((v && v.passengers) || [])]), out = [];
  for (const id in bot.entities || {}) {
    const e = bot.entities[id]; if (!e || !e.position || own.has(e) || e.isValid === false) continue;
    if (Math.abs(e.position.x - at.x) > r || Math.abs(e.position.z - at.z) > r || Math.abs(e.position.y - at.y) > 4) continue;
    const n = e.name || '', veh = /(^|_)(boat|raft|minecart)$/.test(n);
    if (!veh && (NOT_SOLID.test(n) || !/^(player|mob|hostile|animal|passive|water_creature)$/.test(e.type || ''))) continue;
    if (e.type === 'player' && e.gameMode === 3) continue;
    const hw = (e.width || (veh ? W : 0.6)) / 2, h = e.height || (veh ? H : 1.8), p = e.position;
    out.push({ x0: p.x - hw, x1: p.x + hw, y0: p.y, y1: p.y + h, z0: p.z - hw, z1: p.z + hw, name: n || 'player', ent: true });
  }
  return out;
}

/** Трение под лодкой сейчас (для руля: сколько докатится и докрутит). */
const coastFactor = (fr) => { const f = Math.min(Math.max(fr || 0.9, 0), 0.995); return f / (1 - f); };

module.exports = { step, newState, World, fluid, geysersUnder, solidEnts, coastFactor, BOAT_W: W, BOAT_H: H, FRICTION, SPEED };
