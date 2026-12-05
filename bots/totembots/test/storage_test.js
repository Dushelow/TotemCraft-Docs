// Раскладка по сундукам (storage.js, 05.12) на модели склада без сервера: по видам - каждый вид в свои сундуки, вещи
// не теряются, своё из инвентаря не выкладывается, под замком не трогается; «в один сундук» - всё в сундук у хозяина;
// без просьбы хозяина чужие сундуки не трогает; быстрые слова. node test/storage_test.js
const path = require('path');
const R = path.resolve(__dirname, '../node_modules');
const { Vec3 } = require(R + '/vec3');
const { world } = require('./navlib');
const { Containers } = require('../app/containers');
const { Obtain } = require('../app/obtain');
const { Storage, kindOf, chestKey } = require('../app/storage');
const { quickOrder } = require('../app/brain');

const res = []; const ok = (n, c, i) => res.push([n, !!c, i]);
const STACK = 64;

// склад: 4 одиночных сундука вдоль стены x=6, у каждого открыт подход с запада
const SPOTS = [[6, 65, -3], [6, 65, -1], [6, 65, 1], [6, 65, 3]];
const b = world((set) => { for (const [x, y, z] of SPOTS) set(x, y, z, 'chest'); });
b.findBlocks = ({ point, matching, maxDistance }) => { point = point || b.entity.position; return SPOTS.map(([x, y, z]) => new Vec3(x, y, z)).filter((p) => p.distanceTo(point) <= maxDistance && matching(b.blockAt(p))); };
b.registry.foodsByName = b.registry.foodsByName || { bread: { foodPoints: 5 } };

// слоты: [{ name, count }], не больше cap слотов, стопка до 64
function slots(cap) {
  const s = [];
  return {
    s, cap,
    add(name, n) { for (const it of s) if (it.name === name && it.count < STACK && n > 0) { const k = Math.min(n, STACK - it.count); it.count += k; n -= k; } while (n > 0) { if (s.length >= cap) throw new Error('полон'); const k = Math.min(n, STACK); s.push({ name, count: k }); n -= k; } },
    take(name, n) { let got = 0; for (const it of s) if (it.name === name && n > 0) { const k = Math.min(n, it.count); it.count -= k; n -= k; got += k; } for (let i = s.length - 1; i >= 0; i--) if (!s[i].count) s.splice(i, 1); return got; },
    total() { const m = {}; for (const it of s) m[it.name] = (m[it.name] || 0) + it.count; return m; },
  };
}
let chests, inv;
const reset = (fill, own) => {
  chests = {}; for (const [x, y, z] of SPOTS) chests[`${x},${y},${z}`] = slots(27);
  for (const [k, list] of Object.entries(fill)) for (const [n, c] of list) chests[k].add(n, c);
  inv = slots(36); for (const [n, c] of own) inv.add(n, c);
};
b.inventory = { items: () => inv.s.map((i, j) => ({ ...i, type: i.name, slot: j })), emptySlotCount: () => 36 - inv.s.length };
const owner = { username: 'Vi1oR', position: new Vec3(4.5, 65, -3.5) };

const t = Object.create(Containers.prototype);
for (const P of [Obtain, Storage]) for (const k of Object.getOwnPropertyNames(P.prototype)) if (k !== 'constructor') t[k] = P.prototype[k];
let opened = 0;
Object.assign(t, {
  bot: b, opts: { masters: ['Vi1oR'] }, player: (n) => (n === 'Vi1oR' ? owner : null), gestures: new Map(), dimName: () => 'обычный мир',
  memory: { data: { places: {}, chests: {} }, save() {} }, check() {}, isCancel: () => false, log() {},
  invCounts: () => inv.total(),
  openLocked: async (x, y, z) => {
    const k = `${x},${y},${z}`; if ((t.lockedChests || new Set()).has(k)) throw new Error('под замком'); opened++;
    const c = chests[k];
    return { inventoryStart: 27, containerItems: () => c.s.map((i) => ({ ...i, type: i.name })),
      withdraw: async (type, _m, n) => { const have = c.total()[type] || 0; const k2 = Math.min(n, have); inv.add(type, k2); c.take(type, k2); },
      deposit: async (type, _m, n) => { const have = inv.total()[type] || 0; const k2 = Math.min(n, have); c.add(type, k2); inv.take(type, k2); },
      close() {} };
  },
});
const all = () => { const m = {}; for (const c of Object.values(chests)) for (const [n, k] of Object.entries(c.total())) m[n] = (m[n] || 0) + k; return m; };
const homesOf = (name) => Object.entries(chests).filter(([, c]) => c.total()[name]).map(([k]) => k);
const FILL = {
  '6,65,-3': [['iron_ingot', 10], ['oak_log', 20], ['dirt', 30]],
  '6,65,-1': [['oak_log', 40], ['cobblestone', 64], ['iron_ingot', 3], ['raw_iron', 7]],
  '6,65,1': [['cobblestone', 20], ['bread', 5], ['oak_planks', 16]],
  '6,65,3': [],
};

(async () => {
  ok('виды: слиток и сырое железо - руда', kindOf('iron_ingot') === kindOf('raw_iron') && kindOf('iron_ingot') === 'руда и слитки');
  ok('виды: брёвна и доски - дерево', kindOf('oak_log') === 'дерево' && kindOf('oak_planks') === 'дерево');
  ok('виды: каменная кирка - инструменты, а не камень', kindOf('stone_pickaxe') === 'инструменты, оружие, броня');
  ok('двойной сундук - один ключ на обе половины', chestKey({ name: 'chest', position: new Vec3(0, 64, 0), getProperties: () => ({ facing: 'north', type: 'left' }) }) === chestKey({ name: 'chest', position: new Vec3(1, 64, 0), getProperties: () => ({ facing: 'north', type: 'right' }) }));

  // 1. по видам, по просьбе хозяина (сундуки не свои)
  reset(FILL, [['bread', 3]]); const before = all();
  t._runSource = 'master';
  const r = await t.sortChests({ mode: 'kinds' }, 1);
  const after = all();
  ok('по видам: ничего не потерялось', JSON.stringify(Object.keys(before).sort().map((n) => [n, before[n]])) === JSON.stringify(Object.keys(after).sort().map((n) => [n, after[n]])), JSON.stringify(after));
  const kindsAt = {}; for (const [k, c] of Object.entries(chests)) for (const n of Object.keys(c.total())) (kindsAt[kindOf(n, b.registry.foodsByName)] = kindsAt[kindOf(n, b.registry.foodsByName)] || new Set()).add(k);
  ok('по видам: каждый вид в одном сундуке', Object.values(kindsAt).every((s) => s.size === 1), JSON.stringify(Object.fromEntries(Object.entries(kindsAt).map(([k, s]) => [k, [...s]]))));
  ok('по видам: железо и сырое железо вместе', homesOf('iron_ingot').join() === homesOf('raw_iron').join());
  ok('по видам: брёвна остались там, где их больше (не таскала зря)', homesOf('oak_log')[0] === '6,65,-1', homesOf('oak_log').join());
  ok('своё (хлеб x3) осталось у меня, чужого в руках нет', JSON.stringify(inv.total()) === JSON.stringify({ bread: 3 }), JSON.stringify(inv.total()));
  ok('итог для мозга понятный', /разложила по видам/.test(r), r);

  // 2. уже разложено - не трогает
  opened = 0;
  const r2 = await t.sortChests({ mode: 'kinds' }, 1);
  ok('второй раз: «всё уже лежит по видам»', /уже лежит/.test(r2), r2);

  // 3. в один сундук - ближний к хозяину (6,65,-3), под замком (6,65,3) не трогать
  reset(FILL, []); t.lockedChests = new Set(['6,65,3']); chests['6,65,3'].add('diamond', 5);
  const r3 = await t.sortChests({ mode: 'one' }, 1);
  ok('в один: всё в сундук у хозяина', Object.keys(chests['6,65,-1'].total()).length === 0 && Object.keys(chests['6,65,1'].total()).length === 0 && (chests['6,65,-3'].total().cobblestone || 0) === 84, r3 + ' | ' + JSON.stringify(chests['6,65,-3'].total()));
  ok('в один: под замком не тронут', (chests['6,65,3'].total().diamond || 0) === 5);
  t.lockedChests = new Set();

  // 4. сама, без хозяина - чужие сундуки не трогает
  reset(FILL, []); t._runSource = 'self'; opened = 0;
  let err = ''; try { await t.sortChests({ mode: 'kinds' }, 1); } catch (e) { err = e.message; }
  ok('без просьбы хозяина: чужие не трогает', /чужие только по просьбе/.test(err) && opened === 0, err);

  // 5. быстрые слова
  const q = (s) => JSON.stringify(quickOrder(s, 'Vi1oR'));
  ok('«разложи вещи по сундукам» - по видам', q('разложи вещи по сундукам') === '[{"act":"sortChests","mode":"kinds"}]');
  ok('«сложи всё в один сундук» - в один', q('сложи всё в один сундук') === '[{"act":"sortChests","mode":"one"}]');
  ok('«собери вещи из сундуков» - взять, как раньше', /"take"/.test(q('собери вещи из сундуков')));
  ok('«разложи свои вещи по сундукам» - не раскладка (это выложить своё)', !/sortChests/.test(q('разложи свои вещи по сундукам')));
})().catch((e) => ok('без падений', false, e.stack)).then(() => {
  let bad = 0; for (const [n, c, i] of res) { console.log(`${c ? 'да ' : 'НЕТ'} ${n}${!c && i !== undefined ? ' - ' + i : ''}`); if (!c) bad++; }
  console.log(`--- раскладка: ${res.length - bad} из ${res.length}`);
  process.exitCode = bad ? 1 : 0;
});
