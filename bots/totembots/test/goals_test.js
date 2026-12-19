// Цели на модели тела (без сервера): дерево задач по инвентарю (нет кирки - сначала кирка из брёвен), полный
// инвентарь - в сундук и дальше, негодный способ - другой, способов нет - вопрос хозяину, продолжение после
// «перезапуска», стройка (порядок, материалы), схемы .schem и .litematic. node test/goals_test.js
const path = require('path'), zlib = require('zlib');
const EventEmitter = require('events');
const { Goals, parseSchematic, shapeOps, materials } = require(path.resolve(__dirname, '../app/goals.js'));
const { Errands } = require(path.resolve(__dirname, '../app/errand.js'));
const nbt = require('prismarine-nbt');

const ITEMS = ['oak_log', 'oak_planks', 'stick', 'crafting_table', 'wooden_pickaxe', 'stone_pickaxe', 'cobblestone', 'coal', 'raw_iron', 'iron_ingot', 'emerald', 'bread', 'torch', 'stone_bricks', 'iron_pickaxe', 'dirt', 'stone_sword', 'gunpowder', 'blaze_rod'];
const reg = { itemsByName: {}, items: {}, blocksByName: { crafting_table: { id: 99 } } };
ITEMS.forEach((n, i) => { reg.itemsByName[n] = { id: i, name: n }; reg.items[i] = { id: i, name: n }; });
const id = (n) => reg.itemsByName[n].id;
const RECIPES = {
  oak_planks: { result: { count: 4 }, delta: [{ id: id('oak_log'), count: -1 }] },
  stick: { result: { count: 4 }, delta: [{ id: id('oak_planks'), count: -2 }] },
  crafting_table: { result: { count: 1 }, delta: [{ id: id('oak_planks'), count: -4 }] },
  wooden_pickaxe: { result: { count: 1 }, delta: [{ id: id('oak_planks'), count: -3 }, { id: id('stick'), count: -2 }], requiresTable: true },
  stone_bricks: { result: { count: 4 }, delta: [{ id: id('cobblestone'), count: -4 }] },
  stone_sword: { result: { count: 1 }, delta: [{ id: id('cobblestone'), count: -2 }, { id: id('stick'), count: -1 }], requiresTable: true },
};

function body(mem, opts = {}) {
  const tb = new EventEmitter();
  for (const M of [Errands, Goals]) for (const k of Object.getOwnPropertyNames(M.prototype)) if (k !== 'constructor') tb[k] = M.prototype[k];
  const inv = opts.inv || {};
  const items = () => Object.entries(inv).filter(([, c]) => c > 0).map(([name, count]) => ({ name, count, type: id(name) }));
  const slots = () => items().reduce((s, i) => s + Math.ceil(i.count / 64), 0);
  Object.assign(tb, {
    opts: { name: 'Alex', masters: ['Valghard'] }, status: 'online', token: 1, said: [], ran: [], logs: [], inv,
    bot: {
      entity: { position: { x: 0, y: 64, z: 0, distanceTo: () => 2 } }, food: 20, health: 20, players: { Valghard: {} }, registry: reg, game: { dimension: 'overworld' }, entities: {},
      inventory: { items, emptySlotCount: () => 36 - slots(), slots: [] },
      recipesAll: (i) => (RECIPES[reg.items[i].name] ? [RECIPES[reg.items[i].name]] : []),
      findBlock: () => (opts.table ? { position: {} } : null),
    },
    memory: { data: { places: opts.home ? { h: { name: 'мой дом', x: 5, y: 64, z: 5, dim: 'обычный мир', at: 1 } } : {}, chests: opts.chests || {} }, bot: (n) => (mem.bots[n] = mem.bots[n] || {}), save() { mem.saved = (mem.saved || 0) + 1; } },
    log(t) { this.logs.push(t); }, ev() {}, dimName: () => 'обычный мир', say(t, ch, to) { this.said.push(`${to}: ${t}`); }, cancel() {},
    player: (n) => (opts.near && n === opts.near ? { position: { x: 1, y: 64, z: 1, distanceTo: () => 2 } } : null),
    async run(acts) {
      for (const a of acts) {
        this.ran.push(a.act + (a.item || a.block ? ':' + (a.item || a.block) : ''));
        const r = await (opts.script || script)(a, this);
        if (/не получилось/.test(r)) return r;
      }
      return 'готово';
    },
  });
  return tb;
}
// мир по умолчанию: рубится, копается, крафтится по рецептам, выкладывается в сундук
function script(a, t) {
  const inv = t.inv;
  if (a.act === 'gather') { const k = a.block === 'stone' ? 'cobblestone' : a.block; inv[k] = (inv[k] || 0) + Math.min(a.count, 64); return 'добыла'; }
  if (a.act === 'craft') {
    const r = RECIPES[a.item]; if (!r) return 'не получилось: нет рецепта';
    const times = Math.ceil(a.count / r.result.count);
    for (const d of r.delta) { const n = reg.items[d.id].name; if ((inv[n] || 0) < -d.count * times) return `не получилось: не хватает ${n}`; }
    for (const d of r.delta) inv[reg.items[d.id].name] += d.count * times;
    inv[a.item] = (inv[a.item] || 0) + r.result.count * times; return 'скрафтила';
  }
  if (a.act === 'stash') { for (const k of Object.keys(inv)) if (!/pickaxe/.test(k)) inv[k] = 0; return 'выложила'; }
  if (a.act === 'give') { inv[a.item] = Math.max(0, (inv[a.item] || 0) - a.count); return 'отдала'; }
  if (a.act === 'trade') return 'не получилось: жители не продают';
  return 'готово';
}
const sleep0 = global.setTimeout;
const wait = (ms) => new Promise((r) => sleep0(r, ms));
const results = [];
const ok = (name, cond, extra = '') => { results.push(!!cond); console.log(`${cond ? 'да ' : 'НЕТ'} ${name}${extra ? ' - ' + extra : ''}`); };

(async () => {
  global.setTimeout = (f, ms, ...a) => sleep0(f, Math.min(ms, 3), ...a);
  // 1. «набери 2 стака булыжника» с пустыми руками: сначала кирка из брёвен, потом камень порциями, в конце - в сундук
  {
    const mem = { bots: {} }, tb = body(mem, { home: true });
    tb.startGoal({ kind: 'stock', item: 'cobblestone', count: 128, from: 'Valghard' });
    await wait(500);
    const g = tb.goal(), seq = tb.ran.join(' ');
    ok('без кирки: брёвна -> доски -> палки -> верстак -> кирка -> камень', /gather:oak_log.*craft:oak_planks.*craft:stick.*craft:wooden_pickaxe.*gather:stone/.test(seq), seq);
    ok('набрала 128 и сложила в свой сундук, цель готова', g && g.state === 'done' && /stash/.test(seq), `${g && g.state} ${JSON.stringify(g && g.prog)}`);
    ok('хозяину - «Готово»', tb.said.some((s) => /Готово/.test(s)), tb.said.join(' | '));
  }
  // 2. Полный инвентарь посреди добычи - выложить и продолжить, посчитав выложенное
  {
    const mem = { bots: {} }, inv = { wooden_pickaxe: 1, dirt: 64 * 34 }, tb = body(mem, { home: true, inv });
    tb.startGoal({ kind: 'stock', item: 'cobblestone', count: 192, from: 'Valghard' });
    await wait(500);
    const g = tb.goal();
    ok('полный инвентарь - сначала выложить, потом копать дальше', /^goto stash gather:stone/.test(tb.ran.join(' ')) && g.state === 'done', tb.ran.join(' ') + ' ' + g.state + ' ' + g.why + JSON.stringify(g.prog) + tb.logs.slice(-2).join('/'));
  }
  // 3. Нет ни одного способа (изумруды: жители не продают) - вопрос хозяину, цель ждёт
  {
    const mem = { bots: {} }, tb = body(mem);
    tb.startGoal({ kind: 'need', item: 'emerald', count: 4, from: 'Valghard' });
    await wait(150);
    const g = tb.goal();
    ok('способы кончились - застряла и спросила хозяина', g.state === 'stuck' && g.bad['trade:emerald'] >= 2 && tb.said.some((s) => /Не выходит/.test(s)), `${g.state} ${JSON.stringify(g.bad)} ${tb.said.join('|')}`);
    ok('«продолжай» - снова в работе', /продолжаю/.test(tb.resumeGoal()) && tb.goal().state === 'run');
    tb.cancelGoal();
    ok('«отбой» - отменена', tb.goal().state === 'cancel' && !tb.goalText());
  }
  // 4. «Перезапуск» посреди: новая программа с той же памятью продолжает с того, что уже есть в инвентаре
  {
    const mem = { bots: {} }, inv = {};
    const tb = body(mem, { inv, table: true });
    tb.saveGoal({ kind: 'need', args: { item: 'wooden_pickaxe', count: 1 }, from: 'Valghard', state: 'run', at: 1, prog: {}, bad: {}, log: [] });
    inv.oak_planks = 3; inv.stick = 2;   // до перезапуска уже успела сделать доски и палки
    const tb2 = body(mem, { inv, table: true });
    await tb2.goalLoop();
    ok('после перезапуска - сразу кирка, без повторной рубки', tb2.ran.join(' ') === 'craft:wooden_pickaxe' && tb2.goal().state === 'done', tb2.ran.join(' '));
  }
  // 5. «Дай хлеб» хозяину рядом - отдать
  {
    const mem = { bots: {} }, tb = body(mem, { inv: { bread: 5 }, near: 'Valghard' });
    tb.startGoal({ kind: 'need', item: 'bread', count: 3, who: 'Valghard', from: 'Valghard' });
    await wait(100);
    ok('есть - сразу отдала', tb.ran.join(' ') === 'give:bread' && tb.goal().state === 'done', tb.ran.join(' '));
  }
  // 6. Курьер далеко - достать, потом передать поручению (найти, отдать, подтвердить, домой)
  {
    const mem = { bots: {} }, tb = body(mem, { inv: { bread: 1 } });
    let plan = ''; tb.startErrand = (e) => { plan = e.plan; return 'ok'; };
    tb.startGoal({ kind: 'deliver', item: 'bread', count: 1, who: 'CaptianRage', x: 500, z: -8000, from: 'Valghard' });
    await wait(100);
    ok('курьер: поручение find -> give -> confirm -> home', /^find CaptianRage 500 -8000; give CaptianRage bread 1; confirm CaptianRage; home$/.test(plan), plan);
  }
  // 7. Стройка: порядок и материалы
  {
    const flat = () => 63;
    const wall = shapeOps({ shape: 'wall', x1: 0, z1: 0, x2: 4, z2: 0, height: 3, block: 'stone_bricks' }, flat);
    ok('стена 5x3: 15 блоков, снизу вверх', wall.length === 15 && wall.every((o, i) => i === 0 || o.y >= wall[i - 1].y) && materials(wall).stone_bricks === 15);
    const clear = shapeOps({ shape: 'clear', x1: 0, y1: 64, z1: 0, x2: 1, y2: 66, z2: 1 }, flat);
    ok('расчистка сверху вниз', clear.length === 12 && clear[0].y === 66 && clear[11].y === 64);
    const road = shapeOps({ shape: 'road', x1: 0, z1: 0, x2: 9, z2: 0, width: 3 }, flat);
    ok('дорога 10x3: замена верхнего блока земли + трава над ней', road.filter((o) => o.op === 'replace').length === 30 && road.filter((o) => o.op === 'replace').every((o) => o.y === 63));
    const tun = shapeOps({ shape: 'tunnel', x1: 0, y: 20, z1: 0, x2: 0, z2: 15, width: 1, height: 2 }, flat);
    ok('тоннель 16 бл.: 32 под снос, пол, 2 факела', tun.filter((o) => o.op === 'break').length === 32 && tun.filter((o) => o.op === 'floor').length === 16 && tun.filter((o) => o.op === 'torch').length === 2);
    // стройка: не хватает каменного кирпича - сначала его (крафт из булыжника, булыжник добыть киркой)
    const mem = { bots: {} }, tb = body(mem, { inv: { wooden_pickaxe: 1 } });
    tb.groundAt = () => 63;
    tb.startGoal({ kind: 'build', shape: 'wall', x1: 0, z1: 0, x2: 3, z2: 0, height: 2, block: 'stone_bricks', from: 'Valghard' });
    const g = tb.goal(), step = await tb.goalNext(g);
    ok('стройка без материала - сначала добыть его', step && /stone/.test(step.title), step && step.title);
  }
  // 8. Схемы
  {
    // Sponge .schem v2: 2x2x1, камень и воздух
    const schem = nbt.comp({ Width: nbt.short(2), Height: nbt.short(2), Length: nbt.short(1), Palette: nbt.comp({ 'minecraft:air': nbt.int(0), 'minecraft:stone': nbt.int(1), 'minecraft:oak_stairs[facing=north]': nbt.int(2) }), BlockData: nbt.byteArray([1, 0, 2, 1]) }, 'Schematic');
    const s = await parseSchematic(zlib.gzipSync(nbt.writeUncompressed(schem)));
    ok('.schem: 3 блока, ступени без свойств, координаты', s.blocks.length === 3 && s.blocks.some((b) => b.name === 'oak_stairs' && b.x === 0 && b.y === 1) && s.blocks.some((b) => b.name === 'stone' && b.x === 1 && b.y === 1));
    // .litematic: 30x1x1, палитра 5 (3 бита), значения через границу 64 бит
    const vals = Array.from({ length: 30 }, (_, i) => i % 5);
    let big = 0n; vals.forEach((v, i) => { big |= BigInt(v) << BigInt(i * 3); });
    const longs = []; for (let i = 0; i < 2; i++) { const L = (big >> BigInt(64 * i)) & ((1n << 64n) - 1n); longs.push([Number(BigInt.asIntN(32, L >> 32n)), Number(BigInt.asIntN(32, L & 0xffffffffn))]); }
    const lit = nbt.comp({ Regions: nbt.comp({ main: nbt.comp({
      Position: nbt.comp({ x: nbt.int(0), y: nbt.int(0), z: nbt.int(0) }), Size: nbt.comp({ x: nbt.int(30), y: nbt.int(1), z: nbt.int(1) }),
      BlockStatePalette: nbt.list(nbt.comp(['air', 'stone', 'dirt', 'oak_planks', 'glass'].map((n) => ({ Name: nbt.string('minecraft:' + n) })))),
      BlockStates: { type: 'longArray', value: longs },
    }) }) }, '');
    const l = await parseSchematic(zlib.gzipSync(nbt.writeUncompressed(lit)));
    const want = vals.map((v, i) => [i, ['air', 'stone', 'dirt', 'oak_planks', 'glass'][v]]).filter(([, n]) => n !== 'air');
    ok('.litematic: биты через границу long читаются верно', l.blocks.length === want.length && want.every(([x, n]) => l.blocks.find((b) => b.x === x).name === n), JSON.stringify(l.blocks.slice(20, 24)));
  }
  // 8б. Свойства блоков в схеме и их поворот; добыча с мобов
  {
    const { propsOf, transformBlocks } = require(path.resolve(__dirname, '../app/goals.js'));
    const pr = propsOf('minecraft:oak_stairs[facing=north,half=bottom]');
    const rb = transformBlocks([{ x: 0, y: 0, z: 0, name: 'oak_stairs', props: { facing: 'north' } }, { x: 1, y: 0, z: 0, name: 'oak_log', props: { axis: 'x' } }], 1);
    ok('свойства ступеней читаются, поворот на 90° поворачивает facing и axis', pr.facing === 'north' && rb[0].props.facing === 'east' && rb[1].props.axis === 'z', JSON.stringify(rb));
    const mem = { bots: {} }, tb = body(mem, { inv: { wooden_pickaxe: 1 } });
    const g = { kind: 'need', args: { item: 'gunpowder', count: 4 }, prog: {}, bad: {} };
    const s1 = tb.needStep(g, 'gunpowder', 4, 0);
    ok('порох: без меча - сначала меч', s1 && /sword|cobblestone|stick|planks|log/.test(s1.title), s1 && s1.title);
    const s2 = tb.needStep({ ...g, bad: {} }, 'blaze_rod', 2, 0);
    ok('стержни ифрита из обычного мира - честный вопрос, а не поиск наугад', s2 && /крепости Незера/.test(s2.stuck || ''), s2 && (s2.stuck || s2.title));
  }
  // 8в. «Построй тут»: схема перед игроком, лицом к нему, по его взгляду
  {
    const { placeNear } = require(path.resolve(__dirname, '../app/goals.js'));
    const n = placeNear({ x: 10.5, y: 64, z: 10.5 }, 0, [7, 6, 5]), e = placeNear({ x: 10.5, y: 64, z: 10.5 }, -Math.PI / 2, [7, 6, 5]);
    ok('смотрит на север - схема севернее в 2 блоках, повёрнута лицом к нему', n.z + 5 - 1 === 8 && n.rot === 2 && n.x === 7, JSON.stringify(n));
    ok('смотрит на восток - схема восточнее в 2 блоках', e.x === 12 && e.rot === 3, JSON.stringify(e));
  }
  // 8г. Схема из чата - только примерка, стройка после «строй»
  {
    const fs = require('fs'), os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbsch-')); process.env.TOTEMBOTS_SCHEMATICS = dir;
    const sc = nbt.comp({ Width: nbt.short(2), Height: nbt.short(1), Length: nbt.short(1), Palette: nbt.comp({ 'minecraft:stone': nbt.int(0) }), BlockData: nbt.byteArray([0, 0]) }, 'Schematic');
    fs.mkdirSync(path.join(dir, 'Дома')); fs.writeFileSync(path.join(dir, 'Дома', 'домик.schem'), zlib.gzipSync(nbt.writeUncompressed(sc)));
    const mem = { bots: {} }, tb = body(mem);
    tb.bot.players.Valghard = { entity: { position: { x: 10.5, y: 64, z: 10.5 }, yaw: 0 } };
    let started = 0; const orig = tb.startGoal; tb.startGoal = function (a) { started++; return orig.call(this, a); };
    const r = await tb.startSchematic({ file: 'домик', here: true, from: 'Valghard' });
    ok('«построй домик тут» - примерка, стройка не начата', /примерка/.test(r) && !started && tb.pendingBuild() && tb.said.some((s) => /строй/.test(s)), r);
    const r2 = await tb.startSchematic({ file: 'домик', x: 1, y: 2, z: 3, from: 'Valghard' });
    ok('и с координатами от нейросети - тоже только примерка', /примерка/.test(r2) && !started);
    await tb.confirmBuild({ from: 'Valghard' });
    ok('«строй» - стройка по примерке, примерка снята', started === 1 && !tb.pendingBuild() && tb.goal().kind === 'build');
    tb.cancelGoal();
    ok('«строй» без примерки - ничего не строит', /примерки нет/.test(await tb.confirmBuild({})) && started === 1);
  }
  // 9. Профессия
  {
    const mem = { bots: {} }, tb = body(mem);
    ok('профессия «фермер» запомнилась', /фермер/.test(tb.setProfession({ kind: 'фермер' })) && tb.profession().kind === 'farmer');
    let err = ''; try { tb.setProfession({ kind: 'космонавт' }); } catch (e) { err = e.message; }
    ok('неизвестная профессия - подсказка', /фермер, рыбак/.test(err));
  }
  global.setTimeout = sleep0;
  console.log(`--- цели: ${results.filter(Boolean).length} из ${results.length}`);
  process.exit(results.some((x) => !x) ? 1 : 0);   // иначе не завершалась (висит таймер бота), и models.js вставал на ней (19.12)
})();
