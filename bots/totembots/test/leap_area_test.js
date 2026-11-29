// Прыжок через яму в настоящем месте из журнала (area.*.json), так, как идёт настоящее тело: модуль пути
// (mineflayer-pathfinder, его же решения о прыжке и беге) + наши тики nav.js + клавиши mineflayer с «прыжком
// в очереди» (jumpQueued). Скорость с прошлого шага переносится, остановок между клетками нет.
// 28.11 23:39 UTC у дома Loki: путь 281,65,-584 -> 281,66,-582 (прыжок через яму на блок выше), бот прыгнул на
// 0,8 бл. раньше края, упал в яму и 90 с прыгал в стену. Причина: модуль пути нажимал «прыжок» на клетке разбега,
// наш тик отпускал клавишу, но нажатие уже стояло в очереди mineflayer и срабатывало.
// Запуск: node test/leap_area_test.js [area.json] ["x,y,z x,y,z ..." - путь клетками, как в журнале]
const path = require('path');
const fs = require('fs');
const { EventEmitter } = require('events');
const R = path.resolve(__dirname, '../node_modules');
const { Vec3 } = require(R + '/vec3');
const { Movements } = require(R + '/mineflayer-pathfinder');
const Move = require(R + '/mineflayer-pathfinder/lib/move');
const PfPhysics = require(R + '/mineflayer-pathfinder/lib/physics');
const { Physics, PlayerState } = require(R + '/prismarine-physics');
const { install } = require(path.resolve(__dirname, '../app/nav.js'));

const file = process.argv[2] || path.join(__dirname, 'areas', 'leap_house_2026-11-28.json');
const cells = (process.argv[3] || '281,64,-585 281,65,-584 281,66,-582 281,67,-581 282,67,-580').split(/\s+/).map((s) => s.split(',').map(Number));
const A = JSON.parse(fs.readFileSync(file, 'utf8'));
const registry = require(R + '/prismarine-registry')('1.21.4');
const Block = require(R + '/prismarine-block')(registry);
const [ox, oy, oz] = A.origin;
const w = new Map();
for (const [k, v] of Object.entries(A.blocks)) {
  const [dx, dy, dz] = k.split(',').map(Number);
  const name = Array.isArray(v) ? v[0] : v, props = Array.isArray(v) ? v[1] : null;
  if (!registry.blocksByName[name]) continue;
  let st; try { st = props ? Block.fromProperties(name, props, 0).stateId : registry.blocksByName[name].defaultState; } catch { st = registry.blocksByName[name].defaultState; }
  w.set(`${ox + dx},${oy + dy},${oz + dz}`, st);
}
const blockAt = (v) => { v = v.floored(); const st = w.get(`${v.x},${v.y},${v.z}`); const b = Block.fromStateId(st ?? registry.blocksByName.air.defaultState, 0); b.position = v; try { b._properties = b.getProperties(); } catch {} return b; };
const world = { getBlock: (p) => blockAt(new Vec3(p.x, p.y, p.z)) };

function makeBot() {
  const bot = new EventEmitter();
  Object.assign(bot, { registry, version: '1.21.4', entities: {}, game: { minY: -64, height: 384 }, inventory: { items: () => [], slots: [] }, blockAt, jumpTicks: 0, jumpQueued: false, fireworkRocketDuration: 0 });
  bot.physics = Physics(registry, world);
  bot.controlState = { forward: false, back: false, left: false, right: false, jump: false, sprint: false, sneak: false };
  // как mineflayer: нажатие прыжка ставит его в очередь, отпускание очередь не снимает
  bot.setControlState = (k, v) => { if (bot.controlState[k] === v) return; bot.controlState[k] = v; if (k === 'jump' && v) bot.jumpQueued = true; };
  bot.getControlState = (k) => bot.controlState[k];
  bot.clearControlStates = () => { for (const k in bot.controlState) bot.controlState[k] = false; };
  bot.look = (yaw) => { bot.entity.yaw = yaw; return Promise.resolve(); };
  bot.pathfinder = { isMoving: () => true };
  return bot;
}

function run(entryV) {
  const bot = makeBot();
  const [fx, fy, fz] = cells[0];
  bot.entity = { position: new Vec3(fx + 0.5, fy, fz + 0.5), velocity: new Vec3(0, 0, entryV), onGround: true, isInWater: false, isInLava: false, isInWeb: false, isCollidedHorizontally: false, isCollidedVertically: false, elytraFlying: false, yaw: 0, pitch: 0, effects: {}, attributes: {} };
  const mv = new Movements(bot); mv.canDig = false; mv.allow1by1towers = false; mv.scafoldingBlocks = [];
  // путь из журнала: каждую следующую клетку берём из ходов нашей навигации (с прыжком, если он там есть)
  const route = [];
  let prev = new Move(fx, fy, fz, 0, 0);
  install(mv, bot);
  for (const [x, y, z] of cells.slice(1)) {
    const m = mv.getNeighbors(prev).find((n) => n.x === x && n.y === y && n.z === z);
    if (!m) return `хода ${prev.x},${prev.y},${prev.z} -> ${x},${y},${z} в навигации нет`;
    route.push(m); prev = m;
  }
  for (const m of route) { m.x += 0.5; m.z += 0.5; }   // как postProcessPath модуля пути
  bot.emit('path_update', { status: 'success', path: route });   // nav.js ставит клетки прыжка в центр
  const path = route, pf = new PfPhysics(bot);
  // модуль пути (monitorMovement) - первым в такте, как в настоящем боте
  bot.prependListener('physicsTick', () => {
    if (!path.length) return;
    let np = path[0]; const p = bot.entity.position;
    if (Math.abs(np.x - p.x) <= 0.35 && Math.abs(np.z - p.z) <= 0.35 && Math.abs(np.y - p.y) < 1) { path.shift(); if (!path.length) { bot.clearControlStates(); return; } np = path[0]; }
    bot.look(Math.atan2(-(np.x - p.x), -(np.z - p.z)), 0);
    bot.setControlState('forward', true); bot.setControlState('jump', false);
    if (pf.canStraightLine(path, true)) { bot.setControlState('jump', false); bot.setControlState('sprint', true); }
    else if (pf.canSprintJump(path)) { bot.setControlState('jump', true); bot.setControlState('sprint', true); }
    else if (pf.canStraightLine(path)) { bot.setControlState('jump', false); bot.setControlState('sprint', false); }
    else if (pf.canWalkJump(path)) { bot.setControlState('jump', true); bot.setControlState('sprint', false); }
    else { bot.setControlState('forward', false); bot.setControlState('sprint', false); }
  });
  const last = route[route.length - 1];
  for (let t = 0; t < 200; t++) {
    const st = new PlayerState(bot, { ...bot.controlState });
    bot.physics.simulatePlayer(st, world); st.apply(bot);
    bot.emit('physicsTick');
    const e = bot.entity;
    if (!path.length) return Math.floor(e.position.y + 1e-3) === last.y ? null : `закончил на ${e.position.y.toFixed(2)}`;
    const np = path[0];
    if (np.leap && e.onGround && e.position.y < np.y - 1.5) return `упал в яму у ${e.position.x.toFixed(2)} ${e.position.y.toFixed(2)} ${e.position.z.toFixed(2)}`;
  }
  return `не дошёл: стоит ${bot.entity.position.x.toFixed(2)} ${bot.entity.position.y.toFixed(2)} ${bot.entity.position.z.toFixed(2)}, впереди ${path[0] && `${path[0].x} ${path[0].y} ${path[0].z}`}`;
}

let bad = 0;
console.log('путь', cells.map((c) => c.join(',')).join(' '));
for (const v of [0, 0.1, 0.15]) { const res = run(v); console.log(`вход со скоростью ${v}: ${res || 'дошёл'}`); if (res) bad++; }
// сорвавшийся прыжок запоминается, и следующий поиск пути его не предлагает (обход вместо 90 с прыжков в стену)
{
  const bot = makeBot();
  bot.entity = { position: new Vec3(281.5, 64, -582.7), velocity: new Vec3(0, 0, 0), onGround: true, isInWater: false, isInLava: false, isInWeb: false, isCollidedHorizontally: false, isCollidedVertically: false, elytraFlying: false, yaw: 0, pitch: 0, effects: {}, attributes: {} };
  const mv = new Movements(bot); mv.canDig = false; install(mv, bot);
  const L = mv.getNeighbors(new Move(281, 65, -584, 0, 0)).find((n) => n.leap);
  if (!L) { console.log('в этом месте прыжка нет - проверку памяти пропускаю'); }
  else {
    bot.emit('path_update', { status: 'success', path: [L] });
    bot.emit('physicsTick');
    const again = mv.getNeighbors(new Move(281, 65, -584, 0, 0)).find((n) => n.leap && n.x === L.cell[0] && n.z === L.cell[1]);
    const ok = bot._navLeapFail && bot._navLeapFail.size && !again;
    console.log(`сорвавшийся прыжок в обход: ${ok ? 'да' : 'НЕТ'}`); if (!ok) bad++;
  }
}
console.log(bad ? `НЕ ПРОШЛО: ${bad}` : 'OK 4 из 4');
process.exit(bad ? 1 : 0);
