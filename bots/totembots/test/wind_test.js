// Подъём зарядом ветра (windlift.js): на уступ, куда иначе не залезть. Путь нашей навигацией и проверка той же физикой
// (бросок стоя до 5 бл., выше - в прыжке, как на стенде). Без зарядов, выше 8 бл. и под навесом пути быть не должно.
// node test/wind_test.js
const { world, find, replay, lastCtlOf, goals } = require('./navlib');

// уступ высотой h (верх на 64 + h) от x = 3 до 12 во всю ширину пола
const ledge = (h, x0 = 3) => (set) => { for (let x = x0; x <= 12; x++) for (let z = -6; z <= 6; z++) for (let y = 65; y < 65 + h; y++) set(x, y, z, 'stone'); };
// шахта 1x1 глубиной h: камень от 65 до 64 + h вокруг, бот на дне в (1, 65, 0)
const shaft = (h) => (set) => { for (let x = -6; x <= 12; x++) for (let z = -6; z <= 6; z++) for (let y = 65; y < 65 + h; y++) if (!(x === 1 && z === 0)) set(x, y, z, 'stone'); };

const CASES = [
  // [имя, постройка, старт, цель, зарядов, нужен ли путь]
  ['уступ 3 бл.', ledge(3), [0, 65, 0], [5, 68, 0], 4, true],
  ['уступ 5 бл.', ledge(5), [0, 65, 0], [5, 70, 0], 4, true],
  ['уступ 4 бл., старт в 2 клетках', ledge(4, 4), [0, 65, 0], [6, 69, 0], 4, true],
  ['два уступа по 5 (два заряда)', (set) => { ledge(5)(set); for (let x = 7; x <= 12; x++) for (let z = -6; z <= 6; z++) for (let y = 70; y < 75; y++) set(x, y, z, 'stone'); }, [0, 65, 0], [9, 75, 0], 4, true],
  ['шахта 5 бл.', shaft(5), [1, 65, 0], [3, 70, 0], 4, true],
  ['уступ 6 бл. (в прыжке)', ledge(6), [0, 65, 0], [5, 71, 0], 4, true],
  ['уступ 7 бл. (в прыжке)', ledge(7), [0, 65, 0], [5, 72, 0], 4, true],
  ['уступ 8 бл. (худший бросок в прыжке не долетает)', ledge(8), [0, 65, 0], [5, 73, 0], 4, false],
  ['шахта 7 бл. (в прыжке)', shaft(7), [1, 65, 0], [3, 72, 0], 4, true],
  ['уступ 7 бл., мало здоровья', ledge(7), [0, 65, 0], [5, 72, 0], 4, false, 9],
  ['уступ 5 бл., зарядов нет', ledge(5), [0, 65, 0], [5, 70, 0], 0, false],
  ['уступ 10 бл. (выше заряда)', ledge(10), [0, 65, 0], [5, 75, 0], 4, false],
  ['уступ 5 бл., над стартом навес', (set) => { ledge(5)(set); for (let x = -6; x <= 2; x++) for (let z = -6; z <= 6; z++) set(x, 68, z, 'stone'); }, [0, 65, 0], [5, 70, 0], 4, false],
];

let bad = 0;
for (const [name, build, from, to, n, want, hp] of CASES) {
  const w = world(build); w.windCharges = n; if (hp) w.health = hp;
  let r, why = null;
  try { r = find(w, from, new goals.GoalBlock(...to)); } catch (e) { why = 'поиск упал: ' + e.message; }
  const found = r && r.status === 'success';
  if (!why && found !== want) why = want ? `пути нет (${r.status})` : 'путь нашёлся, а не должен: ' + r.path.map((p) => `${p.x},${p.y},${p.z}${p.wind ? 'З' : ''}`).join(' ');
  if (!why && want && !r.path.some((p) => p.wind)) why = 'путь без заряда (обошёл?)';
  if (!why && want) { const w2 = world(build); try { why = replay(w2, from, r, lastCtlOf()); } catch (e) { why = 'проверка упала: ' + e.message; } }
  console.log(`${why ? 'НЕТ' : 'ДА '} ${name}${why ? ': ' + why : ''}${found && want ? '; путь ' + r.path.map((p) => `${p.x},${p.y},${p.z}${p.wind ? 'З' : ''}`).join(' ') : ''}`);
  if (why) bad++;
}
console.log(`--- подъём зарядом: ${CASES.length - bad} из ${CASES.length}`);
if (bad) process.exitCode = 1;
