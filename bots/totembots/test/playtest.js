// Игровой прогон «как тестировщик» (05.12, владелец: «поиграй с ботом, найди, в чём он хорош и в чём нет»).
// Стенд tc-up, нетронутая природа далеко от копии мира владельца: бот TbAlex и хозяин-скрипт TbOwner (творческий режим).
// Приказ хозяина -> быстрые слова (quickOrder, как в игре); где их нет - команда, которую дала бы нейросеть в лучшем
// случае (!collect, !craft...). Так проверяется тело - то, на чём бот чаще всего сыпется в игре. Каждый сценарий:
// итог действия, время, проверка по миру (дошёл ли, что в инвентаре, жив ли моб). Журнал тела - в PLAY_LOG.
// node test/playtest.js [сценарии через запятую] ; без аргумента - все. PLAY_AT="x z" - место (иначе подбирается).
const { execSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const { Vec3 } = require('vec3');
const { TotemBot } = require('../app/bot');
const { quickOrder } = require('../app/brain');
const { parseCommands } = require('../app/commands');

const rcon = (c) => { try { return execSync(`docker exec tc-up rcon-cli "${c.replace(/"/g, '\\"')}"`).toString().replace(/\x1b\[[0-9;]*m|§./g, '').trim(); } catch (e) { return 'ошибка rcon: ' + e.message.slice(0, 80); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOG = process.env.PLAY_LOG || path.join(os.tmpdir(), 'playtest.log');
fs.writeFileSync(LOG, '');
const t0 = Date.now(), ts = () => ((Date.now() - t0) / 1000).toFixed(1);
const out = [];
const report = (name, ok, info) => { const l = `${ok === null ? '~~ ' : ok ? 'ДА ' : 'НЕТ'} ${name}: ${info}`; out.push(l); console.log(l); fs.appendFileSync(LOG, `\n===== ${l}\n`); };

async function join(name, opts = {}) {
  rcon(`authme register ${name} Tb12345x`);
  const tb = new TotemBot({ name, password: 'Tb12345x', host: '127.0.0.1', port: 25566, version: process.env.TB_VERSION || '26.3', ...opts });
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tbmem-')); const { Memory } = require('../app/memory'); tb.memory = new Memory(d);
  tb.on('log', (t) => fs.appendFileSync(LOG, `${ts().padStart(7)} [${name}] ${String(t).slice(0, 300)}\n`));
  tb.start();
  for (let i = 0; i < 200 && !(tb.bot && tb.bot.entity && tb.bot.player); i++) await sleep(250);
  await sleep(2500);
  return tb;
}

let A, O;   // бот и хозяин
const me = () => A.bot.entity.position, own = () => O.bot.entity.position;
const dist = () => me().distanceTo(own());
const tp = (who, x, y, z) => rcon(`execute in minecraft:overworld run tp ${who} ${x} ${y} ${z}`);
async function stop() { try { A.cancelGoal(); await A.run([{ act: 'stop' }], 'стоп', 'master'); } catch {} await sleep(500); }
const inv = (re) => A.bot.inventory.items().filter((i) => re.test(i.name)).reduce((s, i) => s + i.count, 0);
// поставить на землю в (x, z): сверху, дождаться чанка у этого бота, найти верхний твёрдый блок (не листву, не воду)
const ground = async (who, x, z) => {
  const tb = who === 'TbAlex' ? A : O;
  tp(who, x + 0.5, 200, z + 0.5);
  let y = null;
  for (let i = 0; i < 60 && y === null; i++) { await sleep(250); y = topY(tb, x, z); }
  if (y === null) throw new Error(`чанк ${x} ${z} не прогрузился`);
  tp(who, x + 0.5, y, z + 0.5); await sleep(1500);
};
function topY(tb, x, z) {
  if (!tb.bot.blockAt(new Vec3(x, 60, z))) return null;
  for (let y = 180; y > -40; y--) { const b = tb.bot.blockAt(new Vec3(x, y, z)); if (!b) return null; if (b.name === 'water' || b.name === 'lava') return null; if (b.boundingBox === 'block' && !/leaves|_log$/.test(b.name)) return y + 1; }
  return null;
}

// приказ хозяина: быстрые слова или «как ответила бы нейросеть»
async function order(text, fallback, ms = 90000) {
  let acts = quickOrder(text, 'TbOwner'), via = 'быстрые слова';
  if (!acts) { acts = parseCommands(fallback).acts; via = fallback; }
  fs.appendFileSync(LOG, `${ts().padStart(7)} [приказ] «${text}» -> ${via} ${JSON.stringify(acts)}\n`);
  const s = Date.now();
  let r; const run = A.run(acts, text, 'master').catch((e) => 'ошибка: ' + e.message);
  r = await Promise.race([run, sleep(ms).then(() => null)]);
  // долгое дело ушло в цель (goals.js: «взялась: ...») - ждать, пока цель кончится, в том же лимите
  while (r !== null && /взялась/.test(String(r)) && Date.now() - s < ms) { const g = A.goal(); if (!g || g.state !== 'run') { r += ` -> цель: ${g ? g.state + (g.why ? ' (' + g.why + ')' : '') : 'нет'}`; break; } await sleep(1000); }
  if (r !== null && /взялась/.test(String(r)) && !/-> цель/.test(String(r))) { await stop(); r += ' -> не уложился'; }
  if (r === null) { await stop(); r = `не уложился в ${ms / 1000} с`; }
  return { r: String(r).slice(0, 160), s: ((Date.now() - s) / 1000).toFixed(0) };
}

// следить за ботом: застревания (стоит >5 с, когда должен идти)
function watch(should) {
  const st = { max: 0, stuck: 0, last: me().clone(), lastAt: Date.now(), samples: 0 };
  const h = setInterval(() => {
    const d = dist(); st.max = Math.max(st.max, d); st.samples++;
    if (me().distanceTo(st.last) > 0.6) { st.last = me().clone(); st.lastAt = Date.now(); }
    else if (should() && Date.now() - st.lastAt > 5000) { st.stuck++; st.lastAt = Date.now(); }
  }, 500);
  return { st, end: () => clearInterval(h) };
}

const SC = {};
const speedOfDbg = () => { try { const o = A.bot.players.TbOwner.entity; return require('../app/motion.js').speedOf(o).toFixed(1); } catch { return '-'; } };
SC.follow = async () => {
  O._walk = true; O.bot.physicsEnabled = true;
  await ground('TbAlex', P.x + 3, P.z); await ground('TbOwner', P.x, P.z);
  if (dist() > 4) { tp('TbAlex', own().x + 3, own().y, own().z); await sleep(800); }   // в «жизни» успел отойти, пока ставили хозяина
  fs.appendFileSync(LOG, `${ts().padStart(7)} [старт] до хозяина ${dist().toFixed(1)}, бот ${me().toString()} хоз ${own().toString()} режим ${A.mode}\n`);
  const r0 = await order('иди за мной', '!follow(TbOwner)', 5000);
  const w = watch(() => dist() > 6);
  // рывки (STATUS «Открыто», 12.12): раз в 0,1 с скорость бота и хозяина. Рывок - бот шёл (>2,5 бл/с) и встал (<0,5)
  // при идущем хозяине дальше 3 бл.; «ушёл от хозяина» - хозяин стоит в 4 бл., а бот отошёл от него на 2+ бл.
  const PC = { upd: 0, reset: 0, why: {} }; A.bot.on('path_update', (r) => { PC.upd++; PC.why[r.status] = (PC.why[r.status] || 0) + 1; }); A.bot.on('path_reset', (w) => { PC.lastReset = Date.now(); PC.reset++; PC.why[w] = (PC.why[w] || 0) + 1; });
  const J = { jerks: 0, moving: false, away: 0, pA: me().clone(), pO: own().clone(), idleAt: null, idleD: 0 };
  const jt = setInterval(() => {
    const vA = me().distanceTo(J.pA) * 10, vO = own().distanceTo(J.pO) * 10; J.pA = me().clone(); J.pO = own().clone();
    // стоял - по смещению за 0,3 с, а не за 0,1: таймер теста срабатывал дважды между тактами движения, и бегущий бот
    // выглядел вставшим (упора нет, впереди воздух, «вперёд» нажато - разбор 12.12)
    J.h = (J.h || []).concat([me().clone()]).slice(-4); const v3 = J.h.length === 4 ? J.h[3].distanceTo(J.h[0]) / 0.3 : 9;
    J.o = (J.o || []).concat([own().clone()]).slice(-6); if (J.o.length === 6 && J.o[5].distanceTo(J.o[0]) / 0.5 > 3) { J.ls = (J.ls || 0) + dist(); J.ln = (J.ln || 0) + 1; J.lm = Math.max(J.lm || 0, dist()); }   // среднее отставание, пока хозяин идёт
    if (vA > 2.5) J.moving = true;
    else if (v3 < 0.5 && J.moving) { J.moving = false; if (vO > 2 && dist() > 3) { J.jerks++; const pf = A.bot.pathfinder; fs.appendFileSync(LOG, `${ts().padStart(7)} [рывок] до хозяина ${dist().toFixed(1)}, хозяин ${vO.toFixed(1)} бл/с, режим ${A.mode}, путь ${pf.isMoving() ? 'идёт' : 'стоит'}, цель ${pf.goal ? pf.goal.constructor.name : 'нет'}, клавиши ${['forward', 'sprint', 'jump'].filter((k) => A.bot.getControlState(k)).join(',')}, упор ${A.bot.entity.isCollidedHorizontally}, земля ${A.bot.entity.onGround}, после сброса пути ${PC.lastReset ? Date.now() - PC.lastReset : '-'} мс, блок впереди ${(A.bot.blockAt(me().offset(-Math.sin(A.bot.entity.yaw), 0, -Math.cos(A.bot.entity.yaw))) || {}).name}/${(A.bot.blockAt(me().offset(-Math.sin(A.bot.entity.yaw), 1, -Math.cos(A.bot.entity.yaw))) || {}).name}\n`); } }
    if (process.env.TB_FOLLOW_TRACE && J.legAt && (process.env.TB_FOLLOW_TRACE === "2" || Date.now() - J.legAt < 3500)) { const m = A.bot._motion || {}; fs.appendFileSync(LOG, `${ts().padStart(7)} [трасса] +${Date.now() - J.legAt} до ${dist().toFixed(1)} бот ${vA.toFixed(1)} хоз ${vO.toFixed(1)} кл ${['forward', 'sprint', 'jump'].filter((k) => A.bot.getControlState(k)).join(',')} путь ${A.bot.pathfinder.isMoving() ? 'идёт' : 'стоит'} точек ${m.path ? m.path.length : '-'} земля ${A.bot.entity.onGround} сам ${m.drive ? 1 : 0} скор ${(Math.hypot(A.bot.entity.velocity.x, A.bot.entity.velocity.z) * 20).toFixed(1)} возвр ${J.fm || 0} упор ${A.bot.entity.isCollidedHorizontally} y ${me().y.toFixed(2)} т0 ${(() => { const n = m.path && m.path[0]; if (!n) return '-'; const a = Math.atan2(-(n.x - me().x), -(n.z - me().z)); return `${Math.hypot(n.x - me().x, n.z - me().z).toFixed(1)}/${(n.y - me().y).toFixed(1)}/${Math.round(Math.abs(((A.bot.entity.yaw - a + 9 * Math.PI) % (2 * Math.PI)) - Math.PI) * 57)}°`; })()} флаги ${(() => { const o = A.bot.players.TbOwner && A.bot.players.TbOwner.entity; return o && o.metadata ? o.metadata[0] : "-"; })()}\n`); }
    if ((J.k = (J.k || 0) + 1) % (process.env.TB_FOLLOW_TRACE ? 2 : 5) === 0 && dist() > (process.env.TB_FOLLOW_TRACE ? 5 : 7)) { const pf = A.bot.pathfinder; fs.appendFileSync(LOG, `${ts().padStart(7)} [след] до ${dist().toFixed(1)} бот ${vA.toFixed(1)} хоз ${vO.toFixed(1)} бл/с, бег ${A.bot.getControlState('sprint')}, путь ${pf.isMoving() ? 'идёт' : 'стоит'}, ${A.bot.entity.isInWater ? 'вода ' : ''}dy ${(own().y - me().y).toFixed(1)}, путей ${PC.upd} сбросов ${PC.reset} ${JSON.stringify(PC.why)}${(() => { const P = A.bot._motion.path, g = A.bot.pathfinder.goal; const l = P && P.length ? P[P.length - 1] : null; return ` конец пути ${l ? Math.hypot(l.x - me().x, l.z - me().z).toFixed(1) : '-'} точек ${P ? P.length : '-'} цель ${g && g.x !== undefined ? Math.hypot(g.x + 0.5 - me().x, g.z + 0.5 - me().z).toFixed(1) : '-'}${g && g.lead ? ' вперёд' : ''}`; })()}\n`); PC.upd = PC.reset = 0; PC.why = {}; }
    // своё занятие («осматриваюсь» - шаг к месту рядом) не в счёт: это задумано, а ловим уход от хозяина из-за «за мной»
    if (vO < 0.2 && dist() < 4) { if (J.idleAt === null) { J.idleAt = Date.now(); J.idleD = dist(); } else if (dist() > J.idleD + 2 && !A.sandbox) { J.away++; J.idleD = dist(); fs.appendFileSync(LOG, `${ts().padStart(7)} [ушёл от стоящего] до ${dist().toFixed(1)}, клавиши ${['forward','sprint','jump','back','left','right'].filter((k) => A.bot.getControlState(k)).join(',')}, путь ${A.bot.pathfinder.isMoving() ? 'идёт' : 'стоит'}, режим ${A.mode}, занятие ${A.comp && A.comp.stop ? 'есть' : 'нет'}\n`); } }
    else if (vO >= 0.2) J.idleAt = null;
  }, 100);
  if (process.env.TB_FOLLOW_TRACE) A.bot._client.on('entity_metadata', (pk) => { const o = A.bot.players.TbOwner && A.bot.players.TbOwner.entity; if (o && pk.entityId === o.id) fs.appendFileSync(LOG, `${ts().padStart(7)} [мета] ${JSON.stringify(pk.metadata).slice(0, 200)}\n`); });
  A.bot.on('forcedMove', () => { J.fm = (J.fm || 0) + 1; });
  if (process.env.TB_FOLLOW_TRACE) {
    const spy = (orig, tag) => (c, v) => { if (c === 'forward' && v && !A.bot.getControlState('forward') && !A.bot.pathfinder.isMoving()) { const st = new Error().stack.split('\n').slice(2, 6).map((l) => l.trim().replace(/^at /, '').replace(/\(.*[\\/]/, '(')).join(' < '); fs.appendFileSync(LOG, `${ts().padStart(7)} [вперёд без пути] ${tag}: ${st}\n`); } return orig(c, v); };
    const o1 = A.bot.setControlState; A.bot.setControlState = spy(o1, 'bot'); const m = A.bot._motion; const o2 = m.setCS; m.setCS = spy(o2, 'motion');
  }
  if (process.env.TB_FOLLOW_TRACE) {
    A.bot.prependListener('physicsTick', () => { const e = A.bot.entity; J.pre = { v: Math.hypot(e.velocity.x, e.velocity.z), fwd: A.bot.getControlState('forward'), mv: A.bot.pathfinder.isMoving(), n: A.bot._motion.path ? A.bot._motion.path.length : -1 }; });
    A.bot.on('physicsTick', () => { const e = A.bot.entity, pr = J.pre; if (pr && pr.v > 0.05 && e.velocity.x === 0 && e.velocity.z === 0) fs.appendFileSync(LOG, `${ts().padStart(7)} [стоп] до ${dist().toFixed(1)} было ${(pr.v * 20).toFixed(1)} бл/с, вперёд ${pr.fwd}, путь был ${pr.mv ? 'идёт' : 'стоит'} точек ${pr.n} -> ${A.bot.pathfinder.isMoving() ? 'идёт' : 'стоит'} точек ${A.bot._motion.path ? A.bot._motion.path.length : -1}, цель ${A.bot.pathfinder.goal ? A.bot.pathfinder.goal.constructor.name : 'нет'}, клавиши ${['forward', 'sprint', 'jump'].filter((k) => A.bot.getControlState(k)).join(',')}, режим ${A.mode}, хоз ${speedOfDbg()}\n`); });
  }
  const legs = [[25, 0], [25, 20], [0, 30], [-15, 10]];
  let ok = 0;
  for (const [dx, dz] of legs) {
    J.legAt = Date.now();
    const res = await Promise.race([O.run([{ act: 'goto', x: P.x + dx, y: own().y, z: P.z + dz }], 'путь', 'master').catch((e) => 'ош ' + e.message), sleep(40000).then(() => 'хозяин не дошёл')]);
    if (!/хозяин не дошёл|ош /.test(String(res))) ok++;
    await sleep(3000);
  }
  // хозяин рядом переминается: шаги по 1-2 бл. и стоит - бот не должен ходить туда-сюда и уходить
  for (const [dx, dz] of [[1, 0], [1, 2], [0, 1], [-1, 1]]) { await O.run([{ act: 'goto', x: Math.floor(own().x) + dx, y: own().y, z: Math.floor(own().z) + dz }], 'шаг', 'master').catch(() => {}); await sleep(2500); }
  await sleep(8000); w.end(); clearInterval(jt);
  O._walk = false; O.bot.physicsEnabled = false;
  // в конце бот может осматриваться (presence/companion: до 9 бл. от стоящего хозяина) - это задумано
  const endOk = dist() < 7 || (A.sandbox && dist() < 10);
  report('за мной: 4 перехода по природе', w.st.max < 10 && endOk && J.jerks <= 1 && J.away === 0, `хозяин прошёл ${ok}/4, отставание макс ${w.st.max.toFixed(1)} бл., на ходу в среднем ${J.ln ? (J.ls / J.ln).toFixed(1) : '-'}, на ходу худшее ${(J.lm || 0).toFixed(1)}, в конце ${dist().toFixed(1)}${A.sandbox ? ' (осматривается)' : ''}, застревал ${w.st.stuck} раз, рывков ${J.jerks}, уходил от стоящего хозяина ${J.away} (${r0.r})`);
  await stop();
};
SC.come = async () => {
  await ground('TbOwner', P.x, P.z); await ground('TbAlex', P.x + 45, P.z + 10);
  const d0 = dist(); const w = watch(() => true);
  const r = await order('иди сюда', '!goToPlayer(TbOwner)', 120000); w.end();
  report('иди сюда с 45 бл.', dist() < 5, `было ${d0.toFixed(0)} бл., стало ${dist().toFixed(1)} за ${r.s} с, застревал ${w.st.stuck}: ${r.r}`);
};
SC.goto = async () => {
  let good = 0; const lines = [];
  for (const [dx, dz] of [[60, -20], [-50, 40], [30, 70]]) {
    const x = P.x + dx, z = P.z + dz, y = await surfaceY(x, z);
    const r = await order(`иди на ${x} ${y} ${z}`, `!goTo(${x}, ${y}, ${z})`, 120000);
    const d = Math.hypot(me().x - x, me().z - z); if (d < 4) good++;
    lines.push(`${dx},${dz}: ${d.toFixed(0)} бл. за ${r.s} с (${r.r.slice(0, 60)})`);
  }
  report('идти к точкам по природе (3 шт.)', good === 3, lines.join(' | '));
};
SC.logs = async () => {
  await ground('TbAlex', P.x, P.z);
  const log = A.bot.findBlock({ matching: (b) => /_log$/.test(b.name), maxDistance: 48 });
  if (!log) return report('добыть брёвна', null, 'деревьев рядом нет');
  const before = inv(/_log$/);
  const r = await order('наруби брёвен 6 штук', `!collect(${log.name}, 6)`, 150000);
  const got = inv(/_log$/) - before;
  report('добыть 6 брёвен', got >= 6, `+${got} за ${r.s} с: ${r.r}`);
};
SC.craft = async () => {
  if (inv(/_log$/) < 3) rcon('give TbAlex minecraft:oak_log 4');
  await sleep(1000);
  const r = await order('сделай деревянную кирку', '!craft(wooden_pickaxe, 1)', 120000);
  report('скрафтить деревянную кирку из брёвен', inv(/^wooden_pickaxe$/) > 0, `за ${r.s} с: ${r.r}`);
};
SC.kit = async () => {
  rcon('clear TbAlex'); await sleep(500);
  const r = await order('сделай себе каменные инструменты', '!toolKit(stone)', 420000);
  const have = ['stone_pickaxe', 'stone_axe', 'stone_sword', 'stone_shovel'].filter((n) => inv(new RegExp('^' + n + '$')) > 0);
  report('каменный набор с нуля (дерево -> верстак -> камень)', have.length >= 3, `есть: ${have.join(', ') || 'ничего'} за ${r.s} с: ${r.r}`);
};
SC.pit = async () => {
  await ground('TbOwner', P.x, P.z); await sleep(500);
  const o = own().floored(); const x = o.x + 8, z = o.z;
  const top = await surfaceY(x, z);
  rcon(`fill ${x} ${top - 5} ${z} ${x} ${top} ${z} minecraft:air`); rcon(`clear TbAlex`); tp('TbAlex', x + 0.5, top - 5, z + 0.5); await sleep(2500);
  const r = await order('иди ко мне', '!goToPlayer(TbOwner)', 90000);
  report('из ямы 1x1 глубиной 5 (руки пустые) к хозяину', dist() < 5, `за ${r.s} с, в конце ${dist().toFixed(1)} бл.: ${r.r}`);
};
SC.box = async () => {
  await ground('TbOwner', P.x, P.z);
  const o = own().floored(); const x = o.x + 10, z = o.z, y = await surfaceY(x, z);
  rcon(`fill ${x - 2} ${y} ${z - 2} ${x + 2} ${y + 4} ${z + 2} minecraft:cobblestone hollow`); tp('TbAlex', x + 0.5, y + 1, z + 0.5); await sleep(2500);
  const r = await order('иди сюда', '!goToPlayer(TbOwner)', 90000);
  report('заперт в коробке из булыжника 3x3 (без двери)', dist() < 5, `за ${r.s} с, в конце ${dist().toFixed(1)} бл.: ${r.r}`);
  rcon(`fill ${x - 2} ${y} ${z - 2} ${x + 2} ${y + 4} ${z + 2} minecraft:air`);
};
SC.pillar = async () => {
  await ground('TbAlex', P.x, P.z);
  const a = me().floored(); const x = a.x + 6, z = a.z, y = await surfaceY(x, z);
  rcon(`fill ${x} ${y} ${z} ${x} ${y + 5} ${z} minecraft:stone`); tp('TbOwner', x + 0.5, y + 6, z + 0.5); rcon('give TbAlex minecraft:dirt 32'); await sleep(2500);
  const r = await order('залезай ко мне наверх', '!goToPlayer(TbOwner)', 90000);
  report('хозяин на столбе 6 бл. (у бота 32 земли)', dist() < 4 && me().y > y + 4, `за ${r.s} с, бот на y ${me().y.toFixed(0)} (столб до ${y + 6}): ${r.r}`);
  rcon(`fill ${x} ${y} ${z} ${x} ${y + 5} ${z} minecraft:air`);
};
SC.pool = async () => {
  await ground('TbOwner', P.x, P.z);
  const o = own().floored(); const x = o.x + 12, z = o.z, y = await surfaceY(x, z);
  rcon(`fill ${x - 4} ${y - 5} ${z - 4} ${x + 4} ${y - 1} ${z + 4} minecraft:water`); tp('TbAlex', x + 0.5, y - 3, z + 0.5); await sleep(2000);
  const r = await order('иди сюда', '!goToPlayer(TbOwner)', 90000);
  report('на дне пруда 9x9 глубиной 5 к хозяину на берег', dist() < 5 && !A.bot.entity.isInWater, `за ${r.s} с, в конце ${dist().toFixed(1)} бл., здоровье ${A.bot.health}: ${r.r}`);
  rcon(`fill ${x - 4} ${y - 5} ${z - 4} ${x + 4} ${y - 1} ${z + 4} minecraft:dirt`);
};
SC.chests = async () => {
  await ground('TbOwner', P.x, P.z); await sleep(500);
  const o = own().floored(); const y = await surfaceY(o.x + 3, o.z);
  const spots = [[o.x + 3, o.z - 2], [o.x + 3, o.z], [o.x + 3, o.z + 2]];
  const fill = [['iron_ingot 10', 'oak_log 20', 'dirt 30'], ['oak_log 40', 'cobblestone 64', 'raw_iron 7'], ['cobblestone 20', 'bread 5', 'oak_planks 16']];
  spots.forEach(([x, z], i) => { rcon(`setblock ${x} ${y} ${z} minecraft:chest`); fill[i].forEach((it, j) => rcon(`minecraft:item replace block ${x} ${y} ${z} container.${j} with minecraft:${it}`)); });
  rcon('clear TbAlex'); await ground('TbAlex', o.x, o.z + 1); await sleep(1500);
  const r1 = await order('разложи вещи по сундукам', '!sortChests(по видам)', 150000);
  // по факту, а не по словам бота: что лежит в каждом сундуке после раскладки
  const raw = spots.map(([x, z]) => rcon(`minecraft:data get block ${x} ${y} ${z} Items`)); fs.appendFileSync(LOG, raw.join('\n') + '\n');
  const inChest = raw.map((t) => [...t.matchAll(/id: "minecraft:(\w+)"/g)].map((m) => m[1]));
  // список у сервера обрезается «...» - есть ли вид в сундуке, спрашивать по одному
  const where = (n) => spots.map(([x, z], i) => (/passed/i.test(rcon(`minecraft:execute if data block ${x} ${y} ${z} Items[{id:"minecraft:${n}"}]`)) ? i : -1)).filter((i) => i >= 0);
  const sorted = where('oak_log').length === 1 && where('cobblestone').length === 1 && where('iron_ingot').join() === where('raw_iron').join();
  report('разложить 3 сундука по видам (сундуки у хозяина)', /разложила/.test(r1.r) && sorted, `за ${r1.s} с: ${r1.r.slice(0, 70)} | в сундуках: ${inChest.map((l) => '[' + l.join(' ') + ']').join(' ')}`);
  const r2 = await order('собери вещи из сундуков', '!takeFromChest(всё)', 150000);
  report('забрать всё из сундуков у хозяина', inv(/./) > 50, `в руках ${inv(/./)} шт. за ${r2.s} с: ${r2.r}`);
  spots.forEach(([x, z]) => rcon(`setblock ${x} ${y} ${z} minecraft:air`));
};
SC.leaves = async () => {
  // бот на верхушке дерева (журналы 05.12: «путь пустой, до цели 1-2 бл.», стоя на листве после рубки)
  await ground('TbOwner', P.x, P.z);
  const lv = A.bot.findBlocks({ matching: (b) => /_leaves$/.test(b.name), maxDistance: 40, count: 400 }).filter((p) => A.bot.blockAt(p.offset(0, 1, 0)).name === 'air' && A.bot.blockAt(p.offset(0, 2, 0)).name === 'air' && p.y > own().y + 3).sort((a, b) => b.y - a.y)[0];
  if (!lv) return report('с верхушки дерева к хозяину', null, 'высокой листвы рядом нет');
  tp('TbAlex', lv.x + 0.5, lv.y + 1, lv.z + 0.5); await sleep(2500);
  const r = await order('иди сюда', '!goToPlayer(TbOwner)', 90000);
  report('с верхушки дерева (листва y ' + lv.y + ') к хозяину', dist() < 5, `за ${r.s} с, в конце ${dist().toFixed(1)} бл.: ${r.r}`);
};
// бот сам заходит внутрь (дверь, калитка), за ним закрывают, хозяин снаружи зовёт: выйти тем же входом, ничего не ломая
SC.house = async () => {
  await ground('TbOwner', P.x, P.z); await ground('TbAlex', P.x + 2, P.z + 3);
  const o = own().floored(), x0 = o.x + 8, z = o.z, y = await surfaceY(x0 - 1, z);   // вровень с землёй у входа
  const lines = []; let good = 0;
  for (const kind of ['дверь', 'железная дверь и кнопка', 'калитка']) {
    const wall = kind === 'калитка' ? 'oak_fence' : 'oak_planks', door = kind === 'калитка' ? 'oak_fence_gate' : kind === 'дверь' ? 'oak_door' : 'iron_door';
    rcon(`fill ${x0 - 3} ${y - 1} ${z - 3} ${x0 + 6} ${y - 1} ${z + 3} minecraft:stone`);
    rcon(`fill ${x0 - 3} ${y} ${z - 3} ${x0 + 6} ${y + 4} ${z + 3} minecraft:air`);
    if (kind === 'калитка') rcon(`fill ${x0} ${y} ${z - 3} ${x0 + 6} ${y} ${z + 3} minecraft:${wall} hollow`);
    else rcon(`fill ${x0} ${y} ${z - 3} ${x0 + 6} ${y + 4} ${z + 3} minecraft:${wall} hollow`);
    rcon(`fill ${x0 + 1} ${y} ${z - 2} ${x0 + 5} ${y} ${z + 2} minecraft:air`);   // «hollow» кладёт и пол: внутри - вровень с порогом
    const st = (open) => (door === 'oak_fence_gate' ? `[facing=east,open=${open}]` : `[facing=east,open=${open},half=lower]`);
    rcon(`setblock ${x0} ${y} ${z} minecraft:air`); if (door !== 'oak_fence_gate') rcon(`setblock ${x0} ${y + 1} ${z} minecraft:air`);
    rcon(`setblock ${x0} ${y} ${z} minecraft:${door}${st(true)}`);
    if (door !== 'oak_fence_gate') rcon(`setblock ${x0} ${y + 1} ${z} minecraft:${door}[facing=east,open=true,half=upper]`);
    if (door === 'iron_door') rcon(`setblock ${x0 + 1} ${y + 1} ${z + 1} minecraft:stone_button[face=wall,facing=east]`);
    await sleep(800);
    if (process.env.PT_DEBUG) {
      const mv = A.bot.pathfinder.movements, gl = new (require(path.resolve(__dirname, '../node_modules/mineflayer-pathfinder')).goals.GoalNear)(x0 + 4, y, z, 1);
      for (const dig of [true, false]) { const was = mv.canDig; mv.canDig = dig; const t = Date.now(); const pr = A.pathNow(gl, 8000); mv.canDig = was;
        fs.appendFileSync(LOG, `ОТЛАДКА ${kind} копать=${dig}: ${pr.status} узлов ${pr.visitedNodes} за ${Date.now() - t} мс путь ${pr.path.map((m) => m.x + ',' + m.y + ',' + m.z).join(' ')}
`); }
      const d = A.bot.blockAt(new Vec3(x0, y, z)); fs.appendFileSync(LOG, `ОТЛАДКА дверь ${d.name} ${JSON.stringify(d.getProperties())} bb ${d.boundingBox} shapes ${JSON.stringify(d.shapes)} state ${d.stateId}
`);
    }
    const r0 = await order(`иди на ${x0 + 4} ${y} ${z}`, `!goTo(${x0 + 4}, ${y}, ${z})`, 60000);
    const inside = me().x > x0 + 1 && me().x < x0 + 6 && Math.abs(me().z - z) < 3;
    rcon(`setblock ${x0} ${y} ${z} minecraft:${door}${st(false)}`);
    if (door !== 'oak_fence_gate') rcon(`setblock ${x0} ${y + 1} ${z} minecraft:${door}[facing=east,open=false,half=upper]`);
    await sleep(800);
    const r = await order('иди сюда', '!goToPlayer(TbOwner)', 90000);
    const broke = /air/.test(rcon(`minecraft:execute if block ${x0} ${y + 2} ${z} minecraft:${wall}`)) ;
    const ok = inside && dist() < 5; if (ok) good++;
    lines.push(`${kind}: ${inside ? 'зашёл' : 'не зашёл (' + r0.r.slice(0, 40) + ')'}, вышел ${ok ? 'да' : 'нет'} за ${r.s} с (${r.r.slice(0, 70)})`);
    rcon(`fill ${x0} ${y} ${z - 3} ${x0 + 6} ${y + 4} ${z + 3} minecraft:air`);
  }
  report('из дома: дверь, железная дверь с кнопкой, калитка', good === 3, lines.join(' | '));
};
SC.fight = async () => {
  rcon('difficulty easy'); rcon('time set midnight');
  await ground('TbOwner', P.x, P.z); await ground('TbAlex', P.x + 2, P.z);
  rcon('give TbAlex minecraft:iron_sword 1'); rcon('give TbAlex minecraft:shield 1'); await sleep(1500);
  const lines = [];
  for (const mob of ['zombie', 'skeleton', 'spider']) {
    const a = me().floored();
    rcon(`execute in minecraft:overworld run summon minecraft:${mob} ${a.x + 7} ${a.y} ${a.z} {Tags:["pt"]}`); await sleep(800);
    const h0 = A.bot.health;
    const r = await order('убей его', `!attack(${mob})`, 60000);
    const alive = /passed/i.test(rcon(`execute if entity @e[tag=pt,type=minecraft:${mob}]`));
    lines.push(`${mob}: ${alive ? 'ЖИВ' : 'убит'}, здоровье ${h0}->${A.bot.health} за ${r.s} с`);
    rcon('kill @e[tag=pt]'); rcon('effect give TbAlex minecraft:instant_health 1 3 true'); await sleep(1500);
  }
  report('бой с зомби, скелетом, пауком (железный меч)', !lines.some((l) => /ЖИВ/.test(l)), lines.join(' | '));
  rcon('time set day'); rcon('difficulty peaceful');
};

async function surfaceY(x, z) { return topY(A, x, z) ?? Math.floor(me().y); }

let P;
(async () => {
  const want = (process.argv[2] || 'follow,come,goto,logs,craft,pit,box,pillar,pool,chests,fight,kit').split(',');
  rcon('difficulty peaceful'); rcon('time set day'); rcon('gamerule doDaylightCycle false'); rcon('weather clear 99999');
  let [px, pz] = (process.env.PLAY_AT || '-1000 1000').split(' ').map(Number); P = { x: px, z: pz };
  rcon(`forceload add ${px - 96} ${pz - 96} ${px + 96} ${pz + 96}`);
  O = await join('TbOwner', { combat: 'off' }); O.mode = 'hold';
  rcon('gamemode creative TbOwner'); rcon('effect give TbOwner minecraft:invisibility 99999 0 true');
  // хозяин - манекен: физика выключена - стоит, где поставили (не гуляет сам, иначе «иди сюда» меряет его прогулку), и
  // Vulcan не к чему придраться (кикал за телепорты и за замедление 255); для «за мной» физику включаем
  O.bot.physicsEnabled = false;
  A = await join('TbAlex', { masters: ['TbOwner'] });
  rcon('gamemode survival TbAlex'); rcon('effect give TbAlex minecraft:resistance 99999 2 true'); rcon('effect give TbAlex minecraft:saturation 99999 0 true');
  // ровное место: хозяин и точки сценариев (до 12 бл. вокруг) на одной высоте +-3, иначе «иди сюда» проверяет скалу, а не бота
  // (первый прогон 05.12: хозяин стоял на пике y 100, ямы и коробки были на y 67)
  for (let k = 0; k < 16; k++) {
    try {
      await ground('TbOwner', px, pz);
      const ys = [[0, 0], [12, 0], [-12, 0], [0, 12], [0, -12], [8, 0], [3, 0]].map(([dx, dz]) => topY(O, px + dx, pz + dz));
      if (ys.every((y) => y !== null && Math.abs(y - ys[0]) <= 3)) break;
      throw new Error('неровно');
    } catch { px += 48; P.x = px; rcon(`forceload add ${px - 96} ${pz - 96} ${px + 96} ${pz + 96}`); }
  }
  // зависание процесса (05.12 первый прогон: оба бота отвалились по таймауту) - записать, когда и на чём
  let lagAt = Date.now(); setInterval(() => { const d = Date.now() - lagAt - 200; if (d > 700) fs.appendFileSync(LOG, `${ts().padStart(7)} [ПАУЗА] процесс стоял ${d} мс; бот: ${A && A.status} ${A && A.bot && A.bot.entity ? A.bot.entity.position.floored() : ''}
`); lagAt = Date.now(); }, 200);
  await ground('TbAlex', px + 3, pz); await sleep(3000);
  console.log(`место ${px} ${pz}, бот ${me().floored()}, хозяин ${own().floored()}, журнал ${LOG}`);
  for (const n of want) { if (!SC[n]) continue; const s = Date.now();
    // тестового хозяина кикает античит за телепорты прогона - дождаться, пока оба снова в игре
    for (let i = 0; i < 120 && !(A.bot && A.bot.entity && O.bot && O.bot.entity); i++) await sleep(500); await sleep(1000);
    O.bot.physicsEnabled = false;   // после переподключения - снова манекен
    try { await SC[n](); } catch (e) { report(n, false, 'упал сценарий: ' + e.message.slice(0, 120)); await stop(); } fs.appendFileSync(LOG, `--- ${n} ${((Date.now() - s) / 1000).toFixed(0)} с\n`); }
  console.log('\nИТОГ\n' + out.join('\n'));
  try { A.stop(); O.stop(); } catch {}
  process.exit(0);
})();
