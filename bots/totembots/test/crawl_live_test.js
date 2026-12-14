// Лаз ползком на живом сервере (стенд tc-up, 26.3, Vulcan как на боевом). Площадка в небе над копией мира (камень на
// y 149, как у проверки уворота), стена из камня поперёк, в ней лаз в 1 блок с люками над входом и выходом. Бот идёт
// на другую сторону и обратно. Каждый заход со случайными помехами: форма лаза (прямой, с поворотом, вприсядку),
// положение и сторона ребра каждого люка, место старта. Итог - «X из N», время и отметки Vulcan.
// SEED=число - повторить набор; node test/crawl_live_test.js [заходов=10]. Площадку после себя убирает.
const { execSync } = require('child_process');
const { TotemBot } = require('../app/bot');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rcon = (c) => execSync(`docker exec tc-up rcon-cli "${c.replace(/"/g, '\\"')}"`).toString().replace(/\x1b\[[0-9;]*m/g, '').trim();
const N = +(process.argv[2] || 10), SEED = Number(process.env.SEED || Date.now() % 100000);
let st = SEED; const rnd = () => { st = (st + 0x6D2B79F5) | 0; let t = Math.imul(st ^ (st >>> 15), 1 | st); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

const Y = 150, X0 = 205, X1 = 211, Z = -590;   // ноги на 150; стена x 205..211
function build(shape, h0, h1) {
  rcon(`fill 196 ${Y - 1} -598 220 ${Y - 1} -582 minecraft:smooth_stone`);
  rcon(`fill 196 ${Y} -598 220 ${Y + 3} -582 minecraft:air`);
  rcon(`fill ${X0} ${Y} -598 ${X1} ${Y + 2} -582 minecraft:stone`);
  const cells = shape === 'поворот' ? [[X0, Z], [206, Z], [207, Z], [208, Z], [208, Z + 1], [208, Z + 2], [209, Z + 2], [210, Z + 2], [X1, Z + 2]]
    : Array.from({ length: X1 - X0 + 1 }, (_, i) => [X0 + i, Z]);
  if (shape === 'вприсядку') { for (const [x, z] of cells) { rcon(`setblock ${x} ${Y} ${z} minecraft:air`); rcon(`setblock ${x} ${Y + 1} ${z} minecraft:stone_slab[type=top]`); } return cells; }
  for (const [x, z] of cells) rcon(`setblock ${x} ${Y} ${z} minecraft:air`);
  const [ax, az] = cells[0], [bx, bz] = cells[cells.length - 1];
  rcon(`setblock ${ax} ${Y + 1} ${az} minecraft:oak_trapdoor[half=bottom,facing=${h0.facing},open=${h0.open}]`);
  rcon(`setblock ${bx} ${Y + 1} ${bz} minecraft:oak_trapdoor[half=bottom,facing=${h1.facing},open=${h1.open}]`);
  return cells;
}

(async () => {
  try { rcon('authme register TbAlex Tb12345x'); } catch {}
  rcon('forceload add 180 -610 240 -550');
  const tb = new TotemBot({ name: 'TbAlex', password: 'Tb12345x', host: '127.0.0.1', port: 25566, combat: 'off', version: process.env.TB_VERSION || '26.3' });
  { const { Memory } = require('../app/memory'); const d = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tbmem-')); tb.memory = new Memory(d); }
  const t0 = Date.now(); let LOG = [];
  tb.on('log', (t) => { const l = ((Date.now() - t0) / 1000).toFixed(1).padStart(6) + ' ' + t.slice(0, 200); LOG.push(l); if (process.env.LIVE) console.log(l); });
  tb.start();
  for (let i = 0; i < 160 && !(tb.bot && tb.bot.entity && tb.bot.player); i++) await sleep(250);
  await sleep(2000);
  try { await tb.run([{ act: 'stand' }], 'стоять', 'master'); } catch {} tb.mode = 'hold';
  rcon('gamemode survival TbAlex'); rcon('clear TbAlex');   // пустой инвентарь: с зарядами ветра бот перелетает стену (14.12)
  rcon('effect give TbAlex minecraft:resistance 1200 4 true');
  const log0 = +execSync('docker exec tc-up sh -c "wc -l < /data/logs/latest.log"').toString().trim();
  // рост тела по тактам: лёг ли (0,6) и сколько тактов полз
  let low = 0; tb.bot.on('physicsTick', () => { if (tb.bot.entity && tb.bot.entity.height < 0.7) low++; });
  if (process.env.DBG) {
    tb.bot.on('path_update', (r) => console.log('  path_update', r.status, r.visitedNodes, (r.path || []).slice(0, 12).map((m) => `${m.x},${m.z}${m.crawl ? 'п' : ''}`).join(' '), JSON.stringify(tb.bot.pathfinder.movements._navFallback || null)));
    tb.bot.on('path_reset', (why) => console.log('  path_reset', why, tb.bot.entity.position.toString()));
  }
  if (process.env.DBG) {
    let k = 0, fm = 0; tb.bot.on('forcedMove', () => fm++);
    tb.bot.on('physicsTick', () => { const e = tb.bot.entity; if (!e || ++k % 5 || e.position.x < 204 || e.position.x > 213) return; const c = ['forward', 'back', 'sprint', 'jump', 'sneak'].filter((q) => tb.bot.getControlState(q)).join(','); console.log(`  такт ${e.position.x.toFixed(2)} ${e.position.y.toFixed(2)} ${e.position.z.toFixed(2)} v ${e.velocity.x.toFixed(3)} ${e.velocity.z.toFixed(3)} рост ${e.height} кл ${c} упор ${e.isCollidedHorizontally} путь ${tb.bot.pathfinder.isMoving()} [0] ${(tb.bot._navPath || [])[0] ? tb.bot._navPath[0].x + ',' + tb.bot._navPath[0].z : '-'} fm ${fm} yaw ${e.yaw.toFixed(2)}`); });
  }
  let ok = 0; const times = [];
  for (let i = 1; i <= N; i++) {
    const shape = pick(['прямой', 'прямой', 'поворот', 'вприсядку']);
    const h0 = { open: pick([true, false]), facing: pick(['west', 'north', 'south']) }, h1 = { open: pick([true, false]), facing: pick(['east', 'north', 'south']) };
    build(shape, h0, h1);
    const sx = 198 + Math.floor(rnd() * 5), sz = -594 + Math.floor(rnd() * 9);
    for (let k = 0; k < 10; k++) { rcon(`execute in minecraft:overworld run tp TbAlex ${sx + 0.5} ${Y} ${sz + 0.5}`); await sleep(800); const p = tb.bot.entity.position; if (Math.abs(p.x - sx - 0.5) < 0.6 && Math.abs(p.z - sz - 0.5) < 0.6) break; }
    await sleep(1500);
    LOG = []; low = 0;
    let why = null; const ta = Date.now();
    for (const [tx, tz, name] of [[215, -590, 'туда'], [200, -590, 'обратно']]) {
      if (process.env.DBG) { const { goals } = require('mineflayer-pathfinder'); const pr = tb.pathNow(new goals.GoalNear(tx, Y, tz, 1), 3000); console.log('  путь заранее:', pr.status, (pr.path || []).map((m) => `${m.x},${m.z}${m.crawl ? 'п' : ''}`).join(' ')); }
      let res; try { res = await tb.run([{ act: 'goto', x: tx, y: Y, z: tz }], 'тест', 'master'); } catch (e) { why = `${name}: ошибка ${e.message}`; break; }
      const p = tb.bot.entity.position;
      if (Math.hypot(p.x - tx - 0.5, p.z - tz - 0.5) > 1.6 || Math.abs(p.y - Y) > 0.6) { why = `${name}: не дошёл, стою ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)} (${String(res).slice(0, 200)})`; break; }
    }
    const sec = (Date.now() - ta) / 1000; times.push(sec);
    const fl = execSync(`docker exec tc-up sh -c "tail -n +${log0} /data/logs/latest.log | grep 'Vulcan\\] TbAlex' || true"`).toString().trim();
    if (!why && fl) why = 'отметки Vulcan:\n' + fl;
    if (!why && shape !== 'вприсядку' && low < 20) why = `не ложился (лёжа ${low} тактов)`;
    if (!why) ok++;
    console.log(`${why ? 'НЕТ' : 'ДА '} ${i}: ${shape}, люк входа ${h0.open ? 'откр' : 'закр'} ${h0.facing}, выхода ${h1.open ? 'откр' : 'закр'} ${h1.facing}, старт ${sx} ${sz}, ${sec.toFixed(1)} с, лёжа ${low} тактов${why ? ' - ' + why : ''}`);
    if (why && process.env.VERBOSE !== '0') for (const l of LOG.slice(-25)) console.log('     ' + l);
  }
  rcon(`fill 196 ${Y - 1} -598 220 ${Y + 3} -582 minecraft:air`);
  console.log(`--- лаз на стенде: прошёл ${ok} из ${N}, время ${Math.min(...times).toFixed(0)}-${Math.max(...times).toFixed(0)} с, SEED=${SEED}`);
  tb.stop && tb.stop();
  process.exit(0);
})();
