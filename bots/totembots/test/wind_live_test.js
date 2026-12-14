// Подъём зарядом ветра на живом сервере (стенд tc-up, 26.3, Vulcan как на боевом). Площадка в небе (камень на y 149),
// поперёк - уступ из камня во всю ширину, другого пути наверх нет. У бота заряды; задание - встать на уступ. Каждый заход
// со случайными помехами: высота уступа (3-5 - бросок стоя, 6-7 - в прыжке, или шахта 1x1 в 5 и 7), место старта,
// иногда толчок в бок перед стартом.
// Итог - «X из N», сколько зарядов ушло, отметки Vulcan. SEED=число - повторить; node test/wind_live_test.js [заходов=10]
const { execSync } = require('child_process');
const { TotemBot } = require('../app/bot');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rcon = (c) => execSync(`docker exec tc-up rcon-cli "${c.replace(/"/g, '\\"')}"`).toString().replace(/\x1b\[[0-9;]*m/g, '').trim();
const N = +(process.argv[2] || 10), SEED = Number(process.env.SEED || Date.now() % 100000);
let st = SEED; const rnd = () => { st = (st + 0x6D2B79F5) | 0; let t = Math.imul(st ^ (st >>> 15), 1 | st); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const Y = 150;

function build(kind) {
  rcon(`fill 196 ${Y - 1} -598 220 ${Y - 1} -582 minecraft:smooth_stone`);
  rcon(`fill 196 ${Y} -598 220 ${Y + 15} -582 minecraft:air`);   // бросок в прыжке взлетает до +12
  if (/^шахта/.test(kind)) {   // шахта 1x1 в 5 или 7 бл. посреди камня, наверху площадка
    const h = +kind.slice(5) || 5;
    rcon(`fill 196 ${Y} -598 220 ${Y + h - 1} -582 minecraft:stone`); rcon(`fill 208 ${Y} -590 208 ${Y + h - 1} -590 minecraft:air`);
    return { start: [208, -590], goal: [212, Y + h, -590], h, shaft: true };
  }
  const h = kind;
  rcon(`fill 206 ${Y} -598 220 ${Y + h - 1} -582 minecraft:stone`);
  return { start: null, goal: [210, Y + h, -590], h };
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
  rcon('gamemode survival TbAlex'); rcon('effect give TbAlex minecraft:resistance 1200 4 true');
  const log0 = +execSync('docker exec tc-up sh -c "wc -l < /data/logs/latest.log"').toString().trim();
  const cnt = () => tb.bot.inventory.items().filter((i) => i.name === 'wind_charge').reduce((s, i) => s + i.count, 0);
  let ok = 0, used = 0; const times = [];
  for (let i = 1; i <= N; i++) {
    const kind = pick([3, 4, 5, 6, 7, 7, 'шахта', 'шахта7']);
    const L = build(kind);
    rcon('clear TbAlex minecraft:wind_charge'); rcon('give TbAlex minecraft:wind_charge 8'); await sleep(500);
    const [sx, sz] = L.start || [198 + Math.floor(rnd() * 6), -594 + Math.floor(rnd() * 9)];
    const sy = L.start ? Y : Y;
    for (let k = 0; k < 10; k++) { rcon(`execute in minecraft:overworld run tp TbAlex ${sx + 0.5} ${sy} ${sz + 0.5}`); await sleep(800); const p = tb.bot.entity.position; if (Math.abs(p.x - sx - 0.5) < 0.6 && Math.abs(p.z - sz - 0.5) < 0.6) break; }
    await sleep(1500);
    const push = !L.start && rnd() < 0.4;
    if (push) { const a = rnd() * Math.PI * 2; tb.bot.entity.velocity.x += Math.cos(a) * 0.4; tb.bot.entity.velocity.z += Math.sin(a) * 0.4; }
    const c0 = cnt(); LOG = [];
    let why = null; const ta = Date.now(); const [gx, gy, gz] = L.goal;
    let res; try { res = await tb.run([{ act: 'goto', x: gx, y: gy, z: gz }], 'тест', 'master'); } catch (e) { why = 'ошибка ' + e.message; }
    const p = tb.bot.entity.position;
    if (!why && (Math.hypot(p.x - gx - 0.5, p.z - gz - 0.5) > 1.6 || Math.abs(p.y - gy) > 0.6)) why = `не дошёл, стою ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)} (${String(res).slice(0, 160)})`;
    const sec = (Date.now() - ta) / 1000; times.push(sec);
    const spent = c0 - cnt(); used += spent;
    const fl = execSync(`docker exec tc-up sh -c "tail -n +${log0} /data/logs/latest.log | grep 'Vulcan\\] TbAlex' || true"`).toString().trim();
    if (!why && fl) why = 'отметки Vulcan:\n' + fl;
    if (!why) ok++;
    console.log(`${why ? 'НЕТ' : 'ДА '} ${i}: ${L.shaft ? 'шахта ' + L.h : 'уступ ' + L.h} бл., старт ${sx} ${sz}${push ? ', толчок' : ''}, ${sec.toFixed(1)} с, зарядов ${spent}${why ? ' - ' + why : ''}`);
    for (const l of (why ? LOG.slice(-20) : LOG.filter((q) => /заряд/.test(q)))) console.log('     ' + l);
  }
  rcon(`fill 196 ${Y - 1} -598 220 ${Y + 15} -582 minecraft:air`); rcon('clear TbAlex minecraft:wind_charge');   // остаток зарядов менял бы пути в других испытаниях
  console.log(`--- подъём зарядом на стенде: ${ok} из ${N}, зарядов ${used}, время ${Math.min(...times).toFixed(0)}-${Math.max(...times).toFixed(0)} с, SEED=${SEED}`);
  tb.stop && tb.stop();
  process.exit(0);
})();
