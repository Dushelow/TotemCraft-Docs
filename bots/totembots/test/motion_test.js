// Плавность тела (app/motion.js, 05.12): модель такта mineflayer без сервера. Поворот головы с разгоном и мягким
// концом, «принудительный» взгляд ждёт поворота, удар и копание уходят, только когда голова смотрит туда же,
// на бегу голова не отстаёт, «идти следом» не дёргается от шага хозяина, окно «Жизнь» берёт видимую голову.
// node test/motion_test.js
const { EventEmitter } = require('events');
const { Vec3 } = require('vec3');
const motion = require('../app/motion');
const { GlFeed } = (() => { try { return require('../app/glfeed'); } catch (e) { return {}; } })();

const res = []; const ok = (n, c, i) => res.push([n, !!c, i]);
const DT = 0.05, D = 180 / Math.PI;

// тело как в mineflayer: look меняет направление сразу, такт двигает отправленную голову не больше yawSpeed*DT
function fakeBot() {
  const b = new EventEmitter();
  b.entity = { yaw: 0, pitch: 0, position: new Vec3(0, 64, 0), velocity: new Vec3(0, 0, 0) };
  b.physics = { yawSpeed: 3, pitchSpeed: 3 };
  b.sent = []; b.ctrl = {};
  b._client = { state: 'play', write: (n, p) => { b.sent.push([n, p, b.tick]); } };
  b.getControlState = (k) => !!b.ctrl[k]; b.setControlState = (k, v) => { b.ctrl[k] = v; };
  b.last = { yaw: 0, pitch: 0 }; b.tick = 0;
  b.look = (yaw, pitch, force) => { b.entity.yaw = yaw; b.entity.pitch = pitch; if (force) { b.last.yaw = yaw; b.last.pitch = pitch; } return Promise.resolve(); };
  b.step = () => {
    b.tick++;
    b.emit('physicsTick');
    const dy = motion.wrap(b.entity.yaw - b.last.yaw), my = b.physics.yawSpeed * DT, dp = b.entity.pitch - b.last.pitch, mp = b.physics.pitchSpeed * DT;
    b.last.yaw += Math.max(-my, Math.min(my, dy)); b.last.pitch += Math.max(-mp, Math.min(mp, dp));
    b._client.write('look', { yaw: (Math.PI - b.last.yaw) * D, pitch: -b.last.pitch * D, flags: 1 });
  };
  return b;
}
const heads = (b) => b.sent.filter((s) => s[0] === 'look').map((s) => Math.PI - s[1].yaw / D);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 1. обычный поворот на 90°: разгон, мягкий конец, без прыжка
  {
    const b = fakeBot(); motion.install(b, null); b.step();
    b.look(Math.PI / 2, 0, false);
    for (let i = 0; i < 30; i++) b.step();
    const h = heads(b), st = h.slice(1).map((y, i) => Math.abs(y - h[i]) * D);
    const firstMove = st.find((s) => s > 0.01), maxStep = Math.max(...st), done = h.findIndex((y) => Math.abs(y - Math.PI / 2) * D < 2);
    ok('90°: первый шаг небольшой (разгон)', firstMove < 20, firstMove && firstMove.toFixed(1));
    ok('90°: шаг за такт не больше 43° (~860°/с)', maxStep <= 43.1, maxStep.toFixed(1));
    ok('90°: довернулась за 0,6 с', done > 0 && done <= 12, done);
    const tail = st.slice(done - 3, done).filter((s) => s > 0.01);
    ok('90°: в конце шаги мелкие (торможение)', tail.length && tail[tail.length - 1] < 15, tail.map((s) => s.toFixed(1)).join(','));
    ok('90°: голова пришла точно', Math.abs(h[h.length - 1] - Math.PI / 2) * D < 0.5, (h[h.length - 1] * D).toFixed(2));
  }
  // 2. «принудительный» взгляд и удар сразу после него: пакет удара ждёт, пока голова довернётся
  {
    const b = fakeBot(); motion.install(b, null); b.step();
    let resolved = -1;
    b.look(2, -0.3, true).then(() => { resolved = b.tick; });
    b._client.write('use_entity', { target: 5, mouse: 1 });
    const t0 = b.tick;
    ok('удар сразу после взгляда не ушёл сразу', !b.sent.some((s) => s[0] === 'use_entity'));
    for (let i = 0; i < 12; i++) { b.step(); await sleep(0); }
    const hit = b.sent.findIndex((s) => s[0] === 'use_entity'), lastLook = b.sent.slice(0, hit).filter((s) => s[0] === 'look').pop();
    const yawAtHit = lastLook ? Math.PI - lastLook[1].yaw / D : NaN;
    ok('удар ушёл, когда голова смотрит на цель (меньше 2°)', hit > 0 && Math.abs(motion.wrap(yawAtHit - 2)) * D < 2.5, `${hit} ${(yawAtHit * D).toFixed(1)}°`);
    ok('удар ушёл за 1-2 такта (снап до цели)', hit > 0 && b.sent[hit][2] - t0 <= 2, b.sent[hit] && b.sent[hit][2] - t0);
    ok('взгляд дождался головы', resolved > 0, resolved);
  }
  // 3. копание без поворота: не держится
  {
    const b = fakeBot(); motion.install(b, null); b.step();
    b._client.write('block_dig', { status: 0 });
    ok('копание в ту же сторону уходит сразу', b.sent.some((s) => s[0] === 'block_dig'));
    b._client.write('chat', { m: 1 });
    ok('прочие пакеты не держатся', b.sent.some((s) => s[0] === 'chat'));
  }
  // 4. на бегу резкий разворот на 150°: голова не отстаёт от хода больше чем на ~60°
  {
    const b = fakeBot(); motion.install(b, null); b.step(); b.ctrl.sprint = true;
    b.look(150 / D, 0, false);
    let worst = 0;
    for (let i = 0; i < 10; i++) { b.step(); const h = heads(b).pop(); worst = Math.max(worst, i ? Math.abs(motion.wrap(b.entity.yaw - h)) * D : 0); }
    ok('бег: отставание головы после первого такта меньше 60°', worst < 60.5, worst.toFixed(1));
  }
  // 5. «идти следом»: стоит рядом - не трогается от шага хозяина, далеко - идёт
  {
    const owner = { position: new Vec3(4, 64, 0) };
    const b = { entity: { position: new Vec3(0.5, 64, 0.5) }, pathfinder: { isMoving: () => false } };
    const g = new motion.GoalFollowCalm(owner, 3, b);
    const node = { x: 0, y: 64, z: 0 };
    ok('стоит, хозяин в 4 бл. (дальше 3) - всё равно на месте', g.isEnd(node));
    { const L = (y) => ({ name: y >= 64 && y < 68 ? 'ladder' : 'stone', boundingBox: y >= 64 && y < 68 ? 'empty' : 'block' });   // лестница у вышки высотой 4
      const b5 = { entity: { position: new Vec3(0.5, 64, 0.5) }, pathfinder: { isMoving: () => true }, blockAt: (v) => (v.x === 0 ? L(v.y) : { name: v.y < 68 ? 'stone' : 'air', boundingBox: v.y < 68 ? 'block' : 'empty' }) };
      const o5 = { position: new Vec3(-1.5, 67, 0.5) }, g5 = new motion.GoalFollowCalm(o5, 3.2, b5); o5.position = new Vec3(-2.5, 68, 0.5);
      ok('путь не кончается посреди лестницы', !g5.isEnd(new Vec3(0, 65, 0)) && !g5.isEnd(new Vec3(0, 66, 0)) && g5.isEnd(new Vec3(-1, 68, 0)));
      b5.pathfinder.isMoving = () => false; ok('встал внизу, хозяин наверху - цель обновлена', g5.hasChanged() && g5.y === 68 && !g5.hasChanged());
      const now0 = Date.now; let T = now0(); Date.now = () => T; const at = []; for (let i = 0; i < 600; i++) { T += 100; if (g5.hasChanged()) at.push(i / 10); } Date.now = now0;
      ok('путь оборвался - ищет снова, всё реже: ' + at.map((x) => x.toFixed(0)), at.length >= 3 && at.length <= 6 && at[0] < 3); }
    { const o6 = { position: new Vec3(2, 64, 0) }, g6 = new motion.GoalFollowCalm(o6, 3, b); g6.stay(new Vec3(0, 64, 0), -1); ok('уступил - держит место', !!g6.spotNow()); o6.position = new Vec3(1, 68, 0); ok('хозяин ушёл наверх - место отпущено', !g6.spotNow()); }
    { const o4 = { position: new Vec3(3, 68, 0) }, g4 = new motion.GoalFollowCalm(o4, 3, b); ok('хозяин этажом выше - не «рядом»', !g4.isEnd(new Vec3(0, 64, 0))); o4.position = new Vec3(4, 66, 0); ok('на пару ступеней выше - рядом', g4.isEnd(new Vec3(0, 64, 0))); }
    owner.position = new Vec3(7, 64, 0); const g2 = new motion.GoalFollowCalm(owner, 3, b);
    ok('стоит, хозяин в 7 бл. - пошёл', !g2.isEnd(node));
    b.pathfinder.isMoving = () => true; const g3 = new motion.GoalFollowCalm({ position: new Vec3(4, 64, 0) }, 3, b);
    ok('идёт - подходит на 3 бл., а не на 5,5', !g3.isEnd({ x: 0, y: 64, z: 0 }) && g3.isEnd({ x: 2, y: 64, z: 0 }));
  }
  // 6. рядом с хозяином - шагом, отстал - бегом
  {
    const b = fakeBot(); const owner = { position: new Vec3(3, 64, 0), velocity: new Vec3(0, 0, 0) };
    const tb = { mode: 'follow', followName: 'Odin', opts: { followDist: 3 }, player: () => owner };
    motion.install(b, tb); b.step(); b.ctrl.sprint = true; b.step();
    ok('хозяин стоит в 3 бл. - бег снят', !b.ctrl.sprint);
    owner.position = new Vec3(20, 64, 0); b.ctrl.sprint = true; b.step();
    ok('хозяин в 20 бл. - бег остаётся', b.ctrl.sprint);
  }
  // 6а. готовый путь прицеплен к точке за стеной - искать заново от своего места; свободно - не трогать
  {
    const b = fakeBot(), wall = { x: 2 }; motion.install(b, null); b.step(); let again = 0;
    b.blockAt = (v) => ({ name: Math.floor(v.x) === wall.x ? 'stone' : 'air', boundingBox: Math.floor(v.x) === wall.x ? 'block' : 'empty', position: v });
    b.pathfinder = Object.assign(b.pathfinder || {}, { movements: {}, setMovements: () => { again++; }, isMoving: () => true });
    const P = () => ({ status: 'success', path: [{ x: 4.5, y: b.entity.position.y, z: b.entity.position.z, toBreak: [], toPlace: [] }] });
    let r = P(); b.emit('path_update', r); ok('путь за стеной - заново', again === 1 && !r.path.length && r.status === 'partial', JSON.stringify([again, r.status]));
    for (let i = 0; i < 5; i++) b.emit('path_update', P()); ok('не по кругу - до 3 раз', again === 3, again);
    wall.x = 99; r = P(); b.emit('path_update', r); ok('стены нет - путь тот же', r.path.length === 1 && again === 3);
  }
  // 6б. «ещё ищу» - не «дошёл» (gotoPath)
  {
    const b = fakeBot(); let st = 'ждёт'; b.pathfinder = { setGoal: () => {} };
    motion.gotoPath(b, {}).then(() => { st = 'дошёл'; }, (e) => { st = e.name; });
    b.emit('path_update', { status: 'partial', path: [] }); await new Promise((r) => setTimeout(r, 30)); ok('пустой частичный путь - поиск ещё идёт', st === 'ждёт', st);
    b.emit('path_update', { status: 'noPath', path: [{}] }); await new Promise((r) => setTimeout(r, 30)); ok('пути нет - ошибка', st === 'NoPath', st);
  }
  // 7. окно «Жизнь»: камера - видимая голова и время такта
  if (GlFeed) {
    const b = fakeBot(); motion.install(b, null); b.step();
    b.entities = {}; b.time = { timeOfDay: 1000 }; b.game = { dimension: 'minecraft:overworld' }; b.registry = { entitiesByName: {} };
    b.look(Math.PI / 2, 0, false); b.step();
    const c = new GlFeed().cam({ bot: b });
    ok('камера смотрит туда же, куда видимая голова, а не куда тело', c && Math.abs(c.yaw - b.last.yaw) < 1e-3 && Math.abs(c.yaw - Math.PI / 2) > 0.1, c && c.yaw);
    ok('время камеры - такт тела', c && c.t === b._motion.tickAt);
  } else ok('glfeed подключается', false);

  // поиск ещё идёт: начатую дорогу не бросать ради чуть лучшей в другую сторону (стенд 26.12: с верха лестницы обратно в яму)
  {
    const { keepCourse } = require('../app/motion'), P = (...xs) => xs.map(([x, y, z]) => ({ x: x + 0.5, y, z: z + 0.5 })), g = { heuristic: (n) => Math.abs(n.x) + Math.abs(n.z) }, bot = { pathfinder: { goal: g } };
    const cur = () => P([20, 4, 0], [20, 5, 0]), far = (len, end) => P(...Array.from({ length: len }, (_, i) => [i === len - 1 ? end : 25 + i, 0, 0]));
    const run = (c, path, status = 'partial') => { const r = { status, path }; keepCourse(bot, { path: c }, r); return r.path; };
    ok('чуть лучшая в обход - идёт дальше прежней', run(cur(), far(20, 17)).length === 2);
    ok('намного ближе к цели - берёт новую', run(cur(), far(20, 5)).length === 20);
    ok('новая продолжает прежнюю - берёт новую', run(cur(), P([20, 4, 0], [20, 5, 0], [19, 5, 0])).length === 3);
    ok('поиск закончен - берёт новую', run(cur(), far(20, 17), 'success').length === 20);
    ok('прежняя пройдена - берёт новую', run([], far(20, 17)).length === 20);
  }
}

main().then(() => {
  let bad = 0; for (const [n, c, i] of res) { console.log(`${c ? 'да ' : 'НЕТ'} ${n}${!c && i !== undefined ? ' - ' + i : ''}`); if (!c) bad++; }
  console.log(`--- плавность: ${res.length - bad} из ${res.length}`);
  process.exitCode = bad ? 1 : 0;
});
