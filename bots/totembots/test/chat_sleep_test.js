// Разбор игры akirei 29.11 (12:48-12:54 МСК) на модели, без сервера: клановый чат, ответы «/. ...», сон в кровати,
// «собери ресы из сундуков». node test/chat_sleep_test.js
const path = require('path');
const { TotemBot } = require(path.resolve(__dirname, '../app/bot.js'));
const { quickOrder, parseAnswer } = require(path.resolve(__dirname, '../app/brain.js'));
let bad = 0;
const check = (name, ok, info) => { console.log(`${ok ? 'да ' : 'НЕТ'} ${name}${info !== undefined ? ' - ' + info : ''}`); if (!ok) bad++; };

(async () => {
  // клановый чат SimpleClans: «[Клан] ASHINA.<Vi1oR>: текст» - автор и текст без «: » в начале
  const tb = Object.create(TotemBot.prototype);
  tb.bot = { players: { Vi1oR: {}, akirei: {} } };
  const p = tb.parseChat('[Клан] ASHINA.<Vi1oR>: вставай нахуй');
  check('клан: автор и текст', p && p.from === 'Vi1oR' && p.text === 'вставай нахуй', JSON.stringify(p));
  // ответы нейросети обычным текстом с «/.»
  const a1 = parseAnswer('/. Понял, Vi1oR. Буду писать только в клан чат и общаться только с тобой или по твоей команде.');
  check('«/. Понял, ...» - уходит «Понял, Vi1oR.» в клан', a1.say === 'Понял, Vi1oR.' && a1.channel === 'clan', JSON.stringify(a1.say));
  const a2 = parseAnswer('/.');
  check('голое «/.» - не реплика', a2.say === '', JSON.stringify(a2.say));
  check('«клан: Стою.»', parseAnswer('клан: Стою.').say === 'Стою.' && parseAnswer('клан: Стою.').channel === 'clan');
  check('служебное «Команда выполнена» - не в чат', parseAnswer('Команда выполнена. Итог: дошёл.').say === '');
  // быстрые слова хозяина
  check('«вставай» - встать', JSON.stringify(quickOrder('вставай нахуй', 'Vi1oR')) === '[{"act":"stand"}]');
  check('«там ресы, собери их» - забрать из сундуков', JSON.stringify(quickOrder('там ресы, собери их', 'Vi1oR')) === '[{"act":"takeAll"}]');
  check('«у себя в доме собирай ресы в сундуках»', JSON.stringify(quickOrder('у себя в доме собирай ресы в сундуках', 'Vi1oR')) === '[{"act":"takeAll"}]');
  check('«собери урожай» - по-прежнему урожай', JSON.stringify(quickOrder('собери урожай', 'Vi1oR')) === '[{"act":"harvest"}]');
  // встать с кровати: wake и 10 мин сам не ложится
  {
    let woke = false;
    const t2 = Object.create(TotemBot.prototype);
    t2.log = () => {}; t2.bot = { isSleeping: true, wake: async () => { woke = true; t2.bot.isSleeping = false; } };
    await t2.standUp();
    check('встать с кровати', woke && t2.noSleepUntil > Date.now() + 500000);
  }
  // «спишь только по моей команде» - сам ночью не ложится
  {
    const t3 = Object.create(TotemBot.prototype);
    t3.opts = { sleepOnOrder: true }; let tried = false;
    t3.bot = { isSleeping: false, time: { timeOfDay: 18000 }, findBlock: () => { tried = true; return null; } };
    t3.sleepers = new Set();
    await t3.sleepTick();
    check('сон только по команде - сам не ложится', !tried);
  }
  console.log(bad ? `НЕ ПРОШЛО: ${bad}` : 'OK 11 из 11');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
