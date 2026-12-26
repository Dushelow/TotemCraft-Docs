// Спутник на стенде tc-up (20.12): бот TbAlex, хозяин-скрипт TbOwner, второй бот TbBoris; своя площадка в небе
// (x 756..844, z -704..-636, пол y 149) и серия заходов со случайными помехами: удар с отбрасыванием (настоящий, от
// сервера), замирания программы, мобы, двери, блок на пути. Площадка - из кирпича: бот считает её постройкой и не копает.
//   follow   - хозяин ходит и бегает по станциям: лестница и вышка (вниз по приставной лестнице), вода, коридор в одну
//              клетку, мостик в одну клетку над ямой, комната с дверью; прыгает на ходу
//   roof     - оба на крыше или настиле из неполных блоков; хозяин спрыгнул и убегает вприпрыжку с поворотами
//   room     - тесная комната 3x3 с дверью: бот входит, не стоит в дверях и не мешает выйти
//   corridor - хозяин разворачивается в коридоре в одну клетку и идёт на бота: уступить
//   boat     - хозяин уплывает на лодке: сесть к нему; в лодке с сундуком - следом в своей; вышел - выйти
//   horse    - хозяин верхом: догнать пешком или на своей лошади
//   portal   - хозяин ушёл в портал: за ним
//   tp       - хозяин телепортировался: рядом - прийти; далеко - ждать, где видел, вернулся - снова следом
//   hold     - «жди здесь»: удары, мобы, хозяин проходит насквозь, перезаход; вернуться на ту же клетку
//   patrol   - по точкам и кругом: мобы, удары, стена на маршруте; все точки по порядку, «стой» - сразу
//   team     - двое за хозяином: не в одной точке, оба рядом
//   out      - бот сбит в пруд, в яму или в дверной проём, а хозяин ждёт дальше: выбраться сразу
//   work     - двое добывают одно: делят поровну, не лезут к одному блоку, лишнего нет
// node test/companion_live_test.js <функция> [заходов=10]   SEED=число - повторить набор; VERBOSE=1 - журнал провалов
const { execSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const { Vec3 } = require('vec3');
const { TotemBot } = require('../app/bot');
const { quickOrder } = require('../app/brain');
const { Memory } = require('../app/memory');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rcon = (c) => { try { return execSync(`docker exec tc-up rcon-cli "${c.replace(/"/g, '\\"')}"`).toString().replace(/\x1b\[[0-9;]*m|§./g, '').trim(); } catch (e) { return 'ошибка rcon: ' + e.message.slice(0, 80); } };
const ow = (c) => rcon('execute in minecraft:overworld run ' + c);
const FN = process.argv[2] || 'follow', N = Number(process.argv[3] || 10), SEED = Number(process.env.SEED || Date.now() % 100000);
let st = SEED; const rnd = () => { st = (st + 0x6D2B79F5) | 0; let t = Math.imul(st ^ (st >>> 15), 1 | st); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ri = (a, b) => Math.floor(a + rnd() * (b - a + 1)), any = (a) => a[ri(0, a.length - 1)];
const fill = (x0, y0, z0, x1, y1, z1, w) => { const per = Math.max(1, Math.floor(32768 / ((y1 - y0 + 1) * (z1 - z0 + 1)))); for (let x = x0; x <= x1; x += per) ow(`fill ${x} ${y0} ${z0} ${Math.min(x1, x + per - 1)} ${y1} ${z1} minecraft:${w}`); };
const plains = (y0, y1) => { for (let x = 756; x <= 844; x += 16) for (let z = -704; z <= -636; z += 64) ow(`fillbiome ${x} ${y0} ${z} ${Math.min(844, x + 15)} ${y1} ${Math.min(-636, z + 63)} minecraft:plains`); };
const BR = 'stone_bricks', Y = 150;

const door = () => { ow('setblock 801 150 -656 air'); ow('setblock 801 150 -656 oak_door[facing=south,half=lower,open=false]'); ow('setblock 801 151 -656 oak_door[facing=south,half=upper,open=false]'); };
function build() {
  ow('forceload add 752 -708 848 -632');
  fill(756, 138, -704, 844, 160, -636, 'air'); plains(136, 162);
  fill(756, 148, -704, 844, 149, -636, BR);
  // вышка: ступени с запада, вниз с востока по приставной лестнице
  fill(779, 150, -692, 784, 153, -686, BR);
  for (let i = 0; i < 4; i++) { if (i) fill(775 + i, 150, -690, 775 + i, 149 + i, -688, BR); fill(775 + i, 150 + i, -690, 775 + i, 150 + i, -688, 'stone_brick_stairs[facing=east]'); }
  fill(785, 150, -689, 785, 153, -689, 'ladder[facing=east]');
  // пруд глубиной 4 с островком 3x3
  fill(804, 144, -697, 821, 149, -680, BR); fill(805, 146, -696, 820, 149, -681, 'water'); fill(812, 146, -689, 814, 149, -687, BR);
  // коридор в одну клетку и загон за ним: вход только коридором
  fill(770, 150, -661, 785, 152, -659, BR); fill(770, 150, -660, 785, 152, -660, 'air');
  fill(786, 150, -665, 793, 152, -655, BR); fill(787, 150, -664, 792, 152, -656, 'air'); fill(786, 150, -660, 786, 152, -660, 'air');
  // комната 3x3 с дверью на север
  fill(799, 150, -656, 803, 153, -652, BR); fill(800, 150, -655, 802, 152, -653, 'air'); door();
  // яма глубиной 4 с лестницей наверх (сбило с мостика - вылезти самому) и островок с мостиком в одну клетку
  fill(825, 144, -679, 839, 149, -661, BR); fill(826, 146, -678, 838, 149, -662, 'air'); fill(826, 146, -675, 826, 149, -675, 'ladder[facing=east]'); fill(838, 146, -665, 838, 149, -665, 'ladder[facing=west]'); fill(831, 149, -671, 833, 149, -669, BR); fill(826, 149, -670, 830, 149, -670, BR);
}
const ST = { вышка: [782, 154, -689], остров: [813, 150, -688], загон: [789, 150, -660], комната: [801, 150, -654], мостик: [832, 150, -670], поле: [800, 150, -672], угол: [762, 150, -642], дальний: [838, 150, -642], север: [795, 150, -700] };
const wipeMobs = () => { for (const t of ['husk', 'zombie', 'oak_boat', 'oak_chest_boat', 'horse', 'item']) ow(`minecraft:kill @e[type=minecraft:${t},x=800,y=150,z=-670,distance=..140]`); };

let A, O, B, LOG = [], t0 = Date.now();
const note = (t) => LOG.push(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} ${t}`);
async function join(name, opts = {}, mem) {
  rcon(`authme register ${name} Tb12345x`);
  const tb = new TotemBot({ name, password: 'Tb12345x', host: '127.0.0.1', port: 25566, version: process.env.TB_VERSION || '26.3', life: false, ...opts });
  tb.memory = mem || new Memory(fs.mkdtempSync(path.join(os.tmpdir(), 'tbmem-')));
  tb.on('log', (t) => note(`[${name.slice(2)}] ${String(t).slice(0, 220)}`));
  tb.start();
  for (let i = 0; i < 200 && !(tb.bot && tb.bot.entity && tb.bot.player); i++) await sleep(250);
  await sleep(2000);
  return tb;
}
const pos = (t) => (t.bot && t.bot.entity ? t.bot.entity.position : new Vec3(0, -999, 0));
const dist = (a = A, b = O) => pos(a).distanceTo(pos(b));
const flat = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
const tp = async (t, x, y, z) => { try { t.bot.pathfinder.setGoal(null); t.bot.clearControlStates(); } catch {} ow(`minecraft:tp ${t.opts.name} ${x} ${y} ${z}`); for (let i = 0; i < 30 && pos(t).distanceTo(new Vec3(x, y, z)) > 1.5; i++) await sleep(100); };
// манекен-хозяин: своих дел нет, дороги не уступает - идёт, куда велено
const calm = (t) => { t.dutyDrop(); t.cancel(); t.mode = 'hold'; t.sandbox = null; t._escort = null; };
const order = (t, text) => { const acts = quickOrder(text, 'TbOwner'); if (!acts) throw new Error('нет быстрых слов: ' + text); note(`[приказ ${t.opts.name.slice(2)}] «${text}» ${JSON.stringify(acts)}`); return t.run(acts, text, 'master'); };
async function until(ok, ms, step = 100) { const s = Date.now(); while (Date.now() - s < ms) { if (ok()) return (Date.now() - s) / 1000; await sleep(step); } return null; }
const at = (s) => [ST[s][0] + 0.5, ST[s][1], ST[s][2] + 0.5];
async function walk(p, run = true, ms = 45000) {
  O.bot.pathfinder.movements.allowSprinting = run;
  const r = await Promise.race([O.run([{ act: 'goto', x: p[0], y: p[1], z: p[2] }], 'путь', 'master').catch((e) => 'ошибка ' + e.message), sleep(ms).then(() => 'долго')]);
  const ok = flat(pos(O), { x: p[0] + 0.5, z: p[2] + 0.5 }) < 2.5; if (!ok) note(`[хозяин] не дошёл до ${p}: ${String(r).slice(0, 120)}, стоит ${pos(O).floored()}`);
  O.mode = 'hold'; return ok;
}
// хозяин идёт прямо на точку клавишами, как игрок: не обходит и не останавливается
async function push(x, z, ms = 8000, run = false, hop = false) {
  const b = O.bot; b.pathfinder.setGoal(null); O.mode = 'task'; const s = Date.now(); let left = Math.hypot(x - pos(O).x, z - pos(O).z);
  while (Date.now() - s < ms && left > 0.5 && O.bot && O.bot.entity) { const p = pos(O); b.look(Math.atan2(-(x - p.x), -(z - p.z)), 0, true); b.setControlState('forward', true); b.setControlState('sprint', run); if (hop) b.setControlState('jump', b.entity.onGround && left > 2); await sleep(50); left = Math.hypot(x - pos(O).x, z - pos(O).z); }
  b.clearControlStates(); O.mode = 'hold'; return left <= 0.8;
}
// отбросить по-настоящему: урон от точки рядом (сервер сам считает отбрасывание)
const hit = (t) => { const p = pos(t), a = rnd() * 2 * Math.PI; note(`ПОМЕХА удар по ${t.opts.name.slice(2)}`); ow(`damage ${t.opts.name} 1 minecraft:mob_attack at ${(p.x + Math.cos(a)).toFixed(2)} ${p.y.toFixed(2)} ${(p.z + Math.sin(a)).toFixed(2)}`); };
const husk = (x, z) => { note(`ПОМЕХА кадавр ${x} ${z}`); ow(`summon minecraft:husk ${x} ${Y} ${z} {PersistenceRequired:1b}`); };
const mobsLeft = () => Object.values(A.bot.entities).filter((e) => e.name === 'husk').length;
let timers = [];
const later = (ms, f) => timers.push(setTimeout(() => { try { f(); } catch {} }, ms));
const every = (lo, hi, f) => { const go = () => later((lo + rnd() * (hi - lo)) * 1000, () => { try { f(); } catch {} go(); }); go(); };
const poll = (ms, f) => { const h = setInterval(() => { try { f(); } catch {} }, ms); timers.push({ stop: () => clearInterval(h) }); };
// наложение тел: сколько времени бот стоял в хозяине (или в другом боте); moving - считать, только пока второй идёт, а бот
// не уходит от него сам (отходит по коридору с той же скоростью - это уступил, а не мешает)
function overlap(a, b, moving) {
  const r = { s: 0, worst: 99 }; let lp = pos(b).clone(), la = pos(a).clone(), t = Date.now();
  poll(50, () => { const n = Date.now(), dt = (n - t) / 1000, p = pos(b), v = flat(p, lp) / Math.max(dt, 0.01), va = flat(pos(a), la) / Math.max(dt, 0.01); t = n; lp = p.clone(); la = pos(a).clone(); const d = flat(pos(a), p); if (Math.abs(pos(a).y - p.y) < 1.5) { r.worst = Math.min(r.worst, d); if (d < 0.6 && (!moving || (v > 1 && va < v * 0.7))) r.s += dt; } });
  return r;
}
const gap = () => { const g = { far: 0 }; poll(150, () => { g.far = Math.max(g.far, dist()); }); return g; };

const F = {};
F.follow = async () => {
  await tp(O, 800.5, Y, -671.5); await tp(A, 803.5, Y, -671.5); door(); await sleep(600);
  await order(A, 'за мной');
  if (rnd() < 0.7) every(4, 9, () => hit(A));
  if (rnd() < 0.5) every(0.7, 2, () => { if (O.bot.pathfinder.isMoving() && O.bot.entity.onGround) { O.bot.setControlState('jump', true); setTimeout(() => O.bot && O.bot.setControlState('jump', false), 120); } });
  // след для разбора провала: хозяин пришёл, а бот не рядом
  let wait = false; poll(500, () => { if (!wait) return; const b = A.bot, q = b.pathfinder.goal, P = b._motion && b._motion.path, l = P && P[P.length - 1];
    note(`  след ${pos(A)} до ${dist().toFixed(1)}, цель ${q ? q.constructor.name + ' ' + [q.x, q.y, q.z] + (q.spot ? ' место ' + [q.spot.x, q.spot.y, q.spot.z] : '') : 'нет'}, идёт ${b.pathfinder.isMoving()}, путь до ${l ? [l.x, l.y, l.z] : '-'}, занято ${[A.mode, A.busyLook && 'клавиши', A._mechBusy && 'механизм', A._trailBusy && 'след', A.sandbox && 'занятие', A.seat && 'сидит', A._waterBy].filter(Boolean)}`); });
  const onPath = (r) => { if (wait) note(`  путь ${r.status} ${r.path.length} за ${r.time.toFixed(0)} мс, узлов ${r.visitedNodes}`); }; A.bot.on('path_update', onPath); timers.push({ stop: () => { try { A.bot.removeListener('path_update', onPath); } catch {} } });
  const names = process.env.ONLY ? process.env.ONLY.split(',') : Object.keys(ST), bad = [], g = gap(); let prev = 'поле', slow = 0, put = 0;   // ONLY=вышка,поле - прицельно
  for (let i = 0; i < 5; i++) {
    let s; do { s = any(names); } while (s === prev); prev = s;
    const run = rnd() < 0.6; note(`[хозяин] ${run ? 'бегом' : 'шагом'} -> ${s}`);
    if (!await walk(ST[s], run)) { await tp(O, ...at(s)); put++; }
    wait = true; const t = await until(() => dist() < 6.5 && Math.abs(pos(A).y - pos(O).y) < 2.6, 15000); wait = false;
    if (t === null) { bad.push(`${s}: не пришёл за 15 с, до хозяина ${dist().toFixed(1)}`); break; }
    slow = Math.max(slow, t); await sleep(500 + rnd() * 2500);
  }
  return { bad, info: `разрыв до ${g.far.toFixed(1)}, подходил до ${slow.toFixed(1)} с${put ? '; хозяина ставил тест: ' + put : ''}` };
};
F.roof = async () => {
  const x0 = ri(803, 810), z0 = ri(-649, -646), z1 = z0 + ri(4, 7), bad = []; fill(800, Y, -651, 822, Y + 7, -637, 'air');
  const slope = rnd() < 0.5, KIND = ['oak_slab[type=bottom]', 'oak_slab[type=top]', 'oak_trapdoor[half=bottom,facing=north]', 'oak_trapdoor[half=top,facing=east]', 'stone_brick_stairs[facing=east,half=bottom]', 'снег'];
  let kind = slope ? 'скат из плит' : any(KIND), h = ri(2, 4), top;
  if (slope) { h = ri(3, 4); for (let i = 0; i < 6; i++) { const L = h - i / 2; if (L < 2.5) break; fill(x0 + i, Y + Math.ceil(L) - 1, z0, x0 + i, Y + Math.ceil(L) - 1, z1, `oak_slab[type=${L % 1 ? 'bottom' : 'top'}]`); } }
  else if (kind === 'снег') { fill(x0, Y + h - 1, z0, x0 + 5, Y + h - 1, z1, 'oak_slab[type=top]'); fill(x0, Y + h, z0, x0 + 5, Y + h, z1, `snow[layers=${ri(2, 7)}]`); }
  else fill(x0, Y + h - 1, z0, x0 + 5, Y + h - 1, z1, kind);
  if (rnd() < 0.4) { const i = ri(1, 3), y = slope ? Y + Math.ceil(h - i / 2) : Y + h; if (kind !== 'снег') fill(x0 + i, y, z0, x0 + i, y, z1, 'tripwire'); }   // нить на крыше, как в игре
  top = Y + h + 1.2; const zc = (z0 + z1) / 2 + 0.5;
  await tp(O, x0 + 1.5, top, zc - 1); await tp(A, x0 + (slope ? 1.5 : ri(1, 4) + 0.5), top, zc + 1); await sleep(900);
  await order(A, 'за мной'); await sleep(600 + rnd() * 1200);
  if (process.env.VERBOSE) poll(400, () => { const p = pos(A), o = pos(O); note(`  след ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)} хозяин ${o.x.toFixed(1)} ${o.y.toFixed(1)} ${o.z.toFixed(1)} разрыв ${dist().toFixed(1)} ${['forward', 'jump', 'sprint'].filter((k) => A.bot.controlState[k]).join(',')} ${(A.lastPath || {}).status}`); });
  if (rnd() < 0.5) every(4, 8, () => hit(A));
  const y1 = pos(A).y, g = gap(), hop = rnd() < 0.7; let up = 0, left = Date.now(); poll(100, () => { if (pos(O).y > Y + 1.5) left = Date.now(); else if (pos(A).y > Y + 0.8 && A.bot.entity.onGround) up = Math.max(up, (Date.now() - left) / 1000); });
  // прочь с крыши и дальше ломаной по полю; последняя точка бывает под крышей
  let x = any([x0 - 6, x0 + 11]), z = zc; note(`[хозяин] с крыши (${kind}, высота ${h}) ${hop ? 'вприпрыжку' : 'бегом'}`); await push(x, z, 6000, true, hop);
  for (let i = 0, n = ri(2, 4); i < n; i++) { do { x = ri(772, 838) + 0.5; } while (Math.abs(x - pos(O).x) < 12); z = rnd() < 0.5 ? z0 - 2.5 : -638.5; if (Math.abs(x - x0 - 2) < 8) x = x0 - 9; await push(x, z, 14000, true, hop); }
  if (rnd() < 0.4) await push(x0 + 1.5, zc, 14000, true, hop);
  const t = await until(() => dist() < 6.5 && Math.abs(pos(A).y - pos(O).y) < 2.6, 8000);
  if (t === null) bad.push(`не догнал за 8 с: ${dist().toFixed(1)}, стоит ${pos(A).floored()}`); if (up > 5) bad.push(`на крыше ещё ${up.toFixed(1)} с после хозяина`); if (g.far > 16) bad.push(`отстал на ${g.far.toFixed(1)}`);
  // крыши нет - дать боту упасть: дальше команды стенду идут подряд и держат программу 4 с, сервер выкинул «floating too long»
  fill(800, Y, -651, 822, Y + 7, -637, 'air'); await sleep(1500);
  return { bad, info: `${kind}, высота ${h}, ${hop ? 'вприпрыжку' : 'бегом'}; разрыв до ${g.far.toFixed(1)}, на крыше после хозяина ${up.toFixed(1)} с, догнал за ${t === null ? '-' : t.toFixed(1)} с` };
};
F.room = async () => {
  await tp(O, 801.5, Y, -664.5); await tp(A, 801.5 + ri(-2, 2), Y, -667.5); door(); await sleep(600); await order(A, 'за мной');
  if (rnd() < 0.5) every(5, 9, () => hit(A));
  await walk([ri(800, 802), Y, rnd() < 0.5 ? -653 : -654], rnd() < 0.5);
  await sleep(6000 + rnd() * 3000);
  const p = pos(A), bad = [], where = `${p.x.toFixed(1)} ${p.z.toFixed(1)}`;
  if (Math.abs(p.x - 801.5) < 1 && Math.abs(p.z + 655.5) < 0.95) bad.push('стоит в дверях: ' + where);
  if (dist() > 8) bad.push('не рядом: ' + dist().toFixed(1));
  const ov = overlap(A, O, true);
  if (!await walk([801, Y, -664], rnd() < 0.5, 15000)) bad.push('хозяин не вышел');
  const t = await until(() => dist() < 6.5 && pos(A).z < -656.5, 12000); if (t === null) bad.push(`не вышел следом, ${pos(A).floored()}`);
  if (ov.s > 0.6) bad.push(`мешал пройти ${ov.s.toFixed(1)} с`);
  return { bad, info: `стоял ${where}, в хозяине ${ov.s.toFixed(1)} с` };
};
// 23.12, владелец: «рядом с хозяином - ожидал, спокойным был; занят - чтобы не тормозило». Хозяин стоит 30 с: бот не ходит и
// смотрит на него. Потом бот идёт по делу, а хозяин проходит мимо и поперёк: ни остановки, ни крюка
F.calm = async () => {
  const bad = [], c = [ri(792, 800), ri(-674, -668)], follow = rnd() < 0.6;
  await tp(O, c[0] + 0.5, Y, c[1] + 0.5); await tp(A, c[0] + 4.5, Y, c[1] + 0.5); calm(A);
  if (follow) await order(A, 'за мной'); else A.mode = 'idle';
  await walk([c[0] + ri(-3, 3), Y, c[1] + ri(-3, 3)], false); await sleep(3500);
  // хозяин на крыше, куда не залезть: искать путь можно первые секунды, но не бегать под ней туда-сюда
  const up = rnd() < 0.35; if (up) { const q = pos(O).floored(); fill(q.x - 1, Y + 3, q.z - 1, q.x + 1, Y + 3, q.z + 1, BR); await tp(O, q.x + 0.5, Y + 4, q.z + 0.5); await sleep(8000); }
  const p0 = pos(A).clone(); let far = 0, path = 0, last = p0, look = 0, n = 0;
  const h = setInterval(() => { const p = pos(A), o = pos(O); far = Math.max(far, flat(p, p0)); path += flat(p, last); last = p.clone(); n++;
    const y = Math.atan2(-(o.x - p.x), -(o.z - p.z)); let d = Math.abs(y - A.bot.entity.yaw) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d; if (d < 0.5) look++; }, 100);
  await sleep(30000); clearInterval(h);
  if (far > 1.5) bad.push(`ходил, пока хозяин стоял: отошёл на ${far.toFixed(1)}, прошёл ${path.toFixed(1)}`);
  if (look / n < 0.7) bad.push(`смотрел на хозяина ${Math.round(look / n * 100)}% времени`);
  if (up) { await tp(O, 796.5, Y, -667); fill(786, Y + 3, -680, 806, Y + 3, -660, 'air'); }
  // по делу мимо хозяина
  const z = -671, x0 = 786, x1 = 806; await tp(A, x0 + 0.5, Y, z + 0.5); await tp(O, 796.5, Y, z + 4.5); await sleep(500);
  let stop = 0, off = 0, q = pos(A).clone(); const go = A.run([{ act: 'goto', x: x1, y: Y, z }], 'дело', 'master').catch((e) => e.message); await sleep(700);
  const h2 = setInterval(() => { const p = pos(A); if (p.x > x0 + 2 && p.x < x1 - 2) { if (flat(p, q) < 0.05) stop += 0.1; off = Math.max(off, Math.abs(p.z - z - 0.5)); } q = p.clone(); }, 100);
  later(300, () => push(796.5, z - 4, 6000, rnd() < 0.5));
  const t0 = Date.now(); await Promise.race([go, sleep(20000)]); clearInterval(h2); const sec = (Date.now() - t0) / 1000;
  if (flat(pos(A), { x: x1 + 0.5, z: z + 0.5 }) > 2) bad.push('до места дела не дошёл');
  if (stop > 0.4) bad.push(`останавливался на ${stop.toFixed(1)} с`); if (off > 2.5) bad.push(`крюк ${off.toFixed(1)}`);
  return { bad, info: `${follow ? 'за мной' : 'без дел'}${up ? ', хозяин на крыше' : ''}: отошёл ${far.toFixed(1)}, на хозяина ${Math.round(look / n * 100)}%; мимо: дошёл за ${sec.toFixed(1)} с, стоял ${stop.toFixed(1)} с` };
};
// сбили в пруд, в яму с лестницей или прямо в двери: выбраться и дойти, удары по дороге - как в игре
F.out = async () => {
  const bad = [], kind = process.env.KIND || any(['пруд', 'пруд', 'яма', 'дверь']);
  if (kind === 'дверь') {   // в дверях сбило с места: отойти, пока хозяин стоит
    door(); const inside = rnd() < 0.7; await tp(O, 801.5, Y, inside ? -652.5 : -661.5); await tp(A, 801.5, Y, inside ? -654.3 : -657.6); await order(A, 'за мной'); await sleep(1200);
    ow('setblock 801 150 -656 oak_door[facing=south,half=lower,open=true]'); ow('setblock 801 151 -656 oak_door[facing=south,half=upper,open=true]');
    const x = 801.2 + rnd() * 0.5, z = -655.9 + rnd() * 0.9; await tp(A, x, Y, z);
    const t = await until(() => { const p = pos(A); return !(Math.abs(p.x - 801.5) < 1 && Math.abs(p.z + 655.5) < 0.95); }, 6000);
    if (t === null) bad.push(`не вышел из дверей: ${pos(A).x.toFixed(1)} ${pos(A).z.toFixed(1)}`); return { bad, info: `дверь ${x.toFixed(1)} ${z.toFixed(1)}: ${t === null ? '-' : t.toFixed(1)} с` };
  }
  const pond = kind === 'пруд', edge = rnd() < 0.6;
  let x = pond ? ri(805, 820) : ri(827, 837), z = pond ? ri(-696, -681) : ri(-677, -663); if (pond && edge) { if (rnd() < 0.5) x = any([805, 820]); else z = any([-696, -681]); }
  if (pond && x >= 811 && x <= 815 && z >= -690 && z <= -686) x = 809; if (!pond && Math.abs(z + 670) < 2) z = -675;
  const s = process.env.WHERE || any(['угол', 'поле', 'загон', 'север']); await tp(O, ...at(s)); await tp(A, x + 0.5, pond ? 148 : 146, z + 0.5); await order(A, 'за мной');
  if (rnd() < 0.5) every(2, 5, () => hit(A)); if (process.env.VERBOSE) poll(500, () => { const p = pos(A); note(`  след ${A.mode} цель ${A.bot.pathfinder.goal ? A.bot.pathfinder.goal.constructor.name : '-'} путь:${(A.lastPath || {}).status} ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} ${A._waterBy || ''} ${['forward', 'jump', 'sprint'].filter((k) => A.bot.controlState[k]).join(',')} путь ${(A.bot._navPath || []).slice(0, 3).map((q) => `${q.x},${q.y},${q.z}`).join(' ')}`); });
  const lim = pond ? 12000 : 10000, t = await until(() => pos(A).y >= Y - 0.05 && A.bot.entity.onGround && !A.bot.entity.isInWater, lim);
  if (t === null) bad.push(`не выбрался за ${lim / 1000} с: ${pos(A).x.toFixed(1)} ${pos(A).y.toFixed(1)} ${pos(A).z.toFixed(1)}`);
  return { bad, info: `${kind} ${x} ${z}${pond && edge ? ' у края' : ''}, хозяин: ${s}; выбрался за ${t === null ? '-' : t.toFixed(1)} с` };
};
F.corridor = async () => {
  const k = ri(776, 782);
  await tp(O, k + 0.5, Y, -659.5); await tp(A, k - ri(2, 4) + 0.5, Y, -659.5); await sleep(600);
  await order(A, rnd() < 0.5 ? 'за мной' : 'жди здесь');
  const held = A.mode === 'hold', post = pos(A).clone(); await sleep(2500 + rnd() * 1500);
  if (rnd() < 0.4) hit(A);
  const ov = overlap(A, O, true), ok = await push(765.5, -659.5, 9000, rnd() < 0.4), bad = [];
  if (!ok) bad.push('хозяин не прошёл'); if (ov.s > 0.5) bad.push(`мешал ${ov.s.toFixed(1)} с`);
  if (held) { const t = await until(() => flat(pos(A), post) < 0.8, 15000); if (t === null) bad.push(`не вернулся на пост, до него ${flat(pos(A), post).toFixed(1)}`); }
  else { const t = await until(() => dist() < 6.5, 10000); if (t === null) bad.push('не рядом: ' + dist().toFixed(1)); }
  return { bad, info: `${held ? 'пост' : 'следом'}, в хозяине ${ov.s.toFixed(1)} с, ближе всего ${ov.worst.toFixed(1)}` };
};
F.boat = async () => {
  const chest = process.env.CHEST ? rnd() < +process.env.CHEST : rnd() < 0.4, kind = chest ? 'oak_chest_boat' : 'oak_boat', bad = [];
  await tp(O, 762.5, 131, -700.5); await tp(A, 764.5, 131, -702.5 + ri(0, 1)); rcon('minecraft:clear TbAlex'); if (chest) rcon('give TbAlex minecraft:oak_boat 1'); await sleep(600);
  await order(A, 'за мной'); await sleep(800);
  ow(`summon minecraft:${kind} 763.5 130.6 -696.5`); await sleep(900);
  ow(`execute positioned 763.5 130.6 -696.5 run ride TbOwner mount @e[type=minecraft:${kind},limit=1,sort=nearest,distance=..4]`);
  if (await until(() => O.bot.vehicle, 4000) === null) return { bad: ['хозяин не сел'], info: '', skip: true };
  if (rnd() < 0.5) later(1500, () => hit(A));
  if (!chest) { const t = await until(() => A.bot.vehicle && O.bot.vehicle && A.bot.vehicle.id === O.bot.vehicle.id, 15000); if (t === null) bad.push('не сел к хозяину за 15 с'); }
  else await sleep(1500);
  const tx = ri(815, 835) + 0.5, tz = ri(-690, -650) + 0.5, g = gap();
  const d = await Promise.race([O.run([{ act: 'drive', x: tx, z: tz }], 'плыть', 'master').catch((e) => e.message), sleep(45000).then(() => 'долго')]); note('[хозяин] ' + String(d).slice(0, 120));
  if (chest) { const t = await until(() => dist() < 9, 30000); if (t === null) bad.push(`в своей лодке не догнал: ${dist().toFixed(1)}, ${A.bot.vehicle ? 'в лодке' : 'без лодки'}`); }
  await O.run([{ act: 'dismount' }], 'выйти', 'master').catch(() => {}); O.mode = 'hold'; await sleep(300);
  await walk([841, 131, Math.floor(tz)], false, 20000);
  const t = await until(() => !A.bot.vehicle && dist() < 6.5, 20000); if (t === null) bad.push(`не вышел следом: ${dist().toFixed(1)}, ${A.bot.vehicle ? 'сидит' : 'пешком'}, режим ${A.mode}`);
  return { bad, info: `${chest ? 'в своей лодке' : 'в лодке хозяина'}, разрыв до ${g.far.toFixed(1)}, вышел и подошёл за ${t === null ? '-' : t.toFixed(1)} с` };
};
F.horse = async () => {
  const own = rnd() < 0.5, bad = [];
  await tp(O, 762.5, Y, -641.5); await tp(A, 764.5, Y, -643.5); await sleep(500);
  const HN = '{Tame:1b,equipment:{saddle:{id:\'minecraft:saddle\',count:1}},attributes:[{id:\'minecraft:movement_speed\',base:0.2}]}';
  if (own) { ow(`summon minecraft:horse 766.5 ${Y} -644.5 ${HN}`); await sleep(1200); const h = Object.values(A.bot.entities).filter((e) => e.name === 'horse' && e.isValid).sort((p, q) => flat(p.position, pos(A)) - flat(q.position, pos(A)))[0]; if (h) A.memory.bot('TbAlex').steed = h.uuid; }
  await order(A, 'за мной'); ow(`summon minecraft:horse 762.5 ${Y} -640.5 ${HN}`); await sleep(1000);
  ow(`execute positioned 762.5 ${Y} -640.5 run ride TbOwner mount @e[type=minecraft:horse,limit=1,sort=nearest,distance=..2]`);
  if (await until(() => O.bot.vehicle, 4000) === null) return { bad: ['хозяин не сел'], info: '', skip: true };
  if (own) await until(() => A.bot.vehicle, 9000);
  const rode = !!A.bot.vehicle, g = gap();
  // стена поперёк дороги: объехать верхом
  const wx = ri(785, 812), wall = rnd() < 0.5; fill(780, Y, -652, 816, Y + 2, -637, 'air'); if (wall) { fill(wx, Y, -649, wx, Y + 2, -639, BR); note(`ПОМЕХА стена ${wx} -649..-639`); await sleep(400); }
  const d = await Promise.race([O.run([{ act: 'drive', x: ri(825, 838) + 0.5, z: ri(-650, -640) + 0.5 }], 'ехать', 'master').catch((e) => e.message), sleep(40000).then(() => 'долго')]); note('[хозяин] ' + String(d).slice(0, 120));
  const t1 = await until(() => dist() < 8, 20000); if (t1 === null) bad.push(`не догнал: ${dist().toFixed(1)}`);
  if (wall) fill(wx, Y, -649, wx, Y + 2, -639, 'air');
  if (own && !rode) bad.push('не сел на свою лошадь');
  await O.run([{ act: 'dismount' }], 'слезть', 'master').catch(() => {}); O.mode = 'hold';
  const t = await until(() => !A.bot.vehicle && dist() < 6.5, 20000); if (t === null) bad.push(`не рядом: ${dist().toFixed(1)}, ${A.bot.vehicle ? 'сидит' : 'пешком'}`);
  return { bad, info: `${rode ? 'на своей лошади' : 'пешком'}${wall ? ', стена' : ''}, разрыв до ${g.far.toFixed(1)}` };
};
F.portal = async () => {
  const bad = [];
  fill(759, 149, -681, 762, 153, -681, 'obsidian'); fill(760, 150, -681, 761, 152, -681, 'nether_portal[axis=x]');
  await tp(O, 760.5 + rnd(), Y, -677.5); await tp(A, 758.5 + ri(0, 5), Y, -675.5 + ri(0, 2)); await sleep(600); await order(A, 'за мной'); await sleep(1000);
  if (rnd() < 0.5) later(2000 + rnd() * 2000, () => hit(A));
  await push(760.9, -680.5, 5000);
  const gone = await until(() => /nether/.test(O.bot.game.dimension), 15000); if (gone === null) return { bad: ['хозяин не ушёл в портал'], info: '', skip: true };
  await sleep(1500); calm(O);
  const t = await until(() => A.bot && A.bot.game && /nether/.test(A.bot.game.dimension) && dist() < 12, 45000); if (t === null) bad.push(`не пришёл: ${A.bot.game.dimension}, режим ${A.mode}`);
  if (t !== null && await until(() => A.mode === 'follow' && dist() < 7, 15000) === null) bad.push(`прошёл, но не следом: режим ${A.mode}, ${dist().toFixed(1)}`);
  return { bad, info: `прошёл за ${t === null ? '-' : t.toFixed(1)} с` };
};
F.tp = async () => {
  const far = rnd() < 0.5, bad = []; await tp(O, 800.5, Y, -671.5); await tp(A, 803.5, Y, -671.5); await sleep(500); await order(A, 'за мной'); await sleep(1500);
  if (rnd() < 0.6) every(3, 6, () => hit(A));
  if (!far) { const s = any(['угол', 'дальний', 'север', 'загон', 'вышка']); await tp(O, ...at(s)); const t = await until(() => dist() < 6.5, 40000); if (t === null) bad.push(`${s}: не пришёл, ${dist().toFixed(1)}`); return { bad, info: `рядом (${s}): пришёл за ${t === null ? '-' : t.toFixed(1)} с` }; }
  const seen = pos(O).clone(); ow('setblock 1300 199 300 stone'); await tp(O, 1300.5, 200, 300.5); O.bot.physicsEnabled = false; await sleep(ri(8, 16) * 1000);
  if (pos(A).distanceTo(seen) > 6) bad.push(`не остался, где видел: ${pos(A).distanceTo(seen).toFixed(1)}`);
  O.bot.physicsEnabled = true; const s = any(['угол', 'поле', 'север']); await tp(O, ...at(s));
  const t = await until(() => A.mode === 'follow' && dist() < 6.5, 30000); if (t === null) bad.push(`вернулся (${s}) - не пришёл: ${dist().toFixed(1)}, режим ${A.mode}`);
  return { bad, info: `далеко и назад (${s}): пришёл за ${t === null ? '-' : t.toFixed(1)} с` };
};
F.hold = async () => {
  const bad = [], x = ri(790, 798) + rnd() * 0.6 + 0.2, z = ri(-676, -668) + rnd() * 0.6 + 0.2; let back = 0;
  await tp(A, x, Y, z); await tp(O, x + 3, Y, z + 2); await sleep(700); await order(A, any(['жди здесь', 'стой', 'охраняй тут'])); const post = pos(A).clone();
  const ret = async (why, ms) => { const t = await until(() => flat(pos(A), post) < 0.8 && Math.abs(pos(A).y - post.y) < 1 && !A.guard.fighting, ms); if (t === null) bad.push(`${why}: не на посту, до него ${flat(pos(A), post).toFixed(1)}, режим ${A.mode}`); else back = Math.max(back, t); };
  const what = ['удары', 'моб', 'сквозь', 'снос', 'ушёл', 'перезаход', 'дело'].map((w) => [rnd(), w]).sort((p, q) => p[0] - q[0]).slice(0, 4).map((p) => p[1]);
  for (const w of what) {
    note('[помеха] ' + w);
    if (w === 'удары') { for (let i = 0; i < 4; i++) { hit(A); await sleep(700); } await ret(w, 10000); }
    // не в загоне за стеной: оттуда кадавру не выйти, а боту его не достать
    if (w === 'моб') { let a = rnd() * 6.28; for (const pen = (q) => { const x = post.x + Math.cos(q) * 8, z = post.z + Math.sin(q) * 8; return x > 785 && x < 795 && z > -666 && z < -654; }; pen(a);) a += 0.5; husk(Math.round(post.x + Math.cos(a) * 8), Math.round(post.z + Math.sin(a) * 8)); await until(() => mobsLeft(), 3000); if (await until(() => !mobsLeft(), 45000) === null) bad.push('моб жив'); await ret(w, 15000); }
    if (w === 'сквозь') { const a = rnd() * 6.28; await tp(O, post.x + Math.cos(a) * 5, Y, post.z + Math.sin(a) * 5); await sleep(400); const ov = overlap(A, O, true); await push(post.x - Math.cos(a) * 5, post.z - Math.sin(a) * 5); if (ov.s > 0.5) bad.push(`мешал ${ov.s.toFixed(1)} с`); await ret(w, 12000); }
    if (w === 'снос') { const s = any(['вышка', 'загон', 'угол', 'комната']); ow(`minecraft:tp TbAlex ${at(s).join(' ')}`); await sleep(1500); await ret(`снос (${s})`, 45000); }
    if (w === 'ушёл') { await walk(ST[any(['угол', 'дальний'])], true); await sleep(6000); await ret(w, 2000); }
    if (w === 'дело') { await A.run([{ act: 'look' }], 'глянь', 'master'); await ret(w, 5000); const no = await A.run([{ act: 'goto', x: 762, y: Y, z: -642 }], 'своё', 'self'); if (!/велено/.test(no)) bad.push('ушёл сам по своему желанию'); await ret(w, 5000); }
    if (w === 'перезаход') {
      const mem = A.memory;
      if (rnd() < 0.5) { A.stop(); await sleep(1500); A = await join('TbAlex', { masters: ['TbOwner'] }, mem); }   // программу закрыли и открыли
      else { A.retry = 1; rcon('minecraft:kick TbAlex test'); await until(() => !A.bot, 8000); for (let i = 0; i < 200 && !(A.bot && A.bot.entity && A.bot.player); i++) await sleep(250); }
      await sleep(4500); hit(A); await sleep(800); await ret(w, 15000); if (A.mode !== 'hold') bad.push('после перезахода режим ' + A.mode);
    }
  }
  return { bad, info: `${what.join(', ')}; назад за ${back.toFixed(1)} с` };
};
F.patrol = async () => {
  const bad = [], ring = rnd() < 0.5, c = [ri(792, 800), ri(-674, -668)];
  await tp(O, c[0] + 0.5, Y, c[1] + 0.5); await tp(A, c[0] + 2.5, Y, c[1] + 0.5); await sleep(600);
  if (ring) await order(A, `патрулируй вокруг ${ri(6, 9)}`);
  else {
    for (const [dx, dz] of [[-9, -5], [7, -5], [6, 7], [-8, 8]]) { await tp(O, c[0] + dx + 0.5, Y, c[1] + dz + 0.5); await sleep(300); await order(A, 'тут точка'); }
    await order(A, 'патрулируй по точкам');
  }
  if (A.mode !== 'patrol') return { bad: ['патруль не начался'], info: '' };
  await tp(O, c[0] + 0.5, Y, c[1] + 0.5);
  const pts = A._duty.pts.map((q) => ({ x: q.x, z: q.z, n: 0 })), seq = []; let shut = -1;
  // бой уносит с маршрута: место, где бот отбивался, и дорога оттуда к своей точке - не обход. Прежний счёт брал и их и ругал
  // верный обход (23.12: в журнале 1-6 и снова 1-6, а «порядок сбился», все три раза в бою с кадавром). Чужая точка вне боя -
  // ошибка, как и была; и ещё сверяется, что сам бот считает точки подряд
  let off0 = -1; const own = [], saw = [], lies = []; let di = A._duty.i;
  poll(100, () => { const d = A._duty; if (!d) return; if (A.guard && (A.guard.fighting || A.guard.fleeing)) off0 = d.i; else if (off0 >= 0 && d.i !== off0) off0 = -1; if (d.i !== di) { own.push([di, d.i]);
      // бот говорит «точка пройдена» - хозяин должен видеть его там же (своими глазами, через сервер), а не верить на слово
      if (di !== shut && d.pts[di] && !(d.pts[di].skipTo > Date.now())) { const k = di; later(600, () => { if (!saw.some((w) => w.i === k && Date.now() - w.t < 4000)) lies.push(k + 1); }); }
      di = d.i; } });
  poll(100, () => { const v = O.bot.players.TbAlex, e = v && v.entity; if (e) pts.forEach((q, i) => { if (flat(e.position, { x: q.x + 0.5, z: q.z + 0.5 }) < 2) saw.push({ i, t: Date.now() }); }); });
  poll(100, () => { const p = pos(A); pts.forEach((q, i) => { if (flat(p, { x: q.x + 0.5, z: q.z + 0.5 }) < 1.8 && seq[seq.length - 1] !== i && !(off0 >= 0 && i !== off0)) { q.n++; seq.push(i); } }); });
  if (rnd() < 0.7) every(8, 16, () => hit(A));
  const nm = ri(0, 2); for (let i = 0; i < nm; i++) { const a = rnd() * 6.28, d = ri(5, 10); later((8 + i * 20 + rnd() * 10) * 1000, () => husk(Math.round(c[0] + Math.cos(a) * d), Math.round(c[1] + Math.sin(a) * d))); }
  // точку заложили целиком (не пройти) или поставили стену поперёк маршрута (обойти)
  const wall = rnd(), i0 = ri(0, pts.length - 1), q0 = pts[i0];
  if (wall < 0.35) { shut = i0; const go = () => { if (flat(pos(A), q0) < 5) { later(700, go); return; } note(`ПОМЕХА заложена точка ${i0 + 1}`); fill(q0.x - 2, Y, q0.z - 2, q0.x + 2, Y + 2, q0.z + 2, BR); }; later(3000, go); }   // не на боте: замурованный не выйдет
  else if (wall < 0.8) { const q1 = pts[(i0 + 1) % pts.length], mx = Math.round((q0.x + q1.x) / 2), mz = Math.round((q0.z + q1.z) / 2), ax = Math.abs(q1.x - q0.x) > Math.abs(q1.z - q0.z); later(3000, () => { note(`ПОМЕХА стена у ${mx} ${mz}`); ax ? fill(mx, Y, mz - 2, mx, Y + 2, mz + 2, BR) : fill(mx - 2, Y, mz, mx + 2, Y + 2, mz, BR); }); }
  const t = await until(() => pts.every((q, i) => i === shut || q.n >= 2), 200000, 300);
  if (t === null) bad.push(`за 200 с не обошёл дважды точки ${pts.map((q, i) => (i !== shut && q.n < 2 ? i + 1 : 0)).filter(Boolean)}`);
  if (lies.length) bad.push(`бот счёл пройденными, а хозяин его там не видел: ${lies}`);
  { const jump = own.filter(([a, b]) => b !== (a + 1) % pts.length); if (jump.length) bad.push(`бот сам сбил счёт точек: ${jump.map(([a, b]) => (a + 1) + '->' + (b + 1))}`); }
  const off = shut >= 0 ? 0 : seq.filter((v, i) => i && v !== (seq[i - 1] + 1) % pts.length).length; if (off > 1) bad.push(`порядок сбился ${off} раз: ${seq.map((v) => v + 1)}`);
  await until(() => !A.guard.fighting, 20000);
  for (const x of timers) x.stop || clearTimeout(x); await sleep(800);   // удары на посту проверяет hold
  // от моба на посту отбивается и возвращается: место - где застал приказ (раньше бой с пауком считался «не остановился»)
  await order(A, 'стой'); await sleep(700); const p1 = pos(A).clone(); await sleep(3000);
  if (await until(() => A.mode === 'hold' && !A.guard.fighting && flat(pos(A), p1) <= 1.3, 12000) === null) bad.push(`«стой» не остановило: в стороне на ${flat(pos(A), p1).toFixed(1)}, режим ${A.mode}`);
  return { bad, info: `${ring ? 'круг' : 'точки'} ${pts.length}, мобов ${nm}, ${shut >= 0 ? 'точка заложена' : wall < 0.8 ? 'стена' : 'без стены'}; два круга за ${t === null ? '-' : t.toFixed(0)} с` };
};
F.team = async () => {
  const bad = []; await tp(O, 800.5, Y, -671.5); await tp(A, 803.5, Y, -671.5); await tp(B, 803.5, Y, -670.5); door(); await sleep(600);
  await order(A, 'за мной'); await order(B, 'за мной');
  if (rnd() < 0.6) every(4, 9, () => hit(rnd() < 0.5 ? A : B));
  const ov = overlap(A, B, false), s0 = Date.now(), names = process.env.ONLY ? process.env.ONLY.split(',') : Object.keys(ST).filter((s) => s !== 'остров'); let prev = 'поле', slow = 0, wait = false;
  poll(500, () => { if (wait) for (const t of [A, B]) { const g = t.bot.pathfinder.goal, l = t.bot._motion && t.bot._motion.path && t.bot._motion.path.slice(-1)[0]; note(`  след ${t.opts.name.slice(2)} ${pos(t)} до ${dist(t).toFixed(1)}, цель ${g ? [g.x, g.y, g.z] + (g.spot ? ' место ' + [g.spot.x, g.spot.y, g.spot.z] : '') : 'нет'}, идёт ${t.bot.pathfinder.isMoving()}, путь до ${l ? [l.x, l.y, l.z] : '-'}, занято ${[t.mode, t.busyLook && 'клавиши', t._mechBusy && 'механизм', t._trailBusy && 'след', t.sandbox && 'занятие', t.seat && 'сидит']}`); } });
  for (let i = 0; i < 4; i++) {
    let s; do { s = any(names); } while (s === prev); prev = s; const run = rnd() < 0.6; note(`[хозяин] ${run ? 'бегом' : 'шагом'} -> ${s}`);
    if (!await walk(ST[s], run)) await tp(O, ...at(s));
    const near = (t) => dist(t) < 8 && Math.abs(pos(t).y - pos(O).y) < 2.6, _ = wait = true, t = await until(() => near(A) && near(B), 16000); wait = false;
    if (t === null) { bad.push(`${s}: до хозяина ${dist(A).toFixed(1)} и ${dist(B).toFixed(1)}`); break; }
    slow = Math.max(slow, t); await sleep(4500); if (s !== 'комната' && await until(() => flat(pos(A), pos(B)) >= 0.6 || Math.abs(pos(A).y - pos(B).y) >= 1.5, 3000) === null) bad.push(`${s}: стоят друг в друге`);
  }
  const T = (Date.now() - s0) / 1000, pc = ov.s / T * 100; if (pc > 12) bad.push(`друг в друге ${pc.toFixed(0)}% времени`);
  return { bad, info: `подходили до ${slow.toFixed(1)} с, друг в друге ${pc.toFixed(1)}% времени` };
};
F.work = async () => {
  const bad = [], want = ri(8, 16); for (const t of ['TbAlex', 'TbBoris']) { rcon(`minecraft:clear ${t}`); rcon(`give ${t} minecraft:iron_shovel 1`); }
  await tp(O, 800.5, Y, -664.5);
  fill(792, Y, -676, 810, Y + 1, -666, 'air'); const cx = ri(794, 802), cz = ri(-675, -671); fill(cx, Y, cz, cx + 4, Y, cz + 4, 'dirt');
  await tp(A, cx - 2, Y, cz + rnd() * 4); await tp(B, cx + 7, Y, cz + rnd() * 4); await sleep(800);
  for (const t of [A, B]) { t.skills.builtNear = () => false; t.skills.builtChunk = () => false; t.skills.whyNot = () => ''; }   // земля лежит на кирпиче - для теста считать природной
  const dug = new Map([[A, 0], [B, 0]]), off = [A, B].map((t) => { const f = () => dug.set(t, dug.get(t) + 1), b = t.bot; b.on('diggingCompleted', f); return () => b.removeListener('diggingCompleted', f); });
  let clash = 0; poll(50, () => { const a = A.bot.targetDigBlock, c = B.bot.targetDigBlock; if (a && c && a.position.equals(c.position)) clash++; });
  if (rnd() < 0.6) every(3, 7, () => hit(rnd() < 0.5 ? A : B));
  const s = Date.now(), acts = () => [{ act: 'gather', block: 'dirt', count: want }];
  const r = await Promise.race([Promise.all([A.run(acts(), 'накопай', 'master'), sleep(rnd() * 3000).then(() => B.run(acts(), 'накопай', 'master'))]), sleep(90000).then(() => null)]);
  const cnt = (t) => t.bot.inventory.items().filter((i) => i.name === 'dirt').reduce((n, i) => n + i.count, 0), a = cnt(A), c = cnt(B);
  for (const f of off) f();
  note(JSON.stringify(r)); if (!r) bad.push('не уложились в 90 с');
  if (a + c < want || a + c > want + 2) bad.push(`вместе ${a + c} вместо ${want}`); if (!dug.get(A) || !dug.get(B)) bad.push(`работал один: сломали ${dug.get(A)} и ${dug.get(B)}`);   // сломанное, а не в руках: добытое рядом подбирает и сосед if (clash > 4) bad.push(`копали один блок: ${clash}`);
  return { bad, info: `${a} + ${c} из ${want} (сломали ${dug.get(A)} и ${dug.get(B)}) за ${((Date.now() - s) / 1000).toFixed(0)} с` };
};

(async () => {
  if (!F[FN]) { console.log('функции: ' + Object.keys(F).join(', ')); process.exit(1); }
  const VF = '/data/plugins/Vulcan/violations.txt', vn = () => { try { return Number(execSync(`docker exec tc-up sh -c "grep -c 'TbAlex\\|TbBoris\\|TbOwner.*Entity' ${VF}; true"`).toString().trim()) || 0; } catch { return 0; } };
  const FIGHT = /^(hold|patrol)$/.test(FN);
  rcon('time set day'); rcon('weather clear 99999'); rcon(FIGHT ? 'difficulty easy' : 'difficulty peaceful');
  build();
  if (FN === 'boat') { fill(756, 126, -704, 844, 136, -636, 'air'); plains(124, 137); fill(756, 126, -704, 844, 130, -636, BR); fill(760, 127, -699, 838, 130, -641, 'water'); }
  O = await join('TbOwner', { combat: 'off' }); O.yieldTick = () => {}; rcon('gamemode creative TbOwner');
  A = await join('TbAlex', { masters: ['TbOwner'] }); if (FN === 'team' || FN === 'work') B = await join('TbBoris', { masters: ['TbOwner'] });
  const prep = () => { for (const n of ['TbAlex', 'TbBoris'].slice(0, B ? 2 : 1)) { rcon(`gamemode survival ${n}`); rcon(`effect give ${n} minecraft:resistance 99999 1 true`); rcon(`effect give ${n} minecraft:regeneration 99999 2 true`); rcon(`effect give ${n} minecraft:saturation 99999 0 true`); } };
  if (FIGHT) { rcon('minecraft:clear TbAlex'); rcon('give TbAlex minecraft:iron_sword 1'); rcon('give TbAlex minecraft:iron_chestplate 1'); }
  console.log(`спутник «${FN}»: ${N} заходов, SEED=${SEED}`);
  let good = 0; const T = [];
  for (let n = 1; n <= N; n++) {
    let r, v0 = 0; const ms = rnd() < 0.5 ? ri(120, 350) : 0;
    for (let k = 0; k < 3; k++) {
      for (const t of [O, A, B].filter(Boolean)) for (let i = 0; i < 160 && !(t.bot && t.bot.entity && t.bot.player); i++) await sleep(250);
      prep(); for (const t of [O, A, B].filter(Boolean)) { if (t.bot.vehicle) await t.dismount().catch(() => {}); calm(t); }
      wipeMobs(); if (n > 1 && FN === 'patrol') { fill(786, Y, -684, 803, Y + 2, -666, 'air'); build(); }
      LOG.length = 0; t0 = Date.now(); v0 = vn();
      if (ms) every(1.5, 4, () => { const s = Date.now(); while (Date.now() - s < ms) {} });
      try { r = await F[FN](); } catch (e) { r = { bad: ['упал: ' + e.message.slice(0, 160)], info: '' }; }
      // связь оборвал компьютер, а не сервер и не бот (кик сервера - это провал)
      if (r.bad.length && LOG.some((l) => /ECONNABORTED|ECONNRESET/.test(l))) { r.skip = true; r.bad.unshift('обрыв сети на этом компьютере'); }
      for (const t of timers) t.stop ? t.stop() : clearTimeout(t); timers = [];
      if (!r.skip) break; console.log('   заход заново: ' + r.bad[0]);
    }
    const s = (Date.now() - t0) / 1000, v = vn() - v0, corr = LOG.filter((l) => /сервер вернул/.test(l)).length; if (v > 0) r.bad.push(`Vulcan ${v}`);
    T.push(s); if (!r.bad.length) good++;
    console.log(`${r.bad.length ? 'НЕТ' : 'ДА '} ${n}: ${r.info}; ${s.toFixed(0)} с${ms ? `, замирания ${ms} мс` : ''}${corr ? `, поправок ${corr}` : ''}${r.bad.length ? ' | ' + r.bad.join('; ') : ''}`);
    if ((r.bad.length || process.env.VERBOSE === '2') && process.env.VERBOSE) console.log(LOG.slice(-70).join('\n'));
    if (FN === 'portal') { for (const t of [O, A]) { calm(t); ow(`minecraft:tp ${t.opts.name} 800.5 ${Y} -671.5`); } await until(() => [O, A].every((t) => t.bot && t.bot.game && /overworld/.test(t.bot.game.dimension)), 10000); await sleep(1500); }
  }
  console.log(`--- спутник «${FN}»: ${good} из ${N} (SEED ${SEED}), время ${Math.min(...T).toFixed(0)}-${Math.max(...T).toFixed(0)} с`);
  wipeMobs(); rcon('difficulty peaceful');
  for (const t of [A, O, B]) { try { if (t) t.stop(); } catch {} }
  setTimeout(() => process.exit(good === N ? 0 : 1), 800);
})();
