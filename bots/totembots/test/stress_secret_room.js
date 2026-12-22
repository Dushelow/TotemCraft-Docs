// Испытание с помехами (как роботов гоняют с толчками): выход из секретной комнаты владельца много раз подряд, каждый
// раз со случайными помехами - другой старт, люки открыты или закрыты, толчок посреди пути, замирания программы
// (компьютер занят нейросетью); голод (бегать нельзя) - только HUNGER=1 и не в мирном режиме. Итог - сколько раз вышел, за сколько, на чём сорвался.
// Стенд tc-up (копия мира). Люки после каждого захода возвращаются как были.
// node test/stress_secret_room.js [заходов=12]   SEED=число - повторить тот же набор помех; MODE=in - вход снаружи в комнату, LEARN=1 - перед входом бот один раз выходит сам
const { execSync } = require('child_process');
const { Vec3 } = require('vec3');
const { TotemBot } = require('../app/bot');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rcon = (c) => execSync(`docker exec tc-up rcon-cli "${c.replace(/"/g, '\\"')}"`).toString().replace(/\x1b\[[0-9;]*m/g, '').trim();
const N = Number(process.argv[2] || 12);
const SEED = Number(process.env.SEED || Date.now() % 100000);
let st = SEED; const rnd = () => { st = (st + 0x6D2B79F5) | 0; let t = Math.imul(st ^ (st >>> 15), 1 | st); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

const IN = process.env.MODE === 'in';
// 22.12: больше одного нажатия за заход - промах, даже если бот в итоге вышел: раньше это не считалось, и в
// документах стояло «все с первого нажатия», хотя половина выходов была со второго
const presses = (tb, since) => { const L = (tb._pressLog || []).filter((q) => q.at >= since), by = new Map(); for (const q of L) by.set(q.name + ' ' + q.key, (by.get(q.name + ' ' + q.key) || 0) + 1); return { n: L.length, again: L.length > 1, text: L.length ? [...by].map(([k, v]) => k + ' x' + v).join(', ') : 'без нажатий' }; };
// выход - старт в комнате; вход - снаружи у канала (клетки под небом из копии места, 6-12 бл. от плиты)
const STARTS = IN ? [[216, 71, -577], [216, 70, -580], [217, 70, -577], [218, 70, -581], [215, 71, -575], [219, 70, -576], [214, 70, -586], [220, 69, -578]]
  : [[204, 50, -579], [205, 50, -579], [204, 50, -582], [206, 50, -579]];
const ROOM = [204, 50, -579];
const HATCHES = [[209, 68, -579], [209, 70, -579]];   // люки в столбе лестницы
// снаружи - над головой до 30 бл. нет твёрдых блоков (как считает сам бот). Раньше «выше 75» - и выход на берег канала
// (213 74 -577, под небом) считался провалом (испытание 07.12)
const underSky = (p) => { const f = p.floored(); for (let y = f.y + 1; y < f.y + 30; y++) { const k = tb_.bot.blockAt(new Vec3(f.x, y, f.z)); if (!k) return true; if (k.boundingBox === 'block') return false; } return true; };
let tb_;

(async () => {
  try { rcon('authme register TbAlex Tb12345x'); } catch {}
  rcon('forceload add 180 -610 240 -550');
  const tb = tb_ = new TotemBot({ name: 'TbAlex', password: 'Tb12345x', host: '127.0.0.1', port: 25566, combat: 'off', version: process.env.TB_VERSION || '26.3', life: false });   // без «своего» (прогулки): уходил со старта между заходами
  { const { Memory } = require('../app/memory'); const d = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tbmem-')); tb.memory = new Memory(d); }
  let t0 = Date.now(); const LOG = [];
  tb.on('log', (t) => { if (process.env.LIVE) console.log('  live ' + ((Date.now() - t0) / 1000).toFixed(1) + ' ' + t.slice(0, 220)); /^(в проём|назад: встал)/.test(t) || LOG.push(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + ' ' + t.slice(0, 220)); });
  tb.start();
  for (let i = 0; i < 160 && !(tb.bot && tb.bot.entity && tb.bot.player); i++) await sleep(250);
  await sleep(2000);
  // бот после вылета переподключается новым объектом - брать каждый раз заново (иначе читалось старое положение)
  const B = { get bot() { return tb.bot; } };
  let kicks = 0, kickWhy = '';
  const watchKick = () => { const bb = tb.bot; if (!bb || bb._stressKick) return; bb._stressKick = true;
    bb.on('kicked', (why) => { kicks++; kickWhy = String(why).slice(0, 160); try { require('fs').copyFileSync(require('path').join(__dirname, '../local/logs/TbAlex.move.log'), require('path').join(__dirname, `../local/logs/stress-kick-${Date.now()}.move.log`)); } catch {} }); };
  rcon('gamemode survival TbAlex');
  rcon('execute in minecraft:overworld run tp TbAlex 205.5 50 -578.5'); await sleep(3000);
  // люки как были - запомнить, чтобы вернуть
  const orig = HATCHES.map(([x, y, z]) => { const k = B.bot.blockAt(new Vec3(x, y, z)); return { x, y, z, name: k.name, pr: k.getProperties() }; });
  const setHatch = (h, open) => rcon(`setblock ${h.x} ${h.y} ${h.z} minecraft:${h.name}[facing=${h.pr.facing},half=${h.pr.half},open=${open},powered=false,waterlogged=false]`);
  const restore = () => { for (const h of orig) try { setHatch(h, h.pr.open === true || h.pr.open === 'true'); } catch {} };
  console.log(`испытание с помехами (${IN ? 'вход в комнату' : 'выход из комнаты'}): ${N} заходов, SEED=${SEED}; люки было: ${orig.map((h) => h.y + (String(h.pr.open) === 'true' ? ' откр' : ' закр')).join(', ')}`);

  // LEARN=1 (для входа): перед серией бот один раз сам выходит из комнаты - как в игре, где он уже бывал там с хозяином
  if (IN && process.env.LEARN) {
    try { await tb.run([{ act: 'stand' }], 'стоять', 'master'); } catch {}
    rcon('execute in minecraft:overworld run tp TbAlex 205.5 50 -578.5'); await sleep(3000);
    let lr; try { lr = await tb.run([{ act: 'outside' }], 'выйти', 'master'); } catch (e) { lr = 'ошибка: ' + e.message; }
    console.log('выучил выход: ' + String(lr).slice(0, 120) + ` (след ${tb._lastExit ? tb._lastExit.pts.length : 0} точек)`);
  }
  const rows = [];
  for (let n = 1; n <= N; n++) {
    // помехи этого захода
    const P = { start: pick(STARTS), hatch: HATCHES.map(() => rnd() < 0.5), bump: rnd() < 0.5 ? 4 + rnd() * 20 : 0,
      lag: rnd() < 0.5 ? [150 + Math.floor(rnd() * 350), 1500 + Math.floor(rnd() * 3000)] : null, hungry: rnd() < 0.3 && !!process.env.HUNGER };   // голод - только HUNGER=1: на стенде мирный режим, еда не убывает
    // задать помеху вручную (разбор одной причины): HATCH="откр/закр" START="205 50 -579" NOBUMP=1 NOLAG=1 NOHUNGER=1
    if (process.env.HATCH) P.hatch = process.env.HATCH.split('/').map((w) => /откр|open|1/.test(w));
    if (process.env.START) P.start = process.env.START.split(' ').map(Number);
    if (process.env.NOBUMP) P.bump = 0; if (process.env.NOLAG) P.lag = null; if (process.env.NOHUNGER) P.hungry = false;
    for (let i = 0; i < 120 && !(tb.bot && tb.bot.entity && tb.bot.player); i++) await sleep(250);   // после вылета - дождаться входа
    watchKick(); const kick0 = kicks;
    try { await tb.run([{ act: 'stand' }], 'стоять', 'master'); } catch {}
    tb.mode = 'hold';
    rcon('effect clear TbAlex'); rcon('effect give TbAlex minecraft:resistance 600 4 true'); rcon('effect give TbAlex minecraft:saturation 2 20 true');
    orig.forEach((h, i) => setHatch(h, P.hatch[i]));
    let [sx, sy, sz] = P.start;
    // старт - клетка, где можно стоять (пол, два блока места), ближайшая по высоте: точка из списка бывает внутри блока
    // (216 70 -580 - трава), и бот оказывался не там (испытание входа 06.12)
    { const st = (y) => { const f = B.bot.blockAt(new Vec3(sx, y - 1, sz)), a = B.bot.blockAt(new Vec3(sx, y, sz)), h = B.bot.blockAt(new Vec3(sx, y + 1, sz)); return f && f.boundingBox === 'block' && a && a.boundingBox === 'empty' && h && h.boundingBox === 'empty'; };
      const ys = [0, 1, -1, 2, -2, 3].map((d) => sy + d).find(st); if (ys !== undefined) sy = ys; }
    // своё дело после прошлого захода (бродил по комнате) снять: бот после переноса шёл дальше и начинал заход в 11 бл. от старта
    // (стенд 23.12, SEED=202). И перед самым началом сверить место
    const calm = () => { try { tb.cancel(); tb.mode = 'hold'; B.bot.pathfinder.setGoal(null); } catch {} };
    calm();
    for (let i = 0; i < 15; i++) { rcon(`execute in minecraft:overworld run tp TbAlex ${sx + 0.5} ${sy} ${sz + 0.5}`); await sleep(800); const p = B.bot.entity.position; if (Math.abs(p.x - sx - 0.5) < 1 && Math.abs(p.z - sz - 0.5) < 1 && Math.abs(p.y - sy) < 1) break; }
    await sleep(1500);
    // голод: сытость тратится первой (до 20), потом еда; 255 - около 5 с на всё. Еда 6 и ниже - бегать нельзя
    if (P.hungry) { await sleep(2200); rcon('effect give TbAlex minecraft:hunger 5 255 true'); for (let i = 0; i < 40 && B.bot.food > 6; i++) await sleep(250); rcon('effect clear TbAlex minecraft:hunger'); }
    { const far = () => { const q = B.bot.entity.position; return Math.hypot(q.x - sx - 0.5, q.z - sz - 0.5) > 3; };
      for (let i = 0; i < 5 && far(); i++) { calm(); rcon(`execute in minecraft:overworld run tp TbAlex ${sx + 0.5} ${sy} ${sz + 0.5}`); await sleep(700); } }
    const food = B.bot.food;
    tb._steps = [];   // след прошлого захода не в счёт
    LOG.length = 0; t0 = Date.now();
    { const q = B.bot.entity.position; LOG.push(`   0.0 старт: стою ${q.x.toFixed(1)} ${q.y.toFixed(1)} ${q.z.toFixed(1)}`); if (process.env.LIVE) console.log('  live ' + LOG[0]); }
    const timers = [];
    // толчок как от удара или от игрока: скорость вбок (и чуть вверх), стены держат по физике - телепортом вдавливало в стену
    if (P.bump) timers.push(setTimeout(() => { const a = rnd() * Math.PI * 2, v = 0.25 + rnd() * 0.2; const e = B.bot.entity; e.velocity.x += Math.cos(a) * v; e.velocity.z += Math.sin(a) * v; e.velocity.y = Math.max(e.velocity.y, 0.2); LOG.push(`  ПОМЕХА толчок ${(Math.cos(a) * v).toFixed(2)},${(Math.sin(a) * v).toFixed(2)} у ${e.position.floored()}`); }, P.bump * 1000));
    if (P.lag) { const f = () => { const t = Date.now(); while (Date.now() - t < P.lag[0]) {} timers.push(setTimeout(f, P.lag[1])); }; timers.push(setTimeout(f, P.lag[1])); }
    let r;
    const t1 = Date.now();
    const watchdog = setTimeout(() => { tb.run([{ act: 'stand' }], 'стоять', 'master').catch(() => {}); }, 120000);
    try { r = await tb.run(IN ? [{ act: 'goto', x: ROOM[0], y: ROOM[1], z: ROOM[2] }] : [{ act: 'outside' }], 'тест', 'master'); } catch (e) { r = 'ошибка: ' + e.message; }
    clearTimeout(watchdog); timers.forEach(clearTimeout);
    const sec = ((Date.now() - t1) / 1000).toFixed(0);
    if (kicks > kick0) { r = `ВЫКИНУЛО С СЕРВЕРА: ${kickWhy} | ` + r; }
    const PR = presses(tb, t1);
    const p = B.bot.entity.position, got = kicks === kick0 && (IN ? Math.hypot(p.x - ROOM[0] - 0.5, p.z - ROOM[2] - 0.5) < 2.5 && Math.abs(p.y - ROOM[1]) < 1.5 : underSky(p) && p.y > 70 && /вышел наружу/.test(r));
    const desc = `старт ${sx} ${sz}, люки ${P.hatch.map((o) => (o ? 'откр' : 'закр')).join('/')}${P.bump ? `, толчок на ${P.bump.toFixed(0)} с` : ''}${P.lag ? `, замирания ${P.lag[0]} мс раз в ${(P.lag[1] / 1000).toFixed(1)} с` : ''}${P.hungry ? `, голод (еда ${food})` : ''}`;
    const ok = got && !PR.again;
    rows.push({ n, ok, got, first: !PR.again, sec, desc, r, at: `${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}` });
    console.log(`${ok ? (IN ? 'ВОШЁЛ ' : 'ВЫШЕЛ ') : 'НЕТ   '} #${n} ${sec} с | ${got ? (IN ? 'вошёл' : 'вышел') : (IN ? 'НЕ вошёл' : 'НЕ вышел')}, ${PR.again ? 'НЕ с первого нажатия' : 'с первого нажатия'} (${PR.text}) | ${desc}${ok ? '' : ' | стою ' + rows[rows.length - 1].at + ' | ' + r.slice(0, 160)}`);
    if (!ok || process.env.VERBOSE) { console.log('   журнал захода:'); LOG.slice(process.env.VERBOSE ? 0 : -25).forEach((l) => console.log('   ' + l)); }
    restore();
    await sleep(1500);
  }
  restore();
  const good = rows.filter((x) => x.ok), out = rows.filter((x) => x.got);
  console.log(`--- испытание с помехами (${IN ? 'вход' : 'выход'}): ${IN ? 'вошёл' : 'вышел'} ${out.length} из ${rows.length}, с первого нажатия ${good.length} из ${rows.length}, время ${out.length ? Math.min(...out.map((x) => +x.sec)) + '-' + Math.max(...out.map((x) => +x.sec)) + ' с' : '-'}, SEED=${SEED}`);
  tb.stop && tb.stop();
  process.exit(good.length === rows.length ? 0 : 1);
})();
