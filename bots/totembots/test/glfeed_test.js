// Данные «Жизни» на видеокарте (glfeed.js) без сервера (29.11): мир 4x4 чанка (пол, стена, фонарь, факел, мак, вода),
// блоки вокруг бота - сколько всего времени и сколько самый долгий кусок (бот не должен ждать дольше ~5 мс подряд),
// формы в палитре, камера и кто рядом. Запуск (нужен Electron - nativeImage для текстур): npx electron test/glfeed_test.js
const { app } = require('electron');
app.whenReady().then(async () => {
  const reg = require('prismarine-registry')('1.21.4'), Chunk = require('prismarine-chunk')(reg), { Vec3 } = require('vec3');
  const cols = new Map();
  for (let cx = 0; cx < 4; cx++) for (let cz = 0; cz < 4; cz++) {
    const col = new Chunk({ minY: -64, worldHeight: 384 });
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) { for (let y = 40; y < 64; y++) col.setBlockStateId(new Vec3(x, y, z), reg.blocksByName[y === 63 ? 'grass_block' : 'stone'].defaultState); for (let y = 64; y < 80; y++) col.setSkyLight(new Vec3(x, y, z), 15); }
    cols.set(cx + ',' + cz, col);
  }
  const put = (x, y, z, n) => cols.get((x >> 4) + ',' + (z >> 4)).setBlockStateId(new Vec3(x & 15, y, z & 15), reg.blocksByName[n].defaultState);
  for (let x = 20; x < 40; x++) for (let y = 64; y < 67; y++) put(x, y, 20, 'oak_planks');
  put(30, 64, 26, 'lantern'); put(31, 64, 26, 'torch'); put(32, 64, 26, 'poppy'); put(33, 63, 26, 'water');
  const bot = {
    registry: reg, game: { dimension: 'overworld' }, time: { timeOfDay: 6000 },
    world: { getColumn: (cx, cz) => cols.get(cx + ',' + cz) || null },
    entity: { position: new Vec3(32, 64, 32), yaw: 0, pitch: 0 }, entities: {},
  };
  bot.entities[1] = bot.entity;
  bot.entities[2] = { id: 2, type: 'player', username: 'Odin', name: 'player', position: new Vec3(34.5, 64, 30.5), height: 1.8, width: 0.6, yaw: 1 };
  const { GlFeed } = require('../app/glfeed');
  const feed = new GlFeed(null);
  await feed.region('warm', { bot });   // первый раз грузится библиотека форм блоков (разово при запуске окна)
  // самый долгий кусок работы подряд: замер промежутков между setImmediate
  let worst = 0, last = performance.now(), on = true;
  const watch = () => { const n = performance.now(); worst = Math.max(worst, n - last); last = n; if (on) setImmediate(watch); };
  setImmediate(watch);
  const t0 = performance.now();
  const r = await feed.region('t', { bot });
  const ms = performance.now() - t0; on = false;
  const pal = Object.fromEntries(r.pal.map((p) => [p.n, p.k]));
  const cam = feed.cam({ bot });
  console.log(`блоки ${r.sx}x${r.sy}x${r.sz}: всего ${Math.round(ms)} мс, самый долгий кусок ${worst.toFixed(1)} мс; палитра ${r.pal.length}: lantern=${pal.lantern} torch=${pal.torch} poppy=${pal.poppy} water=${pal.water}; камера: ${cam.ents.map((e) => e.n).join(',')}`);
  const ok = worst < 8 && pal.lantern === 'shape' && pal.torch === 'cross' && pal.water === 'water' && cam.ents.some((e) => e.n === 'Odin');
  console.log(ok ? 'OK' : 'ОШИБКА');
  app.exit(ok ? 0 : 1);
});
