// Механики передвижения и ремёсел, которых не было (23.11, владелец: «элитры, вагонетки, лошадь, лодка с поворотами,
// варка зелий - надо»). Всё - как у настоящего клиента: клавиши, взгляд и пакеты в такт, своя скорость тела только там,
// где её и в игре считает клиент (лошадь и лодка - их двигает сам игрок у себя и шлёт серверу место).
//   !fly(x, z)       - элитры: надеть, разбег-прыжок, раскрыть в падении, ракетами набрать высоту, лететь, сесть у цели;
//   !rail([x, z])    - вагонетка: сесть в ближайшую, ехать (вперёд по рельсам - ускорители двигает сервер), выйти у цели
//                      или когда встала;
//   лошадь           - если сидишь в седле, !drive(x, z) ведёт её (шаг 1 бл., прыжок через 2, своя скорость лошади);
//   лодка            - !drive(x, z) по воде в обход островов и мысов: путь по клеткам воды, лодка по точкам;
//   !brew(зелье, n)  - варочная стойка: вода в бутылки, адский нарост (грубое зелье), ингредиент, огненный порошок.
const { Vec3 } = require('vec3');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Варка - все зелья игры. Цепочка ингредиентов от бутылки воды: адский нарост (грубое), основной ингредиент, порча
// (приготовленный паучий глаз), усиление (редстоун - дольше, светопыль - сильнее), вид (порох - взрывное, драконье
// дыхание - оседающее). Каждый шаг ~20 с, топливо - огненный порошок.
const BASE = {
  healing: 'glistering_melon_slice', strength: 'blaze_powder', swiftness: 'sugar', fire_resistance: 'magma_cream', regeneration: 'ghast_tear',
  night_vision: 'golden_carrot', water_breathing: 'pufferfish', slow_falling: 'phantom_membrane', leaping: 'rabbit_foot', poison: 'spider_eye',
  turtle_master: 'turtle_helmet', wind_charged: 'breeze_rod', weaving: 'cobweb', oozing: 'slime_block', infested: 'stone',
};
// порча: из какого зелья (приготовленным паучьим глазом)
const CORRUPT = { invisibility: 'night_vision', slowness: 'swiftness', harming: 'healing', weakness: null };
const RU = {
  'лечение': 'healing', 'исцеление': 'healing', 'сила': 'strength', 'скорость': 'swiftness', 'огнестойкость': 'fire_resistance', 'регенерация': 'regeneration',
  'ночное зрение': 'night_vision', 'подводное дыхание': 'water_breathing', 'медленное падение': 'slow_falling', 'прыгучесть': 'leaping', 'прыжок': 'leaping',
  'яд': 'poison', 'отравление': 'poison', 'черепашья мощь': 'turtle_master', 'черепаха': 'turtle_master', 'невидимость': 'invisibility', 'замедление': 'slowness',
  'урон': 'harming', 'вред': 'harming', 'слабость': 'weakness', 'ветер': 'wind_charged', 'плетение': 'weaving', 'слизь': 'oozing', 'заражение': 'infested',
};
/** «взрывное сильное лечение», «long swiftness», «splash_healing» -> { eff, long, strong, kind } */
function parsePotion(t) {
  t = String(t || '').toLowerCase().replace(/_/g, ' ');
  const long = /долг|длит|long|продл/.test(t), strong = /сильн|strong|\bii\b/.test(t);   // «мощь» - это черепашья мощь, не усиление
  const kind = /взрыв|splash|бросок/.test(t) ? 'splash' : /оседа|lingering|облак/.test(t) ? 'lingering' : '';
  let eff = Object.keys(BASE).concat(Object.keys(CORRUPT)).find((k) => t.includes(k.replace(/_/g, ' ')));
  if (!eff) { const r = Object.keys(RU).sort((a, b) => b.length - a.length).find((k) => t.includes(k)); eff = r && RU[r]; }
  return eff ? { eff, long, strong, kind } : null;
}
/** Ингредиенты по порядку от бутылки воды. */
function brewChain(p) {
  const out = [];
  if (p.eff === 'weakness') out.push('fermented_spider_eye');
  else {
    out.push('nether_wart');
    if (CORRUPT[p.eff]) out.push(BASE[CORRUPT[p.eff]], 'fermented_spider_eye');
    else out.push(BASE[p.eff]);
  }
  if (p.long) out.push('redstone'); else if (p.strong) out.push('glowstone_dust');
  if (p.kind === 'splash' || p.kind === 'lingering') out.push('gunpowder');
  if (p.kind === 'lingering') out.push('dragon_breath');
  return out;
}
const WHERE = { nether_wart: 'крепость Незера', blaze_powder: 'из огненного стержня (блейзы, крепость Незера)', glistering_melon_slice: 'кусок арбуза + 8 золотых самородков',
  magma_cream: 'кубы магмы или слизь + огненный порошок', ghast_tear: 'гасты в Незере', golden_carrot: 'морковь + 8 золотых самородков', pufferfish: 'рыбалка',
  phantom_membrane: 'фантомы', rabbit_foot: 'кролики', spider_eye: 'пауки', fermented_spider_eye: 'паучий глаз + сахар + коричневый гриб', turtle_helmet: 'щитки черепашат',
  redstone: 'шахта', glowstone_dust: 'светокамень в Незере', gunpowder: 'криперы', dragon_breath: 'дракон в Энде (в бутылку)', breeze_rod: 'вихри в испытаниях',
  cobweb: 'шахты', slime_block: '9 слизи', stone: 'шахта', sugar: 'тростник' };

// узоры ткацкого станка - по порядку кнопок в окне (без предмета-узора)
const LOOM = [['полоса снизу', 'stripe_bottom'], ['полоса сверху', 'stripe_top'], ['полоса слева', 'stripe_left'], ['полоса справа', 'stripe_right'],
  ['полоса по центру', 'stripe_center'], ['полоса посередине', 'stripe_middle'], ['диагональ вправо', 'stripe_downright'], ['диагональ влево', 'stripe_downleft'],
  ['мелкие полосы', 'small_stripes'], ['косой крест', 'cross'], ['крест', 'straight_cross'], ['половина по диагонали слева', 'diagonal_left'],
  ['половина по диагонали справа', 'diagonal_right'], ['половина по диагонали снизу слева', 'diagonal_up_left'], ['половина по диагонали снизу справа', 'diagonal_up_right'],
  ['левая половина', 'half_vertical'], ['правая половина', 'half_vertical_right'], ['верхняя половина', 'half_horizontal'], ['нижняя половина', 'half_horizontal_bottom'],
  ['угол снизу слева', 'square_bottom_left'], ['угол снизу справа', 'square_bottom_right'], ['угол сверху слева', 'square_top_left'], ['угол сверху справа', 'square_top_right'],
  ['треугольник снизу', 'triangle_bottom'], ['треугольник сверху', 'triangle_top'], ['зубцы снизу', 'triangles_bottom'], ['зубцы сверху', 'triangles_top'],
  ['круг', 'circle'], ['ромб', 'rhombus'], ['рамка', 'border'], ['волнистая рамка', 'curly_border'], ['градиент', 'gradient'], ['градиент снизу', 'gradient_up'], ['кирпичи', 'bricks']];

const TALL = /fence|_wall$/;   // забор и стена выше блока: на них не шагнуть
const HOOF_BAD = /lava|fire|cactus|magma|campfire|powder_snow|water|berry/;

class Mechanics {
  // ---------------- лошадь (и свинья, страйдер, верблюд - ездовые, которыми правит седок)
  /** Такт езды верхом: как LivingEntity.travel для ездового, по клавишам; место - серверу vehicle_move. */
  horseTick(v, c) {
    const b = this.bot, R = this._ride;
    const p = v.position, V = p.constructor;
    // скорость лошади - её свойство (атрибут), если сервер прислал; иначе средняя
    let speed = 0.225;
    try { const a = v.attributes && (v.attributes['minecraft:movement_speed'] || v.attributes['movement_speed'] || v.attributes['generic.movement_speed']); if (a && a.value) speed = a.value; } catch {}
    if (/camel/.test(v.name)) speed = Math.min(speed, 0.09); if (/pig/.test(v.name)) speed = 0.1; if (/strider/.test(v.name)) speed = 0.175;
    const yaw = b.entity.yaw;   // лошадь идёт туда, куда смотрит седок
    let fwd = c('forward') ? 1 : c('back') ? -0.25 : 0;
    R.hvx = R.hvx || 0; R.hvz = R.hvz || 0; R.hvy = R.hvy || 0;
    const ground = (x, y, z) => { const k = b.blockAt(new V(Math.floor(x), Math.floor(y), Math.floor(z))); return k && k.boundingBox === 'block'; };
    const onGround = ground(p.x, p.y - 0.05, p.z);
    const slip = onGround ? 0.546 : 0.91;
    if (this._hoof) fwd = this.hoofSteer(p, yaw, R, onGround);
    if (fwd) { const acc = onGround ? speed * fwd : speed * fwd * 0.1; R.hvx += -Math.sin(yaw) * acc; R.hvz += -Math.cos(yaw) * acc; }
    // прыжок: впереди стена в 2 блока, а наверху свободно - прыгнуть (сила прыжка лошади ~0,7)
    const ax = p.x + Math.sign(R.hvx) * 0.9, az = p.z + Math.sign(R.hvz) * 0.9;
    const wall1 = ground(ax, p.y + 0.2, az), wall2 = ground(ax, p.y + 1.2, az), wall3 = ground(ax, p.y + 2.2, az);
    if (onGround && wall1 && wall2 && !wall3 && fwd > 0) R.hvy = 0.7;
    let nx = p.x + R.hvx, nz = p.z + R.hvz, ny = p.y + R.hvy;
    // шаг на блок (лошадь шагает на 1 блок без прыжка)
    if (ground(nx, p.y + 0.2, nz)) { if (!ground(nx, p.y + 1.2, nz) && onGround && !TALL.test((b.blockAt(new V(Math.floor(nx), Math.floor(p.y + 0.2), Math.floor(nz))) || {}).name || '')) ny = Math.floor(p.y) + 1; else { nx = p.x; nz = p.z; R.hvx = 0; R.hvz = 0; R.blockedAt = R.blockedAt || Date.now(); } } else R.blockedAt = 0;
    // гравитация и земля
    if (!ground(nx, ny - 0.05, nz)) { R.hvy = (R.hvy - 0.08) * 0.98; } else { if (R.hvy < 0) R.hvy = 0; ny = Math.max(ny, Math.floor(ny - 0.05) + 1); if (ny - Math.floor(ny) > 0.001 && ground(nx, ny - 1, nz)) ny = Math.floor(ny); }
    p.x = nx; p.y = ny; p.z = nz;
    R.hvx *= slip; R.hvz *= slip;
    v.yaw = yaw;
    const yawDeg = 180 - yaw * 180 / Math.PI;
    // своё место держать, как у лодки (rideStart, hold): сервер присылает его назад с опозданием, бот прибавлял это к своему, и
    // лошадь «ехала» до 8 бл. за такт - Vulcan Entity Speed и кик (стенд 20.12)
    R.own = p.clone(); R.yawDeg = yawDeg;
    b._client.write('vehicle_move', { x: p.x, y: p.y, z: p.z, yaw: yawDeg, pitch: 0, onGround: ground(p.x, p.y - 0.05, p.z) });
  }

  /**
   * Клетка, где помещается ездовое животное (ширина 1,4): пол под серединой, вокруг 3x3 свободно на два блока (ступенька в
   * блок годится - на неё шагают). Высота ног с шагом на 1 вверх и до 3 вниз, null - нельзя.
   */
  hoofLevels() {
    const b = this.bot, V = b.entity.position.constructor, memo = new Map(), at = (x, y, z) => b.blockAt(new V(x, y, z), false);
    const solid = (k) => !k || k.boundingBox === 'block';
    const floor = (x, y, z) => { const u = at(x, y - 1, z), f = at(x, y, z); return u && u.boundingBox === 'block' && !TALL.test(u.name) && !HOOF_BAD.test(u.name) && !solid(f) && !HOOF_BAD.test(f.name); };
    const fits = (x, y, z) => {
      const key = x + ',' + y + ',' + z; if (memo.has(key)) return memo.get(key);
      let ok = floor(x, y, z);
      for (let i = -1; i <= 1 && ok; i++) for (let j = -1; j <= 1 && ok; j++) { const k = at(x + i, y, z + j); ok = !solid(at(x + i, y + 1, z + j)) && (!solid(k) || (k && !TALL.test(k.name) && !solid(at(x + i, y + 2, z + j)))) && !(k && HOOF_BAD.test(k.name)); }
      memo.set(key, ok); return ok;
    };
    const lev = (x, z, y) => { for (const dy of [0, 1, -1, -2, -3]) if (fits(x, y + dy, z)) return y + dy; else if (dy < 0 && solid(at(x, y + dy, z))) return null; return null; };
    lev.drop = (x, z, y) => { for (let d = 0; d <= 4; d++) { const k = at(x, y - d, z); if (!k) return true; if (/lava/.test(k.name)) return true; if (k.boundingBox === 'block' || /water/.test(k.name)) return false; } return true; };
    return lev;
  }
  /** Прямо от a до b верхом (a.y - высота ног): высота в конце или null. */
  hoofLine(a, q, lev) {
    const L = Math.hypot(q.x - a.x, q.z - a.z), n = Math.max(1, Math.ceil(L / 0.4)); let y = a.y;
    for (let i = 1; i <= n; i++) { const r = lev(Math.floor(a.x + (q.x - a.x) * i / n), Math.floor(a.z + (q.z - a.z) * i / n), y); if (r === null) return null; y = r; }
    return y;
  }
  /** Путь верхом: точки поворота до цели или до ближайшего к ней места, куда можно подъехать ({ pts, left } - сколько не доехать). */
  hoofRoute(from, to) {
    const lev = this.hoofLevels(), x0 = Math.floor(from.x), z0 = Math.floor(from.z), y0 = Math.floor(from.y + 0.2);
    const gx = Math.floor(to.x), gz = Math.floor(to.z), h = (x, z) => Math.hypot(x - gx, z - gz);
    const open = [{ x: x0, z: z0, y: y0, g: 0, f: h(x0, z0), p: null }], best = new Map([[x0 + ',' + z0, 0]]);
    let near = open[0], goal = null;
    for (let n = 0; open.length && n < 5000; n++) {
      let m = 0; for (let i = 1; i < open.length; i++) if (open[i].f < open[m].f) m = i;
      const c = open[m]; open[m] = open[open.length - 1]; open.pop();
      if (c.g > best.get(c.x + ',' + c.z)) continue;
      const hc = h(c.x, c.z); if (hc < h(near.x, near.z)) near = c;
      if (hc < 1) { goal = c; break; }
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        if (!i && !j) continue;
        const x = c.x + i, z = c.z + j, y = lev(x, z, c.y); if (y === null) continue;
        if (i && j && (lev(c.x + i, c.z, c.y) === null || lev(c.x, c.z + j, c.y) === null)) continue;
        // у обрыва - дороже: толкнут, и не вернёшься
        let g = c.g + (i && j ? 1.41 : 1) + (y !== c.y ? 0.5 : 0); for (const [ex, ez] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) if (lev.drop(x + ex, z + ez, y)) { g += 3; break; }
        const k = x + ',' + z; if (best.has(k) && best.get(k) <= g) continue;
        best.set(k, g); open.push({ x, z, y, g, f: g + h(x, z), p: c });
      }
    }
    const end = goal || near, cells = []; for (let c = end; c; c = c.p) cells.unshift({ x: c.x + 0.5, y: c.y, z: c.z + 0.5 });
    // спрямить: дальше по прямой, пока проходит (и не вдоль самого обрыва, который поиск обошёл)
    const pts = []; let i = 0, cur = { x: from.x, y: y0, z: from.z };
    const safe = (a, q) => { const L = Math.hypot(q.x - a.x, q.z - a.z), n = Math.ceil(L); for (let k = 1; k <= n; k++) { const x = Math.floor(a.x + (q.x - a.x) * k / n), z = Math.floor(a.z + (q.z - a.z) * k / n); for (const [ex, ez] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (lev.drop(x + ex, z + ez, q.y)) return false; } return true; };
    while (i < cells.length - 1) { let j = Math.min(cells.length - 1, i + 40); while (j > i + 1 && !(this.hoofLine(cur, cells[j], lev) === cells[j].y && safe(cur, cells[j]))) j--; i = j; cur = cells[j]; pts.push(cur); }
    return { pts, left: h(end.x, end.z) };
  }
  /** Каждый такт езды: давить ли «вперёд». Нос не туда, точка пройдена или впереди обрыв - нет: животное встаёт за полблока. */
  hoofSteer(p, yaw, R, onGround) {
    const A = this._hoof, last = A.pts.length - 1;
    while (A.i < last && Math.hypot(A.pts[A.i].x - p.x, A.pts[A.i].z - p.z) < 1.3) A.i++;
    const q = A.pts[A.i], d = q ? Math.hypot(q.x - p.x, q.z - p.z) : 0;
    if (!q || (A.i === last && d < A.near)) { A.done = true; return 0; }
    A.want = Math.atan2(-(q.x - p.x), -(q.z - p.z));
    let err = A.want - yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
    // где встанет, если отпустить сейчас, и полблока дальше
    const v = Math.hypot(R.hvx, R.hvz), ux = -Math.sin(yaw), uz = -Math.cos(yaw), cx = p.x + R.hvx * 2.2 + ux * 0.9, cz = p.z + R.hvz * 2.2 + uz * 0.9;
    if (onGround && A.lev.drop(Math.floor(cx), Math.floor(cz), Math.floor(p.y + 0.01))) { A.edge = (A.edge || 0) + 1; return v > 0.1 && A.lev.drop(Math.floor(p.x + R.hvx * 1.2), Math.floor(p.z + R.hvz * 1.2), Math.floor(p.y + 0.01)) ? -1 : 0; }
    return Math.abs(err) < (d < 5 ? 0.35 : 0.7) ? 1 : 0;
  }
  /** Ехать верхом к точке в обход построек и обрывов (20.12: лошадь на ходу пролетала точку и падала с края). */
  async hoofDrive(a, tok) {
    const b = this.bot, x = +a.x, z = +a.z, until = Date.now() + Math.min(600, +a.seconds || 180) * 1000;
    let best = Infinity, dull = 0, left = 0;
    this.busyLook = true; this._driving = true;
    try {
      while (Date.now() < until) {
        this.check(tok);
        if (!b.vehicle) throw new Error('меня выкинуло из седла');
        const p = b.vehicle.position, d = Math.hypot(x - p.x, z - p.z);
        if (d < 3) break;
        if (d > best - 1.5) { if (++dull > 3) return `остановилась в ${Math.round(d)} бл. от цели - верхом ближе не подъехать`; } else dull = 0;
        best = Math.min(best, d);
        // далеко - отрезками: блоки дальше прогрузки не видны
        const k = Math.min(1, 40 / d), r = this.hoofRoute(p, { x: p.x + (x - p.x) * k, z: p.z + (z - p.z) * k }); left = r.left;
        if (!r.pts.length) { await sleep(200); continue; }
        this._hoof = { pts: r.pts, i: 0, near: k < 1 ? 4 : left < 1 ? 2.5 : 1, lev: this.hoofLevels(), at: Date.now() };
        const A = this._hoof; let lp = p.clone(), still = Date.now();
        while (Date.now() < until && !A.done && b.vehicle) {
          this.check(tok);
          if (A.want !== undefined) await b.look(A.want, 0, true); else await sleep(50);
          if (!b.vehicle) break;
          const q = b.vehicle.position; if (Math.hypot(q.x - lp.x, q.z - lp.z) > 0.5) { lp = q.clone(); still = Date.now(); }
          if (Date.now() - still > 1500 || Date.now() - A.at > 6000) break;   // упёрлась, снесло, подвинулись мобы - путь заново
          await sleep(50);
        }
      }
    } finally { this._hoof = null; b.clearControlStates(); this.busyLook = false; this._driving = false; }
    if (!b.vehicle) throw new Error('меня выкинуло из седла');
    const v = b.vehicle.position; return `доплыл/доехал до ${Math.floor(v.x)} ${Math.floor(v.z)}`;
  }

  // ---------------- лодка в обход островов
  /**
   * Где окажется лодка в клетке (x, z), если придёт с уровня y: тот же y - вода или лёд под ней; ниже - спуск в воду
   * или на лёд с уступа (урона нет, 26.3); null - суша, льдина вровень с водой, лава, пустота, гейзер. Вверх лодка не
   * поднимается. Одно правило и для «по прямой», и для обхода (19.12: льдины считались водой, лодка упиралась).
   */
  boatLevels(ents = false) {
    const b = this.bot, V = b.entity.position.constructor, { boatWater } = require('./vehicles'), BP = require('./boatphys');
    const W = new BP.World((xx, yy, zz) => b.blockAt(new V(xx, yy, zz), false)), memo = new Map(), drops = new Map();
    const free = (k) => k && !(k.boundingBox === 'block' && k.name !== 'lily_pad');
    const lev = (x, z, y) => {
      const key = x + ',' + z + ',' + y; if (memo.has(key)) return memo.get(key);
      let r = null;
      if (free(W.at(x, y + 1, z)) && !boatWater(W.at(x, y + 1, z))) for (let yy = y; yy >= y - 24; yy--) {
        const k = W.at(x, yy, z); if (!free(k)) break;
        if (/lava|fire/.test(k.name)) { drops.set(key, yy === y ? '!лава' : 'лава'); break; }
        if (boatWater(k)) { r = yy; break; }
        const d = W.at(x, yy - 1, z); if (d && /^(ice|packed_ice|blue_ice|frosted_ice)$/.test(d.name)) { r = yy; break; }
        if (yy === y - 24) drops.set(key, 'пустота');
      }
      // гейзер под клеткой (извергается раз в 15-60 с и подбрасывает лодку) - обходить
      if (r !== null && BP.geysersUnder(W, x, x, z, z, r + 1, 7).length) r = null;
      memo.set(key, r); return r;
    };
    /** Обрыв в клетке: 'лава', 'пустота' (ниже 24 бл. ничего) или ''. */
    lev.drop = (x, z, y) => { lev(x, z, y); return (drops.get(x + ',' + z + ',' + y) || '').replace('!', ''); };
    /** Уровень лодки с серединой в (px, pz), side - половина ширины; null - нельзя (почему - lev.why: '' или обрыв).
     *  Стена держит борт, а над обрывом лодка не падает, пока под ней есть хоть край опоры: борт свесить можно, середину
     *  (с запасом 0,3) - нет. Так проезжи ледяные дороги без стен, и узкие тоже (20.12). Лава вровень с лодкой - нельзя. */
    lev.at = (px, pz, y, side) => {
      let top = null; lev.why = '';
      for (let cx = Math.floor(px - side); cx <= Math.floor(px + side); cx++) for (let cz = Math.floor(pz - side); cz <= Math.floor(pz + side); cz++) {
        const q = lev(cx, cz, y);
        if (q === null) {
          const d = drops.get(cx + ',' + cz + ',' + y) || '', in0 = lev.strict ? side : Math.max(0.3, side - 0.38);
          if (d && d[0] !== '!' && !(px - in0 < cx + 1 && px + in0 >= cx && pz - in0 < cz + 1 && pz + in0 >= cz)) continue;
          lev.why = d.replace('!', ''); return null;
        }
        top = top === null ? q : Math.max(top, q);
      }
      return top;
    };
    // чужие лодки и мобы на пути (ents): объехать, если есть где
    const E = ents ? BP.solidEnts(b, (b.vehicle || b.entity).position, 40) : [];
    lev.busy = (px, pz, y, side) => E.some((e) => px - side < e.x1 && px + side > e.x0 && pz - side < e.z1 && pz + side > e.z0 && e.y0 < y + 1.6 && e.y1 > y);
    return lev;
  }

  /** Чисто ли по прямой для лодки (коробка 1,375 x 1,375 вдоль осей, как в игре): side - половина ширины с запасом, t0/end - сколько не смотреть у начала и
   *  конца, lev - уже готовая карта уровней. Возвращает уровень лодки в конце или null. */
  boatLine(from, to, { side = 0.7, t0 = 1.5, end = 3, lev = this.boatLevels() } = {}) {
    const L = Math.hypot(to.x - from.x, to.z - from.z), ux = (to.x - from.x) / (L || 1), uz = (to.z - from.z) / (L || 1);
    let y = Math.floor(from.y + 0.01);
    this._lineBreak = null;
    for (let t = t0; t <= L - end + 1e-6; t += 0.25) {
      const px = from.x + ux * t, pz = from.z + uz * t;
      let top = lev.at(px, pz, y, side);
      // уже свисает с края дальше запаса - съехать обратно можно (первые 1,5 бл.)
      if (top === null && lev.why && t < 1.5) top = y;
      if (top === null) { this._lineBreak = { t, drop: lev.why }; return null; }
      if (lev.busy(px, pz, top, side)) return null;
      y = top;
    }
    return y;
  }

  /** Путь по воде или льду (поверхность), обход в ширину по клеткам до 160 бл.: точки поворота. null - по воде не доплыть. */
  waterRoute(from, to, lev = this.boatLevels()) {
    // сначала крупный шаг (1 бл.); не нашёл - полшага: щели в 1,5-2 бл. между льдинами
    // и сперва борт не свешивать за край дороги (по середине), потом - как выйдет
    for (const strict of [true, false]) for (const h of [1, 0.5]) {
      lev.strict = strict; const r = this.waterRouteGrid(from, to, h, lev); lev.strict = false; if (r) return r;
    }
    return null;
  }
  waterRouteGrid(from, to, h, lev) {
    const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]], HW = 0.68;   // чуть уже коробки: прижатая к стене лодка стоит ровно на 0,6875
    // уровень лодки: на воде она на 0,52 над низом клетки воды, на льду - на верху льда (клетка воздуха над ним)
    const y0 = Math.floor(from.y + 0.01);
    // лодка шире блока (1,375): точка годится, если свободны все клетки под коробкой; её уровень - самый высокий из них
    // (пока край лодки на уступе, она наверху)
    const at = (x, z, y) => {
      const top = lev.at(x, z, y, HW);
      return top === null || lev.busy(x, z, top, HW) ? null : top;
    };
    const ox = Math.floor(from.x) + 0.5, oz = Math.floor(from.z) + 0.5, prev = new Map(), q = [];
    const X = (i) => ox + i * h, Z = (j) => oz + j * h, key = (i, j) => i + ',' + j, lim = 160 / h;   // 19.12: было 96 - ледяная дорога в 98 бл. «не доплыть»
    // начало - точки рядом, куда лодка с места доедет прямо (прижата к углу льдины - сначала отойти, а не сквозь угол)
    const r = Math.ceil(2 / h), seeds = [];
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      const y = this.boatLine(from, { x: X(i), z: Z(j) }, { t0: 0, end: 0, side: HW, lev }); if (y === null) continue;
      const yy = at(X(i), Z(j), y); if (yy !== null) seeds.push([i, j, yy, Math.hypot(X(i) - from.x, Z(j) - from.z)]);
    }
    seeds.sort((a, b) => a[3] - b[3]);
    for (const [i, j, y] of seeds) { prev.set(key(i, j), null); q.push([i, j, y]); }
    let end = null;
    for (let n = 0; n < q.length && prev.size < 30000 / h; n++) {
      const [i, j, y] = q[n];
      if (Math.hypot(X(i) - to.x, Z(j) - to.z) < 2.5) { end = [i, j]; break; }
      for (const [dx, dz] of N8) {
        const ni = i + dx, nj = j + dz, k = key(ni, nj);
        if (prev.has(k) || Math.abs(ni) > lim || Math.abs(nj) > lim) continue;
        const ny = at(X(ni), Z(nj), y); if (ny === null) continue;
        if (dx && dz && (at(X(ni), Z(j), y) === null || at(X(i), Z(nj), y) === null)) continue;
        prev.set(k, [i, j]); q.push([ni, nj, ny]);
      }
    }
    if (!end) return null;
    const pts = []; for (let c = end; c; c = prev.get(key(c[0], c[1]))) pts.unshift([X(c[0]), Z(c[1])]);
    // выпрямить: от точки - к самой дальней, куда чисто по прямой (путь по клеткам шёл лесенкой из 20 точек на 50 бл., и
    // лодка виляла и теряла ход: 25 с вместо 10, льдины 19.12)
    const out = []; let cur = { x: from.x, y: from.y, z: from.z };
    for (let i = -1; i < pts.length - 1;) {
      let best = i + 1, by = null;
      for (const side of [0.95, HW]) { for (let j = pts.length - 1; j > i; j--) { const y = this.boatLine(cur, { x: pts[j][0], z: pts[j][1] }, { side, t0: 0, end: 0, lev }); if (y !== null) { best = j; by = y; break; } } if (by !== null) break; }
      const c = pts[best]; cur = { x: c[0], y: by === null ? cur.y : by, z: c[1] }; out.push({ x: cur.x, z: cur.z }); i = best;
    }
    return out;
  }

  // ---------------- элитры
  /** Раскрыть элитры: как клиент - player_command START_FALL_FLYING. mineflayer шлёт «start_elytra_flying», которого
   *  в протоколе 1.21.11 нет (там «start_fall_flying») - сервер не мог разобрать пакет и выкидывал бота (стенд 23.11). */
  elytraStart() {
    const b = this.bot;
    b._client.write('entity_action', { entityId: b.entity.id, actionId: b.supportFeature('entityActionUsesStringMapper') ? 'start_fall_flying' : 8, jumpBoost: 0 });
  }
  async fly(a, tok) {
    const b = this.bot, tx = +a.x, tz = +a.z;
    // Стенд 23.11: сервер 26.3 через ViaVersion не разбирает команду «раскрыть элитры» от клиента 1.21.11 и выкидывает
    // бота (Failed to decode player_command); прыжок в воздухе тоже не раскрывает. Пока бот на 1.21.11 - не летать
    // (включается настройкой elytra: true, когда перейдём на родной протокол 26.3)
    if (!this.opts.elytra) throw new Error('элитры у меня пока выключены: полёт ещё не проверен на сервере (античит). Иду пешком или на лодке');   // 14.12: бот уже на 26.3, раскрытие разбирается; включить после проверки на стенде
    if (!isFinite(tx) || !isFinite(tz)) throw new Error('куда лететь? нужны x и z');
    if (b.entity.isInWater) throw new Error('из воды не взлететь');
    const inv = b.inventory.items();
    const ely = (b.inventory.slots[6] && b.inventory.slots[6].name === 'elytra') ? b.inventory.slots[6] : inv.find((i) => i.name === 'elytra');
    if (!ely) throw new Error('элитр нет');
    const dmg = (ely.durabilityUsed !== undefined ? ely.durabilityUsed : 0), maxD = 432;
    if (maxD - dmg < 20) throw new Error(`элитры почти сломаны (${maxD - dmg} прочности) - починить или заменить`);
    const rockets = () => b.inventory.items().filter((i) => i.name === 'firework_rocket').reduce((s, i) => s + i.count, 0);
    const far = Math.hypot(tx - b.entity.position.x, tz - b.entity.position.z);
    if (!rockets() && far > 60) throw new Error('ракет нет - далеко не улететь (нужны фейерверки)');
    if (!(b.inventory.slots[6] && b.inventory.slots[6].name === 'elytra')) await b.equip(ely, 'torso');   // нагрудник - на место элитр, вернём после
    const nether = /nether/.test(b.game.dimension), cruiseMin = nether ? 0 : 30;
    const groundY = (x, z, y0) => { for (let y = Math.min(y0, nether ? 120 : 319); y > (nether ? 0 : -60); y--) { const k = b.blockAt(new Vec3(Math.floor(x), y, Math.floor(z)), false); if (k && k.boundingBox === 'block') return y + 1; if (k === null) return null; } return null; };
    const boost = async () => {
      const r = b.inventory.items().find((i) => i.name === 'firework_rocket'); if (!r) return false;
      const held = b.heldItem; await b.equip(r, 'hand'); b.activateItem(); this._rocketAt = Date.now();
      if (held && held.name !== 'firework_rocket') { const h2 = b.inventory.items().find((i) => i.name === held.name); if (h2) b.equip(h2, 'hand').catch(() => {}); }
      return true;
    };
    this.busyLook = true; this.flying = true;
    const t0 = Date.now(), until = t0 + Math.max(60000, far / 15 * 1000 * 2);
    try {
      // взлёт: прыжок, в падении - раскрыть (как клиент: второй «прыжок» в воздухе), сразу ракета вверх
      if (b.entity.onGround) { b.setControlState('jump', true); await sleep(150); b.setControlState('jump', false); }
      for (let i = 0; i < 20 && !(b.entity.velocity.y < -0.05); i++) await sleep(50);
      this.elytraStart();
      for (let i = 0; i < 10 && !b.entity.elytraFlying; i++) await sleep(50);
      if (!b.entity.elytraFlying) throw new Error('элитры не раскрылись (сервер не принял)');
      await b.look(Math.atan2(-(tx - b.entity.position.x), -(tz - b.entity.position.z)), 0.7, true);   // круто вверх
      await boost();
      while (Date.now() < until) {
        this.check(tok);
        const p = b.entity.position, d = Math.hypot(tx - p.x, tz - p.z);
        if (!b.entity.elytraFlying) { if (b.entity.onGround || b.entity.isInWater) break; this.elytraStart(); await sleep(100); }
        const yaw = Math.atan2(-(tx - p.x), -(tz - p.z));
        const gy = groundY(p.x, p.z, Math.floor(p.y)) ?? (p.y - 40), alt = p.y - gy;
        // впереди препятствие (луч по скорости на 14 бл.) - вверх
        const vel = b.entity.velocity, sp = Math.hypot(vel.x, vel.y, vel.z);
        let obstacle = false;
        try { if (sp > 0.1) { const hit = b.world.raycast(p.offset(0, 0.5, 0), vel.scaled(1 / sp), 14); obstacle = !!hit; } } catch {}
        let pitch;
        if (d < 24 + alt * 0.8) pitch = alt > 4 ? -0.45 : alt > 1.5 ? -0.15 : 0.05;   // посадка: вниз, у земли - выровняться
        else if (obstacle || alt < cruiseMin) pitch = 0.5;                               // вверх
        else pitch = alt > cruiseMin + 30 ? -0.12 : -0.03;                               // крейсер: чуть вниз, держать скорость
        await b.look(yaw, pitch, true);
        if (d > 24 + alt && (obstacle || alt < cruiseMin || sp < 0.9) && Date.now() - (this._rocketAt || 0) > 1600) await boost();
        await sleep(50);
      }
      // сели
      for (let i = 0; i < 60 && !(b.entity.onGround || b.entity.isInWater); i++) await sleep(100);
    } finally {
      this.busyLook = false; this.flying = false;
      // нагрудник обратно, если был
      const chest = b.inventory.items().find((i) => /_chestplate$/.test(i.name));
      if (chest && b.entity.onGround) await b.equip(chest, 'torso').catch(() => {});
    }
    const p = b.entity.position;
    return `долетел${Math.hypot(tx - p.x, tz - p.z) > 12 ? ' не до конца' : ''}: ${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}, ${Math.round((Date.now() - t0) / 1000)} с, ракет осталось ${rockets()}`;
  }

  // ---------------- вагонетка
  async rail(a, tok) {
    const b = this.bot;
    if (!b.vehicle || !/minecart/.test(b.vehicle.name || '')) {
      const cart = Object.values(b.entities).filter((e) => /^minecart$/.test(e.name || '') && e.position.distanceTo(b.entity.position) < 16).sort((x, y) => x.position.distanceTo(b.entity.position) - y.position.distanceTo(b.entity.position))[0];
      if (!cart) throw new Error('вагонетки рядом нет');
      await this.mount({ what: 'minecart' }, tok);
      for (let i = 0; i < 20 && !b.vehicle; i++) await sleep(100);
      if (!b.vehicle) throw new Error('в вагонетку не сел');
    }
    const tx = a.x !== undefined ? +a.x : null, tz = a.z !== undefined ? +a.z : null;
    // толкнуть: смотреть вдоль рельсов (по ближайшему рельсу впереди) и «вперёд» - так игрок трогает вагонетку
    const p0 = b.vehicle.position;
    let dir = null;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = b.blockAt(new Vec3(Math.floor(p0.x) + dx, Math.floor(p0.y), Math.floor(p0.z) + dz)); if (k && /rail/.test(k.name)) { if (!dir || (tx !== null && Math.hypot(tx - (p0.x + dx), tz - (p0.z + dz)) < Math.hypot(tx - (p0.x + dir[0]), tz - (p0.z + dir[1])))) dir = [dx, dz]; } }
    if (dir) await b.look(Math.atan2(-dir[0], -dir[1]), 0, true);
    b.setControlState('forward', true);
    const t0 = Date.now(); let still = Date.now(), last = p0.clone(), why = 'встала';
    try {
      while (Date.now() - t0 < 600000) {
        this.check(tok);
        await sleep(250);
        if (!b.vehicle) { why = 'вылетел'; break; }
        const p = b.vehicle.position;
        if (tx !== null && Math.hypot(tx - p.x, tz - p.z) < 4) { why = 'доехал'; break; }
        if (p.distanceTo(last) > 0.3) { still = Date.now(); last = p.clone(); if (Date.now() - t0 > 2000) b.setControlState('forward', false); }
        else if (Date.now() - still > 3000) break;
      }
    } finally { b.setControlState('forward', false); }
    if (b.vehicle) await this.dismount().catch(() => {});
    const p = b.entity.position;
    return `вагонетка: ${why}, теперь у ${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}`;
  }

  // ---------------- кузнечный стол: алмазное -> незеритовое (шаблон + вещь + незеритовый слиток)
  async smith(a, tok) {
    const b = this.bot, want = String(a.item || '').toLowerCase().replace(/^minecraft:/, '');
    const inv = () => b.inventory.items();
    const base = inv().find((i) => /^diamond_(sword|axe|pickaxe|shovel|hoe|helmet|chestplate|leggings|boots)$/.test(i.name) && (!want || i.name.includes(want.replace(/^netherite_/, ''))));
    const lack = [];
    if (!base) lack.push('алмазная вещь для улучшения');
    if (!inv().some((i) => i.name === 'netherite_upgrade_smithing_template')) lack.push('шаблон улучшения (бастионы в Незере)');
    if (!inv().some((i) => i.name === 'netherite_ingot')) lack.push('незеритовый слиток (4 обломка древних обломков + 4 золота)');
    if (lack.length) throw new Error('для незерита не хватает: ' + lack.join('; '));
    const { goals } = require('mineflayer-pathfinder');
    const st = b.findBlock({ matching: (bl) => bl.name === 'smithing_table', maxDistance: 16 });
    if (!st) throw new Error('кузнечного стола рядом нет (скрафтить: 4 доски + 2 железа)');
    if (st.position.distanceTo(b.entity.position) > 3.5) await this.goto(new goals.GoalNear(st.position.x, st.position.y, st.position.z, 2), tok, 30000);
    const win = await b.openBlock(b.blockAt(st.position));
    const at = (name) => win.slots.findIndex((s2, i) => i >= 4 && s2 && s2.name === name);
    const one = async (name, dest) => { const i = at(name); if (i < 0) throw new Error('нет ' + name); await b.clickWindow(i, 0, 0); await b.clickWindow(dest, 1, 0); await b.clickWindow(i, 0, 0); };
    try {
      await one('netherite_upgrade_smithing_template', 0); await one(base.name, 1); await one('netherite_ingot', 2);
      for (let k = 0; k < 20 && !win.slots[3]; k++) await sleep(150);
      if (!win.slots[3]) throw new Error('стол не дал результат');
      // забрать результат в свободную ячейку (шифт-клик mineflayer не делает)
      const free = win.slots.findIndex((s2, i) => i >= win.inventoryStart && !s2);
      await b.moveSlotItem(3, free >= 0 ? free : win.inventoryStart);
      await sleep(400);
      if (!b.inventory.items().some((i) => /^netherite_/.test(i.name) && i.name === base.name.replace('diamond', 'netherite')) && !win.slots.some((s2, i) => i >= win.inventoryStart && s2 && s2.name === base.name.replace('diamond', 'netherite'))) throw new Error('результат не забрался');
    } finally { try { win.close(); } catch {} }
    return `улучшил ${base.name} -> ${base.name.replace('diamond', 'netherite')}`;
  }

  // ---------------- камнерез, ткацкий станок, отделка брони (особые окна)
  async _station(name, tok) {
    const b = this.bot, { goals } = require('mineflayer-pathfinder');
    const st = b.findBlock({ matching: (bl) => bl.name === name, maxDistance: 16 });
    if (!st) throw new Error(`рядом нет ${name}`);
    if (st.position.distanceTo(b.entity.position) > 3.5) await this.goto(new goals.GoalNear(st.position.x, st.position.y, st.position.z, 2), tok, 30000);
    return b.openBlock(b.blockAt(st.position));
  }
  async _put(win, name, dest, all) {
    const b = this.bot, i = win.slots.findIndex((s2, k) => k >= win.inventoryStart && s2 && s2.name === name);
    if (i < 0) throw new Error('нет ' + name);
    if (all) return b.moveSlotItem(i, dest);
    await b.clickWindow(i, 0, 0); await b.clickWindow(dest, 1, 0); await b.clickWindow(i, 0, 0);
  }
  async _take(win, slot) {
    const free = win.slots.findIndex((s2, k) => k >= win.inventoryStart && !s2);
    await this.bot.moveSlotItem(slot, free >= 0 ? free : win.inventoryStart); await sleep(300);
  }
  /** Камнерез: из блока (stone, cobblestone...) нужное (stone_bricks, stone_slab...): перебор кнопок, пока не выйдет нужное. */
  async stonecut(a, tok) {
    const want = String(a.item || '').replace(/^minecraft:/, ''), from = String(a.from || '').replace(/^minecraft:/, '');
    const b = this.bot, src = from || (b.inventory.items().find((i) => /stone|cobble|brick|deepslate|tuff|andesite|diorite|granite|sandstone|copper|quartz|prismarine|purpur|blackstone|basalt/.test(i.name)) || {}).name;
    if (!src) throw new Error('нечего резать: нужен камень');
    const win = await this._station('stonecutter', tok);
    let made = 0;
    try {
      await this._put(win, src, 0, true);
      for (let k = 0; k < 40 && !made; k++) {
        b._client.write('enchant_item', { windowId: win.id, enchantment: k }); await sleep(150);
        const r = win.slots[1]; if (r && r.name === want) { await this._take(win, 1); made = r.count; }
      }
      await this._take(win, 0).catch(() => {});
    } finally { try { win.close(); } catch {} }
    if (!made) throw new Error(`из ${src} камнерез не делает ${want} (из камня он режет: ступени, плиты, стены, кирпичи, резной и шлифованный камень)`);
    return `камнерез: из ${src} сделал ${made} ${want}`;
  }
  /** Ткацкий станок: флаг + краситель (+ узор-предмет) -> узор номер n (0..). */
  async loom(a, tok) {
    const b = this.bot, banner = b.inventory.items().find((i) => /_banner$/.test(i.name)), dye = b.inventory.items().find((i) => /_dye$/.test(i.name) && (!a.dye || i.name.includes(a.dye)));
    if (!banner || !dye) throw new Error('нужны флаг и краситель');
    const win = await this._station('loom', tok);
    let got = '', pat = null;
    try {
      await this._put(win, banner.name, 0); await this._put(win, dye.name, 1);
      pat = b.inventory.items().find((i) => /_banner_pattern$/.test(i.name)); if (pat) await this._put(win, pat.name, 2);
      // узор по названию («крест», «ромб») или номеру; с предметом-узором (череп, цветок...) - единственный вариант 0
      const q = String(a.pattern ?? '').toLowerCase().trim();
      let idx = /^\d+$/.test(q) ? +q : LOOM.findIndex(([ru, en]) => ru === q || en === q.replace(/ /g, '_'));
      if (idx < 0) idx = LOOM.findIndex(([ru]) => q && ru.includes(q));
      if (pat) idx = 0;
      if (idx < 0) throw new Error(`не знаю узора «${q}»; умею: ${LOOM.map((x) => x[0]).join(', ')}`);
      b._client.write('enchant_item', { windowId: win.id, enchantment: idx }); await sleep(400);
      if (!win.slots[3]) throw new Error('станок не дал флаг');
      got = (/"pattern":"?(?:minecraft:)?([a-z_]+)/.exec(JSON.stringify(win.slots[3].components || '')) || [])[1];
      await this._take(win, 3);
    } finally { try { win.close(); } catch {} }
    const name = (LOOM.find((x) => x[1] === got) || [])[0] || (pat ? 'узор с предмета' : (LOOM[+a.pattern] || LOOM.find(([ru]) => ru.includes(String(a.pattern || ''))) || ['?'])[0]);
    return `флаг ${banner.name.replace('_banner', '')} с узором «${name}» цветом ${dye.name.replace('_dye', '')} готов`;
  }
  /** Отделка брони: шаблон отделки + броня + материал (железо, золото, изумруд...). */
  async trim(a, tok) {
    const b = this.bot, inv = b.inventory.items();
    const tpl = inv.find((i) => /_armor_trim_smithing_template$/.test(i.name)), arm = inv.find((i) => /_(helmet|chestplate|leggings|boots)$/.test(i.name) && (!a.item || i.name.includes(a.item)));
    const mat = inv.find((i) => /^(iron_ingot|gold_ingot|copper_ingot|netherite_ingot|diamond|emerald|lapis_lazuli|redstone|quartz|amethyst_shard|resin_brick)$/.test(i.name) && (!a.material || i.name.includes(a.material)));
    if (!tpl || !arm || !mat) throw new Error('нужны шаблон отделки, броня и материал (слиток, алмаз, изумруд...)');
    const win = await this._station('smithing_table', tok);
    try {
      await this._put(win, tpl.name, 0); await this._put(win, arm.name, 1); await this._put(win, mat.name, 2);
      for (let k = 0; k < 20 && !win.slots[3]; k++) await sleep(150);
      if (!win.slots[3]) throw new Error('стол не дал результат');
      await this._take(win, 3);
    } finally { try { win.close(); } catch {} }
    return `отделка: ${arm.name} (${tpl.name.replace('_armor_trim_smithing_template', '')}, ${mat.name})`;
  }

  // ---------------- варка зелий
  async brew(a, tok) {
    const b = this.bot, n = Math.max(1, Math.min(3, +a.count || 3));
    const want = parsePotion(a.potion || a.what);
    if (!want) throw new Error(`не знаю зелья «${a.potion || a.what}»; умею: ${Object.keys(RU).join(', ')} - обычные, долгие, сильные, взрывные, оседающие`);
    if (want.long && want.strong) throw new Error('зелье бывает либо долгим (редстоун), либо сильным (светопыль), не всё сразу');
    const chain = brewChain(want);
    const have = () => this.invCounts();
    const lack = [];
    for (const it of chain) if ((have()[it] || 0) < 1) lack.push(`${it}${WHERE[it] ? ' (' + WHERE[it] + ')' : ''}`);
    if ((have().blaze_powder || 0) < (chain.includes('blaze_powder') ? 2 : 1)) lack.push('огненный порошок для топлива (blaze_powder)');
    if ((have().glass_bottle || 0) + b.inventory.items().filter((x) => x.name === 'potion' && /water/.test(require('./guard').potionName(x))).length < n) lack.push(`бутылки (${n} шт., glass_bottle - 3 стекла)`);
    if (lack.length) throw new Error('не хватает: ' + [...new Set(lack)].join('; '));
    const { goals } = require('mineflayer-pathfinder');
    let st = b.findBlock({ matching: (bl) => bl.name === 'brewing_stand', maxDistance: 16 });
    if (!st) {
      if (!have().brewing_stand) throw new Error('варочной стойки нет рядом и с собой (скрафтить: огненный стержень + 3 булыжника)');
      await this.run([{ act: 'place', block: 'brewing_stand' }], 'стойка', 'master');
      st = b.findBlock({ matching: (bl) => bl.name === 'brewing_stand', maxDistance: 6 });
      if (!st) throw new Error('стойку поставить не вышло');
    }
    // бутылки с водой
    const water = () => b.inventory.items().filter((x) => x.name === 'potion' && /water/.test(require('./guard').potionName(x))).length;
    for (let i = 0; i < 6 && water() < n; i++) {
      const w = b.findBlock({ matching: (bl) => bl.name === 'water', maxDistance: 16 });
      if (!w) throw new Error('воды рядом нет - набрать в бутылки негде');
      if (w.position.distanceTo(b.entity.position) > 4) await this.goto(new goals.GoalNear(w.position.x, w.position.y, w.position.z, 3), tok, 30000);
      const bt = b.inventory.items().find((x) => x.name === 'glass_bottle'); if (!bt) break;
      await b.equip(bt, 'hand'); await b.lookAt(w.position.offset(0.5, 0.8, 0.5), true); b.activateItem(); await sleep(400);
    }
    if (st.position.distanceTo(b.entity.position) > 3.5) await this.goto(new goals.GoalNear(st.position.x, st.position.y, st.position.z, 2), tok, 30000);
    const win = await b.openBlock(b.blockAt(st.position));   // openContainer стойку не знает (нет в его списке окон)
    const slotOf = (pred) => win.slots.findIndex((s2, i) => i >= 5 && s2 && pred(s2));
    const putOne = async (name, dest) => { const i = slotOf((x) => x.name === name); if (i < 0) throw new Error('нет ' + name); await b.clickWindow(i, 0, 0); await b.clickWindow(dest, 1, 0); await b.clickWindow(i, 0, 0); };
    const waitBrew = async () => { for (let k2 = 0; k2 < 70; k2++) { await sleep(500); this.check(tok); if (!win.slots[3]) return; } throw new Error('варка не закончилась за 35 с'); };
    const done = [];
    try {
      if (!win.slots[4]) await putOne('blaze_powder', 4);
      for (let k2 = 0; k2 < n; k2++) if (!win.slots[k2]) { const i = slotOf((x) => x.name === 'potion' && /water/.test(require('./guard').potionName(x))); if (i >= 0) await b.moveSlotItem(i, k2); }
      for (const ing of chain) {
        if (!win.slots[4] || (win.slots[4] && win.slots[4].count < 1)) await putOne('blaze_powder', 4).catch(() => {});
        await putOne(ing, 3); await waitBrew(); done.push(ing);
      }
      for (let k2 = 0; k2 < 3; k2++) if (win.slots[k2]) { const free = win.slots.findIndex((s2, i) => i >= win.inventoryStart && !s2); if (free >= 0) await b.moveSlotItem(k2, free); }
    } finally { try { win.close(); } catch {} }
    const name = `${want.kind === 'splash' ? 'взрывное ' : want.kind === 'lingering' ? 'оседающее ' : ''}${want.long ? 'долгое ' : want.strong ? 'сильное ' : ''}${want.eff}`;
    return `сварил ${n} зелья «${name}» (${done.join(' -> ')})`;
  }

}

module.exports = { Mechanics, parsePotion, brewChain };
