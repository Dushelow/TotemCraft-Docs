// Части тела подмешиваются в TotemBot: у двух частей не должно быть методов с одним именем - второй молча затирает первый.
// 23.12: escort.standAt («занять место») затёр scene.standAt («можно ли стоять»), и осмотр места мозгом сбивал следование;
// chores.sideOf затёр hearing.sideOf, и бот не знал, с какой стороны звук. Старый код: 2 дубля.
const { EventEmitter } = require('events');
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '../app');
let bad = 0; const seen = {}, src = fs.readFileSync(path.join(dir, 'bot.js'), 'utf8');
const block = src.slice(src.search(/^(const PARTS = \[|for \(const M of \[)/m));   // только список частей, а не всё, что bot.js подключает
const list = [...block.matchAll(/require\('\.\/([a-z]+)'\)\.([A-Z]\w+)/g)].map((m) => [m[1], m[2]]);
for (const [f, c] of list) {
  const C = require(path.join(dir, f))[c];
  for (const k of Object.getOwnPropertyNames(C.prototype)) {
    if (k === 'constructor') continue;
    if (k in EventEmitter.prototype) { bad++; console.log(`НЕТ ${c}.${k} затирает EventEmitter`); }
    if (seen[k]) { bad++; console.log(`НЕТ ${k}: есть в ${seen[k]} и в ${c}`); }
    seen[k] = c;
  }
}
if (list.length < 30) { bad++; console.log('НЕТ список частей не прочитан'); }
console.log(`${bad ? '' : 'ДА '}части тела: ${list.length}, методов ${Object.keys(seen).length}, дублей ${bad}`);
process.exit(bad ? 1 : 0);
