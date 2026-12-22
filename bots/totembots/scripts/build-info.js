// Перед сборкой установщика: дата сборки и коммит в app/build.json (в git не кладётся), программа пишет их в журнал.
const fs = require('fs'), path = require('path');
const info = { built: new Date().toISOString(), ...require('../app/version').fromGit() };
fs.writeFileSync(path.join(__dirname, '../app/build.json'), JSON.stringify(info));
console.log('сборка:', JSON.stringify(info));
