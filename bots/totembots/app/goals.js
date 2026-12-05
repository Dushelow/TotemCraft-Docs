// Цели: одна просьба -> цель -> дерево задач по состоянию мира -> исполнение с проверкой (29.11, docs/COMPLEX_TASKS.md §5).
//
// Поручение (errand.js) - плоский список шагов от нейросети: шаг не вышел - тот же шаг ещё раз и вопрос хозяину.
// Цель устроена как у AltoClef: каждый круг тело заново спрашивает «что нужно СЕЙЧАС, чтобы цель была достигнута»
// по инвентарю, памяти сундуков и миру, поэтому смерть, перезапуск, украденная вещь не ломают дело - просто нужная
// подзадача снова станет первой. Неудачный способ (сундук, добыча, торговля, место) помечается и берётся другой
// (как Baritone с недоступным блоком); вопрос хозяину - только когда способов не осталось.
// Перехватчики сверху: голод - поесть; инвентарь полон - сдать или выложить в свой сундук и продолжить.
// Ход дела (прогресс, негодные способы) - в памяти бота: переживает лимит нейросети и перезапуск программы.
//
// Виды целей: need (дай / мне нужно X), stock (N стаков X в дом), deliver (курьер), kit (набор снаряжения),
// together (пошли вместе: делать то же рядом), guard (охранять точку), escort (проводить), find (найти место по карте),
// enchant / repair, build (дорожка, стена, пол, тоннель, расчистка, схема .schem / .litematic).
// Нейросеть только называет цель командой (!need, !stock, !build...), всё остальное делает тело.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { SMELT } = require('./recipes');

// откуда берётся сырьё: [вещь, действие тела, блок, нужная кирка (0 дерево, 1 камень, 2 железо, 3 алмаз)]
const RAW = [
  [/_log$|_stem$/, 'gather', (n) => n, -1], [/^cobblestone$/, 'gather', () => 'stone', 0], [/^cobbled_deepslate$/, 'gather', () => 'deepslate', 0],
  [/^(dirt|sand|red_sand|gravel|clay_ball|snowball|netherrack|soul_sand|blackstone|basalt|end_stone|moss_block)$/, 'gather', (n) => (n === 'clay_ball' ? 'clay' : n === 'snowball' ? 'snow_block' : n), -1],
  [/^coal$/, 'mine', () => 'coal', 0], [/^raw_copper$/, 'mine', () => 'copper', 1], [/^raw_iron$/, 'mine', () => 'iron', 1], [/^lapis_lazuli$/, 'mine', () => 'lapis', 1],
  [/^raw_gold$/, 'mine', () => 'gold', 2], [/^redstone$/, 'mine', () => 'redstone', 2], [/^diamond$/, 'mine', () => 'diamond', 2], [/^emerald$/, 'trade', () => null, -1],
  [/^ancient_debris$/, 'mine', () => 'debris', 3], [/^(wheat|carrot|potato|beetroot)$/, 'harvest', (n) => n, -1], [/^(oak_sapling|apple)$/, 'gather', () => 'oak_log', -1],
  [/^(stone|deepslate|andesite|diorite|granite|tuff|calcite)$/, 'gather', (n) => n, 0],
  // с мобов (29.11: «добудь стержни, жемчуг, порох» - раньше цель застревала на «купить у жителей»)
  [/^blaze_rod$/, 'hunt', () => 'blaze', -1], [/^ender_pearl$/, 'hunt', () => 'enderman', -1], [/^gunpowder$/, 'hunt', () => 'creeper', -1],
  [/^(string|spider_eye)$/, 'hunt', () => 'spider', -1], [/^(bone|arrow)$/, 'hunt', () => 'skeleton', -1], [/^rotten_flesh$/, 'hunt', () => 'zombie', -1],
  [/^slime_ball$/, 'hunt', () => 'slime', -1], [/^(leather|beef)$/, 'hunt', () => 'cow', -1], [/^porkchop$/, 'hunt', () => 'pig', -1],
  [/^(feather|chicken)$/, 'hunt', () => 'chicken', -1], [/^mutton$/, 'hunt', () => 'sheep', -1], [/^white_wool$/, 'shear', () => 'sheep', -1],
];
const HOSTILE = /^(blaze|enderman|creeper|spider|skeleton|zombie|slime)$/;
const PICKS = ['wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe'];
// общие слова - любое из группы (просьба «дай дерева»)
const GROUP = { log: /_log$/, logs: /_log$/, wood: /_log$|_planks$/, planks: /_planks$/, wool: /_wool$/, food: /^(bread|cooked_|baked_potato|carrot|apple|golden_carrot|pumpkin_pie|cookie|melon_slice|sweet_berries)/ };
const KIT = {
  wood: ['wooden_pickaxe', 'wooden_sword', 'wooden_axe'],
  stone: ['stone_pickaxe', 'stone_sword', 'stone_axe', 'stone_shovel'],
  iron: ['iron_pickaxe', 'iron_sword', 'iron_axe', 'shield', 'iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots'],
  diamond: ['diamond_pickaxe', 'diamond_sword', 'diamond_axe', 'shield', 'diamond_helmet', 'diamond_chestplate', 'diamond_leggings', 'diamond_boots'],
};
const KIT_RU = { 'дерев': 'wood', 'камен': 'stone', 'желез': 'iron', 'алмаз': 'diamond' };

const fitsItem = (name, want) => (GROUP[want] ? GROUP[want].test(name) : name === want);

// ---------- схемы (Sponge .schem v2/v3 и Litematica .litematic) ----------
function stripName(s) { return String(s || '').replace(/^minecraft:/, '').replace(/\[.*$/, ''); }
// свойства блока из «oak_stairs[facing=north,half=bottom]» - для поворота ступеней, дверей, брёвен при стройке
function propsOf(s) { const m = /\[(.*)\]/.exec(String(s || '')); if (!m) return undefined; const o = {}; for (const kv of m[1].split(',')) { const [k, v] = kv.split('='); if (k && v !== undefined) o[k.trim()] = v.trim(); } return o; }
function longsToBig(arr) { return arr.map((v) => (Array.isArray(v) ? (BigInt.asUintN(32, BigInt(v[0])) << 32n) | BigInt.asUintN(32, BigInt(v[1])) : BigInt.asUintN(64, BigInt(v)))); }
/** Разобрать схему из буфера (gzip NBT) -> { size, blocks: [{x,y,z,name}] } в координатах схемы (без воздуха). */
async function parseSchematic(buf) {
  const nbt = require('prismarine-nbt');
  const { parsed } = await nbt.parse(buf);
  const root = nbt.simplify(parsed);
  const out = [];
  const sch = root.Schematic || root;
  if (sch.Regions || root.Regions) {   // Litematica
    const origins = [];
    for (const reg of Object.values(sch.Regions || root.Regions)) {
      const sx = reg.Size.x, sy = reg.Size.y, sz = reg.Size.z, ax = Math.abs(sx), ay = Math.abs(sy), az = Math.abs(sz);
      const ox = reg.Position.x + (sx < 0 ? sx + 1 : 0), oy = reg.Position.y + (sy < 0 ? sy + 1 : 0), oz = reg.Position.z + (sz < 0 ? sz + 1 : 0);
      origins.push([ox, oy, oz]);
      const pal = reg.BlockStatePalette.map((p) => stripName(p.Name)), pprops = reg.BlockStatePalette.map((p) => (p.Properties ? { ...p.Properties } : undefined));
      const bits = BigInt(Math.max(2, Math.ceil(Math.log2(pal.length))));
      const L = longsToBig(reg.BlockStates), mask = (1n << bits) - 1n;
      for (let y = 0; y < ay; y++) for (let z = 0; z < az; z++) for (let x = 0; x < ax; x++) {
        const i = BigInt((y * az + z) * ax + x), start = i * bits, li = Number(start >> 6n), off = start & 63n;
        let v = (L[li] >> off) & mask;
        if (off + bits > 64n) v = (v | (L[li + 1] << (64n - off))) & mask;
        const name = pal[Number(v)];
        if (name && !/^(air|cave_air|void_air|structure_void)$/.test(name)) out.push({ x: ox + x, y: oy + y, z: oz + z, name, props: pprops[Number(v)] });
      }
    }
    // угол схемы - по рамке областей, а не по первому не-воздуху (иначе схема с воздухом по краю съезжала)
    const mins = [0, 1, 2].map((k) => Math.min(...origins.map((o) => o[k])));
    for (const b of out) { b.x -= mins[0]; b.y -= mins[1]; b.z -= mins[2]; }
    return { blocks: out };
  }
  // Sponge: v3 - Schematic.Blocks.{Palette,Data}; v2 - Palette, BlockData
  const W = sch.Width, H = sch.Height, Ln = sch.Length;
  const palObj = (sch.Blocks && sch.Blocks.Palette) || sch.Palette, data = (sch.Blocks && sch.Blocks.Data) || sch.BlockData;
  const pal = [], pprops = []; for (const [k, v] of Object.entries(palObj)) { pal[v] = stripName(k); pprops[v] = propsOf(k); }
  let i = 0, idx = 0;
  const bytes = Array.from(data, (b) => b & 0xff);
  while (i < bytes.length) {
    let v = 0, sh = 0, b;
    do { b = bytes[i++]; v |= (b & 0x7f) << sh; sh += 7; } while (b & 0x80);
    const x = idx % W, z = Math.floor(idx / W) % Ln, y = Math.floor(idx / (W * Ln));
    const name = pal[v];
    if (name && !/^(air|cave_air|void_air|structure_void)$/.test(name)) out.push({ x, y, z, name, props: pprops[v] });
    idx++;
  }
  return { size: { x: W, y: H, z: Ln }, blocks: out };
}

/** Поворот (rot: 0-3 по 90° по часовой, вид сверху) и отражение по X - как «Rotate» и «Mirror» размещения в Litematica.
 *  Координаты остаются от 0; поворот ступенек и дверей (их свойства) не меняется - открыто. */
function transformBlocks(blocks, rot = 0, mirror = false) {
  if (!blocks.length || (!(rot % 4) && !mirror)) return blocks;
  const sx = Math.max(...blocks.map((b) => b.x)) + 1, sz = Math.max(...blocks.map((b) => b.z)) + 1;
  return blocks.map((b) => {
    let x = mirror ? sx - 1 - b.x : b.x, z = b.z, w = sx, l = sz;
    for (let i = 0; i < ((rot % 4) + 4) % 4; i++) { const nx = l - 1 - z, nz = x; x = nx; z = nz; const t = w; w = l; l = t; }
    let props = b.props;
    if (props && (props.facing || props.axis)) {
      props = { ...props };
      const CW = { north: 'east', east: 'south', south: 'west', west: 'north' };
      if (mirror && /^(east|west)$/.test(props.facing)) props.facing = props.facing === 'east' ? 'west' : 'east';
      for (let i = 0; i < ((rot % 4) + 4) % 4; i++) { if (CW[props.facing]) props.facing = CW[props.facing]; if (props.axis === 'x') props.axis = 'z'; else if (props.axis === 'z') props.axis = 'x'; }
    }
    return { ...b, x, z, props };
  });
}
/**
 * Место схемы по игроку (29.11, владелец: «новичок строит, где нужно, а не берёт координаты из головы»): как «поставить
 * сюда» в Litematica. Игрок встал и смотрит туда, где должен быть дом: схема перед ним в 2 блоках, по центру его взгляда,
 * лицевой стороной (в файле - северная, z = 0) к нему; низ схемы - на уровне его ног. yaw - как у mineflayer (0 - север).
 * dims - [x, y, z] схемы без поворота. Возвращает угол { x, y, z } и поворот rot (шаги по 90° по часовой).
 */
function placeNear(pos, yaw, dims) {
  const dir = ['north', 'west', 'south', 'east'][((Math.round(yaw / (Math.PI / 2)) % 4) + 4) % 4];
  const rot = { south: 0, west: 1, north: 2, east: 3 }[dir];
  const w = rot % 2 ? dims[2] : dims[0], l = rot % 2 ? dims[0] : dims[2];
  const px = Math.floor(pos.x), py = Math.floor(pos.y), pz = Math.floor(pos.z);
  const cx = px - Math.floor(w / 2), cz = pz - Math.floor(l / 2);
  const at = { north: [cx, pz - 2 - (l - 1)], south: [cx, pz + 2], east: [px + 2, cz], west: [px - 2 - (w - 1), cz] }[dir];
  return { x: at[0], y: py, z: at[1], rot, dir };
}
/** Порядок стройки как у Litematica Printer и Baritone layerOrder: снизу вверх, внутри слоя - змейкой по рядам. */
function orderOps(ops) {
  return ops.slice().sort((a, b) => (a.op === 'break' && b.op === 'break' ? b.y - a.y : a.y - b.y) || a.x - b.x || (a.x % 2 ? b.z - a.z : a.z - b.z));
}
/** Нужно материалов: { блок: штук } по операциям «поставить». */
function materials(ops) { const m = {}; for (const o of ops) if (o.op === 'place') m[o.name] = (m[o.name] || 0) + 1; return m; }
// какой предмет ставит блок (стена из камня - stone; факел на стене - torch)
const ITEM_OF = (n) => ({ wall_torch: 'torch', redstone_wall_torch: 'redstone_torch', water: 'water_bucket', lava: 'lava_bucket', redstone_wire: 'redstone', tripwire: 'string' }[n] || n.replace(/_wall_(sign|banner|head|skull)$/, '_$1'));

/** Фигуры -> список операций { op: place|break, x, y, z, name }. ground(x, z) - высота земли (верх твёрдого блока). */
function shapeOps(s, ground) {
  const ops = [], blk = String(s.block || 'cobblestone').toLowerCase();
  const line = (x1, z1, x2, z2) => { const pts = [], n = Math.max(Math.abs(x2 - x1), Math.abs(z2 - z1)) || 1; for (let i = 0; i <= n; i++) pts.push([Math.round(x1 + ((x2 - x1) * i) / n), Math.round(z1 + ((z2 - z1) * i) / n)]); return pts; };
  if (s.shape === 'road') {
    const w = Math.max(1, Math.min(5, +s.width || 3)), pts = line(+s.x1, +s.z1, +s.x2, +s.z2), seen = new Set();
    const along = Math.abs(s.x2 - s.x1) >= Math.abs(s.z2 - s.z1);
    for (const [x, z] of pts) for (let k = -Math.floor((w - 1) / 2); k <= Math.floor(w / 2); k++) {
      const px = along ? x : x + k, pz = along ? z + k : z, key = px + ',' + pz;
      if (seen.has(key)) continue; seen.add(key);
      const gy = ground(px, pz); if (gy === null) continue;
      ops.push({ op: 'replace', x: px, y: gy, z: pz, name: blk });
      ops.push({ op: 'break', x: px, y: gy + 1, z: pz, soft: true });   // трава и цветы над дорогой
    }
  } else if (s.shape === 'wall') {
    const h = Math.max(1, Math.min(8, +s.height || 3));
    for (const [x, z] of line(+s.x1, +s.z1, +s.x2, +s.z2)) { const gy = ground(x, z); if (gy === null) continue; for (let dy = 1; dy <= h; dy++) ops.push({ op: 'place', x, y: gy + dy, z, name: blk }); }
  } else if (s.shape === 'floor') {
    for (let x = Math.min(s.x1, s.x2); x <= Math.max(s.x1, s.x2); x++) for (let z = Math.min(s.z1, s.z2); z <= Math.max(s.z1, s.z2); z++) ops.push({ op: 'place', x, y: +s.y, z, name: blk });
  } else if (s.shape === 'clear') {
    for (let y = Math.max(s.y1, s.y2); y >= Math.min(s.y1, s.y2); y--) for (let x = Math.min(s.x1, s.x2); x <= Math.max(s.x1, s.x2); x++) for (let z = Math.min(s.z1, s.z2); z <= Math.max(s.z1, s.z2); z++) ops.push({ op: 'break', x, y, z });
  } else if (s.shape === 'tunnel') {
    // от (x1, y, z1) по прямой к (x2, z2): ширина w, высота h; пол без дыр (поставить, если пусто); факел каждые 8
    const w = Math.max(1, Math.min(3, +s.width || 1)), h = Math.max(2, Math.min(4, +s.height || 2)), pts = line(+s.x1, +s.z1, +s.x2, +s.z2), y = +s.y;
    const along = Math.abs(s.x2 - s.x1) >= Math.abs(s.z2 - s.z1);
    pts.forEach(([x, z], i) => {
      for (let k = -Math.floor((w - 1) / 2); k <= Math.floor(w / 2); k++) {
        const px = along ? x : x + k, pz = along ? z + k : z;
        for (let dy = 0; dy < h; dy++) ops.push({ op: 'break', x: px, y: y + dy, z: pz });
        ops.push({ op: 'floor', x: px, y: y - 1, z: pz, name: blk });
      }
      if (i % 8 === 4) ops.push({ op: 'torch', x, y: y - 1, z, name: 'torch' });
    });
    return ops;   // тоннель - по ходу, а не слоями
  } else if (s.shape === 'schematic') {
    for (const b of s.blocks || []) ops.push({ op: 'place', x: +s.x + b.x, y: +s.y + b.y, z: +s.z + b.z, name: b.name });
  }
  return orderOps(ops);
}

class Goals {
  goal() { const m = this.memory && this.memory.bot(this.opts.name); return m ? m.goal || null : null; }
  saveGoal(g) { const m = this.memory && this.memory.bot(this.opts.name); if (!m) return; m.goal = g; this.memory.save(); }
  goalHave(item) { let n = 0; for (const i of (this.bot && this.bot.inventory ? this.bot.inventory.items() : [])) if (fitsItem(i.name, item)) n += i.count; return n; }

  /** Начать цель (команда тела !need / !stock / !build...). Старое поручение и цель уступают новой. */
  startGoal(a) {
    const g = { kind: a.kind, args: { ...a, act: undefined, kind: undefined }, from: a.from || this.runFrom || (this.opts.masters || [])[0] || '', state: 'run', at: Date.now(), prog: {}, bad: {}, log: [] };
    if (g.kind === 'kit') { const t = String(a.tier || 'iron').toLowerCase(); g.args.tier = KIT[t] ? t : (Object.entries(KIT_RU).find(([k]) => t.includes(k)) || [0, 'iron'])[1]; }
    if (/^(need|stock|deliver)$/.test(g.kind)) { g.args.item = String(a.item || '').toLowerCase().replace(/^minecraft:/, ''); g.args.count = Math.max(1, Math.min(36 * 64 * 4, +a.count || (g.kind === 'stock' ? 64 : 1))); if (!g.args.item) throw new Error('какую вещь?'); }
    if (g.kind === 'build') this.planBuild(g);   // ошибки в фигуре - сразу мозгу, а не в середине стройки
    const old = this.goal(); if (old && old.state === 'run') this.log(`цель «${this.goalTitle(old)}» заменена новой`);
    this.saveGoal(g);
    this.log(`цель: ${this.goalTitle(g)}`);
    this.ev('цель', { kind: g.kind, title: this.goalTitle(g) });
    setTimeout(() => this.goalLoop().catch((e) => this.log('цель: ' + e.message)), 300);
    return `взялась: ${this.goalTitle(g)}. Делаю сама, по ходу скажу только важное`;
  }
  cancelGoal() { const g = this.goal(); if (!g || g.state !== 'run' && g.state !== 'stuck') return ''; g.state = 'cancel'; this.saveGoal(g); this.cancel(); return `цель «${this.goalTitle(g)}» отменена`; }
  resumeGoal() { const g = this.goal(); if (!g || g.state !== 'stuck') return ''; g.state = 'run'; g.bad = {}; this.saveGoal(g); setTimeout(() => this.goalLoop().catch(() => {}), 300); return 'продолжаю цель'; }
  goalTitle(g) {
    const a = g.args || {};
    switch (g.kind) {
      case 'need': return `дать ${a.who || 'тебе'} ${a.count} ${a.item}`;
      case 'stock': return `набрать ${a.count} ${a.item}${a.to && a.to !== 'home' ? ' для ' + a.to : ' в свой сундук'}`;
      case 'deliver': return `отнести ${a.count} ${a.item} ${a.who}`;
      case 'kit': return `собрать себе ${a.tier === 'diamond' ? 'алмазный' : a.tier === 'stone' ? 'каменный' : a.tier === 'wood' ? 'деревянный' : 'железный'} набор`;
      case 'together': return `вместе с ${a.who}: ${a.what || 'рядом'}`;
      case 'guard': return `охранять ${a.x} ${a.y} ${a.z}`;
      case 'escort': return `проводить ${a.who} до ${a.x} ${a.z}`;
      case 'find': return `найти ${a.what}`;
      case 'enchant': return `зачаровать ${a.item || 'снаряжение'}`;
      case 'repair': return `починить ${a.item}`;
      case 'build': return `построить: ${{ road: 'дорогу', wall: 'стену', floor: 'пол', clear: 'расчистить место', tunnel: 'тоннель', schematic: 'по схеме ' + (a.file || '') }[a.shape] || a.shape}`;
      default: return g.kind;
    }
  }
  goalText() {
    const g = this.goal(); if (!g || !/run|stuck/.test(g.state)) return '';
    const p = g.prog || {};
    const pr = p.total ? ` (${p.done || 0} из ${p.total})` : p.got !== undefined ? ` (есть ${p.got})` : '';
    return `цель ${this.goalTitle(g)}${pr}${g.state === 'stuck' ? ' - застряла: ' + (g.why || '') + '. «продолжай» или «отбой»' : ''}`;
  }

  /** Главный цикл: каждый круг - перехватчики, потом следующий шаг из дерева задач, проверка по факту. */
  async goalLoop() {
    if (this._goalBusy) return;
    this._goalBusy = true;
    try {
      for (let guard = 0; guard < 2000; guard++) {
        const g = this.goal();
        if (!g || g.state !== 'run') return;
        if (this.status !== 'online' || !this.bot || !this.bot.entity) return;   // продолжит после входа (bot.js, spawn)
        this._errandBusy = true;   // жизнь тела и мозг не перебивают
        let step;
        try { step = this.goalIntercept(g) || await this.goalNext(g); } catch (e) { step = { stuck: e.message }; }
        if (!step) { g.state = 'done'; g.doneAt = Date.now(); this.saveGoal(g); this.goalSay(g, `Готово: ${this.goalTitle(g)}.`); this.ev('цель_готова', { title: this.goalTitle(g) }); return; }
        if (step.stuck) { g.state = 'stuck'; g.why = step.stuck; this.saveGoal(g); this.goalSay(g, `Не выходит: ${this.goalTitle(g)}. ${step.stuck}. Скажите «продолжай» или «отбой».`); return; }
        if (step.handoff) { g.state = 'done'; this.saveGoal(g); this.startErrand(step.handoff); return; }
        const tok0 = this.token;
        let r = '', ok = false;
        try {
          r = await this.run(step.acts, 'цель: ' + step.title, 'master');
          ok = step.check ? step.check(r) : !/не получилось|задание отменено|на паузе|не на сервере/.test(r);
        } catch (e) { r = e.message; }
        const g2 = this.goal();
        if (!g2 || g2.state !== 'run') return;
        if (/задание отменено/.test(r) && this.token !== tok0 && this.taskOwner && this.taskOwner !== 'master') { /* перебил бой или своё - просто следующий круг */ }
        if (!ok && step.key) { g2.bad[step.key] = (g2.bad[step.key] || 0) + 1; this.log(`цель: способ «${step.title}» не вышел (${String(r).slice(0, 80)})`); }
        if (ok && step.key) delete g2.bad[step.key];
        if (step.after) step.after(g2, ok, r);
        g2.log = (g2.log || []).concat(`${ok ? '+' : '-'} ${step.title}`).slice(-12);
        this.saveGoal(g2);
        await sleep(ok ? 300 : 1500);
      }
    } finally { this._goalBusy = false; this._errandBusy = false; }
  }

  goalSay(g, text) {
    const boss = g.from; if (!boss || !this.bot || !this.bot.players || !this.bot.players[boss]) return;
    const near = this.player && this.player(boss) && this.player(boss).position.distanceTo(this.bot.entity.position) < 30;
    try { this.say(text.slice(0, 240), near ? 'local' : 'whisper', boss); } catch {}
  }

  /** Перехватчики: голод, полный инвентарь. Возвращают шаг или null. */
  goalIntercept(g) {
    const b = this.bot;
    if (b.food !== undefined && b.food <= 8) {
      const f = b.inventory.items().find((i) => GROUP.food.test(i.name));
      if (f && !(g.bad.eat >= 2)) return { key: 'eat', title: 'поесть', acts: [{ act: 'eat', item: f.name }] };
    }
    if (b.inventory.emptySlotCount && b.inventory.emptySlotCount() <= 1 && !/^(build|guard|escort|find|enchant|repair)$/.test(g.kind)) {
      const a = g.args;
      if (/^(need|deliver)$/.test(g.kind) && a.who && this.player(a.who) && this.goalHave(a.item) > 0) return null;   // отдать - само освободит
      const home = require('./life').home(this);
      if (!home) return { stuck: 'инвентарь полон, а своего дома с сундуками я не знаю' };
      const before = a.item ? this.goalHave(a.item) : 0;
      return { key: 'stash', title: 'выложить в свой сундук', acts: [{ act: 'goto', x: home.x, y: home.y, z: home.z }, { act: 'stash' }],
        after: (g2, ok) => { if (ok && a.item && g2.kind === 'stock') g2.prog.stored = (g2.prog.stored || 0) + Math.max(0, before - this.goalHave(a.item)); } };
    }
    return null;
  }

  /** Следующий шаг цели по состоянию мира. null - цель достигнута. */
  async goalNext(g) {
    const a = g.args, b = this.bot;
    switch (g.kind) {
      case 'need': case 'deliver': {
        if (g.prog.given) return null;
        const have = this.goalHave(a.item); g.prog.got = have;
        if (have < a.count) return this.needStep(g, a.item, a.count, 0);
        if (!a.who || a.who === this.opts.name) return null;
        if (g.kind === 'need' && this.player(a.who)) {
          return { title: `отдать ${a.who}`, acts: [{ act: 'give', who: a.who, item: a.item, count: a.count }], after: (g2, ok) => { if (ok) g2.prog.given = true; } };
        }
        // не рядом или курьер: дальше ведёт поручение (найти, отдать, подтвердить, домой)
        return { handoff: { plan: `find ${a.who}${a.x !== undefined ? ' ' + a.x + ' ' + a.z : ''}; give ${a.who} ${a.item} ${a.count}; confirm ${a.who}; home`, from: g.from, task: this.goalTitle(g) } };
      }
      case 'stock': {
        const have = this.goalHave(a.item) + (g.prog.stored || 0); g.prog.got = have;
        if (have < a.count && !g.prog.final) return this.needStep(g, a.item, Math.min(a.count - (g.prog.stored || 0), 27 * 64), 0);
        if (a.to && a.to !== 'home' && a.to !== this.opts.name) return { handoff: { plan: `find ${a.to}; give ${a.to} ${a.item} ${Math.min(this.goalHave(a.item), a.count)}; home`, from: g.from, task: this.goalTitle(g) } };
        if (this.goalHave(a.item) > 0 && !g.prog.final) { const home = require('./life').home(this); if (home) return { key: 'store', title: 'сложить в свой сундук', acts: [{ act: 'goto', x: home.x, y: home.y, z: home.z }, { act: 'stash' }], after: (g2, ok) => { if (ok) g2.prog.final = true; } }; }
        return null;
      }
      case 'kit': {
        for (const it of KIT[a.tier]) {
          const armor = /_(helmet|chestplate|leggings|boots)$|^shield$/.test(it);
          if (this.goalHave(it) > 0 || (armor && (this.bot.inventory.slots || []).slice(5, 9).concat([(this.bot.inventory.slots || [])[45]]).some((s) => s && s.name === it))) continue;
          return this.needStep(g, it, 1, 0);
        }
        const wear = this.bot.inventory.items().filter((i) => /_(helmet|chestplate|leggings|boots)$|^shield$/.test(i.name) && KIT[a.tier].includes(i.name));
        if (wear.length && !g.prog.equipped) return { title: 'надеть набор', acts: wear.map((i) => ({ act: 'equip', item: i.name })), after: (g2) => { g2.prog.equipped = true; }, check: () => true };
        return null;
      }
      case 'together': return this.togetherStep(g);
      case 'guard': return this.guardStep(g);
      case 'escort': return this.escortStep(g);
      case 'find': return this.findStep(g);
      case 'enchant': return g.prog.done ? null : { key: 'enchant', title: 'зачаровать на столе', acts: [{ act: 'goalFn', fn: (tok) => this.enchantNow(a, tok) }], after: (g2, ok) => { if (ok) g2.prog.done = true; } };
      case 'repair': return g.prog.done ? null : { key: 'repair', title: 'починить на наковальне', acts: [{ act: 'goalFn', fn: (tok) => this.repairNow(a, tok) }], after: (g2, ok) => { if (ok) g2.prog.done = true; } };
      case 'build': return this.buildStep(g);
    }
    return { stuck: `не знаю цель ${g.kind}` };
  }

  /**
   * Достать вещь: дерево задач по состоянию. Способы по порядку: свои сундуки (если по памяти там есть) -> добыть
   * (с нужной киркой: нет - сначала кирку) -> переплавить -> скрафтить (сначала ингредиенты) -> купить у жителей.
   * Негодный способ (2 неудачи) пропускается; кончились способы - вопрос хозяину.
   */
  /** Порода дерева для досок и брёвен: что в руках (брёвна и доски), иначе ближнее дерево, иначе дуб. */
  woodKind() {
    const b = this.bot, reg = b.registry, cnt = {};
    const kind = (n) => { const m = /^(?:stripped_)?(.+?)_(log|wood|stem|hyphae|planks)$/.exec(n); return m && reg.itemsByName[m[1] + '_planks'] ? m[1] : null; };
    for (const i of b.inventory.items()) { const k = kind(i.name); if (k) cnt[k] = (cnt[k] || 0) + i.count * (/_planks$/.test(i.name) ? 1 : 4); }
    const best = Object.entries(cnt).sort((x, y) => y[1] - x[1])[0];
    if (best) return best[0];
    try { const t = b.findBlock({ matching: (bl) => /_log$|_stem$/.test(bl.name) && !/^stripped_/.test(bl.name), maxDistance: 48 }); const k = t && kind(t.name); if (k) return k; } catch {}
    return 'oak';
  }
  woodLog(k) { return this.bot.registry.itemsByName[k + '_log'] ? k + '_log' : k + '_stem'; }

  needStep(g, item, count, depth) {
    if (depth > 6) return { stuck: `слишком длинная цепочка, чтобы получить ${item}` };
    const have = this.goalHave(item);
    if (have >= count) return null;
    const want = count - have, bad = (k) => (g.bad[k] || 0) >= 2;
    const b = this.bot, reg = b.registry;
    const chestKey = `chest:${item}`;
    const C = (this.memory && this.memory.data.chests) || {};
    const inChests = Object.values(C).some((c) => c.dim === this.dimName() && Object.keys(c.items || {}).some((n) => fitsItem(n, item)));
    if (inChests && !bad(chestKey)) return { key: chestKey, title: `взять ${item} из своих сундуков`, acts: [{ act: 'obtain', item, count: want, noTrade: true }] };
    const real = GROUP[item] ? (item === 'planks' || item === 'wood' ? this.woodKind() + '_planks' : item === 'wool' ? 'white_wool' : item === 'food' ? 'bread' : this.woodLog(this.woodKind())) : item;
    // сырьё: добыча
    const raw = RAW.find(([re]) => re.test(real));
    if (raw && raw[1] !== 'trade') {
      const [, how, blk, tier] = raw, key = `${how}:${real}`;
      if (tier >= 0) {   // нужна кирка не хуже tier
        const hasPick = PICKS.slice(tier).some((p) => this.goalHave(p) > 0);
        if (!hasPick) { const pick = PICKS[Math.max(0, tier)]; const s = this.needStep(g, pick, 1, depth + 1); if (s) return s; }
      }
      // рядом кончилось (одна неудача) - сменить место, как Baritone ищет следующую жилу, и попробовать ещё раз
      if (g.bad[key] === 1 && !(g.prog.moved || {})[key]) return { title: 'сменить место добычи', acts: [{ act: 'wander' }], check: () => true, after: (g2) => { g2.prog.moved = { ...(g2.prog.moved || {}), [key]: 1 }; } };
      if (how === 'hunt' || how === 'shear') {
        const mob = blk(real);
        // стержни ифрита - только в крепости Незера: из обычного мира не идти наугад, а сказать
        if (mob === 'blaze' && !/nether|незер/i.test(String(this.dimName()))) return { stuck: 'стержни ифрита - в крепости Незера: отведите меня туда или скажите координаты крепости' };
        if (HOSTILE.test(mob) && !b.inventory.items().some((i) => /_sword$/.test(i.name))) { const s = this.needStep(g, 'stone_sword', 1, depth + 1); if (s) return s; }
        if (how === 'shear' && this.goalHave('shears') < 1) { const s = this.needStep(g, 'shears', 1, depth + 1); if (s) return s; }
        if (g.bad[key] === 1 && !(g.prog.moved || {})[key]) return { title: `поискать ${mob} в другом месте`, acts: [{ act: 'wander' }], check: () => true, after: (g2) => { g2.prog.moved = { ...(g2.prog.moved || {}), [key]: 1 }; } };
        if (!bad(key)) { const before = this.goalHave(item); return { key, title: how === 'shear' ? 'постричь овец' : `добыть с ${mob}`, acts: [how === 'shear' ? { act: 'shear' } : { act: 'hunt', animal: mob, count: Math.min(8, want) }], check: () => this.goalHave(item) > before }; }
      } else if (!bad(key)) {
        // порциями (по 32-64): после каждой - перехватчики (полный инвентарь, еда); как Baritone mine с legitMine
        // брёвна и камень - с запасом (на доски, палки, верстак: иначе рубит по одному бревну 3 раза)
        const n = Math.min(Math.max(want, how === 'gather' ? 8 : 1), how === 'mine' ? 16 : 64);
        const act = how === 'harvest' ? { act: 'harvest', crop: blk(real), count: n } : how === 'mine' ? { act: 'mine', block: blk(real), count: n } : { act: 'gather', block: blk(real), count: n };
        const before = this.goalHave(item);
        return { key, title: `${how === 'mine' ? 'накопать' : how === 'harvest' ? 'собрать' : 'добыть'} ${n} ${real}`, acts: [act], check: () => this.goalHave(item) > before };
      }
    }
    // переплавка
    if (SMELT[real] && !bad(`smelt:${real}`)) {
      const src = SMELT[real], s = this.needStep(g, src, want, depth + 1); if (s) return s;
      const fuel = this.goalHave('coal') + this.goalHave('charcoal') + this.goalHave('log') / 2;
      if (fuel < Math.ceil(want / 8)) { const f = this.needStep(g, 'coal', Math.ceil(want / 8), depth + 1); if (f && !f.stuck) return f; }
      const before = this.goalHave(item);
      return { key: `smelt:${real}`, title: `переплавить ${want} ${src}`, acts: [{ act: 'smelt', item: src, count: want }], check: () => this.goalHave(item) > before };
    }
    // крафт: ингредиенты из рецепта игры, потом скрафтить
    const id = reg.itemsByName[real];
    if (id && !bad(`craft:${real}`)) {
      let recs = []; try { recs = b.recipesAll(id.id, null, true) || []; } catch {}
      if (recs.length) {
        const r = recs[0], per = r.result.count || 1, times = Math.ceil(want / per);
        for (const d of r.delta) if (d.count < 0) {
          const name = reg.items[d.id].name, need = -d.count * times;
          // доски и палки - из любого дерева
          const alias = /_planks$/.test(name) ? 'planks' : name;
          // любая порода: есть доски - любые, нет - той породы, что в руках или растёт рядом (playtest 05.12: ели вокруг и
          // 4 еловых бревна, а цель искала дуб - «oak_log рядом нет»)
          // камень для инструментов - любой из трёх: что есть в руках, иначе булыжник (в Незере - чернокамень); рецепт
          // первым отдаёт сланцевый булыжник, и цель шла копать глубинный сланец у поверхности (playtest 05.12, «каменный набор»)
          const STONE = ['cobblestone', 'cobbled_deepslate', 'blackstone'];
          const stone = STONE.includes(name) ? (STONE.find((n) => this.goalHave(n) >= need) || (/nether|незер/i.test(String(this.dimName())) ? 'blackstone' : 'cobblestone')) : null;
          const s = this.needStep(g, alias === 'planks' ? (this.goalHave('planks') >= need ? 'planks' : this.woodKind() + '_planks') : stone || name, need, depth + 1);
          if (s) return s;
        }
        if (r.requiresTable && this.goalHave('crafting_table') < 1 && !b.findBlock({ matching: reg.blocksByName.crafting_table.id, maxDistance: 32 })) { const s = this.needStep(g, 'crafting_table', 1, depth + 1); if (s) return s; }
        const before = this.goalHave(item);
        return { key: `craft:${real}`, title: `скрафтить ${want} ${real}`, acts: [{ act: 'craft', item: real, count: want }], check: () => this.goalHave(item) > before };
      }
    }
    if (!bad(`trade:${real}`)) { const before = this.goalHave(item); return { key: `trade:${real}`, title: `купить ${real} у жителей`, acts: [{ act: 'trade', want: real, count: want }], check: () => this.goalHave(item) > before }; }
    return { stuck: `не нашла, как достать ${real}: ${Object.keys(g.bad).filter((k) => g.bad[k] >= 2).join(', ') || 'способов нет'}` };
  }

  // ---------- вместе, охрана, проводить, найти ----------
  togetherStep(g) {
    const a = g.args, p = this.player(a.who);
    if (!this.bot.players[a.who]) { g.prog.gone = (g.prog.gone || 0) + 1; return g.prog.gone > 40 ? null : { title: 'подождать', acts: [{ act: 'goalFn', fn: () => sleep(15000).then(() => 'жду') }], check: () => true }; }
    g.prog.gone = 0;
    if (!p || p.position.distanceTo(this.bot.entity.position) > 8) return { key: 'come', title: `подойти к ${a.who}`, acts: [{ act: 'come', who: a.who }] };
    const w = String(a.what || '').toLowerCase();
    const job = /коп|шахт|камен|mine|dig/.test(w) ? { act: 'gather', block: 'stone', count: 8 } : /руб|лес|дерев|chop|wood/.test(w) ? { act: 'gather', block: 'log', count: 8 } : /урож|поле|harvest/.test(w) ? { act: 'harvest', count: 16 } : /рыб|fish/.test(w) ? { act: 'fish', count: 3 } : /земл|dirt/.test(w) ? { act: 'gather', block: 'dirt', count: 8 } : null;
    if (job && !(g.bad[job.act] >= 2)) return { key: job.act, title: w || job.act, acts: [job] };
    return { title: 'рядом', acts: [{ act: 'goalFn', fn: () => sleep(5000).then(() => 'рядом') }], check: () => true };
  }
  guardStep(g) {
    const a = g.args, me = this.bot.entity.position;
    if (Math.hypot(me.x - a.x, me.z - a.z) > (+a.radius || 8) + 4) return { key: 'back', title: 'к точке охраны', acts: [{ act: 'goto', x: a.x, y: a.y, z: a.z }] };
    const isH = (e) => (this.guard ? this.guard.isHostile(e) : e.type === 'hostile');
    const foe = Object.values(this.bot.entities).filter((e) => e.position && isH(e) && Math.hypot(e.position.x - a.x, e.position.z - a.z) < (+a.radius || 8) + 6).sort((x, y) => x.position.distanceTo(me) - y.position.distanceTo(me))[0];
    if (foe && this.bot.health > 8) return { title: `прогнать ${foe.name}`, acts: [{ act: 'attack', mob: foe.name }], check: () => true };
    if (g.args.until && Date.now() > g.args.until) return null;
    return { title: 'на посту', acts: [{ act: 'goalFn', fn: () => sleep(3000).then(() => 'на посту') }], check: () => true };
  }
  escortStep(g) {
    const a = g.args, me = this.bot.entity.position, d = Math.hypot(me.x - a.x, me.z - a.z);
    if (d < 6) return null;
    const p = this.player(a.who);
    if (!p || p.position.distanceTo(me) > 14) {   // отстал - подождать, позвать
      g.prog.wait = (g.prog.wait || 0) + 1;
      if (g.prog.wait > 20) return { stuck: `${a.who} отстал и не догоняет` };
      if (g.prog.wait % 4 === 1) this.say(`Жду вас, идём к ${a.x} ${a.z}.`, p ? 'local' : 'whisper', a.who);
      return { title: 'подождать', acts: [{ act: 'goalFn', fn: () => sleep(4000).then(() => 'жду') }], check: () => true };
    }
    g.prog.wait = 0;
    const k = Math.min(1, 20 / d), tx = Math.round(me.x + (a.x - me.x) * k), tz = Math.round(me.z + (a.z - me.z) * k);
    return { key: 'leg', title: `вести к ${a.x} ${a.z}`, acts: [{ act: 'travel', x: tx, z: tz }] };
  }
  findStep(g) {
    const a = g.args, q = String(a.what || '').toLowerCase();
    let poi = [];
    try { poi = Object.values(this.worldMap.load(this.bot.game.dimension).poi || {}); } catch {}
    const me = this.bot.entity.position;
    const hit = poi.filter((v) => String(v.kind).toLowerCase().includes(q) || q.includes(String(v.kind).toLowerCase())).sort((x, y) => Math.hypot(x.x - me.x, x.z - me.z) - Math.hypot(y.x - me.x, y.z - me.z))[0];
    if (hit) {
      if (!g.prog.noted) { try { this.remember && this.remember({ name: `${hit.kind} у ${hit.x} ${hit.z}`, x: hit.x, y: hit.y || 64, z: hit.z, note: 'нашла по просьбе' }); } catch {} g.prog.noted = true; this.goalSay(g, `Нашла: ${hit.kind} у ${hit.x} ${hit.z}.`); }
      return null;
    }
    g.prog.rounds = (g.prog.rounds || 0) + 1;
    if (g.prog.rounds > (+a.rounds || 8)) return { stuck: `обошла ${g.prog.rounds - 1} сторон, ${a.what} не видела` };
    return { title: `разведка (${g.prog.rounds})`, acts: [{ act: 'wander' }], check: () => true };
  }

  // ---------- зачарования и починка ----------
  async enchantNow(a, tok) {
    const b = this.bot, reg = b.registry;
    const t = b.findBlock({ matching: reg.blocksByName.enchanting_table.id, maxDistance: 48 });
    if (!t) throw new Error('стола зачарований рядом нет');
    const lapis = b.inventory.items().find((i) => i.name === 'lapis_lazuli');
    if (!lapis) throw new Error('нет лазурита');
    const item = b.inventory.items().find((i) => (a.item ? i.name.includes(a.item) : /_(pickaxe|sword|axe|helmet|chestplate|leggings|boots|shovel)$|^bow$/.test(i.name)) && !(i.enchants && i.enchants.length));
    if (!item) throw new Error('нечего зачаровывать (без чар)');
    const { goals } = require('mineflayer-pathfinder');
    await this.goto(new goals.GoalNear(t.position.x, t.position.y, t.position.z, 2), tok, 60000);
    const tbl = await b.openEnchantmentTable(t);
    try {
      await tbl.putTargetItem(item); await tbl.putLapis(lapis);
      await new Promise((r) => { tbl.once('ready', r); setTimeout(r, 3000); });
      const lvl = b.experience ? b.experience.level : 0;
      let pick = -1; tbl.enchantments.forEach((e, i) => { if (e && e.level > 0 && e.level <= lvl) pick = i; });
      if (pick < 0) throw new Error(`мало опыта (уровень ${lvl})`);
      await tbl.enchant(pick);
      await tbl.takeTargetItem();
      return `зачаровала ${item.name}`;
    } finally { try { tbl.close(); } catch {} }
  }
  async repairNow(a, tok) {
    const b = this.bot, reg = b.registry;
    const an = b.findBlock({ matching: (bl) => /anvil$/.test(bl.name), maxDistance: 48 });
    if (!an) throw new Error('наковальни рядом нет');
    const items = b.inventory.items().filter((i) => i.name.includes(a.item || '') && i.durabilityUsed !== undefined);
    if (!items.length) throw new Error(`нет ${a.item}`);
    const one = items[0], two = items[1] || b.inventory.items().find((i) => i.name === 'enchanted_book');
    if (!two) throw new Error('нечем чинить: нужна вторая такая же вещь или книга');
    const { goals } = require('mineflayer-pathfinder');
    await this.goto(new goals.GoalNear(an.position.x, an.position.y, an.position.z, 2), tok, 60000);
    const anv = await b.openAnvil(an);
    try { await anv.combine(one, two); return `починила ${one.name}`; } finally { try { anv.close(); } catch {} }
  }

  // ---------- стройка ----------
  /** Высота земли в столбце (верх твёрдого, не листва), только в загруженных чанках. */
  groundAt(x, z) {
    const b = this.bot, Vec3 = require('vec3').Vec3;
    const y0 = Math.floor(b.entity.position.y);
    for (let y = Math.min(319, y0 + 24); y >= Math.max(-64, y0 - 24); y--) {
      const k = b.blockAt(new Vec3(x, y, z));
      if (!k) return null;
      if (k.boundingBox === 'block' && !/leaves|_log$/.test(k.name)) return y;
    }
    return null;
  }
  planBuild(g) {
    const a = g.args;
    if (a.shape === 'schematic') {
      if (!a.blocks) throw new Error('схема ещё не прочитана');
    } else if (!/^(road|wall|floor|clear|tunnel)$/.test(a.shape)) throw new Error('фигуры: road, wall, floor, clear, tunnel или схема из файла');
    const need = { road: ['x1', 'z1', 'x2', 'z2'], wall: ['x1', 'z1', 'x2', 'z2'], floor: ['x1', 'z1', 'x2', 'z2', 'y'], clear: ['x1', 'y1', 'z1', 'x2', 'y2', 'z2'], tunnel: ['x1', 'y', 'z1', 'x2', 'z2'], schematic: ['x', 'y', 'z'] }[a.shape];
    for (const k of need) if (a[k] === undefined || isNaN(+a[k])) throw new Error(`для ${a.shape} нужны ${need.join(', ')}`);
    const vol = a.shape === 'clear' ? (Math.abs(a.x2 - a.x1) + 1) * (Math.abs(a.y2 - a.y1) + 1) * (Math.abs(a.z2 - a.z1) + 1) : a.shape === 'floor' ? (Math.abs(a.x2 - a.x1) + 1) * (Math.abs(a.z2 - a.z1) + 1) : a.blocks ? a.blocks.length : 0;
    if (vol > 20000) throw new Error(`слишком большая стройка (${vol} блоков), до 20000 за раз`);
    g.prog.i = 0; g.prog.done = 0; g.prog.skip = [];
  }
  buildOps(g) {
    if (!this._buildOps || this._buildOps.at !== g.at) this._buildOps = { at: g.at, ops: shapeOps(g.args, (x, z) => this.groundAt(x, z)) };
    g.prog.total = this._buildOps.ops.length;
    return this._buildOps.ops;
  }
  buildStep(g) {
    const ops = this.buildOps(g);
    if (!ops.length) return { stuck: 'место не прогружено - подойдите со мной ближе к стройке' };
    // материалы заранее (Litematica Printer: без материалов не начинать), с запасом на оставшееся
    const left = ops.slice(g.prog.i);
    const mat = materials(left.map((o) => (o.op === 'replace' || o.op === 'floor' ? { ...o, op: 'place' } : o)));
    for (const [blk, n] of Object.entries(mat)) {
      const it = ITEM_OF(blk), have = this.goalHave(it);
      if (have < Math.min(n, 64)) { const s = this.needStep(g, it, Math.min(n, 3 * 64), 0); if (s) return s.stuck ? { stuck: `для стройки не хватает ${it}: ${s.stuck}` } : s; }
    }
    if (g.prog.i >= ops.length) {
      if (g.prog.skip && g.prog.skip.length && !g.prog.second) { g.prog.second = true; g.prog.i = 0; return { title: 'второй проход: доделать пропущенное', acts: [{ act: 'goalFn', fn: async () => 'ещё раз' }], check: () => true }; }
      if (g.prog.skip && g.prog.skip.length) this.goalSay(g, `Стройка готова, кроме ${g.prog.skip.length} блоков (чужое или некуда приставить).`);
      return null;
    }
    return { key: 'build', title: `стройка ${g.prog.done}/${ops.length}`, acts: [{ act: 'goalFn', fn: (tok) => this.buildChunk(g, ops, tok) }], check: (r) => !/не получилось/.test(r) };
  }
  /** Кусок стройки (до 48 операций): подойти, сломать лишнее, поставить, проверить; темп как у игрока. */
  async buildChunk(g, ops, tok) {
    const b = this.bot, Vec3 = require('vec3').Vec3, { goals } = require('mineflayer-pathfinder');
    let n = 0, done = 0;
    const deferred = [];
    while (g.prog.i < ops.length && n < 48) {
      const o = ops[g.prog.i++]; n++;
      const at = new Vec3(o.x, o.y, o.z), cur = b.blockAt(at);
      if (!cur) { deferred.push(o); continue; }
      const target = o.name, isAir = cur.boundingBox === 'empty' && !/water|lava/.test(cur.name);
      try {
        if (o.op === 'break' || (o.op === 'replace' && cur.name !== target)) {
          if (!isAir && !(o.soft && cur.boundingBox === 'block')) {
            if (b.entity.position.distanceTo(at) > 4.2) await this.goto(new goals.GoalNear(o.x, o.y, o.z, 3), tok, 60000);
            await this.skills.breakAt({ x: o.x, y: o.y, z: o.z }, tok);
          }
        }
        if (o.op === 'place' || o.op === 'replace' || (o.op === 'floor' && isAir) || o.op === 'torch') {
          const now = b.blockAt(at);
          if (o.op === 'torch') { const up = b.blockAt(at.offset(0, 1, 0)); if (!up || up.boundingBox !== 'empty' || this.goalHave('torch') < 1) continue; }
          if (now && now.name === target) { done++; continue; }
          const pos = o.op === 'torch' ? at.offset(0, 1, 0) : at;
          const extra = await this.orientFor(o, pos, tok);
          await this.skills.place({ block: ITEM_OF(target), x: pos.x, y: pos.y, z: pos.z, master: true, ...extra }, tok);
          await sleep(150 + Math.random() * 200);   // темп игрока: не «скаффолд» для Vulcan
          const chk = b.blockAt(pos);
          if (!chk || (chk.name !== target && !(o.op === 'torch' && /torch/.test(chk.name)))) deferred.push(o);
        }
        done++;
      } catch (e) {
        if (this.isCancel && this.isCancel(e)) { g.prog.i--; throw e; }
        // не к чему приставить - позже (сосед появится), чужое или не ломается - пропустить
        if (/не к чему|занято|далеко|No path/i.test(e.message) && !o.retry) deferred.push({ ...o, retry: 1 });
        else g.prog.skip = (g.prog.skip || []).concat(`${o.x} ${o.y} ${o.z}`).slice(-200);
      }
    }
    // отложенное - в конец очереди один раз (опоры появятся после соседей)
    if (deferred.length) ops.push(...deferred.filter((o) => !o.retry || o.retry < 2).map((o) => ({ ...o, retry: (o.retry || 0) + 1 })));
    g.prog.done = (g.prog.done || 0) + done; g.prog.total = ops.length;
    this.saveGoal(g);
    return `поставлено и убрано ${done}, отложено ${deferred.length}`;
  }

  /**
   * Поворот блока по схеме (29.11): в игре ступени, двери, калитки смотрят туда, куда смотрел игрок, а сундук, печь,
   * бочка, тыква - на игрока. Перед установкой встать в 2 блоках с нужной стороны (тогда взгляд на блок - в нужную
   * сторону); брёвна и колонны (axis) - приставить к соседу по своей оси. Верхние половины - снизу к блоку над ними.
   */
  async orientFor(o, pos, tok) {
    const p = o.props; if (!p) return {};
    const D = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
    if (p.axis && p.axis !== 'y') return { refOrder: p.axis === 'x' ? [[1, 0, 0], [-1, 0, 0], [0, -1, 0]] : [[0, 0, 1], [0, 0, -1], [0, -1, 0]] };
    // верхняя половина (полублок сверху, перевёрнутая ступень, люк у потолка) - приставить снизу к блоку над ним, как игрок
    const top = p.type === 'top' || (p.half === 'top' && !/_door$/.test(o.name));
    const up = top ? { refOrder: [[0, 1, 0]] } : {};
    if (!D[p.facing] || !/_stairs$|_door$|_trapdoor$|_fence_gate$|chest$|furnace$|smoker$|barrel$|carved_pumpkin|jack_o_lantern|loom$|stonecutter$|lectern$|_glazed_terracotta$/.test(o.name)) return up;
    // «лицом к игроку»: сундук, печь...; люк, поставленный на пол или к потолку, тоже смотрит на игрока (петли от него)
    const toward = /chest$|furnace$|smoker$|barrel$|carved_pumpkin|jack_o_lantern|loom$|stonecutter$|lectern$|_trapdoor$/.test(o.name);
    const [lx, lz] = toward ? D[p.facing].map((v) => -v) : D[p.facing];   // куда смотреть при установке
    const sx = pos.x - 2 * lx, sz = pos.z - 2 * lz;
    try { const { goals } = require('mineflayer-pathfinder'); await this.goto(new goals.GoalBlock(sx, pos.y, sz), tok, 30000); } catch (e) { if (this.isCancel && this.isCancel(e)) throw e; }
    // люк - только сверху или снизу (к боковой грани он прилип бы петлями к соседу и смотрел бы от него)
    return /_trapdoor$/.test(o.name) ? { refOrder: top ? [[0, 1, 0]] : [[0, -1, 0]] } : up;
  }

  /** Схема из файла (папка схем программы или путь): прочитать и начать стройку с угла x y z. */
  async startSchematic(a) {
    const fs = require('fs'), path = require('path');
    const dirs = [process.env.TOTEMBOTS_SCHEMATICS, this.opts.schematicsDir, path.join(process.env.APPDATA || require('os').homedir(), 'TotemBots', 'schematics'), path.join(process.env.APPDATA || '', '.minecraft', 'schematics')].filter(Boolean);
    let file = String(a.file || '');
    if (!fs.existsSync(file)) { for (const d of dirs) for (const ext of ['', '.litematic', '.schem']) { const f = path.join(d, file + ext); if (fs.existsSync(f)) { file = f; break; } } }
    // по имени в подпапках («построй домик» - «Дома\домик.litematic»): точное имя, иначе часть имени
    if (!fs.existsSync(file) && file) {
      const q = file.toLowerCase().replace(/\.(litematic|schem|schematic)$/, ''), found = [];
      const walk = (d, depth) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const f = path.join(d, e.name); if (e.isDirectory() && depth < 6 && !e.name.startsWith('.')) walk(f, depth + 1); else if (/\.(litematic|schem|schematic)$/i.test(e.name)) found.push(f); } };
      for (const d of dirs) walk(d, 0);
      const nm = (f) => path.basename(f).toLowerCase().replace(/\.(litematic|schem|schematic)$/, '');
      file = found.find((f) => nm(f) === q) || found.find((f) => nm(f).includes(q)) || file;
    }
    if (!fs.existsSync(file)) throw new Error(`нет схемы «${a.file}» в папке схем`);
    const sch = await parseSchematic(fs.readFileSync(file));
    let { x, y, z } = a, rot = +a.rot || 0;
    // «построй тут»: место и поворот по тому, кто просит (стоит и смотрит, где строить)
    if (a.here) {
      const who = a.who || a.from, e = who && this.bot.players[who] && this.bot.players[who].entity;
      if (!e) throw new Error(`не вижу ${who || 'вас'} рядом - встаньте, где строить, рядом со мной`);
      const dims = [0, 1, 2].map((k) => Math.max(...sch.blocks.map((b) => [b.x, b.y, b.z][k])) + 1);
      ({ x, y, z, rot } = placeNear(e.position, e.yaw, dims));
    }
    const blocks = transformBlocks(sch.blocks, rot, !!a.mirror);
    // «построй тут» из чата - только примерка: стройка начнётся после «строй» (владелец 29.11: «не начинать, пока не
    // убедился, как выглядит и где встанет»). Посмотреть - вкладка «Схемы», там же «Строить»
    if (!a.confirmed) {   // и «!buildSchematic» с координатами от нейросети - тоже только примерка
      const name = path.basename(file).replace(/\.[a-z]+$/, '');
      const m = this.memory && this.memory.bot(this.opts.name);
      if (m) { m.pendingBuild = { file: path.basename(file), path: file, name, x, y, z, rot, mirror: !!a.mirror, from: a.from, at: Date.now(), count: blocks.length }; this.memory.save(); }
      this.say(`Примерка «${name}»: ${a.here ? 'перед вами, ' : ''}угол ${x} ${y} ${z}, ${blocks.length} блоков. Посмотрите во вкладке «Схемы» в программе. Строить - скажите «строй», не то - «отбой».`, 'local');
      return `примерка «${name}» у ${x} ${y} ${z} ждёт подтверждения («строй»)`;
    }
    return this.startGoal({ kind: 'build', shape: 'schematic', file: path.basename(file), blocks, x, y, z, from: a.from });
  }
  pendingBuild() { const m = this.memory && this.memory.bot(this.opts.name); const p = m && m.pendingBuild; return p && Date.now() - p.at < 3 * 3600000 ? p : null; }
  clearPendingBuild() { const m = this.memory && this.memory.bot(this.opts.name); if (m && m.pendingBuild) { delete m.pendingBuild; this.memory.save(); return true; } return false; }
  /** «строй» - начать стройку по примерке (только той, что ждёт подтверждения; без примерки - ничего не строит). */
  async confirmBuild(a = {}) {
    const p = this.pendingBuild();
    if (!p) return 'примерки нет: сначала «построй <схема> тут» или выберите место во вкладке «Схемы»';
    this.clearPendingBuild();
    return this.startSchematic({ file: p.path, x: p.x, y: p.y, z: p.z, rot: p.rot, mirror: p.mirror, from: a.from || p.from, confirmed: true });
  }

  // ---------- профессия и распорядок (life.js вызывает workShift) ----------
  profession() { const m = this.memory && this.memory.bot(this.opts.name); return m ? m.profession || null : null; }
  setProfession(a) {
    const m = this.memory && this.memory.bot(this.opts.name); if (!m) return 'нет памяти';
    const k = String(a.kind || '').toLowerCase();
    const kind = /ферм|урож|поле|farm/.test(k) ? 'farmer' : /рыб|fish/.test(k) ? 'fisher' : /лес|руб|дров|lumber|wood/.test(k) ? 'lumber' : /шахт|коп|mine/.test(k) ? 'miner' : /торг|trade/.test(k) ? 'trader' : /нет|никак|off|none|брось/.test(k) ? null : undefined;
    if (kind === undefined) throw new Error('профессии: фермер, рыбак, лесоруб, шахтёр, торговец (или «нет»)');
    const p0 = this.bot && this.bot.entity ? this.bot.entity.position : null;
    m.profession = kind ? { kind, at: Date.now(), place: p0 ? { x: Math.floor(p0.x), y: Math.floor(p0.y), z: Math.floor(p0.z), dim: this.dimName() } : null } : null;
    this.memory.save();
    return kind ? `работаю: ${{ farmer: 'фермер', fisher: 'рыбак', lumber: 'лесоруб', miner: 'шахтёр', trader: 'торговец' }[kind]}. Днём работа, добытое - в сундуки дома, вечером домой` : 'профессию бросила';
  }
  /** Одна смена работы (как круг игрока: дело по профессии -> сложить добытое). */
  async workShift(tok) {
    const p = this.profession(); if (!p) return;
    this.workAt = Date.now();
    const b = this.bot;
    if (p.place && p.place.dim === this.dimName() && Math.hypot(p.place.x - b.entity.position.x, p.place.z - b.entity.position.z) > 24) await this.walkTo(p.place, tok, 300000);
    if (p.kind === 'farmer') { await this.harvest({}, tok).catch(() => {}); await this.harvest({ sowOnly: true }, tok).catch(() => {}); }
    else if (p.kind === 'fisher') await this.run([{ act: 'fish', count: 10 }], 'смена: рыбалка', 'self');
    else if (p.kind === 'lumber') await this.skills.gather({ block: 'log', count: 16 }, tok);
    else if (p.kind === 'miner') await this.skills.gather({ block: 'stone', count: 32 }, tok);
    else if (p.kind === 'trader') await this.run([{ act: 'trades' }], 'смена: торговля', 'self');
    if (b.inventory.emptySlotCount() < 12) await this.stash({}, tok).catch(() => {});
  }
}

module.exports = { Goals, placeNear, propsOf, parseSchematic, transformBlocks, shapeOps, orderOps, materials, KIT };
