// Текстуры Minecraft внутрь программы (29.11): перед сборкой установщика (npm run dist -> predist) блоки и предметы
// из клиента Minecraft кладутся в app/assets/mc - у всех, кто ставит программу, значки и вид «из глаз» в «Жизни»
// работают сразу, без скачивания. Клиент - с этого компьютера (TLauncher, .minecraft, Prism, CurseForge, Modrinth),
// нет его - официальный с серверов Mojang. В git папка не попадает (.gitignore): текстуры принадлежат Mojang,
// а репозиторий публичный. Запуск вручную: node scripts/bundle-textures.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { McTex } = require('../app/mctex');

const root = path.join(__dirname, '..');
const out = path.join(root, 'app', 'assets', 'mc');
(async () => {
  const tex = new McTex(path.join(root, 'local'));
  let jar = tex.findJar(process.argv[2]);
  if (!jar) { console.log('клиента Minecraft на компьютере нет - скачиваю официальный с серверов Mojang'); jar = await tex.fetchOfficial(process.argv[3] || '26.1', console.log); }
  const stamp = path.join(out, 'from.txt');
  if (fs.existsSync(path.join(out, 'assets', 'minecraft', 'textures', 'item')) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === jar) return console.log('текстуры уже в программе:', jar);
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  execFileSync(fs.existsSync(tar) ? tar : 'tar', ['-xf', jar, '-C', out, 'assets/minecraft/textures/item', 'assets/minecraft/textures/block'], { stdio: 'inherit' });
  fs.writeFileSync(stamp, jar);
  const n = (d) => fs.readdirSync(path.join(out, 'assets', 'minecraft', 'textures', d)).length;
  console.log(`текстуры в программе: блоков ${n('block')}, предметов ${n('item')} (из ${jar})`);
})().catch((e) => { console.error('текстуры не собраны: ' + e.message); process.exit(1); });
