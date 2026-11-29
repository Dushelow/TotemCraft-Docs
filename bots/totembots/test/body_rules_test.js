// Общие правила тела на модели, без сервера (разбор жалоб 29.11, Loki и akirei): поза тела и что она снимает перед делом,
// хранилища (взять предмет или всё из своих сундуков, чужие под замком не трогать, память содержимого), «мешает ли блок
// телу» для дверей и люков, клановый чат и ответы «/. ...». node test/chat_sleep_test.js
const path = require('path');
const R = path.resolve(__dirname, '../node_modules');
const { Vec3 } = require(R + '/vec3');
const registry = require(R + '/prismarine-registry')('1.21.4');
const Block = require(R + '/prismarine-block')(registry);
const { TotemBot } = require(path.resolve(__dirname, '../app/bot.js'));
const { quickOrder, parseAnswer } = require(path.resolve(__dirname, '../app/brain.js'));
let bad = 0;
const check = (name, ok, info) => { console.log(`${ok ? 'да ' : 'НЕТ'} ${name}${info !== undefined ? ' - ' + info : ''}`); if (!ok) bad++; };
const body = (bot, extra = {}) => { const t = Object.create(TotemBot.prototype); t.log = () => {}; t.opts = { masters: ['Vi1oR'] }; t.bot = bot; Object.assign(t, extra); return t; };

(async () => {
  // --- чат
  const tb = body({ players: { Vi1oR: {}, akirei: {} } });
  const p = tb.parseChat('[Клан] ASHINA.<Vi1oR>: вставай нахуй');
  check('клан: автор и текст без «: »', p && p.from === 'Vi1oR' && p.text === 'вставай нахуй', JSON.stringify(p));
  const a1 = parseAnswer('/. Понял, Vi1oR. Буду писать только в клан чат и общаться только с тобой или по твоей команде.');
  check('«/. Понял, ...» - уходит «Понял, Vi1oR.» в клан', a1.say === 'Понял, Vi1oR.' && a1.channel === 'clan', JSON.stringify(a1.say));
  check('голое «/.» - не реплика', parseAnswer('/.').say === '');
  check('служебное «Команда выполнена» - не в чат', parseAnswer('Команда выполнена. Итог: дошёл.').say === '');
  check('«вставай» - встать', JSON.stringify(quickOrder('вставай нахуй', 'Vi1oR')) === '[{"act":"stand"}]');
  check('«там ресы, собери их» - общее «взять всё из своих»', JSON.stringify(quickOrder('там ресы, собери их', 'Vi1oR')) === '[{"act":"take","item":"всё"}]');
  check('«собери урожай» - по-прежнему урожай', JSON.stringify(quickOrder('собери урожай', 'Vi1oR')) === '[{"act":"harvest"}]');

  // --- поза: в кровати и с открытым сундуком тело само снимает несовместимое перед делом
  {
    let woke = false, closed = false;
    const t = body({ isSleeping: true, entity: { position: new Vec3(0, 64, 0) }, blockAt: () => ({ name: 'air' }), wake: async () => { woke = true; t.bot.isSleeping = false; }, currentWindow: null });
    check('поза: в кровати - для мозга «ЛЕЖИШЬ В КРОВАТИ»', /ЛЕЖИШЬ В КРОВАТИ/.test(t.poseText()));
    await t.poseReady({ act: 'remember' });
    check('поза: «запомнить» в кровати - не будит', !woke);
    await t.poseReady({ act: 'goto', x: 1, z: 1 });
    check('поза: «идти» из кровати - сначала встать, 10 мин сам не ляжет', woke && t.noSleepUntil > Date.now() + 500000);
    t.bot.currentWindow = { title: 'chest' }; t.bot.closeWindow = () => { closed = true; t.bot.currentWindow = null; };
    await t.poseReady({ act: 'take' });
    check('поза: сундук открыт и дело - взять - не закрывает', !closed);
    await t.poseReady({ act: 'goto', x: 1, z: 1 });
    check('поза: сундук открыт, а дело - идти - закрыть', closed);
  }
  // «спишь только по моей команде» - сам ночью не ложится
  {
    let tried = false;
    const t = body({ isSleeping: false, time: { timeOfDay: 18000 }, findBlock: () => { tried = true; return null; } }, { sleepers: new Set() });
    t.opts.sleepOnOrder = true;
    await t.sleepTick();
    check('сон только по команде - сам не ложится', !tried);
  }

  // --- хранилища: свои сундуки рядом, один чужой под замком; взять предмет и всё; память содержимого
  {
    const chests = { '1,64,0': [['iron_ingot', 5], ['coal', 10]], '2,64,0': [['wheat', 30]], '3,64,0': [['diamond', 2]] };
    const opened = [];
    const mem = { data: { chests: {}, places: {} }, save() {} };
    const inv = [];
    const t = body({ entity: { position: new Vec3(0, 64, 0) }, inventory: { items: () => inv, emptySlotCount: () => 30 - inv.length },
      findBlocks: () => Object.keys(chests).map((k) => new Vec3(...k.split(',').map(Number))) }, { memory: mem, lockedChests: new Set(['3,64,0']) });
    t.dimName = () => 'обычный мир'; t.check = () => {}; t.isCancel = () => false;
    t.ownChest = () => true;
    t.openLocked = async (x, y, z) => {
      const k = `${x},${y},${z}`; opened.push(k); const L = chests[k];
      return { containerItems: () => L.map(([name, count], i) => ({ name, count, type: i })).filter((x) => x.count > 0), withdraw: async (type, _m, n) => { const it = L[type]; it[1] -= n; inv.push({ name: it[0], count: n }); }, close() {} };
    };
    const r1 = await t.take({ act: 'take', item: 'iron_ingot', count: 3 }, 0);
    check('хранилища: взять 3 железа из своих', /3 шт/.test(r1) && inv.some((i) => i.name === 'iron_ingot' && i.count === 3), r1);
    const r2 = await t.take({ act: 'take', item: 'всё' }, 0);
    check('хранилища: «всё» - из всех своих, чужой под замком не открыт', /coal/.test(r2) && /wheat/.test(r2) && !opened.includes('3,64,0'), r2 + ' | открыты: ' + opened.join(' '));
    check('хранилища: что в сундуках - в памяти', Object.keys(mem.data.chests).length === 2, Object.keys(mem.data.chests).join(' '));
    const n0 = opened.length;
    await t.take({ act: 'take', item: 'diamond' }, 0).catch(() => {});
    check('хранилища: где по памяти нужного нет - не открывает зря', opened.length === n0, `открыто ещё ${opened.length - n0}`);
  }

  // --- механизмы: трогать только то, что пересекает тело в точке, куда оно идёт
  {
    const t = body({});
    const td = (props, pos) => { const b = Block.fromProperties('oak_trapdoor', { facing: 'north', half: 'bottom', open: false, powered: false, waterlogged: false, ...props }, 0); b.position = new Vec3(...pos); return b; };
    const door = (() => { const b = Block.fromProperties('oak_door', { facing: 'north', half: 'lower', hinge: 'left', open: false, powered: false }, 0); b.position = new Vec3(0, 64, 0); return b; })();
    check('механизмы: закрытая дверь на пути (сквозь клетку) - мешает', t.blocksBody(door, new Vec3(0.5, 64, 1.6), new Vec3(0.5, 64, -0.6)));
    check('механизмы: та же дверь, идёт мимо вдоль - не мешает', !t.blocksBody(door, new Vec3(-1.5, 64, 2.5), new Vec3(-1.5, 64, -1.5)));
    check('механизмы: люк-декор на полу под ногами - не мешает', !t.blocksBody(td({}, [0, 63, 0]), new Vec3(0.5, 64, 0.5)));
    check('механизмы: люк на стене рядом (закрыт) - не мешает', !t.blocksBody(td({ half: 'top' }, [1, 65, 0]), new Vec3(0.5, 64, 0.5)));
    check('механизмы: люк в лазе, след идёт сквозь него вниз - мешает', t.blocksBody(td({}, [0, 63, 0]), new Vec3(0.5, 63.0, 0.5)));
    check('механизмы: люк над головой, след вверх - мешает', t.blocksBody(td({ half: 'top' }, [0, 65, 0]), new Vec3(0.5, 65.2, 0.5), new Vec3(0.5, 64, 0.5)));
  }
  console.log(bad ? `НЕ ПРОШЛО: ${bad}` : 'OK 23 из 23');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
