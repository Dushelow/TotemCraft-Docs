// Сферическое восприятие (app/sphere.js) без сервера: настоящие места из журналов (area.*.json) и маленькие миры.
// Проверяет, что тело правильно ощущает: секретная комната - закрыто, двор у дома - открыто с небом, крыша Незера,
// яма, сближающийся моб; и что разбор укладывается в бюджет (раз в секунду, должно быть ~1-3 мс).
// Запуск: node test/sphere_test.js
const path = require('path');
const R = path.resolve(__dirname, '../node_modules');
const { Vec3 } = require(R + '/vec3');
const registry = require(R + '/prismarine-registry')('1.21.4');
const Block = require(R + '/prismarine-block')(registry);
const { Sphere } = require(path.resolve(__dirname, '../app/sphere.js'));

function body(blocks, pos, extra = {}) {
  const air = registry.blocksByName.air.defaultState;
  const get = (x, y, z) => blocks.get(`${x},${y},${z}`) ?? air;
  const bot = {
    registry, game: { dimension: extra.dim || 'minecraft:overworld' }, entities: extra.entities || {},
    world: { getColumn: () => ({ getBlockStateId: (p) => 0 }) },
    blockAt: (v) => { v = v.floored(); const b = Block.fromStateId(get(v.x, v.y, v.z), 0); b.position = v; return b; },
  };
  // столбец чанка: координаты внутри чанка -> мировые (тест знает номер столбца)
  bot.world.getColumn = (cx, cz) => ({ getBlockStateId: (p) => get(cx * 16 + p.x, p.y, cz * 16 + p.z) });
  bot.entity = { position: new Vec3(pos[0], pos[1], pos[2]) };
  const tb = Object.create(Sphere.prototype); tb.bot = bot;
  return tb;
}
function fromArea(file) {
  const A = require(file), m = new Map(), [ox, oy, oz] = A.origin;
  for (const [k, v] of Object.entries(A.blocks)) {
    const [dx, dy, dz] = k.split(',').map(Number), name = Array.isArray(v) ? v[0] : v;
    if (!registry.blocksByName[name]) continue;
    let st; try { st = Array.isArray(v) ? Block.fromProperties(name, v[1], 0).stateId : registry.blocksByName[name].defaultState; } catch { st = registry.blocksByName[name].defaultState; }
    m.set(`${ox + dx},${oy + dy},${oz + dz}`, st);
  }
  return { m, pos: [ox + A.bot[0], oy + A.bot[1], oz + A.bot[2]] };
}
const id = (n) => registry.blocksByName[n].defaultState;
let bad = 0;
const check = (name, ok, info) => { console.log(`${ok ? 'да ' : 'НЕТ'} ${name}${info ? ' - ' + info : ''}`); if (!ok) bad++; };

// 1) секретная комната владельца (копия из журнала 28.11 23:37): закрыто, неба нет
{
  const a = fromArea(path.join(__dirname, 'areas', 'secret_room_2026-11-28.json'));
  const tb = body(a.m, a.pos), S = tb.sphereNow(true);
  check('секретная комната - закрыто', tb.sphereEnclosed(S), `${Math.round(S.closed * 100)}% лучей ближе 6 бл., небо ${S.sky}, потолок ${S.ceil}, ${S.ms} мс`);
  console.log('    ' + tb.sphereText());
}
// 2) двор у дома (копия 28.11 23:40, бот в яме у листвы): не закрыто, небо видно
{
  const a = fromArea(path.join(__dirname, 'areas', 'leap_house_2026-11-28.json'));
  const tb = body(a.m, a.pos), S = tb.sphereNow(true);
  check('двор у дома - открыто, небо', !tb.sphereEnclosed(S) && S.sky > 0.5, `${Math.round(S.closed * 100)}% ближе 6 бл., небо ${Math.round(S.sky * 100)}%, ${S.ms} мс`);
  console.log('    ' + tb.sphereText());
}
// 3) крыша Незера: бедрок под ногами, вокруг пусто, под бедроком - Незер
{
  const m = new Map();
  for (let x = -12; x <= 12; x++) for (let z = -12; z <= 12; z++) { for (let y = 123; y <= 127; y++) m.set(`${x},${y},${z}`, id('bedrock')); m.set(`${x},110,${z}`, id('netherrack')); }
  const tb = body(m, [0.5, 128, 0.5], { dim: 'minecraft:the_nether' }), S = tb.sphereNow(true);
  check('крыша Незера - открыто, пол вплотную', !tb.sphereEnclosed(S) && S.floor && S.floor.d === 0 && S.ceil === null, tb.sphereText());
}
// 4) ямы 2x1: глубиной 2 (выпрыгнуть нельзя) и глубиной 1 (можно, во все стороны)
for (const deep of [2, 1]) {
  const m = new Map();
  for (let x = -10; x <= 10; x++) for (let z = -10; z <= 10; z++) for (let y = 60; y <= 63; y++) if (!(x === 0 && (z === 0 || z === 1) && y >= 64 - deep)) m.set(`${x},${y},${z}`, id('dirt'));
  const tb = body(m, [0.5, 64 - deep, 0.5]), S = tb.sphereNow(true), t = tb.sphereText();
  const ok = deep === 2 ? t.includes('в яме (2 кл.) глубже прыжка') : t.includes('в яме (2 кл.): край в 1 бл., выпрыгнуть можно на');
  check(`яма глубиной ${deep}`, ok && S.ceil === null && !tb.sphereEnclosed(S), t);
}
// 5) моб идёт к боту: «ко мне», через сколько секунд
{
  const m = new Map();
  for (let x = -20; x <= 20; x++) for (let z = -20; z <= 20; z++) m.set(`${x},63,${z}`, id('grass_block'));
  const z0 = { id: 7, type: 'hostile', name: 'zombie', position: new Vec3(10.5, 64, 0.5) };
  const tb = body(m, [0.5, 64, 0.5], { entities: { 7: z0 } });
  tb.sphereNow(true);
  tb._sph.at = 0; tb._sphMov.get(7).at = Date.now() - 1000;   // прошлый замер - секунду назад
  z0.position = new Vec3(8.5, 64, 0.5);                          // за секунду на 2 бл. ближе
  const S = tb.sphereNow(true), z = S.moving.find((x) => x.name === 'zombie'), t = tb.sphereText();
  check('моб идёт ко мне', z && z.closing > 1.5 && z.tta > 2 && z.tta < 5 && /zombie 8 бл\. на восток, ко мне/.test(t), t);
}
// 6) бюджет: 200 разборов секретной комнаты
{
  const a = fromArea(path.join(__dirname, 'areas', 'secret_room_2026-11-28.json')), tb = body(a.m, a.pos);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 200; i++) tb.sphereNow(true);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 200;
  check('разбор быстрый (< 10 мс)', ms < 10, `${ms.toFixed(2)} мс на разбор (сетка ${17 * 15 * 17} клеток, 128 лучей)`);
  const v = tb.sphereView();
  check('данные для «Жизни»', v && v.grid.length === 17 * 15 * 17 && v.rays.length === 128 && typeof v.text === 'string', `grid ${v.grid.length} знаков, лучей ${v.rays.length}, JSON ${JSON.stringify(v).length} байт`);
}
// 7) место по памяти с высотой (perception.js district): 28.11 на крыше Незера y 128 сводка говорила «ты у места
// ветка_жёлтая_восток», а ветка на y 31
{
  const { Perception } = require(path.resolve(__dirname, '../app/perception.js'));
  const tb = Object.create(Perception.prototype);
  tb.bot = { entity: { position: new Vec3(20, 128, -4) } };
  tb.dimName = () => 'Незер';
  tb.memory = { data: { places: { a: { name: 'ветка_жёлтая_восток', x: 22, y: 31, z: -2, dim: 'Незер' } }, signs: { s: { text: 'вход строго по списку', x: 21, y: 32, z: -3, dim: 'Незер' } } } };
  const t1 = tb.district();
  tb.bot.entity.position = new Vec3(21, 32, -3);
  const t2 = tb.district();
  check('место по высоте: на 97 бл. выше - «не там»', /под тобой на 97 бл. место «ветка_жёлтая_восток»/.test(t1) && !/ты у места/.test(t1) && !/таблички/.test(t1), t1);
  check('место по высоте: на том же ярусе - «ты у места»', /ты у места «ветка_жёлтая_восток»/.test(t2) && /таблички/.test(t2), t2);
}
console.log(bad ? `НЕ ПРОШЛО: ${bad}` : 'OK 10 из 10');
process.exit(bad ? 1 : 0);
