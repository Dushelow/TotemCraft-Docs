// Батут из слизи на живом сервере (стенд tc-up, 26.3, Vulcan как на боевом). Площадка в небе: высокий край (x 196-200),
// яма во всю ширину (x 201-205, дно на y 149) со слизью у дальней стены, за ней уступ ниже края (x 206-220). Перепрыгнуть
// и обойти нельзя, у бота пустой инвентарь (не построит). Каждый заход со случайными помехами: высота края, глубина
// уступа, ширина и место слизи, место старта, толчок. Итог - «X из N», отметки Vulcan.
// SEED=число - повторить; node test/bounce_live_test.js [заходов=10]
const { execSync } = require('child_process');
const { TotemBot } = require('../app/bot');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rcon = (c) => execSync(`docker exec tc-up rcon-cli "${c.replace(/"/g, '\\"')}"`).toString().replace(/\x1b\[[0-9;]*m/g, '').trim();
const N = +(process.argv[2] || 10), SEED = Number(process.env.SEED || Date.now() % 100000);
let st = SEED; const rnd = () => { st = (st + 0x6D2B79F5) | 0; let t = Math.imul(st ^ (st >>> 15), 1 | st); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const Y = 150;

function build(h, low, slime) {
  rcon(`fill 196 ${Y - 1} -598 220 ${Y + 14} -582 minecraft:air`);
  rcon(`fill 196 ${Y - 1} -598 220 ${Y - 1} -582 minecraft:smooth_stone`);
  rcon(`fill 196 ${Y} -598 200 ${Y + h - 1} -582 minecraft:smooth_stone`);
  rcon(`fill 206 ${Y} -598 220 ${Y + h - low - 1} -582 minecraft:smooth_stone`);
  for (const x of slime) rcon(`fill ${x} ${Y - 1} -598 ${x} ${Y - 1} -582 minecraft:slime_block`);
  return { top: Y + h, goal: [210, Y + h - low, -590] };
}

(async () => {
  try { rcon('authme register TbAlex Tb12345x'); } catch {}
  rcon('forceload add 180 -610 240 -550');
  const tb = new TotemBot({ name: 'TbAlex', password: 'Tb12345x', host: '127.0.0.1', port: 25566, combat: 'off', version: process.env.TB_VERSION || '26.3' });
  { const { Memory } = require('../app/memory'); const d = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tbmem-')); tb.memory = new Memory(d); }
  const t0 = Date.now(); let LOG = [];
  tb.on('log', (t) => { const l = ((Date.now() - t0) / 1000).toFixed(1).padStart(6) + ' ' + t.slice(0, 200); LOG.push(l); if (process.env.LIVE) console.log(l); });
  tb.start();
  if (process.env.DBG) tb.on('log', (t) => { if (!/батут: отскок/.test(t)) return; let k = 0; const b = tb.bot; const f = () => { const e = b.entity, P = b._navPath; console.log('   ~', k, e.position.x.toFixed(2), e.position.y.toFixed(2), e.position.z.toFixed(2), 'v', e.velocity.x.toFixed(2), e.velocity.z.toFixed(2), ['forward','back','jump','sprint','sneak'].filter((c) => b.getControlState(c)).join(','), 'yaw', e.yaw.toFixed(2), 'path', P ? P.slice(0, 3).map((q) => `${q.x},${q.y},${q.z}${q.bounce ? 'Б' : ''}`).join(' ') : '-'); if (++k < 50) setTimeout(f, 50); }; f(); });
  for (let i = 0; i < 160 && !(tb.bot && tb.bot.entity && tb.bot.player); i++) await sleep(250);
  await sleep(2000);
  try { await tb.run([{ act: 'stand' }], 'стоять', 'master'); } catch {} tb.mode = 'hold';
  rcon('gamemode survival TbAlex'); rcon('clear TbAlex'); rcon('effect give TbAlex minecraft:resistance 1200 4 true');
  const log0 = +execSync('docker exec tc-up sh -c "wc -l < /data/logs/latest.log"').toString().trim();
  let ok = 0; const times = [];
  for (let i = 1; i <= N; i++) {
    const h = pick([7, 8, 9, 10]), low = Math.ceil(h / 2) + pick([0, 1]);   // слизь возвращает ~60% высоты
    // слизь там, куда тело падает с края шагом или с разбега (3-4 клетки от края), от 1 до 3 клеток
    let x0 = pick([203, 204, 205]); const w0 = pick([1, 2, 3]); x0 = Math.min(x0, 206 - w0); if (w0 === 1) x0 = 204;   // до стены; одна клетка - только там, куда тело падает (у края и у стены не попасть с запасом)
    const slime = []; for (let k = 0; k < w0 && x0 + k <= 205; k++) slime.push(x0 + k);
    const L = build(h, low, slime);
    const sx = 197 + Math.floor(rnd() * 4), sz = -594 + Math.floor(rnd() * 9);
    for (let k = 0; k < 10; k++) { rcon(`execute in minecraft:overworld run tp TbAlex ${sx + 0.5} ${L.top} ${sz + 0.5}`); await sleep(800); const p = tb.bot.entity.position; if (Math.abs(p.x - sx - 0.5) < 0.6 && Math.abs(p.z - sz - 0.5) < 0.6 && Math.abs(p.y - L.top) < 0.6) break; }
    await sleep(1500);
    const push = rnd() < 0.4;
    if (push) { const a = rnd() * Math.PI * 2; tb.bot.entity.velocity.x += Math.cos(a) * 0.4; tb.bot.entity.velocity.z += Math.sin(a) * 0.4; }
    LOG = [];
    let why = null; const ta = Date.now(); const [gx, gy, gz] = L.goal;
    let res; try { res = await tb.run([{ act: 'goto', x: gx, y: gy, z: gz }], 'тест', 'master'); } catch (e) { why = 'ошибка ' + e.message; }
    const p = tb.bot.entity.position;
    if (!why && (Math.hypot(p.x - gx - 0.5, p.z - gz - 0.5) > 1.6 || Math.abs(p.y - gy) > 0.6)) why = `не дошёл, стою ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)} (${String(res).slice(0, 160)})`;
    const sec = (Date.now() - ta) / 1000; times.push(sec);
    const fl = execSync(`docker exec tc-up sh -c "tail -n +${log0} /data/logs/latest.log | grep 'Vulcan\\] TbAlex' || true"`).toString().trim();
    if (!why && fl) why = 'отметки Vulcan:\n' + fl;
    if (!why && !LOG.some((q) => /батут: отскок на уступ/.test(q))) why = 'дошёл не батутом';
    if (!why) ok++;
    console.log(`${why ? 'НЕТ' : 'ДА '} ${i}: край ${h}, уступ ниже на ${low}, слизь ${slime.join(',')}, старт ${sx} ${sz}${push ? ', толчок' : ''}, ${sec.toFixed(1)} с${why ? ' - ' + why : ''}`);
    for (const l of (why || sec > 8 ? LOG.slice(-25) : LOG.filter((q) => /батут/.test(q)))) console.log('     ' + l);
  }
  rcon(`fill 196 ${Y - 1} -598 220 ${Y + 14} -582 minecraft:air`);
  console.log(`--- батут на стенде: ${ok} из ${N}, время ${Math.min(...times).toFixed(0)}-${Math.max(...times).toFixed(0)} с, SEED=${SEED}`);
  tb.stop && tb.stop();
  process.exit(0);
})();
