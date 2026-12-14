// Тесные проходы (13.12, владелец: «пролазы через люк, когда персонаж становится лежачим и может в 1 блок пролезть»):
// лаз в 1 блок - лечь под люком на уровне головы (закрыть его над собой) и ползти; проход в 1,5 - вприсядку.
// Стена из камня делит пол пополам, обойти нельзя - только через проход. Для каждого - путь нашей навигацией и
// проверка физикой игры с ростом тела по позе и замедлением, как у живого бота (hitbox.js). Последние случаи - лаз
// без люка и люк ребром ко входу: лечь там нечем или под люк не войти, пути быть не должно.
// node test/crawl_test.js
const { world, find, replay, lastCtlOf, goals } = require('./navlib');

const TD = (open, facing = 'east') => ['oak_trapdoor', { facing, half: 'bottom', open, powered: false, waterlogged: false }];
// стена x = 1..7 во всю ширину пола, высотой 3 (не перепрыгнуть)
function wall(set) { for (let x = 1; x <= 7; x++) for (let z = -6; z <= 6; z++) for (let y = 65; y <= 67; y++) set(x, y, z, 'stone'); }
// лаз в 1 блок по клеткам cells (ноги на 65, над ними камень); люк над входной клеткой и (если есть) над выходной
function tunnel(set, cells, hatches) {
  wall(set);
  for (const [x, z] of cells) set(x, 65, z, 'air');
  for (const [x, z, open, facing] of hatches) { set(x, 65, z, 'air'); set(x, 66, z, ...TD(open, facing)); }
}
const line = (z = 0) => { const c = []; for (let x = 1; x <= 7; x++) c.push([x, z]); return c; };

// Ребро открытого люка (facing east - у западной стороны клетки, west - у восточной, north - у южной, south - у
// северной, как TrapDoorBlock.getShape) стоит на уровне головы: со стороны ребра в клетку под люком не войти и игроку.
const CASES = {
  'лаз, люки открыты, ребро к лазу': (set) => tunnel(set, line(), [[1, 0, true, 'west'], [7, 0, true, 'east']]),
  'лаз, люки закрыты': (set) => tunnel(set, line(), [[1, 0, false, 'west'], [7, 0, false, 'east']]),
  'лаз, ребро открытого люка сбоку': (set) => tunnel(set, line(), [[1, 0, true, 'north'], [7, 0, true, 'south']]),
  'лаз, один люк открыт, другой закрыт': (set) => tunnel(set, line(), [[1, 0, true, 'south'], [7, 0, false, 'north']]),
  'лаз с поворотами': (set) => tunnel(set, [[1, 0], [2, 0], [3, 0], [4, 0], [4, 1], [4, 2], [5, 2], [6, 2], [7, 2]], [[1, 0, false, 'west'], [7, 2, false, 'east']]),
  // проход в 1,5: верхняя плита в блоке над ногами (65,5..66 свободно до 66,5)
  'проход вприсядку': (set) => { wall(set); for (let x = 1; x <= 7; x++) { set(x, 65, 0, 'air'); set(x, 66, 0, 'stone_slab', { type: 'top', waterlogged: false }); } },
};

let bad = 0;
const RUNS = [];
for (const [name, build] of Object.entries(CASES)) {
  RUNS.push([name + ' (туда)', build, [-2, 65, 0], new goals.GoalBlock(10, 65, 0)]);
  RUNS.push([name + ' (обратно)', build, [10, 65, 0], new goals.GoalBlock(-2, 65, 0)]);
}
for (const [name, build, from, goal] of RUNS) {
  let r, why = null;
  try { r = find(world(build), from, goal); } catch (e) { why = 'поиск упал: ' + e.message; }
  if (!why && r.status !== 'success') why = `пути нет (${r.status}), дошёл до ${r.path.length ? Object.values(r.path[r.path.length - 1]).slice(0, 3).join(',') : '-'}`;
  if (!why && !r.path.some((p) => p.crawl || p.sneak)) why = 'путь без лаза (обошёл?)';
  if (!why) { try { why = replay(world(build), from, r, lastCtlOf()); } catch (e) { why = 'проверка упала: ' + e.message; } }
  console.log(`${why ? 'НЕТ' : 'ДА '} ${name}${why ? ': ' + why : ''}${r && r.path ? '; путь ' + r.path.map((p) => `${p.x},${p.z}${p.crawlClose ? 'Л' : p.crawl ? 'п' : p.sneak ? 'с' : ''}${p.opens ? 'о' : ''}`).join(' ') : ''}`);
  if (why) bad++;
}
// лечь нечем или под люк не войти - пути нет (и не должно быть «пролез стоя»)
const NOPE = {
  'лаз без люка': (set) => { wall(set); for (const [x, z] of line()) set(x, 65, z, 'air'); },
  'ребро открытого люка на пути входа': (set) => tunnel(set, line(), [[1, 0, true, 'east'], [7, 0, true, 'west']]),
};
for (const [name, build] of Object.entries(NOPE)) {
  const r = find(world(build), [-2, 65, 0], new goals.GoalBlock(10, 65, 0));
  const ok = r.status !== 'success';
  console.log(`${ok ? 'ДА ' : 'НЕТ'} ${name}: пути нет${ok ? '' : ' - а путь нашёлся: ' + r.path.map((p) => `${p.x},${p.z}`).join(' ')}`);
  if (!ok) bad++;
}
const total = RUNS.length + Object.keys(NOPE).length;
console.log(`--- тесные проходы: ${total - bad} из ${total}`);
if (bad) process.exitCode = 1;
