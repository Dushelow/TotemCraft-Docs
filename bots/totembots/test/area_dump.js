// Снять блоки области с копии мира на стенде в файл (для разбора секреток). node test/area_dump.js x1 y1 z1 x2 y2 z2 файл.json
const { execSync } = require('child_process');
const { TotemBot } = require('../app/bot');
const fs = require('fs');
const rcon = (c) => execSync(`docker exec tc-up rcon-cli "${c}"`).toString().replace(/\x1b\[[0-9;]*m/g, '').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [x1, y1, z1, x2, y2, z2] = process.argv.slice(2, 8).map(Number), out = process.argv[8];
(async () => {
  const tb = new TotemBot({ name: 'TbAlex', password: 'Tb12345x', host: '127.0.0.1', port: 25566, combat: 'off' });
  tb.start(); await new Promise((r) => tb.once('event', r)); await sleep(1500);
  rcon('gamemode spectator TbAlex');
  rcon(`execute in minecraft:overworld run tp TbAlex ${(x1 + x2) / 2} ${Math.max(y1, y2) + 5} ${(z1 + z2) / 2}`); await sleep(5000);
  const b = tb.bot, { Vec3 } = require('vec3'), blocks = {};
  for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) {
    const k = b.blockAt(new Vec3(x, y, z)); if (!k) { blocks[`${x},${y},${z}`] = '?'; continue; } if (k.name === 'air' || k.name === 'cave_air') continue;
    const p = k.getProperties(); blocks[`${x},${y},${z}`] = Object.keys(p).length ? [k.name, p] : k.name;
  }
  fs.writeFileSync(out, JSON.stringify(blocks)); console.log('блоков:', Object.keys(blocks).length);
  rcon('gamemode survival TbAlex'); tb.stop && tb.stop(); process.exit(0);
})();
