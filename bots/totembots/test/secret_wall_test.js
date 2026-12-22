// Стена на поршнях у секретной комнаты без сервера: настоящий код тела (useMechanism, wallStance, intoOpening) на копии
// места, физика игры, вода течёт в открытый проход, как в игре, и «сервер», который возвращает тело назад, если голова стоя
// в потолке. Бот висит на лестнице под проходом - должен выйти наружу с одного нажатия. node test/secret_wall_test.js
const fs = require('fs'), path = require('path');
const { Vec3 } = require('vec3');
const { Physics, PlayerState } = require('prismarine-physics');
const reg = require('prismarine-registry')('1.21.4'), Block = require('prismarine-block')(reg);
const { TotemBot } = require('../app/bot');
const A = JSON.parse(fs.readFileSync(path.join(__dirname, 'areas', 'secret_room_2026-11-28.json'), 'utf8')), O = A.origin;
const X = 211, Z = -579, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0, n = 0;

function world() {
  const w = new Map(), key = (x, y, z) => `${x},${y},${z}`;
  const set = (x, y, z, name, p) => w.set(key(x, y, z), p ? Block.fromProperties(name, p, 0).stateId : reg.blocksByName[name].defaultState);
  for (const [k, v] of Object.entries(A.blocks)) { const [x, y, z] = k.split(',').map(Number), nm = Array.isArray(v) ? v[0] : v; if (reg.blocksByName[nm]) set(x + O[0], y + O[1], z + O[2], nm, Array.isArray(v) ? v[1] : null); }
  const at = (v) => { const q = new Vec3(Math.floor(v.x), Math.floor(v.y), Math.floor(v.z)), b = Block.fromStateId(w.get(key(q.x, q.y, q.z)) ?? 0, 0); b.position = q; return b; };
  return { set, at };
}

async function run(name, start, { goal, lag = 0, closeHatch = false, down = false, hatches = null } = {}) {
  n++;
  const W = world(), ctl = { forward: false, back: false, left: false, right: false, jump: false, sprint: false, sneak: false };
  const e = { position: new Vec3(...start), velocity: new Vec3(0, 0, 0), onGround: false, isInWater: false, isInLava: false, isInWeb: false, isCollidedHorizontally: false, isCollidedVertically: false, elytraFlying: false, yaw: 0, pitch: 0, height: 1.8, attributes: {}, effects: [] };
  let press = 0, openAt = -1, T = 0, back = 0, late = '';
  const bot = { version: '1.21.4', registry: reg, entity: e, entities: {}, players: {}, inventory: { slots: [], items: () => [] }, game: {}, jumpTicks: 0, jumpQueued: false, fireworkRocketDuration: 0, controlState: ctl,
    blockAt: W.at, setControlState: (k, v) => { ctl[k] = v; }, getControlState: (k) => ctl[k], canSeeBlock: () => true,
    lookAt: async (t) => { const d = t.minus(e.position.offset(0, 1.62, 0)); e.yaw = Math.atan2(-d.x, -d.z); e.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); },
    findBlocks: ({ matching, maxDistance: r, count = 1 }) => { const out = [], c = e.position.floored(); for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) { const q = c.offset(dx, dy, dz); if (q.distanceTo(c) <= r && matching(W.at(q))) out.push(q); } return out.sort((a, b) => a.distanceTo(c) - b.distanceTo(c)).slice(0, count); },
    activateBlock: async (b) => { if (/_trapdoor$/.test(b.name)) { const q = b.position, p = { ...b.getProperties() }; p.open = !(String(p.open) === 'true'); W.set(q.x, q.y, q.z, b.name, p); } if (/_button$/.test(b.name)) { press++; if (openAt < 0) openAt = T + 6; } },
    pathfinder: { goal: null, setGoal() {}, movements: {} } };
  const ph = Physics(reg, { getBlock: W.at }), st = { yaw: 0 };
  const tick = () => {
    T++;
    const t = openAt < 0 ? -1 : T - openAt;
    if (t === 0) { W.set(X, 71, Z, 'air'); W.set(X, 72, Z, 'air'); }
    if (t === 5) W.set(X, 72, Z, 'water', { level: 2 });
    if (t === 10) W.set(X, 71, Z, 'water', { level: 8 });
    if (t === 15) W.set(X - 1, 71, Z, 'water', { level: 1 });
    if (t === 30) { W.set(X, 71, Z, 'andesite'); W.set(X, 72, Z, 'andesite'); W.set(X - 1, 71, Z, 'air'); openAt = -1; if (e.position.x < 212.3) late = `закрылся, когда был у ${e.position.x.toFixed(2)}`; }
    const was = e.position.clone();
    ph.simulatePlayer(new PlayerState(bot, ctl), { getBlock: W.at }).apply(bot);
    if (e.isInWater && e.position.x > 210.7 && e.position.y + 1.8 > 73.0001) { e.position.set(was.x, was.y, was.z); e.velocity.set(0, 0, 0); back++; }
    // люк за собой закрывает другой тик - голова уходит в сторону
    if (closeHatch && !(tb._leanUntil > Date.now()) && T % 8 === 0) e.yaw = Math.PI / 2;
  };
  const tb = Object.create(TotemBot.prototype);
  Object.assign(tb, { bot, token: 1, opts: { masters: [] }, log: (m) => { if (process.env.VERBOSE) console.log('   ', T, m, e.position.toString()); }, hatchMemos: () => new Map(), pathNow: () => ({ status: 'noPath', path: [] }), goto: async () => {}, dashAfterMech() {}, isCancel: () => false, movements: {} });
  let next = Date.now(); const timer = setInterval(() => { while (Date.now() - next >= 50) { next += 50; tick(); } }, 10);
  const lagT = lag ? setInterval(() => { const s = Date.now(); while (Date.now() - s < lag); }, 700) : null;
  let m = '', g = '';
  if (hatches) for (const [y, o] of [[68, hatches[0]], [70, hatches[1]]]) W.set(209, y, Z, 'spruce_trapdoor', { half: y === 68 ? 'top' : 'bottom', facing: 'east', open: o, powered: false, waterlogged: false });
  if (down) {   // спуск по лестнице от верха шахты: люк под ногами открыть и уехать вниз
    try { m = await tb.climbLadder({ dir: 'down', toward: { x: 204, z: Z } }, 1); } catch (er) { m = 'ошибка: ' + (er && er.stack || er); }
    clearInterval(timer); if (lagT) clearInterval(lagT);
    const ok = e.position.y < 52 && /^спустился/.test(m); if (!ok) bad++;
    console.log(`${ok ? 'да ' : 'НЕТ'} ${name}: стою ${e.position.x.toFixed(2)} ${e.position.y.toFixed(2)}; ${m}`);
    return;
  }
  try { m = await tb.useMechanism(goal || { x: 210, y: 71, z: Z }, 1); g = await tb.intoOpening(1, goal); } catch (er) { m = 'ошибка: ' + (er && er.stack || er); }
  await sleep(100); clearInterval(timer); if (lagT) clearInterval(lagT);
  const out = e.position.x > 212.2 && !late, ok = out && press === 1;
  if (!ok) bad++;
  console.log(`${ok ? 'да ' : 'НЕТ'} ${name}: ${out ? 'вышел' : 'НЕ вышел'}, нажатий ${press}, стою ${e.position.x.toFixed(2)} ${e.position.y.toFixed(2)}, сервер вернул ${back} раз${ok ? '' : ' | ' + late + ' | ' + m + ' | ' + g}`);
}

(async () => {
  const up = { x: 204, y: 81, z: -581 };   // площадка над комнатой: путь туда только через стену, которая от неё в другую сторону
  // стенд 23.12: стоял на кромке лестницы над открытым люком и у края столба на закрытом - и не спускался
  for (const h of [[true, false], [false, false], [true, true], [false, true]]) await run(`спуск с пола у шахты, люки снизу ${h[0] ? 'открыт' : 'закрыт'}, у головы ${h[1] ? 'открыт' : 'закрыт'}`, [210.3, 69, -578.5], { down: true, hatches: h });
  for (const x0 of [209.5, 209.62, 210.3]) for (const lag of [0, 350]) await run(`спуск с x ${x0}${lag ? ', замирания' : ''}`, [x0, x0 > 210 ? 69 : 68.2, -578.5], { down: true, lag });
  for (const f of [
    () => run('висит на лестнице под проходом', [210.5, 70.2, -578.5]),
    () => run('стоит на полу у кнопки', [210.5, 69, -578.5]),
    () => run('на верху лестницы у дальнего края', [210.3, 71, -578.5]),
    () => run('цель выше и в другую сторону', [210.5, 70.2, -578.5], { goal: up }),
    () => run('другой тик уводит голову', [210.4, 69, -578.5], { closeHatch: true })]) await f();
  for (const s of [[210.5, 70.2, -578.5], [210.5, 69, -578.5]]) await run('программа замирает на 350 мс', s, { lag: 350 });
  console.log(`--- стена на поршнях: ${n - bad} из ${n}`);
  process.exit(bad ? 1 : 0);
})();
