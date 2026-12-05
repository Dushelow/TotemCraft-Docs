// Разбор игры 29.11 23:19-23:48 МСК (docs/STATUS.md §«Разбор игры 29.11»): модельные проверки правил, без сервера.
// Быстрые слова («спасибо» - не бой, ругань не мешает «иди сюда»), бой со стрелком издалека и страйдером,
// ночь при хозяине и далёком доме, дальний путь только через план с порталами, метка портала при двойном приказе.
// node test/game_2911_test.js
const { Vec3 } = require('vec3');
const mcData = require('minecraft-data')('26.1');
const { quickOrder } = require('../app/brain');
const { Guard } = require('../app/guard');
const { TotemBot } = require('../app/bot');
const life = require('../app/life');

const res = []; const ok = (n, c, i) => res.push([n, !!c, i]);
const acts = (t) => (quickOrder(t, 'Odin') || []).map((a) => a.act).join(',');

// 1. быстрые слова
ok('«спасибо» - не бой', acts('спасибо') === '', acts('спасибо'));
ok('«спасибо большое» - не бой', acts('спасибо большое') === '');
ok('«спаси меня» - бой', acts('спаси меня') === 'combat,attack');
ok('«пизди их» - бой', acts('пизди их') === 'combat,attack');
ok('«убей его!!!» - бой', acts('убей его!!!') === 'combat,attack');
ok('«не бей его» - мирно', acts('не бей его') === 'combat');
ok('«иди сюда блят» - подойти', acts('иди сюда блят') === 'come');
ok('«иди сюда бля че встал» - подойти', acts('иди сюда бля че встал') === 'come');
ok('«так за мной» - следом', acts('так за мной') === 'follow');

// 2. бой: модель мира
function world(ents, me = new Vec3(0, 64, 0)) {
  const self = { id: 0, position: me, height: 1.8, type: 'player' };
  const entities = { 0: self };
  for (const e of ents) entities[e.id] = { isValid: true, height: 1.8, type: 'mob', ...e };
  return { entity: self, entities, players: {}, registry: mcData, health: 20, world: { raycast: () => null } };
}
const mkGuard = (b, extra = {}) => { const g = Object.create(Guard.prototype); Object.assign(g, { tb: { bot: b, followName: '', mode: 'idle', player: () => null, ...extra }, mode: 'defend', hurtBy: new Map(), prey: null }); return g; };
{
  const b = world([{ id: 1, name: 'strider', position: new Vec3(3, 64, 0) }, { id: 2, name: 'parched', position: new Vec3(12, 64, 0) }]);
  const g = mkGuard(b);
  ok('страйдер не враг', !g.isHostile(b.entities[1]));
  ok('parched враг', g.isHostile(b.entities[2]));
  ok('страйдер рядом - не цель', g.pick() === null, g.pick() && g.pick().name);
  g.onHurt();
  ok('попали, вплотную никого - обидчик стрелок в 12 бл.', g.hurtBy.has(2), [...g.hurtBy.keys()].join(','));
  const t = g.pick();
  ok('стрелок в 12 бл., что попал, - цель', t && t.id === 2, t && t.name);
}
{
  const b = world([{ id: 3, name: 'skeleton', position: new Vec3(20, 64, 0) }]);
  const g = mkGuard(b, { travelling: true });
  g.onHurt();
  const t = g.pick();
  ok('в дороге скелет с 20 бл., что попал, - цель', t && t.id === 3);
}
{
  const b = world([{ id: 4, name: 'zombie', position: new Vec3(2, 64, 0) }, { id: 5, name: 'skeleton', position: new Vec3(14, 64, 0) }]);
  const g = mkGuard(b);
  g.onHurt();
  ok('зомби вплотную - обидчик он, а не скелет', g.hurtBy.has(4) && !g.hurtBy.has(5));
}

// 3. ночь: хозяин рядом и далёкий дом
function lifeBody(ownerAt, homeAt) {
  const me = new Vec3(0, 64, 0);
  const owner = ownerAt ? { position: ownerAt } : null;
  const b = { entity: { position: me }, entities: {}, health: 20, game: { dimension: 'minecraft:overworld' }, time: { timeOfDay: 15000 },
    inventory: { emptySlotCount: () => 20 }, findBlock: () => null, blockAt: () => null };
  return { bot: b, opts: { masters: ['Odin'] }, player: (n) => (n === 'Odin' ? owner : null), dimName: () => 'обычный мир',
    memory: { data: { places: { h: { name: 'мой дом', x: homeAt, y: 64, z: 0, dim: 'обычный мир', at: 1 } } } }, skills: { builtNear: () => false } };
}
const kinds = (tb) => life.needs(tb).map((n) => n.k).join(',');
ok('ночь, дом в 100 бл., хозяина нет - домой', /ночь/.test(kinds(lifeBody(null, 100))), kinds(lifeBody(null, 100)));
ok('ночь, хозяин в 8 бл. - домой сам не уходит', !/ночь/.test(kinds(lifeBody(new Vec3(8, 64, 0), 100))), kinds(lifeBody(new Vec3(8, 64, 0), 100)));
ok('ночь, дом за 3219 бл. - пешком не идёт', !/ночь/.test(kinds(lifeBody(null, 3219))), kinds(lifeBody(null, 3219)));

// 4. дальний путь: walkTo и вещи после смерти - через план; метка портала при двойном приказе
async function paths() {
  const calls = [];
  const tb = Object.create(TotemBot.prototype);
  Object.assign(tb, { bot: { entity: { position: new Vec3(0, 64, 0) }, game: { dimension: 'minecraft:overworld' } }, travel: {}, travelling: false, log() {},
    travelTo: async (a) => { calls.push(a); return 'ok'; }, goto: async () => {}, pickup: async () => 'вещей рядом нет', sphereEnclosed: () => false, sphereNow: () => null });
  tb.token = 1;
  await tb.walkTo({ x: 3000, y: 64, z: 0 }, 1).catch(() => {});
  ok('walkTo на 3000 бл. - через план (порталы)', calls.length === 1 && calls[0].auto, JSON.stringify(calls[0]));
  tb.deathPoint = { x: -2557, y: 72, z: 280, dim: 'minecraft:overworld', at: Date.now() };
  await tb.recover(1).catch(() => {});
  ok('вещи за 2600 бл. - через план', calls.length === 2 && calls[1].dim === 'minecraft:overworld', JSON.stringify(calls[1]));
  tb.deathPoint = { x: 10, y: 64, z: 0, dim: 'minecraft:the_nether', at: Date.now() };
  await tb.recover(1).catch(() => {});
  ok('вещи в Незере - через план, а не «в другом измерении»', calls.length === 3);

  // двойной приказ: старый заход в портал отменён и закончился позже, чем начался новый - метка нового жива
  let releaseOld; const oldDone = new Promise((r) => { releaseOld = r; });
  let inNew = null;
  tb._portal = async (a) => { if (a.n === 1) { await oldDone; throw new Error('отменено'); } inNew = tb.portalTask; await new Promise((r) => setTimeout(r, 20)); return tb.portalTask; };
  const p1 = tb.portal({ n: 1 }).catch(() => {});
  const p2 = tb.portal({ n: 2 });
  releaseOld(); await p1;
  const during = await p2;
  ok('старый заход не снял метку нового', inNew && during === inNew);
  ok('после обоих метка снята', !tb.portalTask);
}

paths().then(() => {
  let bad = 0; for (const [n, c, i] of res) { console.log(`${c ? 'да ' : 'НЕТ'} ${n}${!c && i !== undefined ? ' - ' + i : ''}`); if (!c) bad++; }
  console.log(`--- игра 29.11: ${res.length - bad} из ${res.length}`);
  process.exitCode = bad ? 1 : 0;
});
