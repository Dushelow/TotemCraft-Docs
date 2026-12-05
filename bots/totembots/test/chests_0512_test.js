// Игра друга 05.12 (akirei у хозяина Vi1oR, склад из 18 сундуков): модельные проверки без сервера.
// «Собери вещи по сундукам» берёт из сундуков рядом с хозяином (а не «своих сундуков нет»); сундук в глубине ряда
// не выбирается и заменяется соседним открытым (а не 15 с поиска пути); ответ нейросети не выбрасывается, когда
// хозяин дописал про то же; после дела у сундука бот снова идёт следом. node test/chests_0512_test.js
const path = require('path');
const R = path.resolve(__dirname, '../node_modules');
const { Vec3 } = require(R + '/vec3');
const { world } = require('./navlib');
const { Containers } = require('../app/containers');
const { Obtain } = require('../app/obtain');
const { sameWayOk, quickOrder } = require('../app/brain');

const res = []; const ok = (n, c, i) => res.push([n, !!c, i]);

// склад: передний ряд сундуков x=5 (z 0..2, y 65..66), за ним второй ряд x=6, стена x=7, потолок y=67
const b = world((set) => {
  for (let z = -1; z <= 3; z++) for (let y = 65; y <= 67; y++) set(7, y, z, 'stone');
  for (let x = 5; x <= 6; x++) { for (let y = 65; y <= 66; y++) { set(x, y, -1, 'stone'); set(x, y, 3, 'stone'); } for (let z = -1; z <= 3; z++) set(x, 67, z, 'stone'); }
  for (let x = 5; x <= 6; x++) for (let z = 0; z <= 2; z++) for (let y = 65; y <= 66; y++) set(x, y, z, 'chest');
});
b.findBlocks = ({ point, matching, maxDistance }) => { point = point || b.entity.position; const out = []; for (let x = -12; x <= 12; x++) for (let y = -3; y <= 3; y++) for (let z = -12; z <= 12; z++) { const p = new Vec3(Math.floor(point.x) + x, Math.floor(point.y) + y, Math.floor(point.z) + z); if (p.distanceTo(point) <= maxDistance && matching(b.blockAt(p))) out.push(p); } return out.sort((u, v) => u.distanceTo(point) - v.distanceTo(point)); };
b.inventory.emptySlotCount = () => 30;
const owner = { username: 'Vi1oR', position: new Vec3(3.5, 65, 1.5) };

const t = Object.create(Containers.prototype);
for (const k of Object.getOwnPropertyNames(Obtain.prototype)) if (k !== 'constructor') t[k] = Obtain.prototype[k];
const opened = [];
Object.assign(t, {
  bot: b, opts: { masters: ['Vi1oR'] }, player: (n) => (n === 'Vi1oR' ? owner : null), gestures: new Map(), dimName: () => 'обычный мир',
  memory: { data: { places: {}, chests: {} }, save() {} }, check() {}, isCancel: () => false, log() {},
  openLocked: async (x, y, z) => { opened.push(`${x},${y},${z}`); return { containerItems: () => [{ name: 'iron_ingot', type: 1, count: 5 }], withdraw: async () => {}, close() {} }; },
});
t.openAt = t.openLocked;

(async () => {
  // 1. сундук в глубине ряда
  ok('передний сундук - есть подход', t.chestOpenSide(new Vec3(5, 65, 1)));
  ok('сундук за рядом - подхода нет', !t.chestOpenSide(new Vec3(6, 65, 1)));
  const alt = t.reachableChest(new Vec3(6, 65, 1));
  ok('вместо него - соседний открытый из того же ряда', alt && alt.x === 5 && alt.y === 65 && alt.z === 1, alt && alt.toString());

  // 2. «собери вещи» по просьбе хозяина - сундуки рядом с ним, своих нет
  t._runSource = 'master'; opened.length = 0;
  const r = await t.storageTake('', Infinity, 1, { byOwner: true });
  ok('по просьбе хозяина открыла сундуки рядом с ним', r.opened >= 6 && r.got > 0, JSON.stringify({ opened: r.opened, got: r.got }));
  ok('сундуки в глубине ряда не открывала', !opened.some((k) => k.startsWith('6,')), opened.join(' '));

  // 3. без просьбы хозяина чужие не трогает
  t._runSource = 'self'; opened.length = 0;
  const r2 = await t.storageTake('', Infinity, 1, { byOwner: true });
  ok('сама по себе - чужие сундуки не трогает', r2.opened === 0, r2.opened);

  // 4. !takeFromChest по координате сундука в глубине ряда - берёт из соседнего
  t._runSource = 'master'; opened.length = 0;
  const r3 = await t.take({ x: 6, y: 65, z: 0, item: 'all' }, 1);
  ok('takeFromChest(6 65 0) - взяла из соседнего 5 65 0', opened[0] === '5,65,0', `${opened.join(' ')} | ${r3}`);

  // 5. ответ нейросети после новых слов хозяина (журнал 05.12 14:06 и 14:07)
  const take = [{ act: 'take', x: -3887, y: 65, z: -9582, item: 'all' }];
  ok('«возле меня» + «иди собери векщи» - !takeFromChest не устарел', sameWayOk([['возле меня', 'Vi1oR'], ['иди собери векщи', 'Vi1oR']], take));
  ok('«возьми в них вещи» (тот же take) - не устарел', sameWayOk([['возьми в них вещи', 'Vi1oR']], take), (quickOrder('возьми в них вещи', 'Vi1oR') || []).map((a) => a.act).join());
  ok('«стой» - устарел', !sameWayOk([['стой', 'Vi1oR']], take));
  ok('«иди за мной» (другой приказ) - устарел', !sameWayOk([['иди за мной', 'Vi1oR']], take));
  ok('ответ без дела - правило не про него', !sameWayOk([['возле меня', 'Vi1oR']], []));
})().catch((e) => ok('без падений', false, e.stack)).then(() => {
  let bad = 0; for (const [n, c, i] of res) { console.log(`${c ? 'да ' : 'НЕТ'} ${n}${!c && i !== undefined ? ' - ' + i : ''}`); if (!c) bad++; }
  console.log(`--- сундуки 05.12: ${res.length - bad} из ${res.length}`);
  process.exitCode = bad ? 1 : 0;
});
