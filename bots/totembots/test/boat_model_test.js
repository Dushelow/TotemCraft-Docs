// Физика лодки без сервера (app/boatphys.js): числа игры 26.3 из вики и стенда (19.12).
// Вода 8 м/с, лёд и плотный лёд 40, синий лёд 72,73, земля 2, слизь 1,176, песок душ и мёд 1,053 (minecraft.wiki Boat,
// Ice, Blue Ice); на стоячей воде лодка на 0,5233 над низом клетки (стенд: summon oak_boat, data get Pos).
// node test/boat_model_test.js
const BP = require('../app/boatphys');
const Block = require('prismarine-block')('26.3');
const mk = (name, props) => Block.fromProperties(name, props || {}, 0);
const AIR = mk('air');

function world() {
  const m = new Map();
  const W = {
    set(x, y, z, name, props) { m.set(x + ',' + y + ',' + z, mk(name, props)); return W; },
    fill(x0, y0, z0, x1, y1, z1, name, props) { const b = mk(name, props); for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) m.set(x + ',' + y + ',' + z, b); return W; },
    get: (x, y, z) => m.get(x + ',' + y + ',' + z) || AIR,
  };
  return W;
}
let pass = 0, fail = 0;
const ok = (c, what) => { if (c) pass++; else fail++; console.log(`${c ? 'ДА ' : 'НЕТ'} ${what}`); };
const run = (W, S, n, inp, evtAt) => { for (let i = 0; i < n; i++) BP.step(S, typeof inp === 'function' ? inp(i, S) : inp, W.get, evtAt && evtAt[i]); return S; };
const near = (a, b, e) => Math.abs(a - b) <= e;

// 1. стоячая вода: высота
{
  const W = world().fill(-20, 60, -20, 20, 60, 20, 'stone').fill(-20, 61, -20, 20, 62, 20, 'water');
  const S = run(W, BP.newState(0.5, 62.9, 0.5, 0), 200, {});
  ok(near(S.y, 62.5233, 0.002), `стоячая вода: лодка на ${S.y.toFixed(4)} (игра 62,5233)`);
  ok(S.status === 'IN_WATER', 'стоячая вода: статус IN_WATER');
}
// 2. скорость вперёд на разных поверхностях (за такт, после разгона)
const speed = (floor, water) => {
  // дорога длиной в несколько тысяч блоков - считаем клетки на лету
  const F = mk(floor), WT = mk('water'), get = (x, y, z) => (Math.abs(z) <= 3 ? (y === 60 ? F : y === 61 && water ? WT : AIR) : AIR);
  const y0 = water ? 61.5233 : 60 + (floor === 'soul_sand' ? 0.875 : floor === 'honey_block' ? 0.9375 : 1);
  const S = BP.newState(0.5, y0, 0.5, -90);   // курс -90: на восток (+x)
  for (let i = 0; i < 900; i++) BP.step(S, { forward: true }, get);
  return S.moved * 20;
};
for (const [floor, water, want, what] of [['stone', true, 8, 'вода'], ['ice', false, 40, 'лёд'], ['packed_ice', false, 40, 'плотный лёд'], ['blue_ice', false, 72.73, 'синий лёд'],
  ['grass_block', false, 2, 'трава'], ['slime_block', false, 1.176, 'слизь'], ['soul_sand', false, 1.053, 'песок душ'], ['honey_block', false, 1.053, 'мёд']]) {
  const v = speed(floor, water);
  ok(near(v, want, want * 0.01), `${what}: ${v.toFixed(3)} м/с (игра ${want})`);
}
// 3. поворот на воде: 10° за такт при удержании
{
  const W = world().fill(-20, 60, -20, 20, 60, 20, 'stone').fill(-20, 61, -20, 20, 61, 20, 'water');
  const S = run(W, BP.newState(0.5, 61.5233, 0.5, 0), 100, { left: true });
  ok(near(S.dRot, -10, 0.01), `поворот на воде: ${S.dRot.toFixed(2)}° за такт (игра 10)`);
}
// 4. ледяной тоннель высотой 2 (потолок на 3 бл. над льдом): лодка едет, не упирается
{
  const W = world().fill(-100, 60, -1, 100, 60, 1, 'packed_ice').fill(-100, 61, -2, 100, 62, -2, 'netherrack').fill(-100, 61, 2, 100, 62, 2, 'netherrack').fill(-100, 63, -2, 100, 63, 2, 'netherrack');
  const S = run(W, BP.newState(-90.5, 61, 0.5, -90), 120, { forward: true });
  ok(S.x > -20 && !S.hx, `тоннель льда высотой 2: проехала до x ${S.x.toFixed(1)}`);
}
// 5. стена: не проходит насквозь
{
  const W = world().fill(-20, 60, -20, 20, 60, 20, 'stone').fill(-20, 61, -20, 20, 61, 20, 'water').fill(5, 61, -20, 5, 63, 20, 'stone');
  const S = run(W, BP.newState(0.5, 61.5233, 0.5, -90), 200, { forward: true });
  ok(S.x <= 5 - 0.6875 + 1e-6 && S.hx, `стена: остановилась у x ${(S.x + 0.6875).toFixed(4)} (стена 5)`);
}
// 6. падение с уступа в воду: садится на воду, под воду не уходит больше чем на 2 такта
{
  const W = world().fill(-20, 50, -20, 20, 50, 20, 'stone').fill(-20, 51, -20, 20, 52, 20, 'water').fill(-20, 53, -20, -1, 55, 20, 'stone');
  let under = 0;
  const S = run(W, BP.newState(-3.5, 56, 0.5, -90), 200, (i, s) => { if (/UNDER/.test(s.status || '')) under++; return { forward: i < 90 }; });
  ok(near(S.y, 52.5233, 0.01) && under <= 2, `уступ 3 бл. в воду: на воде ${S.y.toFixed(3)}, тактов под водой ${under}`);
}
// 7. течение: лодку без вёсел сносит по течению (вода течёт на восток, уровни 1..7)
{
  const W = world().fill(-5, 60, -3, 30, 60, 3, 'stone').fill(-5, 61, -3, 30, 62, -3, 'stone').fill(-5, 61, 3, 30, 62, 3, 'stone');
  W.fill(-5, 61, -2, -5, 61, 2, 'water', { level: 0 });
  for (let i = 1; i <= 7; i++) W.fill(-5 + i, 61, -2, -5 + i, 61, 2, 'water', { level: i });
  const S = run(W, BP.newState(-2.5, 61.3, 0.5, 0), 40, {});
  ok(S.x > -2.5 + 0.5 && S.vx > 0.05, `течение на восток: снесло на ${(S.x + 2.5).toFixed(2)} бл. за 2 с, скорость ${(S.vx * 20).toFixed(2)} м/с`);
}
// 8. пузырьки вверх под водой: лодку поднимает; событие 72 над столбом - скорость вверх 0,6, вода гасит её в первый
//    такт (floatBoat), выходит прыжок на ~2,8 бл., и лодка снова на воде
{
  const W = world().fill(-10, 50, -10, 10, 50, 10, 'stone').fill(-10, 51, -10, 10, 60, 10, 'water').fill(-1, 50, -1, 0, 50, 0, 'soul_sand').fill(-1, 51, -1, 0, 60, 0, 'bubble_column', { drag: false });
  const S = run(W, BP.newState(0, 53, 0, 0), 60, {});
  ok(S.y > 60 && S.aboveCol === 'up', `столб вверх: из-под воды подняло на поверхность (${S.y.toFixed(2)}), над столбом`);
  let top = 0;
  const S2 = BP.newState(0, 60.5233, 0, 0); S2.status = 'IN_WATER';
  for (let i = 0; i < 80; i++) { BP.step(S2, {}, W.get, i === 2 ? 72 : 0); top = Math.max(top, S2.y); }
  ok(top - 60.5233 > 2 && top - 60.5233 < 4 && near(S2.y, 60.5233, 0.05), `событие 72: подбросило на ${(top - 60.5233).toFixed(2)} бл., снова на воде`);
}
// 9. гейзер: извергается - поднимает лодку, спит - нет
{
  const mkG = (state) => world().fill(-10, 49, -10, 10, 50, 10, 'stone').fill(-10, 51, -10, 10, 51, 10, 'water').set(0, 49, 0, 'magma_block').set(0, 50, 0, 'potent_sulfur', { potent_sulfur_state: state });
  let top = 0; const S = BP.newState(0.5, 51.5233, 0.5, 0);
  for (let i = 0; i < 60; i++) { BP.step(S, {}, mkG('erupting').get); top = Math.max(top, S.y); }
  ok(top > 53, `гейзер извергается (вода 1): подняло на ${(top - 51.5233).toFixed(2)} бл.`);
  const D = BP.newState(0.5, 51.5233, 0.5, 0); run(mkG('dormant'), D, 60, {});
  ok(near(D.y, 51.5233, 0.01), 'гейзер спит: лодку не трогает');
}
// 10. кувшинка: лодка упирается в неё (сервер ломает кувшинку, когда лодка в её клетке; проверка на стенде)
{
  const W = world().fill(-20, 60, -20, 20, 60, 20, 'stone').fill(-20, 61, -20, 20, 61, 20, 'water').set(3, 62, 0, 'lily_pad');
  const S = run(W, BP.newState(0.5, 61.5233, 0.5, -90), 100, { forward: true });
  ok(S.hx && S.x + 0.6875 <= 3.0625 + 1e-6 && S.x + 0.6875 > 3, `кувшинка: лодка в её клетке на ${(S.x + 0.6875 - 3).toFixed(4)} и упирается в лист`);
}
console.log(`--- модель лодки: ${pass} из ${pass + fail}`);
process.exit(fail ? 1 : 0);
