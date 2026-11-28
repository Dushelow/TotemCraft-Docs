// Qwen несколькими аккаунтами в роутере (router.js), без сайтов: мосты-заглушки. Проверяет: лимит основного - бот
// думает вторым аккаунтом; чаты у аккаунтов свои и не перетирают друг друга; правило «Другой сайт» ставит запасной
// аккаунт Qwen в конец; «только он» на Qwen не зацикливается; чаты аккаунтов переживают перезапуск.
// Запуск: node test/router_qwen_test.js
const { Router } = require('../app/router');

function fakeQwen(name) {
  let n = 0;
  return { name, resting: false, captcha: false, busy: 0, asked: [],
    async ask(chatId, text) { this.asked.push(chatId); if (this.fail) throw new Error(this.fail); return { chatId: chatId || `${name}-chat${++n}`, answer: `${name}: ok` }; } };
}
function setup(c = {}) {
  const cfg = { brains: { order: ['qwen', 'deepseekweb'], ...c }, routerChats: {} };
  const q = { main: fakeQwen('main'), a2: fakeQwen('a2') };
  const r = new Router({ qwen: q.main, cfg: () => cfg, save: () => {} });
  r.qwenAccounts = () => [{ id: 'main', label: 'Основной' }, { id: 'a2', label: 'Второй' }];
  r.qwenFor = (a) => q[a];
  r.limitPolicy = () => c.policy || 'account';
  r.webFor = () => ({ site: { name: 'DeepSeek' }, async ask(id) { return { chatId: id || 'ds1', answer: 'ds: ok' }; } });
  r.accountsFor = () => [{ id: 'main', label: '' }];
  r.lastAskAt = new Proxy({}, { get: () => 0, set: () => true });   // без пауз между запросами
  return { r, q, cfg };
}
let bad = 0;
const ok = (name, v) => { console.log((v ? 'OK  ' : 'ПЛОХО ') + name); if (!v) bad++; };

(async () => {
  { const { r } = setup();
    ok('порядок: оба аккаунта Qwen, потом DeepSeek', r.order().map((b) => b.id).join(',') === 'qwen,qwen~a2,deepseekweb'); }

  { const { r, q } = setup();
    const a = await r.ask('', 'привет');
    ok('первый ответ - основной аккаунт', a.answer === 'main: ok');
    q.main.resting = true;
    const b = await r.ask(a.chatId, 'ещё');
    ok('лимит основного - отвечает второй аккаунт Qwen', b.answer === 'a2: ok');
    const ch = r.chats.get(a.chatId);
    ok('чат основного не перетёрт', ch.qwenId === 'main-chat1');
    ok('у второго аккаунта свой чат', ch.qwenIds['qwen~a2'] === 'a2-chat1');
    ok('второй аккаунт начал новый чат (с вводной), а не чужой', q.a2.asked[0] === '');
    q.main.resting = false;
    const c = await r.ask(a.chatId, 'снова');
    ok('лимит прошёл - снова основной, в своём старом чате', c.answer === 'main: ok' && q.main.asked[1] === 'main-chat1');
    ok('чаты аккаунтов сохранены для перезапуска', JSON.stringify(r.cfg().routerChats[a.chatId].qwenIds) === JSON.stringify({ 'qwen~a2': 'a2-chat1' })); }

  { const { r } = setup({ policy: 'site' });
    ok('«Другой сайт»: второй аккаунт Qwen после DeepSeek', r.order('site').map((b) => b.id).join(',') === 'qwen,deepseekweb,qwen~a2'); }

  { const { r, q } = setup({ pin: 'qwen', pinOnly: true });
    q.main.resting = true;
    let order = []; try { order = r.order().map((b) => b.id); } catch (e) { order = ['ОШИБКА ' + e.message]; }
    ok('«только Qwen»: без зацикливания, только аккаунты Qwen', order.join(',') === 'qwen,qwen~a2');
    ok('isResting по аккаунту', r.isResting('qwen') && !r.isResting('qwen~a2')); }

  { const { r, cfg } = setup();
    cfg.routerChats['L-x'] = { qwenId: 'm1', qwenIds: { 'qwen~a2': 'z9' }, turns: [] };
    r.restore('L-x');
    ok('после перезапуска чаты аккаунтов на месте', r.chats.get('L-x').qwenIds['qwen~a2'] === 'z9' && r.chats.get('L-x').qwenId === 'm1'); }

  console.log(bad ? `ПЛОХО: ${bad}` : 'всё OK');
  process.exit(bad ? 1 : 0);
})();
