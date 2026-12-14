// Сферическое восприятие на живом боте (стенд tc-up, копия мира владельца): что тело ощущает в секретной комнате, у
// дома, в поле и когда к нему идёт животное (на стенде мирный режим - мобов нет, свинью двигаем телепортом); что уходит мозгу ([сфера], [место сейчас]) и в окно «Жизнь» (state.life.sphere); сколько мс.
// node test/sphere_live_test.js
const { execSync } = require('child_process');
const { TotemBot } = require('../app/bot');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rcon = (c) => execSync(`docker exec tc-up rcon-cli "${c.replace(/"/g, '\\"')}"`).toString().replace(/\x1b\[[0-9;]*m/g, '').trim();

(async () => {
  try { rcon('authme register TbAlex Tb12345x'); } catch {}
  rcon('forceload add 180 -610 300 -550');
  const tb = new TotemBot({ name: 'TbAlex', password: 'Tb12345x', host: '127.0.0.1', port: 25566, combat: 'off', version: process.env.TB_VERSION || '26.3', life: false });
  { const { Memory } = require('../app/memory'); const d = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tbmem-')); tb.memory = new Memory(d); }
  tb.start();
  for (let i = 0; i < 160 && !(tb.bot && tb.bot.entity && tb.bot.player); i++) await sleep(250);
  await sleep(2000);
  tb.mode = 'hold';
  rcon('gamemode survival TbAlex'); rcon('effect give TbAlex minecraft:resistance 600 4 true');
  let bad = 0;
  const at = async (name, x, y, z, want) => {
    for (let i = 0; i < 10; i++) { rcon(`execute in minecraft:overworld run tp TbAlex ${x + 0.5} ${y} ${z + 0.5}`); await sleep(1000); const p = tb.bot.entity.position; if (Math.abs(p.x - x - 0.5) < 1 && Math.abs(p.z - z - 0.5) < 1) break; }
    await sleep(2500);
    const S = tb.sphereNow(true), enc = tb.sphereEnclosed(S), life = tb.state().life;
    const ok = want(S, enc, life);
    console.log(`${ok ? 'да ' : 'НЕТ'} ${name}: закрыто ${enc}, ${Math.round(S.closed * 100)}% ближе 6 бл., небо ${Math.round(S.sky * 100)}%, ${S.ms} мс`);
    console.log('    [сфера] ' + tb.sphereText());
    console.log('    [место сейчас] ' + tb.sceneNowText());
    console.log(`    state.life.sphere: ${life && life.sphere ? `grid ${life.sphere.grid.length}, лучей ${life.sphere.rays.length}, движется ${life.sphere.moving.length}` : 'НЕТ'}`);
    if (!ok) bad++;
  };
  // секретная комната: закрыто, но не «яма» (ковры и полублоки на полу - не стены)
  await at('секретная комната', 204, 50, -579, (S, enc, life) => enc && !S.pit && life && life.sphere && life.sphere.grid.length === 4335);
  await at('в доме (метка «мой дом» внутри)', 286, 67, -574, (S, enc) => enc);
  await at('поле у дома', 270, 68, -587, (S, enc) => !enc);
  // животное идёт к боту: свинья с меткой, шаг 1 бл. раз в 0,5 с с востока
  rcon('minecraft:kill @e[tag=tbsph]');
  rcon('execute in minecraft:overworld run summon minecraft:pig 280 68 -587 {Tags:["tbsph"],NoAI:1b}');
  let S = null;
  for (let i = 0; i < 6; i++) { rcon(`minecraft:tp @e[tag=tbsph,limit=1] ${279.5 - i} 68 -586.5`); await sleep(500); S = tb.sphereNow(true); }
  console.log('    движется: ' + JSON.stringify(S.moving.slice(0, 5).map((m) => [m.name, m.x, m.z, +m.d.toFixed(1), +m.closing.toFixed(1)])));
  const z = S.moving.find((m) => m.name === 'pig' && m.closing > 0.3);
  const okz = !!z && z.closing > 1 && z.closing < 3;
  console.log(`${okz ? 'да ' : 'НЕТ'} свинья идёт к боту: ${z ? `${z.d.toFixed(1)} бл., сближение ${z.closing.toFixed(1)} бл/с, рядом через ${z.tta && z.tta.toFixed(1)} с` : 'не видно'}`);
  console.log('    [сфера] ' + tb.sphereText());
  if (!okz) bad++;
  rcon('minecraft:kill @e[tag=tbsph]');
  console.log(bad ? `НЕ ПРОШЛО: ${bad}` : 'OK 4 из 4');
  tb.stop(); setTimeout(() => process.exit(bad ? 1 : 0), 500);
})().catch((e) => { console.error(e); process.exit(2); });
