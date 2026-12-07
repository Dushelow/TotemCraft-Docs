// План дальнего пути без сервера (travel.js plan): ярусы Незера. node test/travel_plan_test.js
// Случай 25.11 (журнал Loki 01:16 UTC): с далёкого портала вышла на крышу Незера, а план вёл к порталу хаба внизу
// (y 33) - пешком туда не попасть. Крыша Незера (y 128+) и низ связаны только порталами.
const fs = require('fs'); const os = require('os'); const path = require('path');
const { Travel, layer } = require('../app/travel');
let fails = 0, n = 0;
const ok = (cond, what) => { n++; console.log((cond ? 'да   ' : 'НЕТ  ') + what); if (!cond) fails++; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-travel-'));
const t = new Travel(dir, null);
// пары порталов, как бот запомнил бы, пройдя их сам
t.addLink('overworld', { x: -3809, y: 65, z: -9493 }, 'the_nether', { x: -477, y: 129, z: -1188 });   // далёкий портал -> крыша
t.addLink('overworld', { x: 194, y: 50, z: -579 }, 'the_nether', { x: 22, y: 128, z: -52 });         // секретка -> крыша
t.addLink('overworld', { x: 508, y: 64, z: -600 }, 'the_nether', { x: 56, y: 33, z: -75 });          // у дома -> хаб внизу
t.addLink('overworld', { x: -3500, y: 70, z: -5818 }, 'the_nether', { x: -439, y: 129, z: -727 });   // ещё портал на крыше
const home = { x: 508, y: 64, z: -592, dim: 'overworld' };

ok(layer({ y: 129 }) === 'крыша' && layer({ y: 33 }) === 'низ' && layer({ y: null }) === null, 'ярус по высоте: 129 крыша, 33 низ, без высоты - неизвестно');

// 1. обычный мир -> обычный мир через Незер: выход только на крышу, значит и выходить надо порталом на крыше
{
  const p = t.plan({ x: -3740, y: 65, z: -9493 }, 'minecraft:overworld', home);
  const s = JSON.stringify(p.steps || []);
  ok(!p.error && /через Незер/.test(p.text), 'далеко от дома: через Незер (' + (p.text || p.error) + ')');
  ok(/"x":22,"y":128,"z":-52/.test(s), 'в Незере идёт к порталу на крыше 22 128 -52, а не к хабу внизу');
  ok(!/"y":33/.test(s), 'портала хаба на 33 в плане нет');
}
// 2. стоит на крыше Незера, цель - дом в обычном мире: портал на крыше, не «найти выход у x/8» внизу
{
  const p = t.plan({ x: -477, y: 129, z: -1188 }, 'minecraft:the_nether', home);
  const s = JSON.stringify(p.steps || []);
  ok(!p.error && p.steps[0].do === 'portal' && p.steps[0].y >= 127, 'на крыше: первым шагом портал на крыше (' + (p.text || p.error) + ')');
  ok(!/find_portal/.test(s), 'на крыше не ищет выход внизу по расчёту /8');
}
// 3. под крышей, цель дом: можно по Незеру к точке /8 или к порталу внизу - не к порталам крыши
{
  const p = t.plan({ x: 40, y: 33, z: -60 }, 'minecraft:the_nether', home);
  const s = JSON.stringify(p.steps || []);
  ok(!p.error && !/"y":12[89]/.test(s), 'внизу: порталы крыши в плане не участвуют (' + (p.text || p.error) + ')');
}
// 4. Незер -> Незер с крыши вниз: пешком нельзя, честно сказать
{
  const p = t.plan({ x: -477, y: 129, z: -1188 }, 'minecraft:the_nether', { x: 0, y: 32, z: 0, dim: 'the_nether' });
  ok(!!p.error && /только через портал/.test(p.error), 'с крыши к хабу внизу: «только через портал» (' + (p.error || p.text) + ')');
}
// 5. рядом (до 200 бл.) - пешком, как раньше
{
  const p = t.plan({ x: 400, y: 64, z: -560 }, 'minecraft:overworld', home);
  ok(!p.error && /^пешком/.test(p.text), 'дом в 110 бл.: пешком (' + (p.text || p.error) + ')');
}
// 6. на крыше и порталов на крыше не знает - не вести к нижним
{
  const t2 = new Travel(fs.mkdtempSync(path.join(os.tmpdir(), 'tb-travel-')), null);
  t2.addLink('overworld', { x: 508, y: 64, z: -600 }, 'the_nether', { x: 56, y: 33, z: -75 });
  const p = t2.plan({ x: -477, y: 129, z: -1188 }, 'minecraft:the_nether', home);
  ok(!!p.error && /ярус/.test(p.error), 'на крыше, знает только нижний портал: ошибка про ярус (' + (p.error || p.text) + ')');
}
console.log(`--- ярусы Незера в плане пути: ${n - fails} из ${n}`);
process.exit(fails ? 1 : 0);
