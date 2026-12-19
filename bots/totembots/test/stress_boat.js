// Испытание лодки с помехами (стенд tc-up, открытая вода у корабля: x 352-392, z -788..-868, препятствие у 385 -815).
// Каждый заход: своя лодка на случайном старте, случайная цель в 30-70 бл., толчок лодки посреди пути (как удар о другую
// лодку), замирания программы. Провал: не доплыл (дальше 4 бл.), потерял лодку, лодка под водой, кик или отметки Vulcan.
// Дольше 30 с - тоже провал: 30-70 бл. лодка проходит за 5-15 с, дольше - кружила вокруг цели (19.12).
// Перед заходом все лодки в округе убираются: раньше проверка садилась в старую затонувшую лодку (19.12, см. STATUS).
// node test/stress_boat.js [заходов=10]   SEED=число - повторить набор
const { execSync } = require('child_process');
const fs = require('fs');
const { TotemBot } = require('../app/bot');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rcon = (c) => execSync(`docker exec tc-up rcon-cli "${c.replace(/"/g, '\\"')}"`).toString().replace(/\x1b\[[0-9;]*m/g, '').trim();
const N = Number(process.argv[2] || 10), SEED = Number(process.env.SEED || Date.now() % 100000);
let st = SEED; const rnd = () => { st = (st + 0x6D2B79F5) | 0; let t = Math.imul(st ^ (st >>> 15), 1 | st); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const X0 = 352, X1 = 392, Z0 = -868, Z1 = -788, WY = 63;   // вода до y 62 включительно
const free = (x, z) => Math.hypot(x - 385, z + 815) > 5;
const randPt = () => { for (;;) { const x = Math.floor(X0 + rnd() * (X1 - X0)), z = Math.floor(Z0 + rnd() * (Z1 - Z0)); if (free(x, z)) return [x, z]; } };
const KIND = process.env.BOAT_KIND || 'oak_boat';   // oak_chest_boat - с сундуком, bamboo_raft - плот
const CLEAN = `@e[type=minecraft:${KIND},x=372,y=55,z=-828,distance=..90]`;

(async () => {
  try { rcon('authme register TbAlex Tb12345x'); } catch {}
  rcon('forceload add 330 -880 400 -770');
  const tb = new TotemBot({ name: 'TbAlex', password: 'Tb12345x', host: '127.0.0.1', port: 25566, combat: 'off', version: process.env.TB_VERSION || '26.3', life: false });
  { const { Memory } = require('../app/memory'); const d = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tbmem-')); tb.memory = new Memory(d); }
  let t0 = Date.now(); const LOG = [];
  tb.on('log', (t) => { const l = ((Date.now() - t0) / 1000).toFixed(1).padStart(6) + ' ' + t.slice(0, 200); LOG.push(l); if (process.env.LIVE) console.log('  live ' + l); });
  tb.start();
  for (let i = 0; i < 160 && !(tb.bot && tb.bot.entity && tb.bot.player); i++) await sleep(250);
  await sleep(2000);
  try { await tb.run([{ act: 'stand' }], 'стоять', 'master'); } catch {} tb.mode = 'hold';
  rcon('gamemode survival TbAlex'); rcon('effect give TbAlex minecraft:resistance 99999 4 true');
  let kicks = 0, kickWhy = '';
  const watch = () => { const bb = tb.bot; if (!bb || bb._sbKick) return; bb._sbKick = true; bb.on('kicked', (w) => { kicks++; kickWhy = String(w).slice(0, 160); }); };
  console.log(`испытание лодки с помехами: ${N} заходов, SEED=${SEED}`);
  const rows = [];
  for (let n = 1; n <= N; n++) {
    for (let i = 0; i < 120 && !(tb.bot && tb.bot.entity && tb.bot.player); i++) await sleep(250);
    watch(); const k0 = kicks;
    try { await tb.run([{ act: 'stand' }], 'стоять', 'master'); } catch {}
    tb.mode = 'hold'; tb.sandbox = null; try { tb.bot.pathfinder.setGoal(null); } catch {}   // без дела бот сам идёт гулять и сходил с узкой дороги до посадки (20.12)
    const [sx, sz] = randPt(); let tx, tz; do { [tx, tz] = randPt(); } while (Math.hypot(tx - sx, tz - sz) < 30 || Math.hypot(tx - sx, tz - sz) > 70);
    const P = { bump: rnd() < 0.6 ? 2 + rnd() * 5 : 0, lag: rnd() < 0.5 ? [150 + Math.floor(rnd() * 350), 1500 + Math.floor(rnd() * 3000)] : null, ba: rnd() * Math.PI * 2 };
    if (tb.bot.vehicle) { tb._wantOff = true; await sleep(1500); tb._wantOff = false; }
    rcon(`minecraft:kill ${CLEAN}`);
    rcon(`execute in minecraft:overworld run tp TbAlex ${sx + 0.5} ${WY} ${sz + 0.5}`); await sleep(1500);
    rcon(`execute in minecraft:overworld run summon minecraft:${KIND} ${sx + 0.5} ${WY - 0.4} ${sz + 0.5}`); await sleep(800);
    rcon(`execute in minecraft:overworld positioned ${sx + 0.5} ${WY} ${sz + 0.5} run ride TbAlex mount @e[type=minecraft:${KIND},limit=1,sort=nearest,distance=..4]`);
    for (let i = 0; i < 20 && !tb.bot.vehicle; i++) await sleep(150);
    const v0 = tb.bot.vehicle;
    const VF = '/data/plugins/Vulcan/violations.txt';   // отметки Vulcan - в его файле, не в журнале сервера
    const log0 = Number(execSync(`docker exec tc-up sh -c "wc -l < ${VF}"`).toString().trim()) + 1;
    LOG.length = 0; t0 = Date.now();
    const timers = [];
    // толчок: лодку сбило вбок (удар, другая лодка) - скорость в сторону, как у лодки в игре
    if (P.bump) timers.push(setTimeout(() => { const R = tb._ride; if (R) { R.vx += Math.cos(P.ba) * 0.35; R.vz += Math.sin(P.ba) * 0.35; LOG.push(`  ПОМЕХА толчок лодки ${Math.cos(P.ba).toFixed(2)},${Math.sin(P.ba).toFixed(2)}`); } }, P.bump * 1000));
    if (P.lag) { const f = () => { const t = Date.now(); while (Date.now() - t < P.lag[0]) {} timers.push(setTimeout(f, P.lag[1])); }; timers.push(setTimeout(f, P.lag[1])); }
    // след лодки: запись движения бота в лодке бесполезна (место тела не меняется) - пишем сами
    const TR = []; const trk = setInterval(() => { const bb = tb.bot, vv = bb && bb.vehicle, R = tb._ride; if (!vv) { TR.push(((Date.now() - t1) / 1000).toFixed(1) + ' без лодки'); return; } const c = (k) => bb.getControlState(k) ? k[0] : '-'; TR.push(`${((Date.now() - t1) / 1000).toFixed(1)} ${vv.position.x.toFixed(1)} ${vv.position.y.toFixed(2)} ${vv.position.z.toFixed(1)} курс ${R && R.yawDeg !== null ? Math.round(R.yawDeg) : '-'} ${c('forward')}${c('left')}${c('right')} v${R ? Math.hypot(R.vx, R.vz).toFixed(2) : '-'}${R && R.blockedAt ? ' упёрлась' : ''} ${tb.mode || ''}`); }, 500);
    let r; const t1 = Date.now();
    if (!v0) r = 'не сел в лодку';
    else { try { r = await tb.run([{ act: 'drive', x: tx, z: tz }], 'тест', 'master'); } catch (e) { r = 'ошибка: ' + e.message; } }
    timers.forEach(clearTimeout); clearInterval(trk);
    const sec = ((Date.now() - t1) / 1000).toFixed(1);
    const v = tb.bot.vehicle, p = (v || tb.bot.entity).position, d = Math.hypot(p.x - tx - 0.5, p.z - tz - 0.5);
    const fl = execSync(`docker exec tc-up sh -c "tail -n +${log0} ${VF} | grep TbAlex || true"`).toString().trim();
    const ok = !!v && v === v0 && kicks === k0 && !fl && d < 4.5 && p.y > 61.5 && +sec <= 30 && !/ошибка|выкинуло|не получилось/.test(r);
    const desc = `${sx} ${sz} -> ${tx} ${tz} (${Math.round(Math.hypot(tx - sx, tz - sz))} бл.)${P.bump ? `, толчок на ${P.bump.toFixed(1)} с` : ''}${P.lag ? `, замирания ${P.lag[0]} мс раз в ${(P.lag[1] / 1000).toFixed(1)} с` : ''}`;
    rows.push({ ok, sec });
    console.log(`${ok ? 'ДА ' : 'НЕТ'} #${n} ${sec} с | ${desc}${ok ? '' : ` | ${v ? 'в лодке' : 'БЕЗ ЛОДКИ'} у ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}, до цели ${d.toFixed(1)} | ${String(r).slice(0, 160)}${kicks > k0 ? ' | КИК: ' + kickWhy : ''}${fl ? '\n   Vulcan:\n' + fl : ''}`}`);
    // провал или медленный заезд - сохранить запись движения (последние 60 с, 4 раза в секунду): иначе её перезапишет
    if (!ok) { const L = require('path').join(__dirname, '../local/logs'), to = require('path').join(L, `stress-boat-${SEED}-${n}.move.log`); try { fs.copyFileSync(require('path').join(L, 'TbAlex.move.log'), to); console.log('   запись движения: ' + to); } catch {} }
    if (!ok || process.env.VERBOSE) { console.log('   журнал захода:'); LOG.slice(-20).forEach((l) => console.log('   ' + l)); console.log('   след лодки:'); TR.forEach((l, i) => (i % 2 === 0 || i > TR.length - 6) && console.log('   ' + l)); }
  }
  if (tb.bot.vehicle) { tb._wantOff = true; await sleep(1500); }
  rcon(`minecraft:kill ${CLEAN}`);
  const ok = rows.filter((x) => x.ok);
  console.log(`--- лодка с помехами: ${ok.length} из ${N}, время ${ok.length ? Math.min(...ok.map((x) => +x.sec)).toFixed(0) + '-' + Math.max(...ok.map((x) => +x.sec)).toFixed(0) : '-'} с, SEED=${SEED}`);
  tb.stop && tb.stop();
  process.exit(0);
})();
