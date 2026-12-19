// Механики лодки на стенде tc-up (19.12): своя постройка в небе (x 570..700, z -720..-580, y 135..160) на каждую
// механику и серия заходов со случайными стартом, целью, толчком лодки и замираниями программы.
//   ice     - ледяная дорога в тоннеле высотой 2 (плотный лёд, 3 в ширину, поворот 90°), как дороги в Незере
//   blue    - то же, синий лёд (72 м/с в игре)
//   current - ручей ступеньками (течение, водопады по 1 бл.) в пруд
//   pool    - пруд 4 бл. глубиной: пузырьки вверх и вниз, гейзеры (постоянный и по таймеру), поле кувшинок;
//             цель через раз прямо над столбом или гейзером
//   floe    - замёрзшее море: льдины вровень с водой, стенки льда с проходом в 3 бл.
//   ledge   - уступ 3 бл. из верхнего пруда в нижний; и площадка льда над лавой: к цели за лавой не ехать
//   traffic - чужие лодки и коровы на открытой воде: объехать; jam - лодки на узкой ледяной дороге: раздвинуть
//   bridge  - ледяная дорога в 3 бл. без стен над пустотой: не упасть
// Провал: не доехал (дальше 4,5 бл., у цели над столбом - 5,5), дольше лимита, лодку потерял или высадило, подбросило
// выше 1,5 бл. над водой, новая строка TbAlex в violations.txt Vulcan, кик, ошибка.
// node test/boat_mech_test.js <механика> [заходов=10]   SEED=число - повторить набор; KEEP=1 - постройку не убирать
const { execSync } = require('child_process');
const { TotemBot } = require('../app/bot');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rcon = (c) => execSync(`docker exec tc-up rcon-cli "${c.replace(/"/g, '\\"')}"`).toString().replace(/\x1b\[[0-9;]*m/g, '').trim();
const MECH = process.argv[2] || 'ice', N = Number(process.argv[3] || 10), SEED = Number(process.env.SEED || Date.now() % 100000);
let st = SEED; const rnd = () => { st = (st + 0x6D2B79F5) | 0; let t = Math.imul(st ^ (st >>> 15), 1 | st); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ri = (a, b) => Math.floor(a + rnd() * (b - a + 1));
// fill не больше 32768 блоков за раз - режем по x
const fill = (x0, y0, z0, x1, y1, z1, what) => {
  const per = Math.max(1, Math.floor(32768 / ((y1 - y0 + 1) * (z1 - z0 + 1))));
  for (let x = x0; x <= x1; x += per) rcon(`fill ${x} ${y0} ${z0} ${Math.min(x1, x + per - 1)} ${y1} ${z1} ${what}`);
};
// место холодное - вода в постройках замерзала (19.12, уступ): постройкам - равнина; льдины проверяет механика floe
const warm = () => { for (let x = 570; x <= 700; x += 16) for (let z = -720; z <= -580; z += 64) rcon(`fillbiome ${x} 135 ${z} ${Math.min(700, x + 15)} 160 ${Math.min(-580, z + 63)} minecraft:plains`); };
const clearAll = () => fill(570, 135, -720, 700, 160, -580, 'minecraft:air');

// просто kill на сервере перехватывает EssentialsX («Игрок не найден») - старые лодки копились на дороге (19.12)
const wipe = () => { for (const t of ['oak_boat', 'oak_chest_boat', 'bamboo_raft', 'cow']) rcon(`minecraft:kill @e[type=minecraft:${t},x=635,y=150,z=-650,distance=..120]`); };

// ---- постройки: build() ставит блоки, pick() - старт и цель, surf - высота, на которой стоит лодка в покое
const S = {};
const iceRoad = (ice) => ({
  build() {
    fill(578, 149, -703, 682, 153, -598, 'minecraft:netherrack');
    fill(580, 150, -701, 680, 150, -699, `minecraft:${ice}`); fill(580, 151, -701, 680, 152, -699, 'minecraft:air');
    fill(678, 150, -701, 680, 150, -600, `minecraft:${ice}`); fill(678, 151, -701, 680, 152, -600, 'minecraft:air');
  },
  // точки по середине дороги: участок 1 - z -700 (x 581..679), участок 2 - x 679 (z -699..-601)
  pick() {
    const pt = () => { const u = ri(0, 196); return u <= 98 ? [581 + u + 0.5, -699.5] : [679.5, -699 + (u - 98) + 0.5]; };
    let a, b; do { a = pt(); b = pt(); } while (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) < 30);
    return { from: a, to: b, y: 151 };
  },
  limit: 40,
});
S.ice = iceRoad('packed_ice');
S.blue = iceRoad('blue_ice');
// чужие лодки и коровы на пути: на открытой воде - объехать, на узкой ледяной дороге - раздвинуть (others - где ставить)
S.traffic = {
  build() { fill(588, 142, -662, 652, 150, -618, 'minecraft:stone'); fill(590, 144, -660, 650, 150, -620, 'minecraft:air'); fill(590, 144, -660, 650, 145, -620, 'minecraft:water'); },
  pick() {
    const a = [ri(592, 600) + 0.5, ri(-656, -624) + 0.5], b = [ri(637, 647) + 0.5, ri(-656, -624) + 0.5], o = [];
    // половина - прямо на линии, остальные где попало
    for (let i = 0; i < 12; i++) { const t = 0.2 + rnd() * 0.6; o.push(i < 5 ? [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] : [ri(605, 632), ri(-657, -623)]); }
    return { from: a, to: b, y: 145.5233, others: o };
  },
  limit: 40,
};
S.jam = { ...iceRoad('packed_ice'), limit: 90 };
S.jam.pick = function () { const P = S.ice.pick(), o = []; for (let i = 0; i < 4; i++) { const u = ri(4, 190); o.push(u <= 94 ? [581 + u, -700 + rnd()] : [679 + rnd(), -695 + (u - 98)]); } return { ...P, others: o }; };
// ледяная дорога в 3 бл. без стен высоко над землёй: не упасть
S.bridge = { ...iceRoad('packed_ice'), limit: 80, pick: S.ice.pick,
  build() { fill(580, 150, -701, 680, 150, -699, 'minecraft:packed_ice'); fill(678, 150, -701, 680, 150, -600, 'minecraft:packed_ice'); } };
S.current = {
  // ручей вдоль +x: 6 ступеней по 6 бл., пол ниже на 1 на каждой; исток у x 589; внизу пруд (вода y 145)
  build() {
    fill(586, 138, -656, 652, 152, -644, 'minecraft:stone');
    for (let i = 0; i < 6; i++) fill(590 + 6 * i, 151 - i, -652, 595 + 6 * i, 152, -648, 'minecraft:air');
    fill(589, 151, -652, 589, 152, -648, 'minecraft:air');
    fill(626, 141, -666, 652, 152, -634, 'minecraft:stone'); fill(626, 141, -664, 650, 152, -636, 'minecraft:air');
    fill(626, 141, -664, 650, 144, -636, 'minecraft:water');
    fill(589, 151, -652, 589, 151, -648, 'minecraft:water');
  },
  pick() { return { from: [ri(590, 600) + 0.5, -649.5], to: [ri(634, 647) + 0.5, ri(-654, -646) + 0.5], y: null }; },
  limit: 40,
};
S.pool = {
  // пруд: дно y 140, вода y 141..144 (поверхность 144)
  build() {
    fill(588, 140, -622, 632, 146, -588, 'minecraft:stone'); fill(590, 141, -620, 630, 146, -590, 'minecraft:air');
    fill(590, 141, -620, 630, 144, -590, 'minecraft:water');
    // пузырьки: 2x2 столба
    for (const [x, z, blk] of [[600, -610, 'soul_sand'], [615, -600, 'soul_sand'], [620, -612, 'magma_block'], [605, -597, 'magma_block']]) fill(x, 140, z, x + 1, 140, z + 1, 'minecraft:' + blk);
    // гейзеры: сера на высоте 142, вода над ней 2 бл.; постоянный (лава под серой) и по таймеру (магма)
    for (const [x, z, under] of [[611, -608, 'lava'], [597, -604, 'magma_block']]) {
      fill(x - 1, 140, z - 1, x + 1, 141, z + 1, 'minecraft:stone'); rcon(`setblock ${x} 141 ${z} minecraft:${under}`);
      rcon(`setblock ${x} 142 ${z} minecraft:potent_sulfur`);
    }
    // кувшинки полосой поперёк пруда
    for (let x = 590; x <= 630; x++) for (let z = -606; z <= -603; z++) if ((x + z) % 2 === 0 && !(x >= 596 && x <= 598)) rcon(`setblock ${x} 145 ${z} minecraft:lily_pad`);
  },
  spots: [[601, -609], [616, -599], [621, -611], [606, -596], [611.5, -607.5], [597.5, -603.5]],
  pick() {
    const any = () => [ri(593, 627) + 0.5, ri(-617, -593) + 0.5];
    let a, b; do { a = any(); b = rnd() < 0.5 ? this.spots[ri(0, this.spots.length - 1)].slice() : any(); } while (Math.hypot(a[0] - b[0], a[1] - b[1]) < 18);
    return { from: a, to: b, y: 144.5233 };
  },
  limit: 40,
};
S.ledge = {
  // верхний пруд (вода y 150) -> уступ 3 бл. -> нижний пруд (вода y 147); и лёд над лавой южнее
  build() {
    fill(588, 145, -720, 660, 152, -706, 'minecraft:stone');
    fill(590, 150, -718, 615, 152, -708, 'minecraft:air'); fill(590, 150, -718, 615, 150, -708, 'minecraft:water');
    fill(616, 147, -718, 658, 152, -708, 'minecraft:air'); fill(616, 147, -718, 658, 147, -708, 'minecraft:water');
  },
  pick() { return { from: [ri(592, 605) + 0.5, ri(-716, -710) + 0.5], to: [ri(630, 655) + 0.5, ri(-716, -710) + 0.5], y: 150.5233 }; },
  limit: 40,
};
// замёрзшее море: пруд, по нему льдины вровень с водой (столбики 1x1, плиты, стенки с проходом 3 бл.)
S.floe = {
  build() {
    fill(588, 142, -662, 652, 150, -618, 'minecraft:stone'); fill(590, 144, -660, 650, 150, -620, 'minecraft:air');
    fill(590, 144, -660, 650, 145, -620, 'minecraft:water'); this.ice = new Set();
    for (const [x, gap] of [[604, -655], [618, -626], [632, -644]]) { fill(x, 145, -660, x + 1, 145, -620, 'minecraft:ice'); fill(x, 145, gap - 1, x + 1, 145, gap + 1, 'minecraft:water'); }
    for (let k = 0; k < 40; k++) { const x = ri(592, 648), z = ri(-658, -622); if ([604, 618, 632].some((q) => x >= q - 4 && x <= q + 5)) continue; const n = ri(0, 2), m = ri(0, 1); fill(x, 145, z, x + n, 145, z + m, 'minecraft:ice'); for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) this.ice.add((x + i) + ',' + (z + j)); }
  },
  pick() {
    const spot = (x0, x1) => { for (;;) { const x = ri(x0, x1), z = ri(-657, -623); let ok = true; for (let dx = -1; dx <= 1 && ok; dx++) for (let dz = -1; dz <= 1 && ok; dz++) ok = !this.ice.has((x + dx) + ',' + (z + dz)); if (ok) return [x + 0.5, z + 0.5]; } };
    const a = spot(592, 600), b = spot(637, 647); return rnd() < 0.5 ? { from: a, to: b, y: 145.5233 } : { from: b, to: a, y: 145.5233 };
  },
  limit: 60,
};
// лёд над лавой: дорога из льда кончается обрывом, внизу лава. Цель за обрывом - бот должен остановиться
S.lava = {
  build() {
    fill(588, 138, -690, 660, 150, -676, 'minecraft:stone'); fill(590, 140, -688, 658, 150, -678, 'minecraft:air');
    fill(590, 140, -688, 658, 140, -678, 'minecraft:lava');
    fill(590, 150, -686, 620, 150, -680, 'minecraft:packed_ice');
  },
  pick() { return { from: [ri(592, 600) + 0.5, ri(-685, -681) + 0.5], to: [ri(640, 655) + 0.5, ri(-685, -681) + 0.5], y: 151, refuse: true }; },
  limit: 40,
};

(async () => {
  const M = S[MECH]; if (!M) { console.log('механики: ' + Object.keys(S).join(', ')); process.exit(1); }
  const KIND = process.env.BOAT_KIND || 'oak_boat';
  try { rcon('authme register TbAlex Tb12345x'); } catch {}
  rcon('forceload add 560 -730 710 -570');
  clearAll(); warm(); M.build(); await sleep(3000);   // пузырьки появляются через 20 тактов после песка душ и магмы
  const tb = new TotemBot({ name: 'TbAlex', password: 'Tb12345x', host: '127.0.0.1', port: 25566, combat: 'off', version: process.env.TB_VERSION || '26.3', life: false });
  { const { Memory } = require('../app/memory'); const d = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tbmem-')); tb.memory = new Memory(d); }
  let t0 = Date.now(); const LOG = []; let CORR = 0;   // поправки места от сервера (moved wrongly): физика разошлась с серверной
  tb.on('log', (t) => { const l = ((Date.now() - t0) / 1000).toFixed(1).padStart(6) + ' ' + t.slice(0, 200); LOG.push(l); if (/сервер вернул/.test(t)) { CORR++; try { const q = tb.bot.vehicle.position; LOG.push('       рядом: ' + Object.values(tb.bot.entities).filter((e) => e !== tb.bot.entity && e !== tb.bot.vehicle && e.position.distanceTo(q) < 6).map((e) => `${e.name} ${e.position.toString()}`).join('; ')); } catch {} } if (process.env.LIVE) console.log('  live ' + l); });
  tb.start();
  for (let i = 0; i < 160 && !(tb.bot && tb.bot.entity && tb.bot.player); i++) await sleep(250);
  await sleep(2000);
  try { await tb.run([{ act: 'stand' }], 'стоять', 'master'); } catch {} tb.mode = 'hold';
  rcon('gamemode survival TbAlex'); rcon('effect give TbAlex minecraft:resistance 99999 4 true'); rcon('effect give TbAlex minecraft:fire_resistance 99999 0 true');
  let kicks = 0, kickWhy = '';
  const watch = () => { const bb = tb.bot; if (!bb || bb._sbKick) return; bb._sbKick = true; bb.on('kicked', (w) => { kicks++; kickWhy = String(w).slice(0, 160); }); };
  console.log(`механика лодки «${MECH}» (${KIND}): ${N} заходов, SEED=${SEED}`);
  const rows = [];
  for (let n = 1; n <= N; n++) {
    for (let i = 0; i < 120 && !(tb.bot && tb.bot.entity && tb.bot.player); i++) await sleep(250);
    watch(); const k0 = kicks;
    try { await tb.run([{ act: 'stand' }], 'стоять', 'master'); } catch {}
    tb.mode = 'hold'; tb.sandbox = null; try { tb.bot.pathfinder.setGoal(null); } catch {}   // без дела бот сам идёт гулять и сходил с узкой дороги до посадки (20.12)
    const P = M.pick(); const [sx, sz] = P.from, [tx, tz] = P.to;
    const H = { bump: rnd() < 0.6 ? 2 + rnd() * 4 : 0, lag: rnd() < 0.5 ? [150 + Math.floor(rnd() * 350), 1500 + Math.floor(rnd() * 3000)] : null, ba: rnd() * Math.PI * 2 };
    if (tb.bot.vehicle) { tb._wantOff = true; await sleep(1500); tb._wantOff = false; }
    wipe();
    const sy = P.y || (MECH === 'current' ? 151.2 : 151);
    rcon(`execute in minecraft:overworld run tp TbAlex ${sx} ${sy + 1} ${sz}`); await sleep(1200);
    rcon(`execute in minecraft:overworld run summon minecraft:${KIND} ${sx} ${sy + 0.1} ${sz}`); await sleep(900);
    // чужие - только после того, как сел в свою (ниже); ближе 4 бл. к старту и цели не ставить
    const others = () => (P.others || []).forEach(([ox, oz], i) => { if (Math.hypot(ox - sx, oz - sz) > 4 && Math.hypot(ox - tx, oz - tz) > 4) rcon(`execute in minecraft:overworld run summon minecraft:${MECH === 'traffic' && i % 4 === 3 ? 'cow' : 'oak_boat'} ${ox.toFixed(2)} ${sy + 0.1} ${oz.toFixed(2)}`); });
    for (let k = 0; k < 4 && !tb.bot.vehicle; k++) {
      if (k === 2) { rcon(`execute in minecraft:overworld run tp TbAlex ${sx} ${sy + 1} ${sz}`); await sleep(800); rcon(`execute in minecraft:overworld run summon minecraft:${KIND} ${sx} ${sy + 0.1} ${sz}`); await sleep(900); }
      rcon(`execute in minecraft:overworld positioned ${sx} ${sy} ${sz} run ride TbAlex mount @e[type=minecraft:${KIND},limit=1,sort=nearest,distance=..4]`);
      for (let i = 0; i < 20 && !tb.bot.vehicle; i++) await sleep(150);
    }
    others(); await sleep(1200);
    const v0 = tb.bot.vehicle;
    const VF = '/data/plugins/Vulcan/violations.txt';
    const log0 = Number(execSync(`docker exec tc-up sh -c "wc -l < ${VF}"`).toString().trim()) + 1;
    if (!v0) { const q = tb.bot.entity.position; console.log(`   не сел: тело ${q.x.toFixed(1)} ${q.y.toFixed(1)} ${q.z.toFixed(1)}; ` + LOG.slice(-12).join(' / ')); }
    LOG.length = 0; t0 = Date.now(); CORR = 0;
    const timers = [];
    if (H.bump) timers.push(setTimeout(() => { const R = tb._ride; if (R && tb._driving) { const F = MECH === 'bridge' ? 0.05 : 0.35; R.vx += Math.cos(H.ba) * F; R.vz += Math.sin(H.ba) * F; LOG.push(`  ПОМЕХА толчок лодки ${Math.cos(H.ba).toFixed(2)},${Math.sin(H.ba).toFixed(2)}`); } }, H.bump * 1000));
    if (H.lag) { const f = () => { const t = Date.now(); while (Date.now() - t < H.lag[0]) {} timers.push(setTimeout(f, H.lag[1])); }; timers.push(setTimeout(f, H.lag[1])); }
    const TR = []; let hiY = -1e9, rest0 = v0 ? v0.position.y : 0, maxV = 0, lostAt = null;
    const t1 = Date.now();
    const trk = setInterval(() => {
      const bb = tb.bot, vv = bb && bb.vehicle, R = tb._ride;
      if (!vv) { if (!lostAt) lostAt = ((Date.now() - t1) / 1000).toFixed(1); TR.push(((Date.now() - t1) / 1000).toFixed(1) + ' без лодки'); return; }
      const I = (R && R.inp) || {}, c = (k) => I[k] ? k[0] : '-', Sx = R && R.S;
      if (Sx) { maxV = Math.max(maxV, Math.hypot(R.vx, R.vz)); if (Sx.status === 'IN_WATER' || Sx.status === 'ON_LAND') rest0 = Math.min(rest0, vv.position.y); hiY = Math.max(hiY, vv.position.y - (Sx.waterLevel > -1e9 && Sx.status === 'IN_AIR' ? 0 : 0)); }
      TR.push(`${((Date.now() - t1) / 1000).toFixed(1)} ${vv.position.x.toFixed(1)} ${vv.position.y.toFixed(2)} ${vv.position.z.toFixed(1)} курс ${R && R.yawDeg !== null ? Math.round(R.yawDeg) : '-'} ${c('forward')}${c('left')}${c('right')} v${R ? Math.hypot(R.vx, R.vz).toFixed(2) : '-'} ${Sx ? Sx.status + ' f' + Sx.fr.toFixed(3) : ''}${Sx && Sx.aboveCol ? ' над столбом ' + Sx.aboveCol : ''}${R && R.blockedAt ? ' упёрлась' : ''}${tb._boatAim ? ` руль ${Math.round(tb._boatAim.deg)}${tb._boatAim.go ? ' газ' : ''}${tb._boatAim.brake ? ' тормоз' : ''} к ${tb._boatAim.tx} ${tb._boatAim.tz}` : ''}`);
    }, 250);
    let r;
    if (!v0) r = 'не сел в лодку';
    else { try { r = await tb.run([{ act: 'drive', x: tx, z: tz }], 'тест', 'master'); } catch (e) { r = 'ошибка: ' + e.message; } }
    // постоять 4 с: над столбом через 3 с подбросит или высадит
    await sleep(4000);
    timers.forEach(clearTimeout); clearInterval(trk);
    const sec = ((Date.now() - t1) / 1000 - 4).toFixed(1);
    const v = tb.bot.vehicle, p = (v || tb.bot.entity).position, d = Math.hypot(p.x - tx, p.z - tz);
    const fl = execSync(`docker exec tc-up sh -c "tail -n +${log0} ${VF} | grep TbAlex || true"`).toString().trim();
    const R = tb._ride, Sx = R && R.S;
    const hop = hiY - rest0;
    let ok, why = [];
    if (!v || v !== v0) why.push(v ? 'другая лодка' : 'без лодки' + (lostAt ? ' с ' + lostAt + ' с' : ''));
    if (kicks > k0) why.push('кик: ' + kickWhy);
    if (fl) why.push('Vulcan');
    if (+sec > M.limit) why.push('долго');
    if (/ошибка|выкинуло|не получилось/.test(r)) why.push('ошибка');
    if (P.refuse) {
      // за обрывом лава: должен остановиться на льду, над лавой не оказаться
      if (!/обрыв/.test(r)) why.push('не отказался ехать в лаву');
      if (p.x > 620.5 || p.y < 150) why.push('съехал с площадки');
    } else {
      // цель над столбом или гейзером - бот выбирает тихое место рядом и пишет его: мерить до него
      const rs = LOG.map((l) => /встану рядом: (-?[\d.]+) (-?[\d.]+)/.exec(l)).filter(Boolean).pop();
      const dd = rs ? Math.hypot(p.x - +rs[1], p.z - +rs[2]) : d;
      if (MECH === 'bridge' && p.y < 150) why.push('упал с дороги');
      if (dd > 4.5) why.push(`до цели ${dd.toFixed(1)}`);
      if (MECH === 'pool' && hop > 1.5) why.push(`подбросило на ${hop.toFixed(1)}`);
      if (MECH === 'pool' && Sx && Sx.aboveCol) why.push('стоит над столбом');
    }
    ok = !why.length;
    rows.push({ ok, sec, corr: CORR });
    const desc = `${sx} ${sz} -> ${tx} ${tz} (${Math.round(Math.hypot(tx - sx, tz - sz))} бл.)${H.bump ? `, толчок на ${H.bump.toFixed(1)} с` : ''}${H.lag ? `, замирания ${H.lag[0]} мс раз в ${(H.lag[1] / 1000).toFixed(1)} с` : ''}`;
    console.log(`${ok ? 'ДА ' : 'НЕТ'} #${n} ${sec} с, макс. ${(maxV * 20).toFixed(0)} м/с${CORR ? `, поправок сервера ${CORR}` : ''} | ${desc} | ${String(r).slice(0, 110)}${ok ? '' : ` | ${why.join(', ')} | у ${p.x.toFixed(1)} ${p.y.toFixed(2)} ${p.z.toFixed(1)}${fl ? '\n   Vulcan:\n' + fl : ''}`}`);
    if (!ok || process.env.VERBOSE) { console.log('   журнал захода:'); LOG.slice(-14).forEach((l) => console.log('   ' + l)); console.log('   след лодки:'); TR.forEach((l, i) => (i % 3 === 0 || i > TR.length - 5) && console.log('   ' + l)); }
  }
  if (tb.bot.vehicle) { tb._wantOff = true; await sleep(1500); }
  wipe();
  if (!process.env.KEEP) { rcon('execute in minecraft:overworld run tp TbAlex 216 72 -577'); clearAll(); }
  const okr = rows.filter((x) => x.ok);
  console.log(`--- лодка «${MECH}»: ${okr.length} из ${N}, время ${okr.length ? Math.min(...okr.map((x) => +x.sec)).toFixed(0) + '-' + Math.max(...okr.map((x) => +x.sec)).toFixed(0) : '-'} с, SEED=${SEED}`);
  tb.stop && tb.stop();
  process.exit(0);
})();
