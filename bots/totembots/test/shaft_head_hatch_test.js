// Лаз с двумя люками (секретная комната): бот стоит у шахты на полу, нижний люк и люк на уровне головы в любых положениях -
// ход вниз должен быть и открывать всё закрытое. Промах стенда 23.12 («пути нет») проверка не повторяет: старый код её тоже
// проходит, а тот промах закрыт спуском по лестнице (secret_wall_test.js, «спуск с пола у шахты»). Здесь - чтобы не сломать.
// node test/shaft_head_hatch_test.js
const fs = require('fs'), path = require('path');
const { Vec3 } = require('vec3');
const { Movements } = require('mineflayer-pathfinder');
const Move = require('mineflayer-pathfinder/lib/move');
const registry = require('prismarine-registry')('1.21.4'), Block = require('prismarine-block')(registry);
const { install } = require(process.env.NAV || '../app/nav.js');
const A = JSON.parse(fs.readFileSync(path.join(__dirname, 'areas', 'secret_room_2026-11-28.json'), 'utf8')), O = A.origin;
let bad = 0, n = 0;
for (const low of [true, false]) for (const head of [true, false]) {
  n++;
  const w = new Map(), set = (x, y, z, name, p) => { if (registry.blocksByName[name]) w.set(`${x},${y},${z}`, p ? Block.fromProperties(name, p, 0).stateId : registry.blocksByName[name].defaultState); };
  for (const [k, v] of Object.entries(A.blocks)) { const [x, y, z] = k.split(',').map(Number); if (Array.isArray(v)) set(x + O[0], y + O[1], z + O[2], v[0], v[1]); else set(x + O[0], y + O[1], z + O[2], v); }
  for (const [y, half, open] of [[68, 'top', low], [70, 'bottom', head]]) set(209, y, -579, 'spruce_trapdoor', { half, facing: 'east', open, powered: false, waterlogged: false });
  const blockAt = (v) => { v = v.floored(); const b = Block.fromStateId(w.get(`${v.x},${v.y},${v.z}`) ?? 0, 0); b.position = v; return b; };
  const bot = { registry, version: '1.21.4', entities: {}, game: { minY: -64, height: 384 }, inventory: { items: () => [], slots: [] }, blockAt, entity: { position: new Vec3(210.3, 69, -578.5) }, on() {}, pathfinder: {} };
  const mv = new Movements(bot, registry); mv.canDig = false; install(mv, bot);
  const seen = new Set(), q = [{ m: new Move(210, 69, -579, 0, 0), op: [] }]; let down = null;
  while (q.length && !down && seen.size < 60) {
    const { m, op } = q.shift();
    for (const t of mv.getNeighbors(m)) { const k = `${t.x},${t.y},${t.z}`; if (seen.has(k)) continue; seen.add(k); const o2 = [...op, ...(t.opens || []).map((o) => o.y)]; if (t.x === 209 && t.y < 60) { down = o2; break; } if (Math.abs(t.x - 209) < 2 && t.y >= 66 && t.y < 72) q.push({ m: t, op: o2 }); }
  }
  const ok = !!down && (low || down.includes(68)); if (!ok) bad++;
  console.log(`${ok ? 'да ' : 'НЕТ'} нижний ${low ? 'открыт' : 'закрыт'}, у головы ${head ? 'открыт' : 'закрыт'}: ${down ? 'вниз, люки на пути ' + (down.join(' ') || 'нет') : 'пути вниз нет'}`);
}
// цель снята, а старый путь ведёт вниз: прыжок навыка лестницы не гасить (стенд 23.12)
{
  n++;
  const { EventEmitter } = require('events'), bot = new EventEmitter(), ctl = {};
  const ladder = (v) => { const b = Block.fromProperties('ladder', { facing: 'west', waterlogged: false }, 0); b.position = v.floored(); return b; };
  Object.assign(bot, { registry, version: '1.21.4', entities: {}, game: { minY: -64, height: 384 }, inventory: { items: () => [], slots: [] }, blockAt: ladder, setControlState: (k, v) => { ctl[k] = v; }, getControlState: (k) => !!ctl[k], look() {}, lookAt: async () => {},
    entity: { position: new Vec3(209.5, 67.5, -578.5), velocity: new Vec3(0, 0, 0), onGround: false, height: 1.8 }, pathfinder: { goal: null, isMoving: () => false } });
  const mv = new Movements(bot, registry); install(mv, bot);
  bot._navPath = [{ x: 209, y: 50, z: -579 }]; ctl.jump = true; ctl.forward = true; bot.emit('physicsTick');
  const ok = ctl.jump && ctl.forward; if (!ok) bad++;
  console.log(`${ok ? 'да ' : 'НЕТ'} старый путь без цели не отпускает «вперёд» и «прыжок»`);
}
console.log(`--- лаз с двумя люками: ${n - bad} из ${n}`);
process.exit(bad ? 1 : 0);
