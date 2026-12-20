// Пост, патруль, уступка дороги и раздел дел на модели (duty.js, escort.js, team.js, 20.12). Без сервера: node test/duty_test.js
const path = require('path');
const { Vec3 } = require(path.resolve(__dirname, '../node_modules') + '/vec3');
const { world } = require('./navlib');
const { quickOrder } = require('../app/brain');
const { TotemBot } = require('../app/bot');
const res = []; const ok = (n, c, i) => res.push([n, !!c, i]);
const realNow = Date.now; let now = realNow(); Date.now = () => now;

// --- фразы хозяина
const f = (t) => JSON.stringify((quickOrder(t, 'V') || []).map(({ who, ...a }) => a));
for (const [t, want] of [
  ['жди здесь', '[{"act":"hold"}]'], ['жди там', '[{"act":"hold","there":true}]'], ['иди туда и жди', '[{"act":"hold","there":true}]'],
  ['охраняй тут', '[{"act":"hold","guard":true}]'], ['тут точка', '[{"act":"patrolMark"}]'], ['патрулируй по точкам', '[{"act":"patrol","marked":true}]'],
  ['патрулируй вокруг 12', '[{"act":"patrol","radius":12}]'], ['патрулируй', '[{"act":"patrol"}]'], ['патрулируй от ворот до склада', '[{"act":"patrol","pts":["ворот","склада"]}]'],
  ['хватит патрулировать', '[{"act":"stop"}]']]) ok(`фраза «${t}»`, f(t) === want, f(t));
ok('«патруль нас видел» - не приказ', f('патруль нас видел') === '[]', f('патруль нас видел'));

// --- тело на модели
const mk = (name, b, over = {}) => {
  const t = Object.create(TotemBot.prototype), logs = [], mem = {};
  Object.assign(t, { bot: b, status: 'online', opts: { name, host: 'h', port: 1 }, mode: 'idle', token: 1, log: (s) => logs.push(s), say: (s) => logs.push('говорит: ' + s), event: () => {}, logs, mem,
    memory: { bot: () => mem, save() {}, data: { places: {} } }, cancel() { this.token++; }, player: (n) => (b.players[n] || {}).entity || null, followDist: () => 3, going: [],
    goto(g) { this.going.push(g); return over.goto ? over.goto(g) : Promise.resolve(); } });
  return Object.assign(t, over.set);
};
const body = (build, at = [0.5, 65, 0.5]) => {
  const b = world(build || (() => {}));
  b.entity = { position: new Vec3(...at), velocity: new Vec3(0, 0, 0), yaw: 0, height: 1.8, isInWater: false, onGround: true };
  b.players = {}; b.game.dimension = 'overworld'; b.look = () => {}; let goal = null;
  b.pathfinder = { setGoal: (g) => { goal = g; }, isMoving: () => !!goal, get goal() { return goal; }, movements: { allowSprinting: true } };
  return b;
};
const tick = () => new Promise((r) => setImmediate(r));
(async () => {
  // пост
  let b = body(), t = mk('A', b);
  await t.dutyHold({});
  ok('«жди здесь» - пост на месте', t.mode === 'hold' && t.mem.duty && t.mem.duty.x === 0.5, JSON.stringify(t.mem.duty));
  t.dutyTick(); ok('стоит на посту - никуда не идёт', !t.going.length);
  b.entity.position = new Vec3(4.5, 65, 0.5); t.dutyTick();
  ok('сдвинули - идёт назад', t.going.length === 1 && t.going[0].x === 0 && t.going[0].z === 0);
  await tick(); await tick(); b.entity.position = new Vec3(0.5, 65, 0.5); t.dutyTick(); ok('вернулся', /снова на своём месте/.test(t.logs.join()));
  t.mode = 'idle'; t.dutyTick(); ok('короткое дело кончилось - пост тот же', t.mode === 'hold');
  t.mode = 'task'; t.dutyTick(); ok('дело по приказу - пост не мешает', t.mode === 'task' && t.going.length === 1);
  ok('погоня не дальше поводка', t.dutyFar && (t.mode = 'hold', !t.dutyFar({ x: 10, z: 0 }) && t.dutyFar({ x: 20, z: 0 })));
  // перезаход: новый бот с той же памятью
  const t2 = mk('A', body()); Object.assign(t2.mem, JSON.parse(JSON.stringify(t.mem))); ok('перезаход - пост из памяти', t2.dutyRestore() && t2.mode === 'hold');
  t.dutyDrop(); ok('пост снят - в памяти его нет', !t.mem.duty);
  // место заложили: встать рядом, не долбить каждую секунду
  t = mk('A', b = body(), { goto: () => Promise.reject(new Error('нет пути')) }); await t.dutyHold({}); b.entity.position = new Vec3(4.5, 65, 0.5);
  for (let i = 0; i < 30; i++) { now += 1000; t.dutyTick(); await tick(); await tick(); }
  ok('место заложили - пробует всё реже', t.going.length >= 3 && t.going.length <= 9, t.going.length);

  // патруль: точки по порядку, недоступную пропустить
  t = mk('A', b = body(), { goto: (g) => { if (g.x === 8 && g.z === 4) return Promise.reject(new Error('нет пути')); b.entity.position = new Vec3(g.x + 0.5, 65, g.z + 0.5); return Promise.resolve(); } });
  await t.dutyPatrol({ pts: [{ x: 0, y: 65, z: 0 }, { x: 8, y: 65, z: 0 }, { x: 8, y: 65, z: 4 }, { x: 0, y: 65, z: 4 }] });
  for (let i = 0; i < 60; i++) { now += 1000; t.dutyTick(); await tick(); await tick(); }
  const seen = t.logs.filter((s) => /точка \d из/.test(s)).map((s) => s.match(/точка (\d)/)[1]).join('');
  ok('патруль по порядку, недоступная пропущена', /^124124/.test(seen) && t.logs.some((s) => /к точке 3 не пройти/.test(s)), seen);
  ok('патруль шагом', b.pathfinder.movements.allowSprinting === false); t.dutyDrop(); ok('снят - снова бегом', b.pathfinder.movements.allowSprinting === true);
  let err = ''; try { await t.dutyPatrol({ marked: true }); } catch (e) { err = e.message; } ok('точек нет - говорит, как отметить', /тут точка/.test(err), err);
  t = mk('A', b = body()); await t.dutyPatrol({ radius: 5 }); ok('патруль кругом', t._duty.pts.length >= 5, t._duty.pts.length);

  // точка круга за стеной - не точка: ходить туда в обход через полгорода незачем
  t = mk('A', b = body((set) => { for (let z = -6; z <= 6; z++) for (const y of [65, 66, 67]) set(3, y, z, 'stone'); })); await t.dutyPatrol({ radius: 5 });
  ok('круг - только куда можно дойти', t._duty.pts.length >= 3 && t._duty.pts.every((q) => q.x < 3), JSON.stringify(t._duty.pts.map((q) => q.x)));

  // узкие места
  t = mk('A', b = body((set) => { for (let x = 2; x <= 8; x++) for (const z of [-1, 1]) for (const y of [65, 66]) set(x, y, z, 'stone'); set(-3, 65, 0, 'oak_door', { half: 'lower', facing: 'east', open: false, hinge: 'left', powered: false }); }));
  ok('коридор и дверь - узко, поле - нет', t.narrowAt(5, 65, 0) && t.narrowAt(-3, 65, 0) && t.narrowAt(-2, 65, 0) && !t.narrowAt(0, 65, 3));
  // уступить: человек идёт на бота по коридору
  t.mode = 'hold'; b.entity.position = new Vec3(5.5, 65, 0.5); const man = { username: 'V', type: 'player', position: new Vec3(9.5, 65, 0.5), yaw: 0, height: 1.8 };
  b.players.V = { username: 'V', entity: man };
  for (let i = 0; i < 24; i++) { now += 50; man.position = man.position.offset(-0.12, 0, 0); t.yieldTick(); }
  ok('в коридоре отходит от идущего', b.pathfinder.goal && b.pathfinder.goal.x < 5, JSON.stringify(b.pathfinder.goal));
  // не уступать тому, кто стоит
  t = mk('A', b = body()); t.mode = 'hold'; b.players.V = { username: 'V', entity: { username: 'V', type: 'player', position: new Vec3(2.5, 65, 0.5), yaw: 0, height: 1.8 } };
  for (let i = 0; i < 24; i++) { now += 50; t.yieldTick(); } ok('стоящему рядом дорогу не уступает', !b.pathfinder.goal);
  // предупредить о враге за спиной хозяина
  t = mk('A', b = body()); t.mode = 'follow'; t.followName = 'V'; t.guard = { isHostile: (e) => e.name === 'zombie' }; t.seesEntity = () => true;
  const own = { position: new Vec3(0.5, 65, 0.5), yaw: 0 };   // yaw 0 - лицом на -z
  b.entities = { 5: { id: 5, name: 'zombie', position: new Vec3(0.5, 65, -6.5) } }; t.warnTick(own, now); ok('враг перед хозяином - молчит', !t.logs.length, t.logs.join());
  b.entities = { 6: { id: 6, name: 'zombie', position: new Vec3(0.5, 65, 7.5) } }; t.warnTick(own, now); ok('враг сзади - предупредил', /сзади зомби/.test(t.logs.join()), t.logs.join());
  t.logs.length = 0; now += 30000; t.warnTick(own, now); ok('про того же - один раз', !t.logs.length);

  // верхом: в обход стены, вдоль обрыва не падать, перед краем встать (mechanics.js hoofDrive)
  {
    b = body((set) => { for (let z = -6; z <= 3; z++) for (let y = 65; y <= 67; y++) set(5, y, z, 'stone'); set(8, 65, 5, 'oak_fence'); }, [0.5, 65, -2.5]); t = mk('A', b);
    const r = t.hoofRoute(b.entity.position, { x: 10.5, z: -2.5 });
    ok('верхом к цели за стеной через узкий край - не едет в щель', r.left > 1 || r.pts.every((q) => q.z < 5.6), JSON.stringify(r));
    const ride = (px, pz, want) => {   // такты езды: руль за want, как b.look
      const v = { name: 'horse', position: new Vec3(px, 65, pz), yaw: 0, attributes: { 'minecraft:movement_speed': { value: 0.2 } } }; t._ride = {}; b._client = { write() {} }; b.entity.yaw = 0;
      t._hoof = { pts: [want], i: 0, near: 2.5, lev: t.hoofLevels(), at: 0 }; const tr = [];
      for (let i = 0; i < 200 && !t._hoof.done; i++) { if (i % 3 === 0 && t._hoof.want !== undefined) b.entity.yaw = t._hoof.want; t.horseTick(v, () => false); tr.push(v.position.clone()); }
      t._hoof = null; return { p: v.position, tr };
    };
    b = body(); t = mk('A', b); let q = ride(-4.5, 0.5, { x: 9.5, z: 0.5 }); ok('верхом до точки, руль раз в 150 мс', Math.abs(q.p.x - 9.5) < 2.6 && q.p.y === 65, JSON.stringify(q.p));
    q = ride(0.5, 0.5, { x: 30.5, z: 0.5 }); ok('точка за обрывом - встала на краю', q.p.y === 65 && q.p.x < 13.2 && q.p.x > 9, JSON.stringify(q.p));
  }

  // команда
  const A = mk('A', body()), B = mk('B', body()); A.teamJoin(); B.teamJoin(); A.mode = B.mode = 'follow'; A.followName = B.followName = 'V';
  ok('строй: у каждого своё место', A.formationRank() === 0 && B.formationRank() === 1 && A.formationSize() === 2);
  const p = new Vec3(1, 65, 1); ok('блок берёт один', A.claimThing(p) && !B.claimThing(p) && B.takenThing(p)); now += 31000; ok('заявка кончилась - можно второму', B.claimThing(p));
  const j1 = A.sharedJob('log', 16), j2 = B.sharedJob('log', 16); j1.add(10); j2.add(6); ok('общая просьба считается вместе', j1.left() === 0 && j2.left() === 0); j1.end(); j2.end();
  A.mode = 'task'; A.runActs = [JSON.stringify([['act', 'sortChests']])]; ok('сундуки вдвоём не разбирают', B.soloBusy([{ act: 'sortChests' }]) === 'A' && !B.soloBusy([{ act: 'gather' }]));
  B.followName = 'V'; A.teamLeave(); ok('один ушёл - второй на его место', B.formationRank() === 0 && B.formationSize() === 1); B.teamLeave();

  let bad = 0; for (const [n, c, i] of res) { console.log(`${c ? 'да ' : 'НЕТ'} ${n}${!c && i !== undefined ? ' - ' + i : ''}`); if (!c) bad++; }
  console.log(`--- пост, патруль, команда: ${res.length - bad} из ${res.length}`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log(e); process.exit(1); });
