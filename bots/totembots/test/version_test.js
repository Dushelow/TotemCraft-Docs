// Строка о сборке в журнале: из исходников - коммит из git; в установленной программе (app.asar) - из build.json.
const fs = require('fs'), path = require('path'), os = require('os');
let bad = 0; const check = (n, ok, info = '') => { console.log(`${ok ? 'да ' : 'НЕТ'} ${n}: ${info}`); if (!ok) bad++; };
const src = require('../app/version').versionLine();
check('из исходников', /из исходников, коммит [0-9a-f]{7,}/.test(src), src);
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-ver-')), app = path.join(d, 'app.asar', 'app'); fs.mkdirSync(app, { recursive: true });
fs.copyFileSync(path.join(__dirname, '../app/version.js'), path.join(app, 'version.js'));
fs.copyFileSync(path.join(__dirname, '../package.json'), path.join(d, 'app.asar', 'package.json'));
fs.writeFileSync(path.join(app, 'build.json'), JSON.stringify({ built: '2026-12-22T20:00:00Z', commit: 'abc1234', dirty: false }));
const pk = require(path.join(app, 'version.js')).versionLine(); check('установленная', /собрано 2\d\.12\.2026.*коммит abc1234$/.test(pk), pk);
fs.unlinkSync(path.join(app, 'build.json')); delete require.cache[require.resolve(path.join(app, 'version.js'))];
const no = require(path.join(app, 'version.js')).versionLine(); check('без build.json и git', /сборка неизвестна/.test(no), no);
console.log(`--- сборка в журнале: ${3 - bad} из 3`); process.exit(bad ? 1 : 0);
