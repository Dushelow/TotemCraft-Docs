// Python внутрь программы (29.11): у друзей не было Python, и голоса Edge, Google и Silero не работали («установщик
// должен всё нужное для работы ставить»). Перед сборкой установщика (npm run dist -> predist) в app/assets/python
// кладётся встраиваемый Python 3.12 с python.org (~25 МБ, контрольная сумма сверяется), pip и пакеты голосов Edge и
// Google (edge-tts, miniaudio). Silero (torch ~200 МБ) в установщик не входит: ставится этим же Python по кнопке.
// В git папка не попадает (.gitignore). Запуск вручную: node scripts/bundle-python.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const VER = '3.12.10';
const ZIP = `https://www.python.org/ftp/python/${VER}/python-${VER}-embed-amd64.zip`;
const SHA256 = '4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3';   // MD5 сверен со страницей выпуска
const GET_PIP = 'https://bootstrap.pypa.io/get-pip.py';
const PKGS = ['edge-tts', 'miniaudio'];

const out = path.join(__dirname, '..', 'app', 'assets', 'python');
const exe = path.join(out, 'python.exe');
const site = path.join(out, 'Lib', 'site-packages');
const get = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(180000) }); if (!r.ok) throw new Error(u + ' ответил ' + r.status); return Buffer.from(await r.arrayBuffer()); };
const run = (args) => execFileSync(exe, args, { stdio: 'inherit', cwd: out });

(async () => {
  const stamp = path.join(out, 'ready.txt'), want = VER + ' ' + PKGS.join(' ');
  if (fs.existsSync(exe) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === want) return console.log('Python уже в программе:', want);
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(site, { recursive: true });
  console.log('скачиваю Python', VER, 'с python.org');
  const zip = await get(ZIP);
  if (crypto.createHash('sha256').update(zip).digest('hex') !== SHA256) throw new Error('архив Python скачался с ошибкой (не сошлась контрольная сумма)');
  const zf = path.join(out, 'py.zip'); fs.writeFileSync(zf, zip);
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  execFileSync(fs.existsSync(tar) ? tar : 'tar', ['-xf', zf, '-C', out], { stdio: 'inherit' }); fs.rmSync(zf);
  // встраиваемый Python видит только пути из файла ._pth: добавить site-packages и включить site (нужно pip)
  const pth = fs.readdirSync(out).find((f) => f.endsWith('._pth'));
  fs.writeFileSync(path.join(out, pth), ['python312.zip', '.', 'Lib\\site-packages', 'import site', ''].join('\r\n'));
  console.log('ставлю pip');
  fs.writeFileSync(path.join(out, 'get-pip.py'), await get(GET_PIP));
  run(['get-pip.py', '--no-warn-script-location', '--quiet']); fs.rmSync(path.join(out, 'get-pip.py'));
  console.log('ставлю пакеты голосов:', PKGS.join(', '));
  run(['-m', 'pip', 'install', '--quiet', '--no-warn-script-location', '--target', site, ...PKGS]);
  run(['-c', 'import edge_tts, miniaudio; print("пакеты голосов на месте")']);
  fs.writeFileSync(stamp, want);
  console.log('Python в программе:', out);
})().catch((e) => { console.error('Python не собран: ' + e.message); process.exit(1); });
