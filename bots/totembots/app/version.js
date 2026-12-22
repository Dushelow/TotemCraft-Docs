// Какая это сборка: дата и коммит. В установленной программе - из app/build.json (его пишет scripts/build-info.js перед
// сборкой установщика), из исходников - прямо из git. 22.12: по журналу владельца нельзя было понять, что у него стоит
// версия от 08.12, и старую ошибку искали в новом коде.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');

function fromGit() {
  const git = (...a) => require('child_process').execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const commit = git('rev-parse', '--short', 'HEAD');
  return { commit, committed: git('log', '-1', '--format=%cI'), dirty: !!git('status', '--porcelain', '--untracked-files=no', '--', 'app', 'package.json', 'patches') };
}

const day = (iso) => { const d = new Date(iso); return isNaN(d) ? '?' : d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };

function versionLine() {
  const v = require('../package.json').version;
  try {
    const i = JSON.parse(fs.readFileSync(path.join(__dirname, 'build.json'), 'utf8'));
    if (!/\.asar([\\/]|$)/.test(__dirname)) throw new Error('запуск из исходников: build.json остался от прошлой сборки');
    return `TotemBots ${v}: собрано ${day(i.built)}, коммит ${i.commit}${i.dirty ? ' + неотправленные правки' : ''}`;
  } catch {}
  try { const i = fromGit(); return `TotemBots ${v}: из исходников, коммит ${i.commit} от ${day(i.committed)}${i.dirty ? ' + неотправленные правки' : ''}`; } catch {}
  return `TotemBots ${v}: сборка неизвестна`;
}

module.exports = { versionLine, fromGit };
