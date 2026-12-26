// Навигация по настоящей форме блоков (корень проблем с ходьбой).
//
// Модуль пути mineflayer-pathfinder видит мир сеткой целых кубиков «твёрдый / пустой»: формы блока он не знает. Отсюда
// все ошибки 15-21.11: люк считался то стеной, то полом; кровать и плита «поднимали» бота на клетку; лестница под
// потолком - «пути нет»; стена из люков - проход. Каждую форму латали отдельно (house-moves.js).
//
// Здесь проходимость решается так же, как в самой игре: у каждого блока в его текущем состоянии есть «коробки
// столкновений» (открытый люк - тонкая стенка у края, закрытый - пластина снизу или сверху, кровать - 0,56 высоты,
// забор - 1,5, ступенька - две коробки). Тело бота - коробка 0,6 × 0,6 × 1,8. Шаг в соседнюю клетку проверяется
// «прогулкой»: тело по кусочкам ведётся от центра к центру, в каждой точке:
//   - опора - самая высокая верхушка коробок под телом; подъём до 0,6 - шагом (ступенька, плита, кровать, ковёр),
//     до 1,25 - прыжком (над головой должно хватить места), ниже - падение не глубже maxDropDown;
//   - тело на этой высоте ни во что не упирается (углы, стенки люков и дверей, потолок над ступенькой);
//   - тело не в воде, лаве, огне и паутине (вода - за модулем пути).
// Если мешают только деревянные дверь, калитка или люк, тело проверяет, станет ли свободно, когда их открыть или
// закрыть, и только тогда откроет по пути (так модуль пути открывает калитки). Копание, мостки, вода и лестницы-лианы
// остаются за модулем пути: его ходы с ломанием и стройкой, вертикальные и водные не трогаем.
const Move = require('mineflayer-pathfinder/lib/move');
const { Vec3 } = require('vec3');

// прыжок: вершина 1,252 держится один такт, и на ступеньку 1,25 (снег в 3 слоя на блоке) тело не попадает (fuzz_nav, 22.12)
const HALF = 0.3, H = 1.8, STEP = 0.6, JUMP = 1.2, EPS = 1e-3;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const OPENABLE = /(_door|_fence_gate|_trapdoor)$/;
const BAD = /^(water|lava|fire|soul_fire|cobweb|bubble_column|sweet_berry_bush|powder_snow)$/;

const { surfaceCost } = require('./surface');
const windlift = require('./windlift');
const bounce = require('./bounce');

const CLIMBABLE = /^(ladder|vine|scaffolding|twisting_vines|twisting_vines_plant|weeping_vines|weeping_vines_plant|cave_vines|cave_vines_plant)$/;
/**
 * Свободное место в столбе (x, z) на высотах y0..y1 с учётом тонких стенок - лестница, створка открытого люка: середина
 * и запас по каждой оси (сколько тело может отойти от середины и не задеть стенку). Открытый люк с одной стороны и
 * лестница с другой оставляют 0,625 бл. при теле 0,6 - запас 1 см.
 */
function freeSpan(blockAt, x, z, y0, y1) {
  let x0 = 0, x1 = 1, z0 = 0, z1 = 1;
  for (let y = y0; y <= y1; y++) {
    const b = blockAt(new Vec3(x, y, z));
    if (!b || !b.shapes) continue;   // не по boundingBox: у снега в 2-8 слоёв он «empty», а тело на нём стоит
    for (const sh of b.shapes) {
      if (sh[4] - sh[1] < 0.5) continue;   // плоское (закрытый люк, плита) - пол или потолок, не стенка
      const w = sh[3] - sh[0], d = sh[5] - sh[2];
      if (w <= 0.5 && d >= 0.99) { if (sh[0] <= 0.001) x0 = Math.max(x0, sh[3]); else if (sh[3] >= 0.999) x1 = Math.min(x1, sh[0]); }
      else if (d <= 0.5 && w >= 0.99) { if (sh[2] <= 0.001) z0 = Math.max(z0, sh[5]); else if (sh[5] >= 0.999) z1 = Math.min(z1, sh[2]); }
    }
  }
  return { cx: x + (x0 + x1) / 2, cz: z + (z0 + z1) / 2, sx: (x1 - x0 - 2 * HALF) / 2, sz: (z1 - z0 - 2 * HALF) / 2 };
}
/**
 * Помощь в узком лазе по вертикали - одно правило для тела (nav-вниз) и для модели проверки (test/navlib.js):
 * - вниз или вверх в тесном столбе: держать тело в середине свободного места (поправка скоростью до 0,06, как игрок
 *   подруливает), иначе тело встаёт на ребро створки открытого люка (shaft_test «два люка», 06.12);
 * - вверх, а клетка у ног не лестница (люк, повёрнутый не как лестница под ним, - по нему не лезут), под ногами
 *   лестница: как игрок - прижаться к стене с лестницей, встать на её верх и прыгнуть до следующей.
 * e - тело (position, velocity, onGround), m - клетка цели шага. Возвращает клавиши { forward, jump } или null.
 */
function shaftAssist(blockAt, e, m) {
  const p = e.position, fy = Math.floor(p.y + EPS);
  // клетка шага - floor: у живого пути точки уже x.5 (у модели - целые). С m.x + 0,5 середина лаза выходила на границе
  // клеток, и тело прижимало к 210,0 над шахтой с отпущенным «вперёд» - висяк входа в секретную комнату (14.12)
  const mx = Math.floor(m.x), mz = Math.floor(m.z), mcx = mx + 0.5, mcz = mz + 0.5;
  if (Math.abs(mcx - p.x) > 0.45 || Math.abs(mcz - p.z) > 0.45) return null;   // не над столбом цели
  const up = m.y > p.y + 0.3, down = m.y < p.y - 0.3;
  if (!up && !down) return null;
  const nameAt = (y) => ((blockAt(new Vec3(mx, y, mz)) || {}).name || '');
  // только лаз: не в воде (там гребок и нырок, 07.12: в канале у плиты секретной комнаты подруливание мешало нырнуть,
  // вход 2 из 6) и в столбе есть лестница или люк
  if (e.isInWater) return null;
  let shaft = false; for (let y = Math.min(fy, m.y) - 1; y <= Math.max(fy, m.y) + 1 && !shaft; y++) { const n = nameAt(y); if (CLIMBABLE.test(n) || /_trapdoor$/.test(n)) shaft = true; }
  if (!shaft) return null;
  const ladderBelow = blockAt(new Vec3(mx, fy - 1, mz));
  // только когда выше в этом столбе снова лестница (лезем к ней через люк), а не обычный шаг вверх с верха лестницы
  let ladAbove = false; for (let y = fy + 1; y <= m.y; y++) if (CLIMBABLE.test(nameAt(y))) ladAbove = true;
  if (up && ladAbove && !CLIMBABLE.test(nameAt(fy)) && ladderBelow && ladderBelow.name === 'ladder') {
    const W = { north: [0, 1], south: [0, -1], east: [-1, 0], west: [1, 0] }[ladderBelow.getProperties().facing];
    if (W) {
      // к стене с лестницей: ступенька лестницы - 0,19 бл. у стены, тело должно её задеть, чтобы на неё встать
      const tx = mcx + W[0] * 0.33, tz = mcz + W[1] * 0.33;
      e.velocity.x = Math.max(-0.06, Math.min(0.06, (tx - p.x) * 0.6)); e.velocity.z = Math.max(-0.06, Math.min(0.06, (tz - p.z) * 0.6));
      return { forward: false, jump: true };
    }
  }
  const sp = freeSpan(blockAt, mx, mz, Math.min(fy, m.y) - 1, Math.max(fy, m.y) + 1);
  // не тесно - как раньше. В пустом столбе запас 0,2 (1 - 0,6 тела, пополам); тесно - стенка забрала больше 0,1
  // (07.12: порог стоял 0,25 - выше любого запаса, подруливание включалось на каждом шаге вверх-вниз)
  if (sp.sx >= 0.1 && sp.sz >= 0.1) return null;
  const ax = Math.max(0, sp.sx - 0.005), az = Math.max(0, sp.sz - 0.005);
  if (Math.abs(p.x - sp.cx) > ax) e.velocity.x = Math.max(-0.06, Math.min(0.06, (sp.cx - p.x) * 0.6));
  if (Math.abs(p.z - sp.cz) > az) e.velocity.z = Math.max(-0.06, Math.min(0.06, (sp.cz - p.z) * 0.6));
  return { forward: false, jump: up };
}

function install(mv, bot) {
  // лианы - лестница, как в игре (в модуле пути строка с лианами закомментирована: по лианам на корабль не лез, 22.11)
  for (const n of ['vine', 'weeping_vines', 'weeping_vines_plant', 'twisting_vines', 'twisting_vines_plant', 'cave_vines', 'cave_vines_plant']) { const r = mv.bot.registry.blocksByName[n]; if (r) mv.climbables.add(r.id); }
  const base = mv.getNeighbors.bind(mv);
  const Block = require('prismarine-block')(mv.bot.registry);
  const cache = new Map();   // коробки блока по координатам; сбрасывается раз в 3 с и при изменении блока
  let cacheAt = 0, ox = 0, oz = 0;   // числовой ключ кэша - от точки отсчёта (строки в 5 раз медленнее)
  // чанк не загружен - блок из кэша проходимости (passcache.js, как у Baritone): путь через то, что видела раньше
  const fakes = {};
  const fake = (name, x, y, z) => { const f = Object.create(fakes[name] || (fakes[name] = Block.fromStateId(mv.bot.registry.blocksByName[name].defaultState, 0))); f.position = new Vec3(x, y, z); return f; };
  const blk = (x, y, z) => {
    const real = mv.bot.blockAt(new Vec3(x, y, z), false);
    if (real || !mv.passCache) return real;
    const c = mv.passCache.get(mv.passDim ? mv.passDim() : 'overworld', x, y, z);
    return c === undefined ? null : fake(['air', 'water', 'stone', 'lava'][c], x, y, z);
  };

  // Калитка, дверь, люк, за которыми заперты жители или скот (загон, палатка торговца, ячейка трейдхолла): открывать
  // в последнюю очередь - путь в обход дешевле на 40 шагов (23.11, владелец: «приоритет не заходить и не открывать,
  // если они заперты и выйти не могут, а открытие поможет им выйти; не помогает - пусть ходит»). Заперты ли - заливка
  // по клеткам от каждого существа рядом при закрытой калитке: упёрлась в 250 клеток - вольер не замкнут, неважно.
  const PENNED = /^(villager|wandering_trader|cow|sheep|pig|chicken|horse|donkey|mule|goat|rabbit|llama|trader_llama|mooshroom|camel|turtle|armadillo|sniffer|fox|cat|parrot|axolotl|frog|iron_golem)$/;
  const penCache = new Map();
  const solidAt = (x, y, z) => { const k = blk(x, y, z); return k ? k.boundingBox === 'block' : false; };
  const UNJUMP = /fence|wall|_gate|_bars|glass_pane|_door|trapdoor/;
  function confined(gx, gy, gz) {
    const mobs = Object.values(mv.bot.entities).filter((e) => e.position && PENNED.test(e.name || '') && Math.abs(e.position.y - gy) < 3 && Math.hypot(e.position.x - gx - 0.5, e.position.z - gz - 0.5) < 9).slice(0, 6);
    if (!mobs.length) return false;
    for (const e of mobs) {
      const y = Math.floor(e.position.y + 0.01), sx = Math.floor(e.position.x), sz = Math.floor(e.position.z);
      // клетка проходима для существа: на уровне ног пусто, либо блок высотой 1, через который прыгают (не забор)
      const pass = (x, z) => {
        if (x === gx && z === gz) return false;   // калитка закрыта
        const f = blk(x, y, z); if (!f) return true;   // не загружено - считать открытым (не запертым)
        if (f.boundingBox !== 'block') return !solidAt(x, y + 1, z);
        return !UNJUMP.test(f.name) && !solidAt(x, y + 1, z) && !solidAt(x, y + 2, z);
      };
      const seen = new Set([sx + ',' + sz]), q = [[sx, sz]];
      let touches = false, open = false;
      while (q.length) {
        const [x, z] = q.shift();
        if (Math.abs(x - gx) + Math.abs(z - gz) === 1) touches = true;
        if (seen.size > 250) { open = true; break; }
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const k = (x + dx) + ',' + (z + dz);
          if (seen.has(k) || !pass(x + dx, z + dz)) continue;
          seen.add(k); q.push([x + dx, z + dz]);
        }
      }
      if (!open && touches) return true;
    }
    return false;
  }
  function penPenalty(list) {
    let p = 0;
    for (const g of list || []) {
      if (!g.want) continue;   // закрыть - не мешает
      const k = g.x + ',' + g.y + ',' + g.z, c = penCache.get(k);
      if (c && Date.now() - c.at < (c.v ? 20000 : 3000)) { p = Math.max(p, c.v); continue; }   // «никого» - ненадолго: существа подгружаются позже блоков
      let v = 0; try { v = confined(g.x, g.y, g.z) ? 40 : 0; } catch {}
      penCache.set(k, { at: Date.now(), v }); p = Math.max(p, v);
    }
    return p;
  }
  mv._penPenalty = penPenalty;

  // мебель и крыша (см. цену шага)
  const FURN = /_stairs$|_slab$|_trapdoor$|_fence$|_wall$|^(barrel|chest|trapped_chest|ender_chest|crafting_table|smithing_table|fletching_table|cartography_table|loom|stonecutter|grindstone|anvil|chipped_anvil|damaged_anvil|lectern|composter|cauldron|water_cauldron|lava_cauldron|brewing_stand|enchanting_table|furnace|blast_furnace|smoker|bookshelf|chiseled_bookshelf|decorated_pot|flower_pot|.*_bed|.*_shulker_box|shulker_box|jukebox|note_block|beehive|bell|.*_banner|scaffolding)$/;
  function roofedAt(x, y, z) { for (let dy = 2; dy <= 12; dy++) { const k = blk(x, y + dy, z); if (k && k.boundingBox === 'block') return true; } return false; }
  // пролёт лестницы: рядом ступень или полублок на уровень выше или ниже (стулья и диваны стоят на одном уровне с полом)
  function flight(x, sy, z, name) {
    if (!/_stairs$|_slab$/.test(name)) return false;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const dy of [1, -1]) {
      const k = blk(x + dx, sy + dy, z + dz);
      if (k && /_stairs$|_slab$/.test(k.name)) return true;
      if (dy === 1 && k && k.boundingBox === 'block' && !FURN.test(k.name)) { const a1 = blk(x + dx, sy + 2, z + dz); if (a1 && a1.boundingBox === 'empty') return true; }   // ступень к полу второго этажа
    }
    return false;
  }

  function shapesOf(b, x, y, z) {
    const r = [];
    // по форме, а не по boundingBox: снег в 2-8 слоёв там «empty», а держит тело (roof_test, 22.12)
    if (b && b.shapes) for (const s of b.shapes) r.push({ x0: x + s[0], y0: y + s[1], z0: z + s[2], x1: x + s[3], y1: y + s[4], z1: z + s[5] });
    return r;
  }
  /** Блок в клетке: коробки столкновений (в мировых координатах), можно ли открыть рукой, опасен ли. */
  function cell(x, y, z) {
    const n = ((x - ox + 1048576) * 2097152 + (z - oz + 1048576)) * 1024 + (y + 512);
    let c = cache.get(n);
    if (c) return c;
    const b = blk(x, y, z);
    c = { k: `${x},${y},${z}`, at: [x, y, z], boxes: shapesOf(b, x, y, z), open: !!(b && OPENABLE.test(b.name) && !/^iron_/.test(b.name)), bad: !!(b && (BAD.test(b.name) || mv.blocksToAvoid.has(b.type))), b };
    cache.set(n, c);
    return c;
  }
  /** Клетка - вода (или в воде: водоросли, пузыри, затопленное без коробки). */
  function waterAt(x, y, z) {
    const b = blk(x, y, z);
    if (!b) return false;
    if (/^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/.test(b.name)) return true;
    try { return b.boundingBox === 'empty' && b.getProperties && b.getProperties().waterlogged === true; } catch { return false; }
  }
  /** Коробки блока, если его открыть/закрыть (для дверей, калиток, люков; двери - обе половины). */
  function flipped(c) {
    if (c.flip) return c.flip;
    const pr = c.b.getProperties();
    const nb = Block.fromProperties(c.b.name, { ...pr, open: !(pr.open === true || pr.open === 'true') }, 0);
    c.flip = shapesOf(nb, ...c.at);
    return c.flip;
  }
  const boxesAt = (x, y, z, flip) => { const c = cell(x, y, z); return flip && flip.has(c.k) ? flipped(c) : c.boxes; };
  /** Есть ли у двери вторая половина, которую открывают вместе с этой: она тоже «перевёрнута». */
  function pairKey(c) { if (!/_door$/.test(c.b.name)) return null; const h = c.b.getProperties().half; return `${c.at[0]},${c.at[1] + (h === 'lower' ? 1 : -1)},${c.at[2]}`; }

  /** Блоки, которые пересекает тело с ногами на высоте fy в точке (px, pz). Возвращает клетки-помехи и опасность. */
  function body(px, fy, pz, flip, h = H) {
    const hit = [];
    let bad = false;
    for (let x = Math.floor(px - HALF + EPS); x <= Math.floor(px + HALF - EPS); x++)
      for (let z = Math.floor(pz - HALF + EPS); z <= Math.floor(pz + HALF - EPS); z++)
        for (let y = Math.floor(fy + EPS); y <= Math.floor(fy + h - EPS); y++) {
          const c = cell(x, y, z);
          // опасное (вода, лава, огонь...) - только там, где тело реально стоит: на грядке ноги на 64,94, и клетка
          // яруса грядок с поливочной водой рядом не «тело в воде» (22.11: на поле все шаги отбрасывались)
          if (c.bad && y + 1 - fy > 0.2) bad = true;
          for (const q of (flip && flip.has(c.k) ? flipped(c) : c.boxes))
            if (q.x0 < px + HALF - EPS && q.x1 > px - HALF + EPS && q.z0 < pz + HALF - EPS && q.z1 > pz - HALF + EPS && q.y0 < fy + h - EPS && q.y1 > fy + EPS) { hit.push(c); break; }
        }
    return { hit, bad };
  }
  /** Верхушки коробок под телом в точке (px, pz) от bottom до top, по убыванию: на что можно встать.
   *  В столбике ниже первой верхушки не выше stop (на неё встают шагом) не смотрим: ниже неё не встать. */
  function tops(px, pz, top, bottom, flip, stop = top) {
    const r = [];
    // ширина опоры под телом по каждой верхушке (для прыжка: на ребро люка или двери 0,19 не запрыгнуть)
    tops.wide = new Map();
    const x0 = Math.floor(px - HALF + EPS), x1 = Math.floor(px + HALF - EPS), z0 = Math.floor(pz - HALF + EPS), z1 = Math.floor(pz + HALF - EPS);
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++)
        col: for (let y = Math.floor(top); y >= Math.floor(bottom) - 1; y--) {
          const c = cell(x, y, z), bx = flip && flip.has(c.k) ? flipped(c) : c.boxes;
          let low = false;
          for (const q of bx)
            if (q.y1 <= top + EPS && q.y1 >= bottom - EPS && q.x0 < px + HALF - EPS && q.x1 > px - HALF + EPS && q.z0 < pz + HALF - EPS && q.z1 > pz - HALF + EPS) {
              if (!r.some((v) => Math.abs(v - q.y1) < EPS)) r.push(q.y1);
              const ox = q.x1 - q.x0, oz = q.z1 - q.z0;   // размер самой опоры (ребро люка, двери - 0,19)
              const kk = Math.round(q.y1 * 1e4), w0 = tops.wide.get(kk) || [0, 0];
              tops.wide.set(kk, [Math.max(w0[0], ox), Math.max(w0[1], oz)]);
              if (q.y1 <= stop + EPS) low = true;
            }
          if (low) break col;
        }
    return r.length > 1 ? r.sort((a, b) => b - a) : r;
  }
  /** Высота ног, стоящих в точке (px, pz) не выше top: самая высокая опора. */
  const support = (px, pz, top, bottom, flip) => { const t = tops(px, pz, top, bottom, flip); return t.length ? t[0] : null; };

  /** Пол под ногами не даёт прыгнуть: мёд. */
  const noJumpFloor = (px, feet, pz) => { const k = mv.bot.blockAt(new Vec3(Math.floor(px), Math.floor(feet - 0.01), Math.floor(pz)), false); return !!(k && k.name === 'honey_block'); };
  /** «Прогулка» телом от (sx, sz) с высоты ног fy к центру (tx, tz). Итог: высота ног в конце, помехи, прыжок. */
  /** Как глубоко спрыгнуть: без урона - 3 блока, а с запасом здоровья - глубже (mv.navFall задаёт тело), как игрок за другом. */
  const fallMax = () => Math.max(mv.maxDropDown, mv.navFall ? mv.navFall() : 0);
  function walk(sx, fy, sz, tx, tz, flip, h = H) {
    const bd = (x, y, z, f) => body(x, y, z, f, h);
    // шаг 0,25: тело шириной 0,6 перекрывает соседние точки, тонкая стенка (люк 0,19) между ними не проскочит
    const n = Math.ceil(Math.hypot(tx - sx, tz - sz) / 0.25);
    let feet = fy, jumped = false, px = sx, pz = sz;
    const hit = new Map();
    const add = (r) => { for (const c of r.hit) hit.set(c.k, c); return r.bad; };
    for (let i = 1; i <= n; i++) {
      const nx = sx + (tx - sx) * i / n, nz = sz + (tz - sz) * i / n;
      // опора: шагом - любая до 0,6; прыжком (до 1,25) - только если телу там и над местом толчка хватает места,
      // иначе это не опора, а помеха на уровне груди или головы (люк в проёме, полка, край крыши)
      let s = null, jump = false;
      for (const t of tops(nx, nz, feet + JUMP, feet - fallMax() - 0.01, flip, feet + STEP)) {
        if (t <= feet + STEP + EPS) { s = t; break; }
        if (jumped || h < H) continue;   // присев и лёжа не прыгают (потолок над головой)
        // с медового блока толком не прыгнуть (прыжок вдвое ниже) - только шаг (22.11: стояла на мёде и прыгала на блок вверх
        // без конца - «застряла в пекарне»)
        if (noJumpFloor(px, feet, pz)) continue;
        // прыгать - только на опору шириной от 0,25 в обе стороны (не на ребро открытого люка или двери 0,19:
        // физика так не прыгает - 22.11 случайные миры)
        const wd = tops.wide.get(Math.round(t * 1e4)) || [0, 0];
        if (wd[0] < 0.25 || wd[1] < 0.25) continue;
        if (!bd(px, t, pz, flip).hit.length && !bd(nx, t, nz, flip).hit.length) { s = t; jump = true; break; }
      }
      if (s === null) return null;                          // пропасть глубже допустимого
      if (jump) jumped = true;
      // шаг вверх (без прыжка) - как физика бота (prismarine-physics): тело сначала поднимается на высоту шага,
      // насколько пускает потолок над ним, потом идёт вперёд. Впереди потолок ниже - упирается головой, хотя
      // по высоте помещается (22.11 случайные миры: коврик или люк в полу под низким потолком соседней клетки)
      if (!jump && s > feet + EPS) {
        let up = 0;
        for (const d of [STEP, 0.5, 0.4, 0.3, 0.2, 0.1, s - feet]) if (d >= s - feet - EPS && !bd(px, feet + d, pz, flip).hit.length) { up = d; break; }
        if (!up || bd(nx, feet + up, nz, flip).hit.length) { add({ hit: bd(nx, feet + up || s, nz, flip).hit, bad: false }); if (!hit.size) return null; }
      }
      if (s < feet - EPS) for (let y = feet - 1; y > s; y -= 1) if (add(bd(nx, y, nz, flip))) return null;   // столб падения
      feet = s; px = nx; pz = nz;
      if (add(bd(nx, feet, nz, flip))) return null;
    }
    return { feet, jumped, hit: [...hit.values()] };
  }

  // ---- Паркур: прыжок с разбега через яму. Ход появляется, только если физика самой игры (prismarine-physics -
  // ей же ходит бот) подтверждает, что тело с места, разбежавшись внутри своей клетки и оттолкнувшись у края,
  // приземлится в нужной клетке. Над лавой и пропастью (глубже maxDropDown) не прыгает.
  const LEAP_AT = 0.62;   // толчок, когда центр тела прошёл столько от центра клетки к краю
  let physics = null;
  /** Управление прыжком (одно для проверки и для тела): разбег, толчок у края, в воздухе над целью - тормоз. */
  function leapControl(pos, onGround, lp, tx, tz) {
    const prog = (pos.x - lp.from[0]) * lp.dx + (pos.z - lp.from[1]) * lp.dz;
    const over = ((pos.x - tx) * lp.dx + (pos.z - tz) * lp.dz) > -0.5;   // уже над целевой клеткой
    const brake = !onGround && prog > LEAP_AT && over;
    return { forward: !brake, back: brake, left: false, right: false, sprint: lp.sprint && !brake, sneak: false, jump: onGround && prog >= LEAP_AT };
  }
  /** Проверка физикой игры: с места, шагом или бегом. Возвращает true/false для режима lp.sprint. */
  function simLeap(sy, lp, tx, ty, tz) {
    try {
      const { Physics, PlayerState } = require('prismarine-physics');
      const world = { getBlock: (p) => mv.bot.blockAt(new Vec3(p.x, p.y, p.z), false) };
      physics = physics || Physics(mv.bot.registry, world);
      const e = { position: new Vec3(lp.from[0], sy, lp.from[1]), velocity: new Vec3(0, 0, 0), onGround: true, isInWater: false, isInLava: false, isInWeb: false, isCollidedHorizontally: false, isCollidedVertically: false, elytraFlying: false, yaw: Math.atan2(-lp.dx, -lp.dz), pitch: 0, effects: {}, attributes: {} };
      const fake = { entity: e, version: mv.bot.version, jumpTicks: 0, jumpQueued: false, fireworkRocketDuration: 0, game: {}, inventory: { slots: [] }, registry: mv.bot.registry };
      let air = false;
      for (let t = 0; t < 40; t++) {
        const st = new PlayerState(fake, leapControl(e.position, e.onGround, lp, tx, tz));
        physics.simulatePlayer(st, world); st.apply(fake);
        if (e.position.y < sy - 2.5) return false;
        const prog = (e.position.x - lp.from[0]) * lp.dx + (e.position.z - lp.from[1]) * lp.dz;
        if (!e.onGround && prog >= 0.5) air = true;
        if (air && e.onGround) return Math.floor(e.position.x) === Math.floor(tx) && Math.floor(e.position.z) === Math.floor(tz) && Math.floor(e.position.y + 1e-3) === ty;
      }
    } catch { return false; }
    return false;
  }
  const leapCache = new Map();
  // Прыжки, что только что сорвались (тело упало в яму): 3 мин не предлагать, путь - в обход. 28.11 у дома: один и тот же
  // прыжок не удавался, модуль пути через 3,5 с строил его снова, и так 90 с - «прыгает в стену»
  const leapFail = (bot && (bot._navLeapFail = bot._navLeapFail || new Map())) || new Map();
  function leaps(node, fy, out, seen) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      // первая клетка - яма (опоры на уровне ног нет), иначе это обычный шаг
      // (спуск на блок - обычный шаг: яма - это где пола нет и на 1,2 ниже)
      const s1 = support(node.x + dx + 0.5, node.z + dz + 0.5, fy + 0.6, fy - 1.2);
      // промежуток с полом на блок ниже, а за ним выше или вровень (с листвы на бревно через щель, 22.11): игрок прыгает
      // сразу, а шаг вниз и потом вверх на 2 - невозможно; такой прыжок - только на 2 клетки и не ниже исходной высоты
      const shallow = s1 !== null && s1 < fy - 0.9;
      if (s1 !== null && !shallow) continue;
      for (let k = 2; k <= (shallow ? 2 : 4); k++) {
        const nx = node.x + dx * k, nz = node.z + dz * k;
        // клетки ямы: что под ними (лава - нельзя, дна в пределах maxDropDown нет - пропасть, нельзя)
        let bad = false;
        for (let i = 1; i < k && !bad; i++) {
          const gx = node.x + dx * i, gz = node.z + dz * i;
          if (i > 1 && support(gx + 0.5, gz + 0.5, fy + 0.6, fy - 0.5) !== null) { bad = true; break; }
          const floor = support(gx + 0.5, gz + 0.5, fy - 0.5, fy - mv.maxDropDown - 1);
          if (floor === null) bad = true;
          for (let y = Math.floor(fy) - 1; y >= Math.floor(fy) - 4 && !bad; y--) if (cell(gx, y, gz).bad) bad = true;
        }
        if (bad) break;
        const f = support(nx + 0.5, nz + 0.5, fy + 1.0, fy - 1.0);
        if (f === null) continue;
        if (shallow && f < fy - 0.1) continue;
        const ny = Math.floor(f + EPS);
        // на месте приземления стоит игрок или моб - не прыгать в него (22.11: прыгал туда, где стоял хозяин)
        try { if (mv.getNumEntitiesAt && mv.getNumEntitiesAt(new Vec3(nx, ny, nz), 0, 0, 0) > 0) continue; } catch {}
        const key = `${node.x},${node.y},${node.z}>${nx},${ny},${nz}`;
        if (seen.has(`${nx},${ny},${nz}`)) break;
        if (Date.now() - (leapFail.get(key) || 0) < 180000) continue;
        let lp = leapCache.get(key);
        if (lp === undefined) {
          lp = null;
          for (const sprint of [false, true]) {   // сначала шагом (короткий прыжок), не вышло - с бегом
            const t = { from: [node.x + 0.5, node.z + 0.5], dx, dz, sprint };
            if (simLeap(fy, t, nx + 0.5, ny, nz + 0.5)) { lp = t; break; }
          }
          leapCache.set(key, lp); if (leapCache.size > 5000) leapCache.clear();
        }
        if (!lp) continue;
        const m = new Move(nx, ny, nz, node.remainingBlocks, k + 3 + (f > fy ? 1 : 0), [], []);
        m.feet = f; m.cell = [nx, nz]; m.leap = lp; m.leapKey = key; m.leapFy = fy;
        seen.add(`${nx},${ny},${nz}`); out.push(m);
        break;   // ближайшая достижимая посадка
      }
    }
  }

  // сбой своей навигации - не роняет поиск пути: ходы модуля пути по-старому, сбой считается (health.js)
  // Плавание под водой (22.11: «только над водой плавает, а под водой не может»): модуль пути под воду не ходит совсем
  // («dont go underwater»). Здесь ходы сквозь толщу воды во все стороны и вверх-вниз; ведёт их swim.js (рывком, в позе
  // плавания), воздух кончается - всплывает. Глубже поверхности - дороже, чтобы без нужды не нырял.
  // Вниз по лестнице на суше (23.11: второй этаж, лаз с лестницей в полу - ходил вокруг дыры). Столб лестницы под ногами
  // или рядом - сойти в него и спуститься до пола. Ведёт обычная ходьба: в столбе лестницы тело само сползает вниз
  /**
   * Боковой шаг у лестницы: не стоит ли на грани между клетками створка открытого люка, двери или калитки (своя клетка тоже).
   * Тело ростом выше шага 0,6 сквозь неё не пройдёт. Мешает - вернуть, что переключить; переключить не поможет - false, чисто - null.
   * 24.12, игра: открытый люк у верха лестницы, путь вёл сквозь створку, и бот минуту стоял у неё.
   */
  function leafBetween(x0, z0, x1, z1, y) {
    const hits = new Map(), at = (t, flip) => body(x0 + 0.5 + (x1 - x0) * t, y + STEP, z0 + 0.5 + (z1 - z0) * t, flip, H - STEP).hit;
    const T = [0, 0.25, 0.5, 0.75, 1];
    for (const t of T) for (const c of at(t)) if (c.open) hits.set(c.k, c);
    if (!hits.size) return null;
    const flip = new Set(hits.keys()); for (const c of hits.values()) { const p = pairKey(c); if (p) flip.add(p); }
    if (hits.size > 2 || T.some((t) => at(t, flip).some((c) => c.open))) return false;
    return [...hits.values()].map((c) => { const o = c.b.getProperties().open; return { x: c.at[0], y: c.at[1], z: c.at[2], want: !(o === true || o === 'true') }; });
  }
  function ladderDownMoves(node, have) {
    const out = [];
    const CL = /^(vine|ladder|weeping_vines|twisting_vines|cave_vines|cave_vines_plant|weeping_vines_plant|twisting_vines_plant|scaffolding)$/;
      // вниз по лестнице (23.11: второй этаж, спуск лазом с лестницей - ходил вокруг дыры): столб лестницы под ногами или
      // рядом в проёме - сойти в него и спуститься до пола, сколько бы этажей
      for (const [ax, az] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = node.x + ax, z = node.z + az;
        if ((ax || az) && (cell(x, node.y, z).boxes.length || cell(x, node.y + 1, z).boxes.length) && !CL.test((blk(x, node.y, z) || {}).name || '')) continue;
        let y = node.y - 1;
        const isCL = (yy) => CL.test((blk(x, yy, z) || {}).name || '');
        // люк над лестницей (лаз в полу закрыт люком, 23.11 секретная комната): открыть и спускаться
        const hb = blk(x, y, z), hatch = hb && /_trapdoor$/.test(hb.name) && !/^iron_/.test(hb.name) && isCL(y - 1) ? y : null;
        // над верхом лестницы бывает 1-2 пустых блока (лестница не доведена до пола) - спрыгнуть в столб
        if (!CL.test((blk(x, y, z) || {}).name || '') && !CL.test((blk(x, node.y, z) || {}).name || '') && hatch === null) {
          if (!cell(x, y, z).boxes.length && (isCL(y - 1) || (!cell(x, y - 1, z).boxes.length && isCL(y - 2)))) { /* дальше - как обычно */ } else continue;
        }
        let n = 0;
        // лестница - тонкая рамка, тоже «boxes»: считать пустой. Пол - твёрдое и не лестница
        const free = (yy) => yy === hatch || isCL(yy) || !cell(x, yy, z).boxes.length;
        while (n < 40 && free(y) && free(y - 1)) { y--; n++; }
        if (n < 1 || !free(y) || cell(x, y - 1, z).bad || !cell(x, y - 1, z).boxes.length) continue;
        const k = `${x},${y},${z}`; if (have.has(k)) continue;
        const leaf = ax || az ? leafBetween(node.x, node.z, x, z, node.y) : null; if (leaf === false) continue;
        have.add(k); const m = new Move(x, y, z, node.remainingBlocks, 2 + n * 0.6 + (hatch !== null ? 1 : 0) + (leaf ? 1 : 0), [], []);
        if (hatch !== null || leaf) m.opens = [...(leaf || []), ...(hatch !== null ? [{ x, y: hatch, z, want: true }] : [])];
        out.push(m);
      }
    // верх лестницы (выше лестницы нет): прыжком на пол рядом - на уровне ног, +1 или +2 (встать на верх лестницы и
    // прыгнуть, 23.11 приём владельца). Без этого путь вёл в пустую клетку над лестницей - тело там не держится
    {
      const here = blk(node.x, node.y, node.z);
      if (here && /^(ladder|vine|twisting_vines|twisting_vines_plant|weeping_vines|weeping_vines_plant|cave_vines|cave_vines_plant)$/.test(here.name)) {
        const above = blk(node.x, node.y + 1, node.z);
        // сойти вбок - не только с верха, а с любой ступеньки, где рядом пол (палуба посередине мачты, 23.11)
        const topHere = !(above && CL.test(above.name));
        if (true) {
          for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const ly of [node.y, node.y + 1, node.y + 2]) {   // и на том же уровне - шаг с лестницы на палубу
            const x = node.x + ax, z = node.z + az;
            const fl = cell(x, ly - 1, z);
            const roomy = (c) => !c.boxes.length || /ladder|vine|_button$|torch|_sign$|carpet|pressure_plate|^lever$/.test((c.b || {}).name || '');
            const flatHatch = (c) => openHatch(c) && c.b.getProperties().half === 'bottom';   // закрыть - ляжет на пол ступенькой 0,19
            if (!fl.boxes.length || fl.bad || openHatch(fl) || CL.test((fl.b || {}).name || '') || !(roomy(cell(x, ly, z)) || flatHatch(cell(x, ly, z))) || !roomy(cell(x, ly + 1, z))) continue;
            if (ly === node.y + 2 && (!topHere || (cell(node.x, node.y + 2, node.z).boxes.length && !openHatch(cell(node.x, node.y + 2, node.z))))) continue;   // +2 - только прыжком с верха   // низко над головой - не прыгнуть
            const k = `${x},${ly},${z}`; if (have.has(k)) continue;
            const leaf = leafBetween(node.x, node.z, x, z, ly); if (leaf === false) continue;
            have.add(k); const m = new Move(x, ly, z, node.remainingBlocks, leaf ? 3.5 : 2.5, [], []); m.ladderTop = true; if (leaf) { m.opens = leaf; m.feet = ly + (openHatch(cell(x, ly, z)) ? 0.1875 : 0); m.cell = [x, z]; } out.push(m);
            break;
          }
        }
      }
    }
    // водяной лифт (пузырьковый столб): над песком душ - несёт вверх, над магмой - тянет вниз. Войти в столб (своя клетка
    // или соседняя) и ехать до конца: вверх - к верхней клетке воды под воздухом, вниз - до дна
    const bub = (x, y, z) => { const k = blk(x, y, z); return k && k.name === 'bubble_column' ? (k.getProperties().drag === true || k.getProperties().drag === 'true' ? 'down' : 'up') : null; };
    for (const [ax, az] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = node.x + ax, z = node.z + az;
      for (const yy of [node.y, node.y - 1]) {
        const d = bub(x, yy, z); if (!d) continue;
        if ((ax || az) && (cell(x, node.y + 1, z).boxes.length)) continue;
        let y = yy, n = 0;
        if (d === 'up') { while (n < 60 && bub(x, y + 1, z) === 'up') { y++; n++; } if (cell(x, y + 1, z).boxes.length) continue; }
        else { while (n < 60 && bub(x, y - 1, z) === 'down') { y--; n++; } }
        if (n < 2) continue;
        const k = `${x},${y},${z}`; if (have.has(k)) continue;
        have.add(k); const m = new Move(x, y, z, node.remainingBlocks, 2 + n * 0.15, [], []); m.swim = true; m.lift = d; out.push(m);
        break;
      }
    }
    // мягкое приземление: блок слизи - с любой высоты; сено, мёд - до 12 бл. (урон сильно меньше); рыхлый снег - до 8
    for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = node.x + ax, z = node.z + az;
      if (cell(x, node.y, z).boxes.length || cell(x, node.y + 1, z).boxes.length) continue;
      let y = node.y - 1, n = 0;
      while (n < 60 && !cell(x, y, z).boxes.length && !waterAt(x, y, z)) { y--; n++; }
      const land = blk(x, y, z);
      if (!land || n < 4) continue;
      const max = /^slime_block$/.test(land.name) ? 60 : /^(hay_block|honey_block)$/.test(land.name) ? 12 : /^powder_snow$/.test(land.name) ? 8 : 0;
      if (!max || n > max) continue;
      const ly = /^powder_snow$/.test(land.name) ? y : y + 1;
      if (cell(x, ly, z).boxes.length && !/^powder_snow$/.test(land.name)) continue;
      const k = `${x},${ly},${z}`; if (have.has(k)) continue;
      have.add(k); out.push(new Move(x, ly, z, node.remainingBlocks, 3 + n * 0.2, [], []));
    }
    // прыжок в воду с высоты: обрыв рядом, внизу вода (с любой высоты до 40 бл. - в воду падать не больно)
    for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = node.x + ax, z = node.z + az;
      if (cell(x, node.y, z).boxes.length || cell(x, node.y + 1, z).boxes.length) continue;
      let y = node.y - 1, n = 0;
      while (n < 40 && !cell(x, y, z).boxes.length && !waterAt(x, y, z)) { y--; n++; }
      if (n < 4 || !waterAt(x, y, z)) continue;   // до 3 бл. - обычный спуск модуля пути
      const k = `${x},${y},${z}`; if (have.has(k)) continue;
      have.add(k); const m = new Move(x, y, z, node.remainingBlocks, 1.5 + n * 0.1, [], []); m.swim = true; out.push(m);   // спрыгнуть в воду - дёшево: с борта корабля прыгают, а не лезут по лианам (23.11)
    }
    return out;
  }

  function swimMoves(node, have) {
    const out = [];
    if (mv.navSwim === false || !waterAt(node.x, node.y, node.z)) return out;
    let surfY = node.y + 24; for (let y = node.y + 1; y < node.y + 24; y++) if (!waterAt(node.x, y, node.z)) { surfY = y; break; }
    // над клеткой потолок (днище корабля, лёд, свод пещеры) - всплыть некуда: такие клетки дорогие, чтобы путь шёл под
    // потолком только коротко (22.11: поплыл под днищем корабля и утонул)
    const ceiled = (x, y, z) => { for (let yy = y + 1; yy < y + 24; yy++) { if (waterAt(x, yy, z)) continue; return cell(x, yy, z).boxes.length > 0; } return true; };
    // из воды - на лиану или лестницу (корабль, стена, колодец): дальше по ним вверх ведёт обычный модуль пути
    { const up = cell(node.x, node.y + 1, node.z); const ub = up.b || blk(node.x, node.y + 1, node.z);
      void ub;
      // из воды на берег или уступ на блок выше (модуль пути из воды не выпрыгивает - «cant jump from water»): так
      // путь из моря шёл только «к ближайшей точке» и обрывался у борта (22.11, журнал движения: путь до днища и стоп)
      if (!waterAt(node.x, node.y + 1, node.z)) for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const up of [0, 1]) {
        const x = node.x + ax, z = node.z + az, y = node.y + up, k = `${x},${y},${z}`;
        if (have.has(k) || waterAt(x, y, z)) continue;
        const under = cell(x, y - 1, z), at = cell(x, y, z), head = cell(x, y + 1, z);
        if (!under.boxes.length || under.bad || at.boxes.length || head.boxes.length || at.bad) continue;
        if (up && cell(node.x, node.y + 2, node.z).boxes.length) continue;   // над головой низко - не выпрыгнуть
        have.add(k); out.push(new Move(x, y, z, node.remainingBlocks, 2 + up, [], [])); break;
      }
      const CL = /^(vine|ladder|weeping_vines|twisting_vines|cave_vines|cave_vines_plant|weeping_vines_plant|twisting_vines_plant)$/;
      for (const [ax, az] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) for (const up of [1, 2]) {
        const x = node.x + ax, z = node.z + az, y = node.y + up, k = `${x},${y},${z}`;
        const v = blk(x, y, z);
        if (!v || !CL.test(v.name) || have.has(k)) continue;
        if (up === 2 && cell(x, y - 1, z).boxes.length && !waterAt(x, y - 1, z)) continue;   // между водой и лианой - твёрдое
        if ((ax || az) && cell(x, node.y + 1, z).boxes.length && !CL.test((blk(x, node.y + 1, z) || {}).name || '')) continue;
        have.add(k); const m = new Move(x, y, z, node.remainingBlocks, 1.5 + up * 0.5, [], []); m.swim = true; out.push(m); break;
      }
    }
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0], [1, 0, 1], [1, 0, -1], [-1, 0, 1], [-1, 0, -1], [1, -1, 0], [-1, -1, 0], [0, -1, 1], [0, -1, -1], [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1]]) {
      const nx = node.x + dx, ny = node.y + dy, nz = node.z + dz, k = `${nx},${ny},${nz}`;
      if (have.has(k) || !waterAt(nx, ny, nz)) continue;
      const head = cell(nx, ny + 1, nz);
      if (head.boxes.length && !waterAt(nx, ny + 1, nz)) continue;   // над головой твёрдое - тело не пройдёт
      if (dx && dz && (cell(node.x + dx, ny, node.z).boxes.length || cell(node.x, ny, node.z + dz).boxes.length)) continue;   // угол не срезать
      const deep = Math.max(0, surfY - ny - 1);
      have.add(k);
      const m = new Move(nx, ny, nz, node.remainingBlocks, (dx && dz ? 1.5 : 1.1) + (dy ? 0.3 : 0) + Math.min(3, deep * 0.15) + (ceiled(nx, ny, nz) ? 6 : 0), [], []);
      m.swim = true;
      out.push(m);
    }
    return out;
  }
  /**
   * Прямо вниз с этой клетки - только если в столбе ничто не держит тело: ни в клетке ног (плита, закрытый люк, ступени,
   * снег, ковёр, кровать - ноги стоят на них, а клетка та же), ни ниже до приземления. Модуль пути смотрит только клетку под
   * ногами: 22.12 на крыше из плит (под плитой воздух) путь вёл сквозь плиту, бот топтался 30 с, а хозяин ушёл.
   * Что ход сам ломает или открывает - не держит; лестница и открытый люк тоньше просвета для тела.
   */
  function fallsThrough(node, m) {
    if (m.x !== node.x || m.z !== node.z || m.y >= node.y) return true;
    const gone = new Set([...(m.toBreak || []), ...(m.opens || []).filter((o) => o.want)].map((p) => `${p.x},${p.y},${p.z}`));
    const cx = node.x + 0.5, cz = node.z + 0.5;
    for (let y = node.y; y > m.y; y--) {
      const c = cell(node.x, y, node.z);
      if (gone.has(c.k) || (c.b && c.b.name === 'scaffolding')) continue;
      if (c.boxes.some((q) => q.x0 < cx + HALF - EPS && q.x1 > cx - HALF + EPS && q.z0 < cz + HALF - EPS && q.z1 > cz - HALF + EPS)) return false;
    }
    return true;
  }
  mv.getNeighbors = function (node) {
    // Узел, который поиск ещё не раскрыл, мог уже уйти в маршрут: поиск по частям (40 мс за такт) отдаёт лучший путь до
    // конца, а модуль пути (postProcessPath) и наш path_update ставят его точкам x, z в середину клетки и y на пол -
    // в тех же объектах. Раскрытый потом узел «204.5,150,-589.5» считался со сдвигом на полклетки: шагов нет, «пути
    // нет» (13.12, лаз на стенде). Клетку узла берём из его ключа (hash - целые x,y,z при создании).
    if (node && node.hash && (node.x % 1 || node.y % 1 || node.z % 1)) {
      const [hx, hy, hz] = node.hash.split(',').map(Number);
      if ([hx, hy, hz].every(Number.isFinite)) node = Object.assign(Object.create(Object.getPrototypeOf(node)), node, { x: hx, y: hy, z: hz });
    }
    let r;
    try { r = navNeighbors(node); } catch (e) { if (bot && bot._tb && bot._tb.fault) bot._tb.fault('nav', e); r = base(node); }
    try {
      const have = new Set(r.map((m) => `${m.x},${m.y},${m.z}`)), extra = swimMoves(node, have).concat(ladderDownMoves(node, have));
      // под лианой или лестницей (начинается на уровне головы) - прыжок вверх в неё: лезть можно, только когда
      // ноги в лиане (так в игре), а модуль пути без этого считал, что вверх нельзя
      const CLB = /^(vine|ladder|weeping_vines|twisting_vines|cave_vines|cave_vines_plant|weeping_vines_plant|twisting_vines_plant)$/;
      const up = blk(node.x, node.y + 1, node.z), feet = blk(node.x, node.y, node.z);
      if (up && CLB.test(up.name) && !(feet && CLB.test(feet.name)) && !have.has(`${node.x},${node.y + 1},${node.z}`) && !cell(node.x, node.y + 2, node.z).boxes.length) extra.push(new Move(node.x, node.y + 1, node.z, node.remainingBlocks, 2, [], []));
      // клетка прямо над верхом лиан (без опоры) - тело там не держится: такой шаг убрать, есть ход «с верха прыжком»
      const nodeCl = blk(node.x, node.y, node.z);
      if (nodeCl && /^(vine|twisting_vines|twisting_vines_plant|weeping_vines|weeping_vines_plant|cave_vines|cave_vines_plant)$/.test(nodeCl.name)) {
        r = r.filter((m) => !(m.x === node.x && m.z === node.z && m.y === node.y + 1 && !/vine|ladder|scaffolding/.test((blk(m.x, m.y, m.z) || {}).name || '') && !cell(m.x, m.y - 1, m.z).boxes.length));
      }
      return r.concat(extra).filter((m) => fallsThrough(node, m));
    } catch { return r; }
  };
  const navNeighbors = function (node) {
    if (Date.now() - cacheAt > 3000) { cache.clear(); cacheAt = Date.now(); ox = node.x; oz = node.z; cache.ox = ox; cache.oz = oz; }
    const out = [];
    // ходы модуля пути: с ломанием или стройкой, вертикальные (лестницы, лианы, столбы) и в воде - оставить
    for (const m of base(node)) {
      const vertical = m.x === node.x && m.z === node.z;
      const water = cell(m.x, m.y, m.z).bad || cell(node.x, node.y, node.z).bad || cell(m.x, m.y - 1, m.z).bad;
      const gate = m.toPlace.length && m.toPlace.every((p) => p.useOne);
      // вниз по лестнице сквозь закрытый люк модуль пути не умеет (не откроет) - этот ход делает hatches()
      if (vertical && m.y < node.y && [cell(node.x, node.y, node.z), cell(node.x, node.y - 1, node.z)].some((c) => isHatch(c) && !(c.b.getProperties().open === true || c.b.getProperties().open === 'true'))) continue;
      if (m.toBreak.length || (m.toPlace.length && !gate) || vertical || water) out.push(m);
    }
    // где на самом деле ноги: на кровати, люке, плите - не целая клетка
    const cx = node.x + 0.5, cz = node.z + 0.5;
    // стоит в проёме двери или люка - значит, их уже открыли, чтобы сюда войти: считать открытыми
    const inDoor = new Set();
    const fy0 = support(cx, cz, node.y + 0.99, node.y - 1);
    // Страховка: своя навигация не видит опоры или ни одного шага - ходить по-старому (ходы модуля пути), а не стоять
    // (22.11 на поле: «путь пустой» десятки раз, бот стоял). Почему так - пишется в журнал (mv._nav.explain).
    // люк в полу или потолке (спуск и подъём по лестнице через люк) - модуль пути считает закрытый люк сплошным
    // полом и не находит пути вовсе (22.11: на втором этаже, «нет пути» к хозяину внизу за долю секунды)
    const hatchMoves = hatches(node);
    const fallback = (why) => { if (trapCheck) return hatchMoves; if (hatchMoves.length) return hatchMoves.concat(base(node)); mv._navFallback = { at: Date.now(), node: `${node.x},${node.y},${node.z}`, why }; return base(node); };   // проверка ловушки - только свои ходы (модуль пути не знает мёда); люк - свои ходы + его
    // бот в воздухе (спрыгнул, отбросило), а цель сменилась: искать от места, куда упадёт. Из воздуха шагов нет, поиск
    // отвечал «пути нет», и бот терял хозяина на 3 с (стенд 22.12)
    if (fy0 === null && !trapCheck) {
      const e = mv.bot.entity, q = e && e.position;
      // на лестнице и лиане тело тоже «не на земле», но не падает: оставался один ход вниз, и пересчёт пути посреди лестницы
      // поворачивал бота обратно - из ямы лез по кругу, за хозяином отставал на 40-70 бл. (стенд 23-26.12)
      const holds = [0, -1].some((dy) => CLIMBABLE.test((blk(node.x, node.y + dy, node.z) || {}).name || ''));
      if (q && !holds && e.onGround === false && Math.floor(q.x) === node.x && Math.floor(q.z) === node.z && Math.abs(q.y - node.y) < 1.5 && !hatchMoves.length) {
        const f = support(cx, cz, node.y, node.y - 40);
        if (f !== null) { const m = new Move(node.x, Math.floor(f + EPS), node.z, node.remainingBlocks, 1, [], []); m.feet = f; m.cell = [node.x, node.z]; if (m.y < node.y) return [m]; }
      }
    }
    if (fy0 === null) return fallback('нет опоры под ногами');
    for (const c of body(cx, fy0, cz).hit) if (c.open) { inDoor.add(c.k); const p = pairKey(c); if (p) inDoor.add(p); }
    // этим шагом открыли дверь или люк - дальше считать их открытыми (22.11 случайные миры: открыла, вошла, а
    // следующий шаг считался по закрытой двери - открытая встала поперёк)
    for (const o of node.opens || []) { const c = cell(o.x, o.y, o.z); inDoor.add(c.k); const p = c.b && pairKey(c); if (p) inDoor.add(p); }
    const fy = inDoor.size ? support(cx, cz, node.y + 0.99, node.y - 1, inDoor) : fy0;
    const open0 = inDoor.size ? inDoor : null;
    if (fy === null) return fallback('нет опоры (в проёме)');
    const seen = new Set();
    const n0 = out.length;
    for (const [dx, dz] of DIRS) {
      const nx = node.x + dx, nz = node.z + dz;
      let w = walk(cx, fy, cz, nx + 0.5, nz + 0.5, open0), toPlace = [];
      if (w && w.hit.length) {
        // мешают только деревянные дверь, калитка, люк (не по диагонали): станет ли свободно, если их переключить
        if (dx && dz || !w.hit.every((c) => c.open) || w.hit.length > 2) continue;
        const flip = new Set([...inDoor, ...w.hit.map((c) => c.k)]);
        for (const c of w.hit) { const p = pairKey(c); if (p) flip.add(p); }
        const w2 = walk(cx, fy, cz, nx + 0.5, nz + 0.5, flip);
        if (!w2 || w2.hit.length) continue;
        const done = new Set();
        // не через toPlace модуля пути: у него после открытия ошибка, путь пересчитывается, и калитка закрывалась
        // обратно (21.11 спам открыть-закрыть). Ход помнит нужное положение, открывает тело само (ниже).
        for (const c of w.hit) { const pk = pairKey(c); if (pk && done.has(pk)) continue; done.add(c.k); const pr = c.b.getProperties(); toPlace.push({ x: c.at[0], y: c.at[1], z: c.at[2], want: !(pr.open === true || pr.open === 'true') }); }
        w = { ...w2, opened: true };
      }
      // барная стойка, проход с люком: прошла бы прыжком или подъёмом через закрытый люк или калитку - открыть и
      // пройти по полу, как человек (22.11: «можно через люк, а не перепрыгивать тупо»)
      if (w && !w.opened && !(dx && dz) && (w.jumped || w.feet - fy > 0.3)) {
        const gates = [];
        for (const yy of [Math.floor(fy + EPS), Math.floor(fy + EPS) + 1]) { const c = cell(nx, yy, nz); if (c.open && c.b && !(inDoor.has(c.k))) gates.push(c); }
        if (gates.length) {
          const flip = new Set([...inDoor, ...gates.map((c) => c.k)]);
          for (const c of gates) { const pk = pairKey(c); if (pk) flip.add(pk); }
          const w2 = walk(cx, fy, cz, nx + 0.5, nz + 0.5, flip);
          if (w2 && !w2.hit.length && !w2.jumped && Math.abs(w2.feet - fy) <= STEP) {
            const done = new Set(); toPlace = [];
            for (const c of gates) { const pk = pairKey(c); if (pk && done.has(pk)) continue; done.add(c.k); const pr = c.b.getProperties(); toPlace.push({ x: c.at[0], y: c.at[1], z: c.at[2], want: !(pr.open === true || pr.open === 'true') }); }
            w = { ...w2, opened: true, gentle: true };
          }
        }
      }
      if (!w) continue;
      // по диагонали (как Baritone): обе соседние клетки свободны на высоте тела и без прыжка - иначе тело
      // шириной 0,6 цепляет угол ступеньки, забора, блока (22.11 случайные миры: путь был, а физика не проходит)
      if (dx && dz) {
        if (w.jumped || Math.abs(w.feet - fy) > STEP) continue;
        const lo = Math.min(fy, w.feet), clear = (x, z) => !body(x + 0.5, lo, z + 0.5, open0).hit.length && !body(x + 0.5, Math.max(fy, w.feet), z + 0.5, open0).hit.length;
        if (!clear(node.x + dx, node.z) || !clear(node.x, node.z + dz)) continue;
      }
      const ny = Math.floor(w.feet + EPS), rise = w.feet - fy;
      // что под ногами и в ногах в конце шага - цена по общей таблице поверхностей (surface.js): сено, грядки, посадки,
      // мебель, листва, стекло, хрупкое, плиты. Запрет - только опасное; остальное - цена (29.11: с копны сена посреди грядок
      // не было выхода, потому что спуск на грядку был запрещён совсем)
      const under = cell(nx, Math.floor(w.feet - 0.01), nz).b, uname = under ? under.name : '';
      const atB = blk(nx, Math.floor(w.feet + EPS), nz), sc = surfaceCost(uname, atB ? atB.name : '', w.jumped || rise < -0.25);
      if (!sc) continue;
      let cost = (dx && dz ? Math.SQRT2 : 1) + (w.jumped ? 1 : rise > EPS ? 0.3 : 0) + (rise < -1 ? -rise * 0.5 : 0) + (rise < -3 ? Math.ceil(-rise - 3 - EPS) * 6 : 0) /* полсердца урона - как 6 блоков обхода */ + (w.opened ? (w.gentle ? 0.5 : 2) + penPenalty(toPlace) : 0);
      // ловушка: спуск туда, откуда не выбраться (яма, загон, медовая яма) - только если цель там же (очень дорого)
      if (rise < -0.7 && !trapCheck && !escapable(nx, ny, nz, fy)) cost += 60;
      cost += sc.cost;
      // В помещении ходить по полу и не лезть на мебель (23.11, владелец: встаёт на стул у стола, на барную стойку в
      // пекарне). Мебель в Minecraft - ступеньки и полублоки (стулья, диваны, ступени-кресла), люки (тумбы, стены
      // шкафов), заборы с плитой (столы), бочки, сундуки, верстаки, наковальни, кафедры и любые блоки, на которые надо
      // подняться с пола. Шаг на неё под крышей - дорого; настоящая лестница на второй этаж - пролёт ступенек вверх -
      // обычной ценой (это не мебель).
      // на сундук, бочку, кровать, верстак, печь вставать незачем нигде - не пол (23.11): класс «мебель» в surface.js
      if (!trapCheck && roofedAt(nx, ny, nz)) {
        const furn = FURN.test(uname) || (rise > 0.3 && !/_stairs$|_slab$|ladder|scaffolding/.test(uname));
        if (furn && !flight(nx, Math.floor(w.feet - 0.01), nz, uname)) cost += rise > 0.3 ? 8 : 5;
      }
      // цена клетки от тела (дороги дешевле, газоны у чужих домов дороже) - bot.js задаёт mv.navStepCost
      // ошибка в цене клетки не должна ломать поиск пути (22.11: падение -> «путь пустой» десятки раз, бот дёргался)
      if (mv.navStepCost) { try { cost *= mv.navStepCost(nx, ny, nz, uname) || 1; } catch (e) { if (!mv._costErr) { mv._costErr = 1; console.error('nav: цена клетки', e.message); } } }
      const dest = blk(nx, ny, nz);
      // нажимная плита и растяжка - спусковой крючок ловушек и механизмов: обходить, если можно
      // нажимная плита и растяжка - класс «плита» в surface.js (выше)
      cost += mv.exclusionStep(dest) + mv.getNumEntitiesAt(dest && dest.position, 0, 0, 0) * mv.entityCost;
      if (cost >= 100) continue;
      const k = `${nx},${ny},${nz}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const m = new Move(nx, ny, nz, node.remainingBlocks, cost, [], []);
      if (toPlace.length) m.opens = toPlace;
      m.feet = w.feet; m.cell = [nx, nz];   // настоящая высота ног и клетка: точку маршрута ставим по ним (см. ниже)
      out.push(m);
    }
    if (mv.navLeaps !== false) leaps(node, fy, out, seen);
    if (mv.navLow !== false) lowMoves(node, fy, open0, inDoor, out, seen);
    if (mv.navWind !== false) windMoves(node, fy, out, seen);
    if (mv.navBounce !== false) bounceMoves(node, fy, out, seen);

    for (const m of hatchMoves) if (!seen.has(`${m.x},${m.y},${m.z}`)) { seen.add(`${m.x},${m.y},${m.z}`); out.push(m); }
    if (out.length === n0) return fallback('ни одного шага');
    return out;
  };
  // ---- Тесные проходы, как у игрока (Player.updatePlayerPose): стоя тело 1,8, присев (shift) 1,5, лёжа 0,6. Проход
  // в 1,5 - вприсядку (нажать shift); в 1 блок - только лёжа, а лечь игрок может, лишь когда его заставит место: стоит
  // под люком на уровне головы и закрывает его (люк в нижней половине блока над ногами - тело не помещается ни стоя,
  // ни присев) или выплывает из воды. Встать - само, когда над головой снова место. Шаг лёжа и присев - втрое
  // медленнее (как в игре), цена втрое выше. Вперёд только по сторонам света: по диагонали тело цепляет углы.
  const LOW = { crouch: 1.5, crawl: 0.6 }, LOWCOST = 1 / 0.3;
  /** Поза тела в клетке (ноги fy) при положении дверей и люков flip: stand, crouch (только присев), crawl (только лёжа), null. */
  const poseIn = (cx, fy, cz, flip) => !body(cx, fy, cz, flip).hit.length ? 'stand' : !body(cx, fy, cz, flip, LOW.crouch).hit.length ? 'crouch' : !body(cx, fy, cz, flip, LOW.crawl).hit.length ? 'crawl' : null;
  /** Люк, закрыв который над собой, тело ляжет: деревянный, в нижней половине блока над ногами (на уровне головы). */
  function crawlHatch(node, fy, flip) {
    const c = cell(node.x, Math.floor(fy + EPS) + 1, node.z);
    if (!isHatch(c) || c.b.getProperties().half !== 'bottom') return null;
    const worldOpen = c.b.getProperties().open === true || c.b.getProperties().open === 'true';
    const isOpen = worldOpen !== !!(flip && flip.has(c.k));
    const closed = new Set(flip || []); if (worldOpen) closed.add(c.k); else closed.delete(c.k);
    const cx = node.x + 0.5, cz = node.z + 0.5;
    if (poseIn(cx, fy, cz, closed) !== 'crawl') return null;
    return { c, isOpen, closed };
  }
  function lowMoves(node, fy, open0, inDoor, out, seen) {
    const cx = node.x + 0.5, cz = node.z + 0.5;
    // дёшево отсеять: на уровне головы (ни здесь, ни в соседних клетках) нет ничего - тесного прохода нет. Иначе этот
    // перебор шёл на каждой клетке поиска, поиск пути не успевал и уводил бота частичным путём в тупик (стенд 14.12)
    const y1 = Math.floor(fy + EPS) + 1, y2 = Math.floor(fy + H - EPS);
    const headFree = (x, z) => !cell(x, y1, z).boxes.length && (y2 === y1 || !cell(x, y2, z).boxes.length);
    const freeHere = headFree(node.x, node.z);
    if (freeHere && headFree(node.x + 1, node.z) && headFree(node.x - 1, node.z) && headFree(node.x, node.z + 1) && headFree(node.x, node.z - 1)) return;
    let pose = poseIn(cx, fy, cz, open0);
    // лечь можно здесь, закрыв люк над головой
    const ch = pose !== 'crawl' ? crawlHatch(node, fy, open0) : null;
    for (const [dx, dz] of DIRS) {
      if (dx && dz) continue;
      const nx = node.x + dx, nz = node.z + dz, k = `${nx},${Math.floor(fy + EPS)},${nz}`;
      // стоя туда и так можно (ход выше) - ничего не добавлять; над головой и там, и здесь пусто - тоже
      if (seen.has(k) && pose === 'stand') continue;
      if (pose === 'stand' && !ch && freeHere && headFree(nx, nz)) continue;
      let w = null, how = null, flip = open0;
      if (pose === 'crawl') { w = walk(cx, fy, cz, nx + 0.5, nz + 0.5, open0, LOW.crawl); how = 'crawl'; }
      else {
        // присев (стоя не проходит)
        const wc = walk(cx, fy, cz, nx + 0.5, nz + 0.5, open0, LOW.crouch);
        if (wc && !wc.hit.length) { w = wc; how = 'crouch'; }
        else if (ch) { w = walk(cx, fy, cz, nx + 0.5, nz + 0.5, ch.closed, LOW.crawl); how = 'crawl'; flip = ch.closed; }
      }
      if (!w || w.hit.length || w.jumped || Math.abs(w.feet - fy) > STEP) continue;
      const ny = Math.floor(w.feet + EPS), key = `${nx},${ny},${nz}`;
      if (seen.has(key)) continue;
      // куда пришёл: присев в клетку, где лёжа только, не попасть (лечь там нечем) - такой ход не годится
      const after = poseIn(nx + 0.5, w.feet, nz + 0.5, flip);
      if (!after || (how === 'crouch' && after === 'crawl')) continue;
      const under = cell(nx, Math.floor(w.feet - 0.01), nz).b, atB = blk(nx, ny, nz);
      const sc = surfaceCost(under ? under.name : '', atB ? atB.name : '', false); if (!sc) continue;
      let cost = LOWCOST + sc.cost + (ch && how === 'crawl' && pose !== 'crawl' ? (ch.isOpen ? 1 : 0) + 2 : 0);
      if (mv.navStepCost) { try { cost *= mv.navStepCost(nx, ny, nz, under ? under.name : '') || 1; } catch {} }
      if (cost >= 100) continue;
      seen.add(key);
      const m = new Move(nx, ny, nz, node.remainingBlocks, cost, [], []);
      m.feet = w.feet; m.cell = [nx, nz];
      if (how === 'crouch') m.sneak = true;
      if (how === 'crawl') m.crawl = true;
      // лечь: встать в клетку под люком и закрыть его над собой (тело ведёт тик nav-лёжа ниже)
      if (how === 'crawl' && pose !== 'crawl') m.crawlClose = { x: ch.c.at[0], y: ch.c.at[1], z: ch.c.at[2], from: [node.x, node.z] };
      out.push(m);
    }
  }
  // ---- Подъём зарядом ветра (windlift.js): уступ в 2-8 бл. выше, в 1-2 клетках по горизонтали, есть свои заряды, и физика
  // тела приземляет на него при любой задержке взрыва. Цена - как обход в 12 шагов плюс высота: заряд тратится.
  const windCache = new Map();
  function windMoves(node, fy, out, seen) {
    // заряды в инвентаре - раз в 0,5 с, а не на каждой клетке поиска
    if (!mv.windCount && Date.now() - (windCache.nAt || 0) > 500) { windCache.n = windlift.charges(mv.bot); windCache.nAt = Date.now(); }
    const n = mv.windCount ? mv.windCount() : windCache.n;
    if (!n || !mv.bot || !mv.bot.registry || cell(node.x, Math.floor(fy - 0.01), node.z).bad) return;
    if (support(node.x + 0.5, node.z + 0.5, fy + 0.01, fy - 0.01) === null) return;   // с пола, не в полёте и не с лестницы
    const { Physics, PlayerState } = require('prismarine-physics');
    const getBlock = (q) => mv.bot.blockAt(new Vec3(Math.floor(q.x), Math.floor(q.y), Math.floor(q.z)), false);
    windCache.ph = windCache.ph || Physics(mv.bot.registry, { getBlock });
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      if ((!dx && !dz) || Math.hypot(dx, dz) > 2.3) continue;
      const nx = node.x + dx, nz = node.z + dz;
      for (const t of tops(nx + 0.5, nz + 0.5, fy + 8.6, fy + 1.6)) {
        if (body(nx + 0.5, t, nz + 0.5).hit.length || body(nx + 0.5, t, nz + 0.5).bad) continue;
        const ny = Math.floor(t + EPS), key = `${nx},${ny},${nz}`;
        if (seen.has(key)) continue;
        const ck = `${node.x},${node.y},${node.z}>${key}`;
        const fl = mv.bot._windFail && mv.bot._windFail.get(ck);
        if (fl && fl.n >= 2 && Date.now() - fl.at < 180000) continue;   // два промаха подряд - 3 мин не предлагать
        let ok = windCache.get(ck);
        if (ok === undefined) {
          ok = windlift.canLift(windCache.ph, PlayerState, mv.bot.registry, mv.bot.version, getBlock, node.x, fy, node.z, nx, t, nz);
          windCache.set(ck, ok); if (windCache.size > 4000) { const ph = windCache.ph; windCache.clear(); windCache.ph = ph; }
        }
        if (!ok) continue;
        // бросок в прыжке взлетает выше уступа и падает на него: урон (1 за блок сверх 3) - только при запасе здоровья
        const dmg = Math.max(0, Math.ceil(ok.fall - 3.2));
        if (dmg && mv.bot.health !== undefined && mv.bot.health - dmg < 10) continue;
        seen.add(key);
        const m = new Move(nx, ny, nz, node.remainingBlocks, 12 + (t - fy) + dmg * 4, [], []);
        m.feet = t; m.cell = [nx, nz]; m.wind = { from: [node.x, node.z], fy, tx: nx, ty: t, tz: nz, key: ck, jump: ok.jump };
        out.push(m);
      }
    }
  }
  // ---- Батут (bounce.js): от края (до 2 клеток, разбег) - на слизь внизу (до 6 клеток вбок, на 2-12 ниже), отскок - на уступ рядом со слизью
  // (до 2 клеток от неё), выше слизи хотя бы на 2 и не выше места прыжка. Ход есть, только если физика тела ставит на уступ.
  const bounceCache = new Map();
  // проверки физикой помнятся, пока рядом не меняются блоки (иначе «слизь была тут» после перестройки)
  if (mv.bot && mv.bot.on && !mv._jumpCacheHook) {   // на каждый набор ходов (у бота их два: обычный и «копать»)
    mv._jumpCacheHook = true;
    mv.bot.on('blockUpdate', (o, n) => {
      if ((o && o.type) === (n && n.type) || !n || !mv.bot.entity || n.position.distanceTo(mv.bot.entity.position) > 48) return;
      for (const c of [windCache, bounceCache]) { const ph = c.ph; c.clear(); c.ph = ph; }   // счёт зарядов (n, nAt) - поля, не записи: остаётся
      if (n.name === 'slime_block' || (o && o.name === 'slime_block')) slimeNear.at = 0;
    });
  }
  // Есть ли слизь рядом: один поиск по загруженным чанкам (findBlocks пропускает секции без слизи в палитре) раз в 2 с,
  // а не перебор столбов под каждой клеткой края - у шахты с люками края кругом, и поиск пути замедлялся так, что вход
  // в секретную комнату срывался (стенд 14.12: 6-7 из 8 вместо 8 из 8)
  const slimeNear = { at: 0, set: null };
  function slimeSet() {
    const b = mv.bot;
    if (!b.findBlocks || !b.entity) return null;   // модель без мира (navlib) - перебор столбов
    if (Date.now() - slimeNear.at < 2000) return slimeNear.set;
    const id = b.registry.blocksByName.slime_block && b.registry.blocksByName.slime_block.id;
    let ps = [];
    try { ps = id === undefined ? [] : b.findBlocks({ matching: id, maxDistance: 48, count: 400, point: b.entity.position }); } catch {}
    slimeNear.at = Date.now(); slimeNear.set = new Set(ps.map((v) => `${v.x},${v.y},${v.z}`));
    return slimeNear.set;
  }
  function bounceMoves(node, fy, out, seen) {
    if (!mv.bot || !mv.bot.registry) return;
    const known = slimeSet();
    if (known && !known.size) return;
    // у края (до 2 клеток: с разбега дальше): рядом клетка без пола на уровне ног
    if (![[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]].some(([dx, dz]) => support(node.x + dx + 0.5, node.z + dz + 0.5, fy + 0.6, fy - 1.2) === null)) return;
    const slimes = [];
    for (let dx = -6; dx <= 6; dx++) for (let dz = -6; dz <= 6; dz++) {
      if (Math.hypot(dx, dz) > 6.2) continue;
      const x = node.x + dx, z = node.z + dz;
      if (known) {   // по найденной слизи: в этом столбе есть ли она вообще
        let any = false; for (let y = Math.floor(fy) - 2; y >= Math.floor(fy) - 13 && !any; y--) any = known.has(`${x},${y},${z}`);
        if (!any) continue;
      }
      for (let y = Math.floor(fy) - 2; y >= Math.floor(fy) - 13; y--) {
        const c = cell(x, y, z); if (!c.b || c.b.boundingBox === 'empty') continue;
        if (c.b.name === 'slime_block' && !cell(x, y + 1, z).boxes.length && !cell(x, y + 2, z).boxes.length) slimes.push({ x, y: y + 1, z });
        break;
      }
    }
    if (!slimes.length) return;
    const { Physics, PlayerState } = require('prismarine-physics');
    const getBlock = (q) => mv.bot.blockAt(new Vec3(Math.floor(q.x), Math.floor(q.y), Math.floor(q.z)), false);
    bounceCache.ph = bounceCache.ph || Physics(mv.bot.registry, { getBlock });
    // отсев до физики (на широкой яме иначе десятки тысяч полётов и поиск пути в секунды): слизь не под самым краем,
    // уступ дальше слизи по ходу (отскок не разворачивает), не выше 2/3 падения (слизь отдаёт ~60%), проверок на клетку - 60
    let budget = 60;
    slimes.sort((a, b) => Math.hypot(a.x - node.x, a.z - node.z) - Math.hypot(b.x - node.x, b.z - node.z));
    for (const sl of slimes) for (let ex = -2; ex <= 2; ex++) for (let ez = -2; ez <= 2; ez++) {
      const tx = sl.x + ex, tz = sl.z + ez, ax = sl.x - node.x, az = sl.z - node.z;
      if ((!ex && !ez) || (tx === node.x && tz === node.z) || Math.hypot(ax, az) < 1.5) continue;
      if (ex * ax + ez * az <= 0) continue;
      const t = support(tx + 0.5, tz + 0.5, Math.min(fy + 0.6, sl.y + 0.66 * (fy - sl.y)), sl.y + 2);
      if (t === null || body(tx + 0.5, t, tz + 0.5).hit.length || body(tx + 0.5, t, tz + 0.5).bad) continue;
      const tb = cell(tx, Math.floor(t - 0.01), tz).b; if (tb && tb.name === 'slime_block') continue;
      const ny = Math.floor(t + EPS), key = `${tx},${ny},${tz}`;
      if (seen.has(key)) continue;
      const ck = `${node.x},${node.y},${node.z}>${sl.x},${sl.y},${sl.z}>${key}`;
      const fl = mv.bot._bounceFail && mv.bot._bounceFail.get(ck);
      if (fl && fl.n >= 2 && Date.now() - fl.at < 180000) continue;
      let ok = bounceCache.get(ck);
      if (ok === undefined) {
        if (budget-- <= 0) continue;
        ok = bounce.canBounce(bounceCache.ph, PlayerState, mv.bot.registry, mv.bot.version, getBlock, node.x, fy, node.z, sl, { x: tx, y: t, z: tz });
        bounceCache.set(ck, ok); if (bounceCache.size > 4000) { const ph = bounceCache.ph; bounceCache.clear(); bounceCache.ph = ph; }
      }
      if (!ok) continue;
      seen.add(key);
      const m = new Move(tx, ny, tz, node.remainingBlocks, 6 + Math.hypot(tx - node.x, tz - node.z), [], []);
      m.feet = t; m.cell = [tx, tz];
      m.bounce = { from: [node.x, node.z], fy, sx: sl.x + 0.5, sy: sl.y, sz: sl.z + 0.5, tx: tx + 0.5, ty: t, tz: tz + 0.5, run: ok.run, touch: ok.touch, slime: [sl.x, sl.y, sl.z], key: ck };
      out.push(m);
    }
  }
  const CLIMB = /^(ladder|vine|scaffolding|twisting_vines|twisting_vines_plant|weeping_vines|weeping_vines_plant|cave_vines|cave_vines_plant)$/;
  const isHatch = (c) => c && c.b && /_trapdoor$/.test(c.b.name) && !/^iron_/.test(c.b.name);
  const openHatch = (c) => isHatch(c) && (c.b.getProperties().open === true || c.b.getProperties().open === 'true');
  const passable = (c, flip) => c && !c.bad && (!c.b || c.b.boundingBox === 'empty' || CLIMB.test(c.b.name) || openHatch(c) || flip);
  /**
   * Ходы через люк: вниз - стоит на люке (или над открытым), под ним лестница или пустота до пола (с лестницей до 24 бл.,
   * без - до 3); вверх - в столбе лестницы над головой люк, над ним пол рядом: выйти на соседнюю клетку.
   * Ход помнит люк в opens (want: открыт) - тело открывает его само (physicsTick ниже).
   */
  function hatches(node) {
    const out = [], y = node.y;
    // вниз: люк в клетке пола под ногами (или нижний люк в своей же клетке - стоит на нём). И в соседней клетке:
    // шагнуть на люк и спуститься (23.11: лаз сбоку от места, люки на разной высоте - бот стоял, «пути нет»)
    for (const [ax, az] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const x = node.x + ax, z = node.z + az;
    // люк на уровне головы закрыт, а нижний открыт (секретная комната, стенд 23.12: бот стоял у шахты, «пути нет») - открыть
    // и его, если поднятая створка не встанет между ботом и шахтой
    const hd = cell(x, y + 1, z), hx0 = Math.min(node.x, x) + 0.5 - HALF, hx1 = Math.max(node.x, x) + 0.5 + HALF, hz0 = Math.min(node.z, z) + 0.5 - HALF, hz1 = Math.max(node.z, z) + 0.5 + HALF;
    const headHatch = (ax || az) && isHatch(hd) && !openHatch(hd) && !flipped(hd).some((q) => q.x0 < hx1 - EPS && q.x1 > hx0 + EPS && q.z0 < hz1 - EPS && q.z1 > hz0 + EPS);
    if ((ax || az) && (!(passable(hd) || headHatch) || (!passable(cell(x, y, z)) && !(isHatch(cell(x, y, z)) && cell(x, y, z).b.getProperties().half === 'bottom')))) continue;
    const own = cell(x, y, z), ownHatch = isHatch(own) && own.b.getProperties().half === 'bottom';
    const ty = ownHatch ? y : y - 1, t = ownHatch ? own : cell(x, y - 1, z);
    // шаг вбок в свой уровень: поднятая створка не должна встать между ботом и люком (fuzz_nav, крыша 102, 22.12)
    if ((ax || az) && ownHatch && !openHatch(own)) {
      const x0 = Math.min(node.x, x) + 0.5 - HALF, x1 = Math.max(node.x, x) + 0.5 + HALF, z0 = Math.min(node.z, z) + 0.5 - HALF, z1 = Math.max(node.z, z) + 0.5 + HALF;
      if (flipped(own).some((q) => q.x0 < x1 - EPS && q.x1 > x0 + EPS && q.z0 < z1 - EPS && q.z1 > z0 + EPS && q.y1 > y + STEP)) continue;
    }
    if (isHatch(t)) {
      let ladder = false, yy = ty - 1, land = null;
      for (let i = 0; i < 26; i++, yy--) {
        const c = cell(x, yy, z);
        if (c.b && CLIMB.test(c.b.name)) { ladder = true; continue; }
        if (passable(c)) continue;
        if (c.bad) break;
        // закрытый нижний люк - стоять в его же клетке (верх у 0,19 блока), а не на блок выше
        if (isHatch(c) && !openHatch(c) && c.b.getProperties().half === 'bottom') { land = yy; break; }
        if (c.b && c.b.boundingBox === 'block') { land = yy + 1; break; }
        break;
      }
      const landOk = (yy) => passable(cell(x, yy, z)) || (isHatch(cell(x, yy, z)) && cell(x, yy, z).b.getProperties().half === 'bottom');
      // и правда вниз (land < y): иначе это «шаг вбок» в клетку с люком, а створка открытого люка стоит стеной - шёл в
      // стену амбара из люков (house_test, 06.12)
      if (land !== null && land < y && (ladder || y - land <= 3) && landOk(land) && passable(cell(x, land + 1, z))) {
        const m = new Move(x, land, z, node.remainingBlocks, 6 + (y - land) * 0.3, [], []);   // через люк - дороже лестниц и лиан: люки не теребить без нужды (23.11)
        m.opens = [...(headHatch ? [{ x, y: y + 1, z, want: true }] : []), { x, y: ty, z, want: true }]; m.feet = land; m.cell = [x, z]; m.hatch = 'down';
        out.push(m);
      }
    }
    }
    const x = node.x, z = node.z;
    // вверх: в лестнице (или под ней), над головой через 1-6 клеток люк; над люком свободно и рядом пол
    const here = cell(x, y, z), up1 = cell(x, y + 1, z);
    if ((here.b && CLIMB.test(here.b.name)) || (up1.b && CLIMB.test(up1.b.name))) {
      for (let h = 1; h <= 24; h++) {
        const c = cell(x, y + h, z);
        if (isHatch(c)) {
          const yt = y + h;
          const isOpen = openHatch(c);
          // открытый люк: лаз выше продолжается (лестница) - не преграда, лезть дальше; наверху лаза (над ним пусто) - выход
          // вбок на пол, как у закрытого, только открывать нечего (shaft_test «открытый люк в лазе» вверх: путь до 62 и
          // «пути нет», 06.12)
          if (isOpen && ((cell(x, yt + 1, z).b && CLIMB.test(cell(x, yt + 1, z).b.name)) || (cell(x, yt + 2, z).b && CLIMB.test(cell(x, yt + 2, z).b.name)) || !passable(cell(x, yt + 1, z)))) continue;
          // над люком лаз продолжается (лестница или пусто в столбе) - открыть и лезть в него (23.11: три люка на разной
          // высоте - наверх «путь есть, а стою»)
          if (!isOpen && passable(cell(x, yt + 1, z)) && ((cell(x, yt + 1, z).b && CLIMB.test(cell(x, yt + 1, z).b.name)) || (cell(x, yt + 2, z).b && CLIMB.test(cell(x, yt + 2, z).b.name)))) {
            const m = new Move(x, yt + 1, z, node.remainingBlocks, 6 + h * 0.4, [], []);
            m.opens = [{ x, y: yt, z, want: true }]; m.feet = yt + 1; m.cell = [x, z]; m.hatch = 'up';
            out.push(m);
            break;
          }
          if (!passable(cell(x, yt + 1, z)) || !passable(cell(x, yt + 2, z))) break;
          for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const fl = cell(x + dx, yt, z + dz);
            if (!fl.b || fl.b.boundingBox !== 'block' || isHatch(fl)) continue;
            if (!passable(cell(x + dx, yt + 1, z + dz)) || !passable(cell(x + dx, yt + 2, z + dz))) continue;
            const m = new Move(x + dx, yt + 1, z + dz, node.remainingBlocks, 6 + h * 0.4, [], []);
            m.opens = isOpen ? [] : [{ x, y: yt, z, want: true }]; m.feet = yt + 1; m.cell = [x + dx, z + dz]; m.hatch = 'up';
            out.push(m);
          }
          break;
        }
        if (!(c.b && CLIMB.test(c.b.name)) && !passable(c)) break;
      }
    }
    return out;
  }
  /**
   * Выберусь ли из клетки (x, y, z), если спущусь туда с высоты fromY: поиск в ширину по своим же шагам (с открыванием
   * дверей и калиток, с копанием природного - как модуль пути) до 70 клеток. Да - если дошла до высоты fromY или ушла
   * на 6+ блоков вбок. Нет - это ловушка: яма глубже прыжка, загон без калитки, медовая яма, огороженный пятачок
   * (22.11: «куда прыгнет и не вылезет»). Кэш на 3 с, как у клеток.
   */
  let trapCheck = false;
  const trapCache = new Map();
  function escapable(x, y, z, fromY) {
    const key = `${x},${y},${z},${Math.floor(fromY)}`;
    if (Date.now() - (trapCache.at || 0) > 3000) { trapCache.clear(); trapCache.at = Date.now(); }
    if (trapCache.has(key)) return trapCache.get(key);
    trapCheck = true;
    let ok = false;
    try {
      const q = [{ x, y, z, remainingBlocks: 0 }], seen = new Set([`${x},${y},${z}`]);
      for (let i = 0; i < q.length && i < 70 && !ok; i++) {
        let nb = [];
        try { nb = navNeighbors(q[i]); } catch { nb = []; }
        for (const m of nb) {
          if (m.y >= Math.floor(fromY + EPS) || Math.hypot(m.x - x, m.z - z) >= 6) { ok = true; break; }
          const k = `${m.x},${m.y},${m.z}`;
          if (!seen.has(k)) { seen.add(k); q.push({ x: m.x, y: m.y, z: m.z, remainingBlocks: 0, opens: m.opens }); }
        }
      }
    } finally { trapCheck = false; }
    trapCache.set(key, ok);
    return ok;
  }
  /** Почему из клетки нет шагов: опора, и по каждой стороне - что мешает. Для журнала (разбор игры). */
  function explain(x, y, z) {
    const cx = x + 0.5, cz = z + 0.5, parts = [];
    const names = (yy) => [-1, 0, 1].map((d) => { const c = cell(x, yy + d, z); return `${yy + d}:${c.b ? c.b.name : '?'}`; }).join(' ');
    const fy = support(cx, cz, y + 0.99, y - 1);
    parts.push(`клетка ${x} ${y} ${z} [${names(y)}], ноги ${fy === null ? 'нет опоры' : fy.toFixed(2)}`);
    if (fy === null) return parts.join('; ');
    for (const [dx, dz] of DIRS.slice(0, 4)) {
      const w = walk(cx, fy, cz, x + dx + 0.5, z + dz + 0.5);
      const c0 = cell(x + dx, Math.floor(fy), z + dz).b, c1 = cell(x + dx, Math.floor(fy) - 1, z + dz).b;
      parts.push(`${dx},${dz}: ${!w ? 'нет опоры или опасно' : w.hit.length ? 'мешает ' + w.hit.map((c) => c.b.name).join('+') : 'можно (ноги ' + w.feet.toFixed(2) + ')'} [${c0 ? c0.name : '?'} над ${c1 ? c1.name : '?'}]`);
    }
    return parts.join('; ');
  }
  mv._nav = { support, body, walk, cell, leapControl, explain, escapable };
  if (bot) (bot._navCaches = bot._navCaches || []).push(cache);
  // Точки маршрута. Модуль пути после поиска ставит точку «на верх блока» в клетке; у открытого люка или двери у края
  // клетки это верх тонкой стенки - точка на блок выше пола и смещена к краю, бот до неё «не доходит» и стоит (сбой
  // по «stuck» через 3,5 с). Наши шаги знают настоящую высоту ног - ставим точку в центр клетки на эту высоту.
  if (bot && bot.on && !bot._navPoints) {
    bot._navPoints = true;
    // тиков у тела много (nav, вода, бой, журнал движения) - это не утечка; без этого Node пишет предупреждение на 11-м
    if (bot.getMaxListeners && bot.getMaxListeners() < 40) bot.setMaxListeners(40);
    bot.on('path_update', (r) => {
      // и после двери тоже: там модуль пути оставлял угол клетки вместо центра
      for (const p of r.path || []) if (p.cell) { p.x = p.cell[0] + 0.5; p.z = p.cell[1] + 0.5; p.y = p.feet; }
      bot._navPath = r.path;
    });
    // блок изменился (открыли калитку) - забыть его старую форму сразу, а не через 3 с
    bot.on('blockUpdate', (o, n) => { const v = (n || o) && (n || o).position; if (v) for (const c of bot._navCaches || []) c.delete(((v.x - c.ox + 1048576) * 2097152 + (v.z - c.oz + 1048576)) * 1024 + (v.y + 512)); });
    // прыжок через яму: модуль пути перед ямой стоит без клавиш - разбег и толчок делает тело (тем же правилом,
    // что проверяла физика при поиске пути)
    const safe = (name, fn) => () => { try { fn(); } catch (e) { if (bot._tb && bot._tb.fault) bot._tb.fault(name, e); } };
    // цель снята - и путь забыт. Наши тики вели тело по старому пути и без цели: «вниз» каждый такт отпускал прыжок, пока
    // навык лестницы прыгал вбок, и бот съезжал в шахту (выход из секретной комнаты, стенд 23.12)
    bot.on('physicsTick', safe('nav-старый-путь', () => { if (bot._navPath && bot.pathfinder && bot.pathfinder.goal === null) bot._navPath = null; }));
    bot.on('physicsTick', safe('nav-прыжок', () => {
      const path = bot._navPath, m = path && path[0];
      if (!m || !m.leap || !bot.entity || !bot.pathfinder.isMoving()) return;
      const [sx, sz] = m.leap.from, { dx, dz } = m.leap, p = bot.entity.position;
      const prog = (p.x - sx) * dx + (p.z - sz) * dz;
      // сорвался: стоит в яме ниже клетки разбега - запомнить, чтобы путь больше этим прыжком не шёл
      if (bot.entity.onGround && m.leapKey && m.leapFy !== undefined && p.y < m.leapFy - 0.5 && prog > -0.2 && Date.now() - (leapFail.get(m.leapKey) || 0) > 180000) {
        if (leapFail.size > 200) leapFail.clear();
        leapFail.set(m.leapKey, Date.now());
        try { if (bot._tb && bot._tb.log) bot._tb.log(`прыжок ${m.leapKey} сорвался - 3 мин обхожу его`); } catch {}
        return;
      }
      if (prog < -0.6 || Math.abs((p.x - sx) * dz) + Math.abs((p.z - sz) * dx) > 0.6) return;   // ещё не в клетке разбега
      bot.look(Math.atan2(-dx, -dz), 0, true);
      const c = leapControl(p, bot.entity.onGround, m.leap, m.cell[0] + 0.5, m.cell[1] + 0.5);
      for (const k of ['forward', 'back', 'sprint', 'jump']) bot.setControlState(k, c[k]);
      // 28.11 23:39 у дома: модуль пути жал «прыжок» на клетке разбега, здесь клавиша отпускалась, но нажатие уже
      // стояло в очереди mineflayer (jumpQueued) - бот прыгал на 0,8 бл. раньше края и падал в яму (test/leap_area_test.js)
      if (!c.jump) bot.jumpQueued = false;
    }));
    // двери, калитки, люки на ближайших шагах: открыть (закрыть), только если сейчас не в нужном положении
    const tog = new Map(), opened = new Map();
    // дверь на механизме: держит сигнал (powered) или рядом плита, кнопка, рычаг (до 2 бл.) - руками не трогать: плита сама
    // откроет и закроет, щелчок руками закрыл бы открытое плитой (23.11, владелец: плиты и кнопки перед дверями)
    // fromPos - откуда подходит бот: плита только с ЕГО стороны мешает открыть рукой (с той стороны - открыть и пройти, плита
    // за ним закроет сама; 23.11: стоял перед дверью, плита была с другой стороны)
    const autoDoor = (x, y, z, plateOnly, fromPos) => {
      const d = bot.blockAt(new Vec3(x, y, z)); if (!d) return false;
      const pr = d.getProperties ? d.getProperties() : {};
      if (pr.powered === true || pr.powered === 'true') return true;
      for (let dx = -2; dx <= 2; dx++) for (let dy = -1; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) {
        const k = bot.blockAt(new Vec3(x + dx, y + dy, z + dz)); if (k && (plateOnly ? /_pressure_plate$/ : /_pressure_plate$|_button$|^lever$/).test(k.name)) { if (fromPos && dx * (fromPos.x - x - 0.5) + dz * (fromPos.z - z - 0.5) <= 0) continue; return true; }
      }
      return false;
    };
    // прошла дверь - вернуть, как было (закрыть за собой), когда отошла на 2+ бл. и она больше не на пути
    bot.on('physicsTick', safe('nav-двери-закрыть', () => {
      if (!opened.size || !bot.entity) return;
      const me = bot.entity.position, ahead = new Set();
      for (const m of (bot._navPath || []).slice(0, 3)) for (const o of m.opens || []) ahead.add(`${o.x},${o.y},${o.z}`);
      for (const [k, d] of opened) {
        if (ahead.has(k)) continue;
        const dist = Math.hypot(d.x + 0.5 - me.x, d.z + 0.5 - me.z);
        if (dist > 12) { opened.delete(k); try { const b0 = bot.blockAt(new Vec3(d.x, d.y, d.z)), pr0 = b0 && b0.getProperties(); if (pr0 && (pr0.open === true || pr0.open === 'true') !== d.was && bot._tb) bot._tb.log(`не вернул ${b0.name} у ${d.x} ${d.y} ${d.z} как было: ушёл далеко`); } catch {} continue; }   // ушла далеко - не возвращаться
        // ещё в проёме (тело задевает клетку двери) - рано; прошёл - закрыть сразу, даже стоя рядом (23.11 стенд: встал в
        // палатке в 1,5 бл. от калитки и не закрыл - правило было «отойти на 2 бл.»)
        const inCell = Math.abs(me.x - d.x - 0.5) < 0.85 && Math.abs(me.z - d.z - 0.5) < 0.85 && me.y < d.y + 1 && me.y + 1.8 > d.y;
        if (dist > 5) continue;   // сервер даёт щёлкнуть до ~5,5 бл. от глаз до блока - 5 по горизонтали с запасом
        if (inCell) {
          // встал в самом проёме (дошёл за хозяином и остановился) - дверь не закрыть, житель или скот выйдут мимо (стенд
          // 23.11). Как игрок: шаг дальше, в ту сторону, куда шёл, потом закрыть
          const bl = bot.blockAt(new Vec3(d.x, d.y, d.z));
          if (d.from && !d.stepped && bl && !/trapdoor/.test(bl.name) && !bot.pathfinder.isMoving() && !bot.vehicle) {
            d.idle = d.idle || Date.now();
            if (Date.now() - d.idle > 600) {
              let ux = d.x + 0.5 - d.from.x, uz = d.z + 0.5 - d.from.z;
              if (Math.abs(ux) > Math.abs(uz)) { ux = Math.sign(ux); uz = 0; } else { uz = Math.sign(uz); ux = 0; }
              const tx = d.x + ux, tz = d.z + uz, f1 = bot.blockAt(new Vec3(tx, d.y, tz)), f2 = bot.blockAt(new Vec3(tx, d.y + 1, tz));
              d.stepped = true;
              if (f1 && f2 && f1.boundingBox === 'empty' && f2.boundingBox === 'empty') {
                bot.lookAt(new Vec3(tx + 0.5, me.y + 1.6, tz + 0.5), true).catch(() => {});
                bot.setControlState('forward', true);
                setTimeout(() => { try { bot.setControlState('forward', false); } catch {} }, 400);
              }
            }
          } else if (bot.pathfinder.isMoving()) d.idle = 0;
          continue;
        }
        // в проёме кто-то: игрок (хозяин идёт следом) - ждать до 10 с; житель или скот - не больше 1,5 с, потом закрыть:
        // они стоят у калитки как раз чтобы выйти (23.11 стенд: житель встал в проёме, калитка так и осталась открытой)
        const inWay = Object.values(bot.entities).find((e) => e !== bot.entity && e.position && e.name !== 'item' && e.name !== 'experience_orb' && Math.abs(e.position.x - d.x - 0.5) < 0.9 && Math.abs(e.position.z - d.z - 0.5) < 0.9 && Math.abs(e.position.y - d.y) < 2);
        if (inWay) { d.wait = d.wait || Date.now(); if (Date.now() - d.wait < (inWay.type === 'player' ? 10000 : 1500)) continue; } else d.wait = 0;
        const b = bot.blockAt(new Vec3(d.x, d.y, d.z));
        if (!b || !OPENABLE.test(b.name)) { opened.delete(k); continue; }
        if (/_door$|_fence_gate$/.test(b.name) && autoDoor(d.x, d.y, d.z)) { opened.delete(k); continue; }   // закроет механизм
        const pr = b.getProperties(), now = pr.open === true || pr.open === 'true';
        if (now === d.was) { opened.delete(k); continue; }   // уже как было - готово
        // щелчок не всегда доходит (взгляд не успел, сервер отверг) - проверить через 0,8 с и повторить, до 3 раз
        if (d.clickAt && Date.now() - d.clickAt < 800) continue;
        if ((d.tries = (d.tries || 0) + 1) > 3) { opened.delete(k); continue; }
        d.clickAt = Date.now(); tog.set(k, Date.now());
        bot._navToggle = true;
        bot.lookAt(new Vec3(d.x + 0.5, d.y + 0.5, d.z + 0.5), true).then(() => { bot._navToggle = true; return bot.activateBlock(b); }).catch(() => {});
      }
    }));
    // спуск по лестнице или в лаз: над клеткой следующего шага, а он ниже - отпустить «вперёд» (в лестницу «вперёд» -
    // это лезть вверх: 23.11 бот повисал на верху лаза и не спускался; стенд test/shaft_test.js)
    // плавание рывком (как у игрока: бег в воде - быстрее), своей физики бота нет: против течения в канале у секретного
    // входа бот стоял на месте шагом и бегом (23.11 стенд). В воде, жмёт вперёд с бегом, а скорость мала - подгрести
    // вдоль взгляда (до 0,1 бл./такт - медленнее плавания игрока, чтобы не выглядеть читом)
    // еда: бег держать выключенным, что бы ни жали модуль пути и плавание (в игре на бегу не едят; 25.11 Bad Packets M)
    bot.on('physicsTick', safe('nav-еда', () => { if (bot._tb && bot._tb._eating && Date.now() - bot._tb._eating < 3500 && bot.getControlState('sprint')) bot.setControlState('sprint', false); }));
    bot.on('physicsTick', safe('nav-гребок', () => {
      const e = bot.entity; if (!e || !e.isInWater || !bot.getControlState('forward') || !bot.getControlState('sprint')) return;
      const hv = Math.hypot(e.velocity.x, e.velocity.z); if (hv > 0.1) return;
      const yaw = e.yaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      e.velocity.x += fx * 0.03; e.velocity.z += fz * 0.03;
    }));
    bot.on('physicsTick', safe('nav-лианы', () => {
      const e = bot.entity; if (!e) return;
      // в воде под лианами или лестницей (начинаются над водой): прыжок выталкивает на них, как у игрока (своя физика
      // бота этот толчок не делает; 23.11 стенд корабля - висел в воде под лианами)
      if (e.isInWater && bot.getControlState('jump')) {
        const up1 = bot.blockAt(e.position.offset(0, 1, 0)), up0 = bot.blockAt(e.position);
        if ((up1 && /^(vine|ladder|twisting_vines|twisting_vines_plant|weeping_vines|weeping_vines_plant|cave_vines|cave_vines_plant)$/.test(up1.name)) || (up0 && /^(vine|ladder)$/.test(up0.name))) e.velocity.y = Math.max(e.velocity.y, 0.25);
      }
      const k = bot.blockAt(e.position); if (!k) return;
      // и открытый люк над лестницей, повёрнутый как она (в игре по нему лезут, своя физика бота этого не знает)
      const hatchLad = /_trapdoor$/.test(k.name) && (k.getProperties().open === true || k.getProperties().open === 'true') && (() => { const l = bot.blockAt(e.position.offset(0, -1, 0)); return l && l.name === 'ladder' && l.getProperties().facing === k.getProperties().facing; })();
      if (!hatchLad && !/^(twisting_vines|twisting_vines_plant|weeping_vines|weeping_vines_plant|cave_vines|cave_vines_plant)$/.test(k.name)) return;
      if (bot.getControlState('jump')) e.velocity.y = Math.max(e.velocity.y, 0.2);
      else if (e.velocity.y < -0.15) e.velocity.y = -0.15;
    }));
    bot.on('physicsTick', safe('nav-вниз', () => {
      const path = bot._navPath, e = bot.entity;
      if (!path || !path.length || !e) return;
      const m = path[0], p = e.position;
      // тесный лаз и люк поперёк лестницы - общее правило (shaftAssist выше)
      { const a = shaftAssist((v) => bot.blockAt(v), e, m); if (a) { bot.setControlState('forward', a.forward); bot.setControlState('sprint', false); bot.setControlState('jump', a.jump); return; } }
      const fb = bot.blockAt(p), fbn = (fb || {}).name || '';
      // открытый люк над лестницей - в игре тоже лестница (по нему лезут дальше вверх)
      const onLadder = /^(ladder|vine|scaffolding)$/.test(fbn);
      const ladUp = onLadder || (/_trapdoor$/.test(fbn) && fb.getProperties && (fb.getProperties().open === true || fb.getProperties().open === 'true') && (() => { const l = bot.blockAt(p.offset(0, -1, 0)); return l && l.name === 'ladder' && l.getProperties().facing === fb.getProperties().facing; })());
      // с верха лестницы вбок на пол, который чуть выше неё (закрытый люк, ковёр): модуль пути такой шаг не считает и отпускает
      // «вперёд», бот качался на лестнице вверх-вниз. Как игрок - лицом к полу, вперёд с прыжком (стенд 26.12)
      if (m.ladderTop && !bot.getControlState('forward') && (onLadder || /^(ladder|vine)$/.test((bot.blockAt(p.offset(0, -1, 0)) || {}).name || ''))) {
        const dx = Math.floor(m.x) + 0.5 - p.x, dz = Math.floor(m.z) + 0.5 - p.z, d = Math.hypot(dx, dz);
        const ready = (m.opens || []).every((o) => { const q = bot.blockAt(new Vec3(o.x, o.y, o.z)), v = q && OPENABLE.test(q.name) && q.getProperties().open; return !q || v === undefined || (v === true || v === 'true') === o.want; });
        if (ready && d > 0.3 && d < 1.6 && m.y - p.y < 1.3 && p.y - m.y < 1) { 
          const l = [0, -1].map((dy) => bot.blockAt(p.offset(0, dy, 0))).find((q) => q && q.name === 'ladder'), top = l ? l.position.y + 1 : m.y;
          bot.setControlState('sprint', false); bot.setControlState('forward', true);
          // лазанием выше верха лестницы - только 0,15 бл. Пол выше: прижаться к стене с лестницей, встать на её верх и прыгнуть
          if (m.y - top > 0.1 && !(bot._topJump > Date.now() - 600)) {
            if (e.onGround && p.y > top - 0.05) bot._topJump = Date.now();
            else { const [wx, wz] = { north: [0, 1], south: [0, -1], west: [1, 0], east: [-1, 0] }[l.getProperties().facing]; bot.look(Math.atan2(-wx, -wz), 0, true); bot.setControlState('jump', p.y < top); return; }
          }
          bot.look(Math.atan2(-dx, -dz), 0, true); bot.setControlState('jump', p.y < m.y + 0.1); return;
        }
      }
      if (ladUp && m.y > p.y + 0.3) {
        const same = Math.abs(m.x + 0.5 - p.x) < 0.45 && Math.abs(m.z + 0.5 - p.z) < 0.45;
        bot.setControlState('jump', true); bot.setControlState('sprint', false);
        if (same) bot.setControlState('forward', false);
        return;
      }
      const tol = onLadder || !e.onGround ? 0.3 : 0.12;   // ещё стоит наверху - дойти до середины (ребро люка держит тело)
      // середина клетки шага - floor + 0,5 (точки живого пути уже x.5: с m.x + 0,5 бот, стоя на границе клеток над люком,
      // считал себя над шахтой, отпускал «вперёд» и стоял - вход в секретную комнату, стенд 14.12)
      if (m.y >= p.y - (onLadder ? 0.05 : 0.9) || Math.abs(Math.floor(m.x) + 0.5 - p.x) > tol || Math.abs(Math.floor(m.z) + 0.5 - p.z) > tol) return;
      bot.setControlState('forward', false); bot.setControlState('sprint', false); bot.setControlState('jump', false);
      // в воде над шагом вниз - нырнуть, как игрок с shift (своя физика бота тело не опускает, а поплавок swim.js держит
      // у поверхности): висел над плитой в канале секретной комнаты по 40 с (испытание входа 14.12)
      if (e.isInWater) e.velocity.y = Math.min(e.velocity.y, -0.12);
    }));
    bot.on('physicsTick', safe('nav-двери', () => {
      const path = bot._navPath, me = bot.entity && bot.entity.position;
      if (!path || !me) return;
      for (const m of path.slice(0, 2)) for (const o of m.opens || []) {
        if (Math.hypot(o.x + 0.5 - me.x, o.z + 0.5 - me.z) > 3) continue;
        const k = `${o.x},${o.y},${o.z}`, b = bot.blockAt(new Vec3(o.x, o.y, o.z));
        if (!b || !OPENABLE.test(b.name)) continue;
        const pr = b.getProperties(), open = pr.open === true || pr.open === 'true';
        // уже открытая дверь или калитка на пути (открыл хозяин, 23.11 «двери не закрывает») - закрыть за собой
        if (open && o.want && !opened.has(k) && /_door$|_fence_gate$/.test(b.name)) opened.set(k, { x: o.x, y: o.y, z: o.z, was: false, from: me.clone() });
        if (open === o.want || Date.now() - (tog.get(k) || 0) < 1500) continue;
        if (/_door$|_fence_gate$/.test(b.name) && autoDoor(o.x, o.y, o.z, true, me)) continue;
        tog.set(k, Date.now());
        if (!opened.has(k)) opened.set(k, { x: o.x, y: o.y, z: o.z, was: open, from: me.clone() });   // какой была до бота - закрыть потом
        bot._navToggle = true; bot.activateBlock(b).catch(() => {});   // эти закрывает путь сам (выше), не chores
      }
    }));
    // Тесные проходы (lowMoves): вприсядку - держать shift, пока идёт такой шаг; лечь - встать под люк, закрыть его над
    // собой и ждать, пока тело ляжет (рост 0,6 ставит hitbox.js по правилам игры), только потом ползти. Лёжа и присев не
    // прыгать: модуль пути жмёт прыжок, когда не может пройти прямо, а над головой потолок.
    let navSneak = false, closeAt = 0;
    bot.on('physicsTick', safe('nav-лёжа', () => {
      const path = bot._navPath, e = bot.entity; if (!e) return;
      const m = path && path[0], moving = bot.pathfinder && bot.pathfinder.isMoving();
      const wantSneak = !!(moving && m && m.sneak);
      if (wantSneak !== navSneak) { navSneak = wantSneak; bot.setControlState('sneak', wantSneak); }
      const low = e.height !== undefined && e.height < 1.7;
      if (moving && low && !e.isInWater) { bot.setControlState('jump', false); bot.setControlState('sprint', false); }
      const cc = moving && m && m.crawlClose; if (!cc) return;
      const p = e.position, inCell = Math.floor(p.x) === cc.x && Math.floor(p.z) === cc.z;
      if (e.height <= 0.61) return;   // уже лёжа - ползти (ведёт модуль пути)
      if (!inCell) {
        // ещё не под люком: идти в клетку под ним, а не в стену лаза (модуль пути ведёт к следующей точке - за стену)
        const tx = cc.x + 0.5, tz = cc.z + 0.5;
        bot.look(Math.atan2(-(tx - p.x), -(tz - p.z)), 0, true);
        bot.setControlState('forward', true); bot.setControlState('sprint', false); bot.setControlState('jump', false);
        return;
      }
      // под люком: стоять и закрыть его (щелчок раз в 0,8 с, пока не закрылся)
      bot.setControlState('forward', false); bot.setControlState('sprint', false); bot.setControlState('jump', false);
      const b = bot.blockAt(new Vec3(cc.x, cc.y, cc.z)); if (!b || !/_trapdoor$/.test(b.name)) return;
      const pr = b.getProperties(), open = pr.open === true || pr.open === 'true';
      if (!open || Date.now() - closeAt < 800) return;
      closeAt = Date.now(); tog.set(`${cc.x},${cc.y},${cc.z}`, Date.now());
      // был открыт - вернуть, как было, когда тело уйдёт из-под него (nav-двери-закрыть)
      if (!opened.has(`${cc.x},${cc.y},${cc.z}`)) opened.set(`${cc.x},${cc.y},${cc.z}`, { x: cc.x, y: cc.y, z: cc.z, was: true, from: p.clone() });
      bot._navToggle = true;
      bot.lookAt(new Vec3(cc.x + 0.5, cc.y + 0.1, cc.z + 0.5), true).then(() => { bot._navToggle = true; return bot.activateBlock(b); }).catch(() => {});
    }));
    // Последнее слово о прыжке (после всех тиков nav.js): клавиша прыжка в конце такта отпущена - прыжка нет.
    // mineflayer ставит нажатие в очередь (jumpQueued) и не снимает её при отпускании, поэтому любой наш тик, что
    // отменяет прыжок модуля пути (разбег перед ямой, спуск в лаз, лестница), без этого всё равно прыгал (28.11).
    bot.on('physicsTick', safe('nav-очередь-прыжка', () => { if (bot.jumpQueued && !bot.getControlState('jump')) bot.jumpQueued = false; }));
  }
}

module.exports = { install, freeSpan, shaftAssist };
