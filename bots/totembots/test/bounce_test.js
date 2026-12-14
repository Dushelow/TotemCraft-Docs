// Батут из слизи (bounce.js): с края на слизь внизу, отскок на уступ, куда иначе не попасть. Путь нашей навигацией и
// проверка той же физикой. Без слизи (камень) и с уступом вровень с местом прыжка пути быть не должно.
// node test/bounce_test.js
const { world, find, replay, lastCtlOf, goals } = require('./navlib');

// Обрыв: верхняя площадка x <= 0 на 64 (пол navlib), яма x 1..5 до глубины d (дно - камень, слизь в клетках pad), за
// ямой площадка x 6..12 с полом на 64 - low. Слизь отдаёт не всю высоту (сопротивление воздуха): с 8 бл. отскок ~5 бл.,
// так что батут ведёт только на уступ ниже места прыжка. Яма во всю ширину и в 6 клеток - не перепрыгнуть, не обойти.
function pit(d, low, pad, under = 'slime_block') {
  return (set) => {
    for (let x = 1; x <= 5; x++) for (let z = -6; z <= 6; z++) { for (let y = 64 - d + 1; y <= 64; y++) set(x, y, z, 'air'); set(x, 64 - d, z, 'stone'); }
    for (const [x, z] of pad) set(x, 64 - d, z, under);
    for (let x = 6; x <= 12; x++) for (let z = -6; z <= 6; z++) { for (let y = 64 - low + 1; y <= 64; y++) set(x, y, z, 'air'); set(x, 64 - low, z, 'stone'); }
  };
}
const pad = (x0, x1) => { const c = []; for (let x = x0; x <= x1; x++) c.push([x, 0]); return c; };

const CASES = [
  // [имя, постройка, старт, цель, нужен ли путь]
  ['яма 8, батут у стены, уступ на 4 ниже края', pit(8, 4, pad(4, 5)), [0, 65, 0], [8, 61, 0], true],
  ['яма 10, батут, уступ на 5 ниже края', pit(10, 5, pad(3, 5)), [0, 65, 0], [8, 60, 0], true],
  ['яма 12, батут в одну клетку, уступ на 6 ниже', pit(12, 6, [[4, 0]]), [0, 65, 0], [8, 59, 0], true],
  ['яма 8, слизь далеко от края (5 клеток), не допрыгнуть', pit(8, 4, [[5, 0]]), [0, 65, 0], [8, 61, 0], false],
  ['яма 8, дно камень (не батут)', pit(8, 4, pad(4, 5), 'stone'), [0, 65, 0], [8, 61, 0], false],
  ['яма 8, уступ вровень с краем (слизь столько не вернёт)', pit(8, 0, pad(3, 5)), [0, 65, 0], [8, 65, 0], false],
];

let bad = 0;
for (const [name, build, from, to, want] of CASES) {
  const w = world(build);
  let r, why = null;
  try { r = find(w, from, new goals.GoalBlock(...to)); } catch (e) { why = 'поиск упал: ' + e.message; }
  const found = r && r.status === 'success';
  if (!why && found !== want) why = want ? `пути нет (${r.status})` : 'путь нашёлся, а не должен: ' + r.path.map((p) => `${p.x},${p.y},${p.z}${p.bounce ? 'Б' : ''}`).join(' ');
  if (!why && want && !r.path.some((p) => p.bounce)) why = 'путь без батута (обошёл?)';
  if (!why && want) { try { why = replay(world(build), from, r, lastCtlOf()); } catch (e) { why = 'проверка упала: ' + e.message; } }
  console.log(`${why ? 'НЕТ' : 'ДА '} ${name}${why ? ': ' + why : ''}${found && want ? '; путь ' + r.path.map((p) => `${p.x},${p.y},${p.z}${p.bounce ? 'Б' : ''}`).join(' ') : ''}`);
  if (why) bad++;
}
console.log(`--- батут: ${CASES.length - bad} из ${CASES.length}`);
if (bad) process.exitCode = 1;
