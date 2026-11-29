// Поверхности и путь на модели (без сервера, секунды): общая таблица surface.js в поиске пути nav.js.
// 29.11 07:30 МСК Loki залез на копну сена посреди пшеницы и 3 мин не мог слезть: спуск на грядку был запрещён совсем.
// Правило теперь общее: запрет - только опасное, остальное - цена. Нежелательное (сено, мебель, посадки) - обходить,
// если можно; некуда больше шагнуть - всё равно пройти.
// node test/farm_nav_test.js
const { world, find, replay, lastCtlOf, goals } = require('./navlib');
const { surfaceCost } = require('../app/surface');
let bad = 0;
const check = (name, ok, info) => { console.log(`${ok ? 'да ' : 'НЕТ'} ${name}${info ? ' - ' + info : ''}`); if (!ok) bad++; };
const field = (set, x0, x1, z0, z1) => { for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { set(x, 64, z, 'farmland'); set(x, 65, z, 'wheat', { age: 7 }); } };
const pathStr = (r) => r.path.map((m) => `${m.x},${m.y},${m.z}`).join(' ');
const onHay = (bot, r) => r.path.some((m) => bot.blockAt({ x: m.x, y: m.y - 1, z: m.z, floored() { return this; } }).name === 'hay_block');

// 1) копна сена 1x1 посреди поля, бот наверху: слезает (на грядку - крайний случай, но выход есть)
{
  const bot = world((set) => { field(set, -6, 12, -6, 6); set(3, 64, 0, 'stone'); set(3, 65, 0, 'hay_block'); });
  const r = find(bot, [3, 66, 0], new goals.GoalNear(9, 65, 0, 1));
  const err = r.status === 'success' ? replay(bot, [3, 66, 0], r, lastCtlOf()) : 'пути нет';
  check('с копны посреди грядок - слезает', r.status === 'success' && !err, `${r.status}, ${err || 'физика прошла'}: ${pathStr(r)}`);
}
// 2) рядом с копной дорожка - спуск на неё, а не на грядку
{
  const bot = world((set) => { field(set, -6, 12, -6, 6); set(3, 64, 0, 'stone'); set(3, 65, 0, 'hay_block'); for (let x = 3; x <= 12; x++) { set(x, 64, 1, 'dirt_path'); set(x, 65, 1, 'air'); } });
  const r = find(bot, [3, 66, 0], new goals.GoalNear(9, 65, 1, 1));
  check('есть дорожка - спуск на неё, не на грядку', r.status === 'success' && r.path[0] && r.path[0].z === 1, `${r.status}: ${pathStr(r)}`);
}
// 3) поперёк дороги ряд копен с проходом сбоку: обходит, а не лезет на сено (владелец: «не вставать на него»)
{
  const bot = world((set) => { for (let z = -4; z <= 3; z++) set(4, 65, z, 'hay_block'); });
  const r = find(bot, [0, 65, 0], new goals.GoalNear(8, 65, 0, 0));
  check('копны на пути - обход, а не по сену', r.status === 'success' && !onHay(bot, r), `${r.status}: ${pathStr(r)}`);
}
// 4) копны сплошной стеной: прохода нет - идёт через сено (крайний случай, но не «пути нет»)
{
  const bot = world((set) => { for (let z = -6; z <= 6; z++) set(4, 65, z, 'hay_block'); });
  const r = find(bot, [0, 65, 0], new goals.GoalNear(8, 65, 0, 0));
  check('сено стеной - всё равно проходит', r.status === 'success' && onHay(bot, r), `${r.status}: ${pathStr(r)}`);
}
// 5) таблица: опасное - нельзя, остальное - цена
{
  const t = [surfaceCost('lava', '', false), surfaceCost('magma_block', '', false), surfaceCost('hay_block', '', false), surfaceCost('farmland', 'wheat', true), surfaceCost('stone', '', false)];
  check('таблица: лава нельзя, магма/сено/вытоптать - дорого, камень - даром', t[0] === null && t[1].cost === 30 && t[2].cost === 8 && t[3].cost === 42 && t[4].cost === 0, JSON.stringify(t));
}
console.log(bad ? `НЕ ПРОШЛО: ${bad}` : 'OK 5 из 5');
process.exit(bad ? 1 : 0);
