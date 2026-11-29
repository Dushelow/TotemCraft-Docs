// Грядки и навигация на модели (без сервера, секунды). 29.11 07:30 МСК Loki: залез на копну сена посреди пшеницы и 3 мин
// «путь пустой» - спуск на грядку был запрещён совсем. Теперь спуск на грядку - дорого, но можно, если иначе не выйти;
// а если выход без грядки есть - идёт им.
// node test/farm_nav_test.js
const { world, find, replay, lastCtlOf, goals } = require('./navlib');
let bad = 0;
const check = (name, ok, info) => { console.log(`${ok ? 'да ' : 'НЕТ'} ${name}${info ? ' - ' + info : ''}`); if (!ok) bad++; };
const field = (set, x0, x1, z0, z1) => { for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { set(x, 64, z, 'farmland'); set(x, 65, z, 'wheat', { age: 7 }); } };

// 1) копна сена 1x1 посреди поля: выйти можно только на грядку
{
  const bot = world((set) => { field(set, -6, 12, -6, 6); set(3, 64, 0, 'stone'); set(3, 65, 0, 'hay_block'); });
  const r = find(bot, [3, 66, 0], new goals.GoalNear(9, 65, 0, 1));
  const err = r.status === 'success' ? replay(bot, [3, 66, 0], r, lastCtlOf()) : 'пути нет';
  check('с копны посреди грядок - слезает', r.status === 'success' && !err, `${r.status}, ${err || 'физика прошла'}: ${r.path.map((m) => `${m.x},${m.y},${m.z}`).join(' ')}`);
}
// 2) рядом с копной есть дорожка (камень) - спускается на неё, а не на грядку
{
  const bot = world((set) => { field(set, -6, 12, -6, 6); set(3, 64, 0, 'stone'); set(3, 65, 0, 'hay_block'); for (let x = 3; x <= 12; x++) { set(x, 64, 1, 'dirt_path'); set(x, 65, 1, 'air'); } });
  const r = find(bot, [3, 66, 0], new goals.GoalNear(9, 65, 1, 1));
  const first = r.path[0];
  check('есть дорожка - спуск на неё, не на грядку', r.status === 'success' && first && first.z === 1, `${r.status}: ${r.path.map((m) => `${m.x},${m.y},${m.z}`).join(' ')}`);
}
console.log(bad ? `НЕ ПРОШЛО: ${bad}` : 'OK 2 из 2');
process.exit(bad ? 1 : 0);
