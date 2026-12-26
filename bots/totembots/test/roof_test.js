// Крыши и полы из неполных блоков (плиты, люки, ступени, снег, ковры): с них нельзя «упасть вниз» сквозь то, на чём стоишь.
// 22.12, игра: под нижней плитой крыши воздух, путь вёл сквозь плиту вниз, бот 30 с топтался на крыше, а хозяин ушёл.
// Место из журнала - test/areas/slab_roof.json (координаты сдвинуты). node test/roof_test.js
const fs = require('fs'), path = require('path');
const { world, find, replay, lastCtlOf, registry, Block, Vec3, goals } = require('./navlib');
let ok = 0, all = 0;
const check = (name, good, note = '') => { all++; if (good) ok++; console.log(`${good ? 'да ' : 'НЕТ'} ${name}${note ? ': ' + note : ''}`); };
const run = (name, mk, from, goal, want = true) => {
  const r = find(mk(), from, goal), bad = r.status === 'success' ? replay(mk(), from, r, lastCtlOf()) : null;
  check(name, (r.status === 'success') === want && !bad, `${r.status} ${bad || r.path.slice(0, 8).map((p) => `${p.x},${p.y},${p.z}`).join(' ')}`);
};

// 1. место из игры: с каждой плиты крыши - вниз, на землю у дома
const A = JSON.parse(fs.readFileSync(path.join(__dirname, 'areas', 'slab_roof.json'), 'utf8')), [ox, oy, oz] = A.origin, cells = new Map();
for (const [k, v] of Object.entries(A.blocks)) {
  const [x, y, z] = k.split(',').map(Number), [n, p] = Array.isArray(v) ? v : [v, null]; if (!registry.blocksByName[n]) continue;
  let s; try { s = p ? Block.fromProperties(n, p, 0).stateId : registry.blocksByName[n].defaultState; } catch { s = registry.blocksByName[n].defaultState; }
  cells.set(`${ox + x},${oy + y},${oz + z}`, s);
}
const place = () => { const b = world(() => {}); b.blockAt = (v) => { v = v.floored(); const k = Block.fromStateId(cells.get(`${v.x},${v.y},${v.z}`) ?? registry.blocksByName.air.defaultState, 0); k.position = v; try { k._properties = k.getProperties(); } catch {} return k; }; return b; };
for (const from of [[0, 66, 0], [0, 66, 1], [0, 66, -1], [1, 66, 0], [-1, 67, 0], [2, 65, 0]]) run(`крыша у дома, с ${from}`, place, from, new goals.GoalNear(-3, 63, 11, 2));

// 2. площадка 5x5 из блока P на высоте 68, под ней пусто; стою посередине, цель - на земле под площадкой
const W = { waterlogged: false };
const FLOORS = {
  'нижняя плита': ['oak_slab', { type: 'bottom', ...W }], 'верхняя плита': ['oak_slab', { type: 'top', ...W }],
  'закрытый люк внизу': ['oak_trapdoor', { facing: 'north', half: 'bottom', open: false, powered: false, ...W }], 'закрытый люк вверху': ['oak_trapdoor', { facing: 'north', half: 'top', open: false, powered: false, ...W }],
  'железный люк': ['iron_trapdoor', { facing: 'north', half: 'bottom', open: false, powered: false, ...W }],
  'ступени': ['oak_stairs', { facing: 'east', half: 'bottom', shape: 'straight', ...W }], 'перевёрнутые ступени': ['oak_stairs', { facing: 'east', half: 'top', shape: 'straight', ...W }],
  'снег 5 слоёв': ['snow', { layers: 5 }], 'ковёр': ['red_carpet', null], 'кровать': ['red_bed', { facing: 'east', part: 'foot', occupied: false }],
};
for (const [n, [b, p]] of Object.entries(FLOORS)) for (const h of [67, 68]) {
  const top = /верх|перев/.test(n) ? h + 1 : h;   // в какой клетке ноги
  const mk = () => world((set) => { for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) p ? set(x, h, z, b, p) : set(x, h, z, b); });
  run(`${n} на высоте ${h}: сойти на землю`, mk, [0, top, 0], new goals.GoalNear(0, 65, 0, 1));
}
// 3. плита, ковёр над верхом лестницы: лезть вниз нельзя, пока на нём стоишь (обойти негде - пути нет)
for (const [n, b, p] of [['плита', 'oak_slab', { type: 'bottom', ...W }], ['ковёр на плите', 'red_carpet', null]]) {
  const mk = () => world((set) => { for (let y = 65; y <= 67; y++) set(0, y, 0, 'ladder', { facing: 'east', ...W }); p ? set(0, 68, 0, b, p) : set(0, 68, 0, b);
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) for (let y = 65; y <= 71; y++) set(x, y, z, 'stone'); });
  run(`${n} над лестницей - не проход`, mk, [0, 68, 0], new goals.GoalBlock(0, 65, 0), false);
}
// 4. высокая крыша без спуска: со здоровьем - спрыгнуть (урон), слабому - честно пути нет
for (const [fall, want] of [[7, true], [3, false]]) {
  const mk = () => { const b = world((set) => { for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) set(x, 69, z, 'stone'); }); b.navFall = fall; return b; };
  run(`с 5 блоков, прыгать можно с ${fall}`, mk, [0, 70, 0], new goals.GoalNear(6, 65, 0, 1), want);
}
// лестница рядом - по ней, а не прыжком с уроном
{ const mk = () => { const b = world((set) => { for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) set(x, 69, z, 'stone'); for (let y = 65; y <= 69; y++) set(3, y, 0, 'ladder', { facing: 'east', ...W }); }); b.navFall = 7; return b; };
  const r = find(mk(), [0, 70, 0], new goals.GoalNear(6, 65, 0, 1)); check('рядом лестница - вниз по ней', r.status === 'success' && r.path.some((p) => p.x === 3 && p.z === 0), r.path.map((p) => `${p.x},${p.y},${p.z}`).join(' ')); }
// 5. падает, а цель сменилась: путь - от места приземления
{ const mk = () => { const b = world(() => {}); b.entity.position = new Vec3(0.5, 71.4, 0.5); b.entity.onGround = false; return b; };
  const r = find(mk(), [0, 71, 0], new goals.GoalNear(6, 65, 0, 1)); check('в воздухе - путь от места приземления', r.status === 'success' && r.path[0].y === 65, r.path.slice(0, 4).map((p) => `${p.x},${p.y},${p.z}`).join(' ')); }
// 6. на лестнице посреди ямы (тело не на земле) - путь вверх, а не через всю яму к другой лестнице
for (const y of [66, 67, 68, 69, 70]) {
  const mk = () => { const b = world((set) => { for (let x = -3; x <= 15; x++) for (let z = -9; z <= 9; z++) for (let h = 62; h <= 69; h++) if (!(x >= 0 && x <= 12 && z >= -6 && z <= 6 && h >= 66)) set(x, h, z, 'stone'); for (let h = 66; h <= 69; h++) { set(0, h, -3, 'ladder', { facing: 'east', ...W }); set(12, h, 3, 'ladder', { facing: 'west', ...W }); } });
    b.entity.position = new Vec3(0.49, y + 0.2, -2.5); b.entity.onGround = false; return b; };
  const r = find(mk(), [0, y, -3], new goals.GoalNear(-3, 70, 0, 1)); check(`лестница, высота ${y}: дальше вверх`, r.status === 'success' && r.path.length <= 7, `${r.status}, шагов ${r.path.length}`);
}
console.log(`--- крыши и полы: ${ok} из ${all}`);
process.exitCode = ok === all ? 0 : 1;
