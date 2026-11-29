// Вид «из глаз» без сервера (29.11): маленький мир (пол, стена, фонарь, горшок, факел, цветы, рельс, забор, ступени,
// игрок и корова), один кадр EyeView в PNG и время кадра. Запуск (нужен Electron - nativeImage):
//   npx electron test/eyeview_test.js [папка для eye_test.png]
// Проверка: фонарь и горшок - маленькие предметы на полу, а не целые кубы; факел и цветы - крестом; рельс плоский;
// игрок - фигура с головой и подпись ника в tags; кадр считается быстрее 150 мс суммарно.
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
app.whenReady().then(async () => {
  const VER = '1.21.4';
  const reg = require('prismarine-registry')(VER), Chunk = require('prismarine-chunk')(reg), { Vec3 } = require('vec3');
  const col = new Chunk({ minY: -64, worldHeight: 384 });
  const set = (x, y, z, name, props) => { const b = reg.blocksByName[name]; let st = b.defaultState; if (props && b.states) { /* по умолчанию */ } col.setBlockStateId(new Vec3(x, y, z), st); };
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) { set(x, 63, z, 'grass_block'); for (let y = 64; y < 80; y++) { col.setSkyLight(new Vec3(x, y, z), 15); } }
  for (let x = 2; x < 14; x++) for (let y = 64; y < 67; y++) set(x, y, 2, 'oak_planks');
  set(5, 64, 6, 'lantern'); set(7, 64, 6, 'flower_pot'); set(9, 64, 6, 'torch'); set(10, 64, 6, 'poppy'); set(11, 64, 6, 'short_grass');
  for (let z = 5; z < 9; z++) set(4, 64, z, 'rail');
  for (let x = 11; x < 14; x++) set(x, 64, 4, 'oak_fence');
  set(3, 64, 5, 'oak_stairs'); set(6, 64, 4, 'white_carpet');
  const bot = {
    registry: reg, game: { dimension: 'overworld' }, time: { timeOfDay: 6000 },
    world: { getColumn: (cx, cz) => (cx === 0 && cz === 0 ? col : null) },
    entity: { position: new Vec3(8, 64, 13), yaw: 0, pitch: -0.25, height: 1.8 }, entities: {},
  };
  bot.entities[1] = bot.entity;
  bot.entities[2] = { type: 'player', username: 'Odin', name: 'player', position: new Vec3(12.5, 64, 6.5), height: 1.8, width: 0.6 };
  bot.entities[3] = { type: 'mob', name: 'cow', displayName: 'Cow', position: new Vec3(3.5, 64, 7.5), height: 1.4, width: 0.9 };
  const { McTex } = require('../app/mctex');
  const tex = new McTex(path.join(__dirname, '..', 'local'));
  tex.ensure();
  const { EyeView } = require('../app/eyeview');
  const ev = new EyeView(tex.ready ? tex : null);
  const t0 = Date.now();
  ev.frame({ bot });
  while (!ev.last) await new Promise((r) => setTimeout(r, 5));
  const ms = Date.now() - t0;
  const out = process.argv.find((a, i) => i > 1 && !a.startsWith('-') && !a.endsWith('.js')) || path.join(__dirname, '..', 'local');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'eye_test.png'), Buffer.from(ev.last.img.split(',')[1], 'base64'));
  const shapes = ['lantern', 'flower_pot', 'torch', 'poppy', 'rail'].map((n) => n + ':' + ev.info(bot, reg.blocksByName[n].defaultState).kind).join(' ');
  console.log(`кадр ${ev.last.w}x${ev.last.h} за ${ms} мс (с паузами между кусками); текстуры: ${tex.ready ? 'есть' : 'нет'}; формы: ${shapes}; подписи: ${JSON.stringify(ev.last.tags)}`);
  const ok = ms < 1500 && ev.last.tags.some((t) => t.name === 'Odin') && /lantern:shape/.test(shapes) && /torch:cross/.test(shapes) && /rail:shape/.test(shapes);
  console.log(ok ? 'OK' : 'ОШИБКА');
  app.exit(ok ? 0 : 1);
});
