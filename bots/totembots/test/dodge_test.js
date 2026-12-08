// Тело и движущееся/яма (app/dodge.js) без сервера. node test/dodge_test.js
const { threat, pitOut, sideKey } = require('../app/dodge');
let fails = 0, n = 0;
const ok = (c, what) => { n++; console.log((c ? 'да   ' : 'НЕТ  ') + what); if (!c) fails++; };
const me = { x: 0.5, y: 64, z: 0.5 };
const V = (x, y, z) => ({ x, y, z });
const one = (e) => threat(me, [e], new Map(), 1000);

// 1. стрела летит прямо в грудь с запада, 40 бл/с
{
  const t = one({ id: 1, name: 'arrow', position: V(-10, 65, 0.5), velocity: V(2, 0, 0) });
  ok(!!t && t.t > 0.2 && t.t < 0.3, 'стрела в упор с 10 бл.: угроза через ~0,26 с (' + (t && t.t.toFixed(2)) + ')');
  ok(!!t && Math.abs(t.dir[0]) < 0.01 && Math.abs(Math.abs(t.dir[1]) - 1) < 0.01, 'шаг поперёк полёта (по оси z)');
}
// 2. стрела пролетает в 3 бл. сбоку - не уворачиваться
ok(!one({ id: 2, name: 'arrow', position: V(-10, 65, 3.5), velocity: V(2, 0, 0) }), 'стрела мимо в 3 бл.: стоять');
// 3. стрела летит от бота
ok(!one({ id: 3, name: 'arrow', position: V(-3, 65, 0.5), velocity: V(-2, 0, 0) }), 'стрела от меня: стоять');
// 4. далеко во времени: вагонетка в 15 бл. едет 8 бл/с - долетит через 1,9 с, ещё рано
ok(!one({ id: 4, name: 'minecart', position: V(-15, 64, 0.5), velocity: V(0, 0, 0) }), 'стоящая вагонетка: стоять');
{
  const prev = new Map(); prev.set(5, { x: -8.4, y: 64, z: 0.5, at: 1000 });
  const t = threat(me, [{ id: 5, name: 'minecart', position: V(-6, 64, 0.5) }], prev, 1300);   // 2,4 бл. за 0,3 с = 8 бл/с
  ok(!!t && t.t > 0.6 && t.t < 0.9, 'вагонетка 8 бл/с по замерам в 6,5 бл.: угроза через ~0,8 с (' + (t && t.t.toFixed(2)) + ')');
}
// 5. медленно катится лодка 2 бл/с - не угроза
ok(!one({ id: 6, name: 'oak_boat', position: V(-2, 64, 0.5), velocity: V(0.1, 0, 0) }), 'лодка 2 бл/с: стоять');
// 6. игрок бежит на бота - не здесь (не увёртываться от людей)
ok(!one({ id: 7, name: 'player', position: V(-3, 64, 0.5), velocity: V(0.4, 0, 0) }), 'игрок бежит ко мне: не уворачиваться');
// 7. сторона: бот чуть севернее линии полёта - шаг ещё севернее (z меньше)
{
  const t = threat({ x: 0.5, y: 64, z: 0.2 }, [{ id: 8, name: 'arrow', position: V(-10, 65, 0.5), velocity: V(2, 0, 0) }], new Map(), 1000);
  ok(!!t && t.dir[1] < 0, 'бот севернее линии: шаг на север, от линии');
}
// 8. клавиша вбок совпадает с физикой prismarine-physics (vel.x -= strafe*cos(pi-yaw), vel.z -= strafe*sin(pi-yaw))
{
  let good = 0;
  for (const yaw of [0, 0.7, 1.57, 2.5, -2, 3.1]) for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7]]) {
    const k = sideKey(yaw, d), y2 = Math.PI - yaw;
    const st = k === 'right' ? 1 : k === 'left' ? -1 : 0, fw = k === 'forward' ? 1 : k === 'back' ? -1 : 0;
    const vx = -(st * Math.cos(y2) + fw * Math.sin(y2)), vz = fw * Math.cos(y2) - st * Math.sin(y2);
    if (vx * d[0] + vz * d[1] > 0) good++;
  }
  ok(good === 30, 'шаг (вбок, вперёд, назад) ведёт в нужную сторону при любом повороте: ' + good + ' из 30');
}
// 9. яма: край в 1 бл. ближе к цели
{
  const S = { pos: [10, 60, 10], pit: { out: [{ dx: -1, dz: 0 }, { dx: 1, dz: 0 }, { dx: 0, dz: 1 }] } };
  const r = pitOut(S, { x: 30, z: 10.5 });
  ok(r && r.dx === 1 && r.dz === 0, 'яма: край на восток, к цели на востоке');
  ok(pitOut({ pos: [0, 0, 0], pit: { out: [] } }, null) === null && pitOut({ pos: [0, 0, 0], pit: null }, null) === null, 'нет края в 1 бл. или не яма: не прыгать');
}
console.log(`--- уворот и яма: ${n - fails} из ${n}`);
process.exit(fails ? 1 : 0);
