// TotemBots: окно программы. Слева панель ботов, справа chat.qwen.ai под входом владельца.
// Вход в Qwen хранится в профиле программы (partition persist:qwen), не в Chrome владельца.
// Настройки и пароли ботов лежат только на этом компьютере: %APPDATA%/totembots/config.json.
const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu, dialog } = require('electron');
const path = require('path');
// 28.11: окна сайтов лежат друг на друге, и Windows считала нижние «закрытыми» - страница не дорисовывала ответ
// (Gemini: ответ пришёл, а на странице пусто, пока окно не показать). Пусть все окна сайтов рисуются всегда
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
const fs = require('fs');
const crypto = require('crypto');
const { loginViaChrome, listBrowsers, findChrome, cancelLogin } = require('./chrome-login');
const { QwenBridge } = require('./qwen-bridge');
const { TotemBot } = require('./bot');
const { Brain, DEFAULT_PERSONA } = require('./brain');
const { Voice, PIPER_VOICES, EDGE_VOICES, RH_VOICES, CLOUD } = require('./voice');
const { Memory } = require('./memory');
const { WorldMap } = require('./worldmap');
const { Travel } = require('./travel');
const { QwenProject, PROJECT_NAME } = require('./qwen-project');
const { Router, PRESETS } = require('./router');
const { Accounts } = require('./accounts');
const { WebChat, SITES } = require('./web-chat');

const PANEL_WIDTH = 440;
let TAB_H = 42;   // полоска над окнами сайтов: вкладки; +26 - строка подсказки, когда есть что сказать (панель)
const QWEN_URL = 'https://chat.qwen.ai/';
const SITE_PRELOAD = path.join(__dirname, 'site-preload.js');   // окна сайтов: без окна Windows «ключ безопасности» (site-preload.js)

// Google не пускает вход во встроенные браузеры по метке «Electron» в user agent: показываем обычный Chrome.
const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = CHROME_UA;

// Всё своё (настройки, вход в Qwen, память, карта) - в папке программы local/, а не в %APPDATA%: так у владельца и
// у Claude один и тот же файл (15.11: %APPDATA% у них оказался разным - ярлык открывал старые настройки и другой вход).
// Первый запуск: перенести настройки из %APPDATA%/totembots, если там есть.
// Установленная программа (установщик): данные у каждого пользователя свои - %APPDATA%/TotemBots (настройки, вход в
// нейросети, память, журналы). Ничего не лежит рядом с программой и не уходит в установщик. Из исходников - local/.
// TOTEMBOTS_DATA - своя папка данных (проверка первого запуска на чистых настройках, не трогая настоящие)
const LOCAL = process.env.TOTEMBOTS_DATA ? path.resolve(process.env.TOTEMBOTS_DATA) : app.isPackaged ? path.join(app.getPath('appData'), 'TotemBots') : path.join(__dirname, '..', 'local');
process.env.TOTEMBOTS_LOCAL = LOCAL;
// папка схем для стройки (schematics.js, goals.js !buildSchematic): рядом с данными программы
if (!process.env.TOTEMBOTS_SCHEMATICS) process.env.TOTEMBOTS_SCHEMATICS = path.join(LOCAL, 'schematics');
if (!process.env.TOTEMBOTS_CONFIG) {
  try {
    fs.mkdirSync(LOCAL, { recursive: true });
    const old = path.join(app.getPath('appData'), 'totembots', 'config.json');
    const neu = path.join(LOCAL, 'config.json');
    if (!process.env.TOTEMBOTS_DATA && !fs.existsSync(neu) && fs.existsSync(old)) fs.copyFileSync(old, neu);
  } catch {}
  app.setPath('userData', path.join(LOCAL, 'userdata'));
}

// Вылеты и зависания - в logs/crash.log (08.12 программа у владельца закрылась без следа в журналах: зависла на 30 с,
// сервер отключил бота, и через секунды её не стало). Зависание - часы раз в секунду опоздали больше чем на 3 с.
function crashLog(text) { try { const dir = path.join(LOCAL, 'logs'); fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(path.join(dir, 'crash.log'), `${new Date().toISOString()} ${text}\n`); } catch {} }
process.on('uncaughtException', (e) => crashLog('сбой: ' + (e && e.stack || e)));
process.on('unhandledRejection', (e) => crashLog('сбой (обещание): ' + (e && e.stack || e)));
app.on('render-process-gone', (_e, _w, d) => crashLog('окно упало: ' + JSON.stringify(d)));
app.on('child-process-gone', (_e, d) => crashLog('процесс упал: ' + JSON.stringify(d)));
{ let last = Date.now(); setInterval(() => { const now = Date.now(), lag = now - last - 1000; last = now; if (lag > 3000) crashLog(`программа зависла на ${(lag / 1000).toFixed(1)} с, память ${Math.round(process.memoryUsage().heapUsed / 1048576)} МБ`); }, 1000).unref(); }

let win, qwen, dsView, bridge, router, voice, accounts, memory, project, worldMap, travel, passCache;
// Qwen несколькими аккаунтами (29.11): «Основной» - прежнее окно qwen и мост bridge (проект, модели, распознавание
// речи, голос); у остальных аккаунтов своё окно persist:qwen~<аккаунт> и свой мост - ими бот думает при лимите.
const qwenViews = {}, qwenBridges = {};
// Память у каждого бота своя (22.11, владелец: «всё развести, общим - только объективное, мир»): места, люди, факты,
// дневник, симпатии, зоны, жители - в memory/totemcraft-<ник>.json. Общие только карта мира (worldmap), тропы
// (travel) и кэш проходимости: это рельеф, а не воспоминания. Старая общая память достаётся ботам, что уже были.
const memories = new Map();
function memFor(name) {
  if (memories.has(name)) return memories.get(name);
  const dir = process.env.TOTEMBOTS_MEMORY || app.getPath('userData');
  const own = path.join(dir, 'memory', `totemcraft-${name}.json`), shared = path.join(dir, 'memory', 'totemcraft.json');
  try {
    if (!fs.existsSync(own) && fs.existsSync(shared)) {
      const old = JSON.parse(fs.readFileSync(shared, 'utf8'));
      const had = Object.keys(old.bots || {}).includes(name) || (cfg.bots[0] && cfg.bots[0].name === name);
      if (had) fs.copyFileSync(shared, own);
    }
  } catch {}
  const m = new Memory(dir, `totemcraft-${name}`);
  memories.set(name, m);
  return m;
}
// Что показано справа: окно бота на сайте (mode 'work', там работает программа) или своё окно владельца (mode 'mine',
// тот же вход, бот туда не заходит). Одинаково для всех сайтов: Qwen, DeepSeek, Kimi...
let view = { mode: 'work', site: 'qwen' };
const siteLogged = {};   // id сайта -> вошёл ли (проверка окна бота раз в 10 с)
// Способы входа на сайтах - как на самих страницах входа (проверено 29.11 в окнах программы, без входа):
const LOGIN_WAYS = {
  qwen: ['Google', 'GitHub', 'Apple', 'X', 'Discord', 'Hugging Face', 'почта'], deepseek: ['Google', 'Apple', 'телефон', 'почта'],
  kimi: ['Google', 'телефон', 'SSO'], glm: ['Google', 'GitHub', 'почта'], mistral: ['Google', 'Microsoft', 'Apple'],
  grok: ['Google', 'X', 'Apple', 'GitHub', 'почта'], chatgpt: ['Google', 'Apple', 'телефон', 'почта'], gemini: ['Google'],
  arena: ['Google', 'почта'], copilot: ['Microsoft', 'Google', 'Apple'], hugging: ['аккаунт Hugging Face'],
  perplexity: ['Google', 'Apple', 'почта', 'SSO'], poe: ['Google', 'Apple', 'почта', 'телефон'], characterai: ['Google', 'Apple', 'почта'],
};
// Нейросети для стартового экрана: сайт и/или ключ - равные способы одной нейросети (у ключа - что известно о цене)
const START_LIST = [['qwen', 'Qwen', 'qwen', 'dashscope'], ['deepseek', 'DeepSeek', 'deepseek', 'deepseek'], ['chatgpt', 'ChatGPT', 'chatgpt', 'openai'],
  ['gemini', 'Gemini', 'gemini', 'gemini'], ['grok', 'Grok', 'grok', 'xai'], ['claude', 'Claude', '', 'claude'], ['kimi', 'Kimi', 'kimi', 'moonshot'],
  ['glm', 'Z.ai GLM', 'glm', 'zai'], ['mistral', 'Mistral', 'mistral', 'mistral'], ['copilot', 'Copilot', 'copilot', ''], ['perplexity', 'Perplexity', 'perplexity', ''],
  ['groq', 'Groq', '', 'groq'], ['openrouter', 'OpenRouter', '', 'openrouter'], ['arena', 'LMArena', 'arena', ''], ['hugging', 'HuggingChat', 'hugging', ''],
  ['poe', 'Poe', 'poe', ''], ['characterai', 'Character AI', 'characterai', '']];
const KEY_NOTE = { deepseek: 'платно, недорого', gemini: 'есть бесплатный уровень', xai: 'платно', claude: 'платно', groq: 'бесплатно', openrouter: 'есть бесплатные модели',
  openai: 'платно', mistral: 'есть бесплатный уровень', dashscope: 'есть бесплатная квота', moonshot: 'платно', zai: 'есть бесплатная модель' };
// Значки нейросетей, вшитые при сборке (scripts/bundle-logos.js, app/assets/logos): пока значка со страницы сайта
// нет (сайт ещё не открывали) и у нейросетей только по ключу. Ключ - по нейросети стартового списка
const KEY_LOGO = Object.fromEntries(START_LIST.filter((x) => x[3]).map((x) => [x[3], x[0]]));
const ownLogos = {};
function ownLogo(id) {
  if (ownLogos[id] === undefined) {
    ownLogos[id] = '';
    for (const [ext, type] of [['.png', 'image/png'], ['.jpg', 'image/jpeg']]) {
      try { ownLogos[id] = `data:${type};base64,` + fs.readFileSync(path.join(__dirname, 'assets', 'logos', id + ext)).toString('base64'); break; } catch {}
    }
  }
  return ownLogos[id];
}
const WHOSE = { qwen: 'Alibaba', deepseek: 'DeepSeek', chatgpt: 'OpenAI', gemini: 'Google', grok: 'xAI', claude: 'Anthropic', kimi: 'Moonshot', glm: 'Zhipu', mistral: 'Mistral AI',
  copilot: 'Microsoft', perplexity: 'с поиском', groq: 'быстрые открытые модели', openrouter: 'много моделей', arena: 'разные модели', hugging: 'открытые модели', poe: 'разные модели', characterai: 'персонажи' };
function startList() {
  return START_LIST.map(([id, name, site, key]) => ({ id, name, whose: WHOSE[id] || '', site, key, ways: site ? LOGIN_WAYS[site] || [] : [], keyNote: key ? KEY_NOTE[key] || '' : '',
    keyUrl: key && PRESETS[key] ? PRESETS[key].keyUrl : '', icon: (site && logoOf(site)) || ownLogo(id) })).filter((x) => !x.site || siteOf(x.site));
}
function siteList() {
  return [{ id: 'qwen', name: 'Qwen', home: QWEN_URL, part: 'persist:qwen' },
    ...Object.entries(SITES).map(([id, s]) => ({ id, name: s.name.replace(/ \(сайт\)$/, ''), home: s.home, part: 'persist:' + id }))];
}
const siteOf = (id) => siteList().find((x) => x.id === id);

// --- настройки
// TOTEMBOTS_CONFIG / TOTEMBOTS_MEMORY - свои файлы для тестов, чтобы не трогать настройки владельца
const cfgPath = () => process.env.TOTEMBOTS_CONFIG || path.join(LOCAL, 'config.json');
// по умолчанию: настоящий сервер, хозяин - владелец, боты заходят по кнопке «Старт» (startOnLaunch - сами), голос Qwen
let cfg = { host: '', port: 25565, masters: [], bots: [], setupDone: false, startOnLaunch: false, birthYear: '2000',
  qwen: { chatMode: 'fast', planMode: 'auto', models: [] }, initiative: { enabled: true, minutes: 1 },
  voice: { enabled: true, provider: 'qwen', fallback: true, local: true, plasmo: true, volume: 0.8 } };
const MC_VERSIONS = ['26.3', '26.1', '1.21.11'];   // версии игры, которые знает бот (протокол и данные)
function loadCfg() {
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(cfgPath(), 'utf8')) }; if (cfg.host && cfg.setupDone === false && cfg.bots.length) cfg.setupDone = true; } catch {}
  // 14.12: основная версия стала 26.3 (родной протокол TotemCraft). 26.1 в настройках - прежнее значение по умолчанию, а не
  // выбор игрока: один раз перевести на 26.3. 1.21.11 (выбирали руками) оставить.
  if (!cfg.mcVer263) { if (cfg.mcVersion === '26.1') cfg.mcVersion = '26.3'; for (const b of cfg.bots || []) if (b.version === '26.1') b.version = '26.3'; cfg.mcVer263 = true; }
  // браузер для входа: выбранный в «Аккаунтах», иначе браузер Windows по умолчанию, иначе Chrome, иначе Edge
  process.env.TOTEMBOTS_BROWSER = cfg.browserPath || (() => { try { return require('./chrome-login').defaultBrowser(); } catch { return ''; } })();
  const b = cfg.brains = cfg.brains || {};
  if (!b.freeFirst) {
    const old = b.order || ['qwen', 'kimiweb', 'glmweb', 'mistralweb', 'grokweb', 'chatgptweb', 'copilotweb', 'gemini', 'groq', 'openrouter', 'deepseek'];
    b.order = ['deepseekweb', 'geminiweb', 'arenaweb', ...old.filter((x) => !['deepseekweb', 'geminiweb', 'arenaweb'].includes(x))];
    b.freeFirst = true;
  }
  // Claude по ключу - первым (если ключа нет, он просто пропускается)
  if (!b.claudeAdded) { b.order = ['claude', ...(b.order || []).filter((x) => x !== 'claude')]; b.claudeAdded = true; }
  // новые сайты (28.11: HuggingChat, Perplexity, Poe, Character AI) - в конец порядка; без входа они пропускаются
  for (const k of Object.keys(SITES)) if (!b.order.includes(k + 'web')) b.order.push(k + 'web');
  // 28.11: старая панель сохраняла и модель «по умолчанию» - она так и оставалась, когда у сервиса её уже не было
  // (OpenRouter убрал deepseek-chat-v3-0324:free). Модель «как в программе» не храним: берётся из PRESETS
  const OLD_DEFAULT = { openrouter: 'deepseek/deepseek-chat-v3-0324:free' };
  for (const [k, m] of Object.entries(b.models || {})) if (!PRESETS[k] || m === PRESETS[k].model || m === OLD_DEFAULT[k]) delete b.models[k];
}
function saveCfg() {
  // история чатов каждого бота: новые сверху, до 30
  for (const b of cfg.bots) {
    b.chats = (b.chats || []).filter((c) => c && c.id);
    if (b.chatId && !b.chats.some((c) => c.id === b.chatId)) b.chats.unshift({ id: b.chatId, at: Date.now() });
    b.chats = b.chats.slice(0, 30);
  }
  fs.mkdirSync(path.dirname(cfgPath()), { recursive: true });
  fs.writeFileSync(cfgPath(), JSON.stringify(cfg, null, 2));
}

// --- боты
const VERSION = require('./version').versionLine();   // дата сборки и коммит - в журнал каждого бота при запуске
const live = new Map();   // name -> { body, brain, log: [] }
function logTo(name, text) {
  const t = new Date().toLocaleTimeString('ru-RU');
  const l = live.get(name);
  if (!l) return;
  l.log.push(`${t} ${text}`);
  try { const dir = path.join(LOCAL, 'logs'); fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(path.join(dir, name + '.log'), `${new Date().toISOString()} ${text}\n`); } catch {}
  if (l.log.length > 400) l.log.splice(0, l.log.length - 400);
}

function startBot(name) {
  const bc = cfg.bots.find((b) => b.name === name);
  if (!bc) throw new Error('нет такого бота');
  let l = live.get(name);
  if (l && l.body && l.body.bot) return;
  if (!l) { l = { log: [] }; live.set(name, l); }
  if (!l.ver) { l.ver = true; logTo(name, VERSION); }
  const memory = memFor(bc.name);   // своя память бота
  const body = new TotemBot({ name: bc.name, password: bc.password, host: cfg.host, port: +cfg.port, version: bc.version || cfg.mcVersion || undefined, combat: bc.combat || 'defend', followDist: bc.followDist || 3, features: cfg.features || {}, quiet: !!bc.quiet,
    gender: require('./brain').personaGender(bc) });   // пол - из характера (если там написан), иначе без родовых форм
  body.onQuiet = (v) => { bc.quiet = !!v; saveCfg(); };
  body.onFollowDist = (d) => { bc.followDist = d; saveCfg(); };
  body.onCombat = (m) => { bc.combat = m; saveCfg(); };
  body.on('log', (t) => logTo(name, t));
  body.on('chat', (t) => logTo(name, t));   // канал уже в тексте: [общий], [рядом], [личка], [клан], [сервер]
  body.on('end', () => logTo(name, 'бот выключен'));
  // мысли (не сказано вслух) - и во вкладку «Жизнь»
  const brain = new Brain({ body, bridge: router, cfg: () => cfg, botCfg: bc, save: saveCfg, log: (t) => { logTo(name, t); const m = /^\((?:подумала, вслух не сказала|вслух не сказал: рядом никого)\) (.+)/.exec(t); if (m && body.thought) body.thought(m[1], false); } });
  // полная переписка с нейросетью (что ушло и что пришло, дословно) - для разбора: logs/<имя>.qwen.log, до 5 МБ
  brain.transcript = (q, a) => {
    try {
      const f = path.join(LOCAL, 'logs', name + '.qwen.log');
      try { if (fs.statSync(f).size > 5e6) fs.renameSync(f, f + '.old'); } catch {}
      fs.appendFileSync(f, `
===== ${new Date().toISOString()} ОТПРАВЛЕНО
${q}
----- ОТВЕТ
${a}
`);
    } catch {}
  };
  brain.voice = voice;
  brain.memory = memory;
  brain.onBackground = onBackground;
  body.memory = memory;
  body.worldMap = worldMap;
  body.passCacheShared = passCache;   // кэш проходимости, общий для всех ботов
  body.travel = travel;
  // деревни, спавнеры, сооружения с карты - сразу в память мест; рядом - «момент» (может, захочет сказать)
  // находка не подтвердилась (чанк перечитан строже) - забыть и место в памяти
  worldMap.onLost = (v, dim) => { for (const [bn, mem] of memories) for (const [k, p] of Object.entries(mem.data.places || {})) if (p.name === `${v.kind} у ${v.x} ${v.z}` && /нашёл по карте/.test(p.note || '')) { delete mem.data.places[k]; mem.save(); logTo(bn, `карта: «${p.name}» не подтвердилось - забыла`); } };   // карта общая - находку забывают все
  worldMap.attach(body, (v, dim) => {
    memory.place({ name: `${v.kind} у ${v.x} ${v.z}`, x: v.x, y: v.y, z: v.z, dim, note: 'нашёл по карте' }, bc.name);
    body.emit('moment', { kind: 'место', text: `рядом ${v.kind} (${v.x} ${v.y} ${v.z})`, pos: v });
    try { if (body.foundComment) body.foundComment(v.kind); } catch {}   // «ого, красиво» при хозяине (mood.js)
  });
  body.on('end', () => { if (body.manual) brain.stop(); });
  Object.assign(l, { body, brain });
  if (cfg.paused) body.setPaused(true);   // включили бота во время паузы - тоже стоит
  body.start();
  // сознание включается сразу: через 30 с после входа - первое «свободное время» (создаётся чат Qwen, бот начинает жить)
  body.once('event', () => setTimeout(() => { brain.lastEvent = 0; brain.idle(); }, 30000));
}

function stateForPanel() {
  return {
    host: cfg.host, port: cfg.port, masters: cfg.masters, paused: !!cfg.paused, startOnLaunch: !!cfg.startOnLaunch, features: cfg.features || {},
    running: [...live.values()].filter((l) => l.body && l.body.status !== 'off').length,
    sites: Object.fromEntries(Object.entries(SITES).map(([k, s]) => [k, { name: s.name, logged: k === 'deepseek' || !!(accounts && accounts.ofSite(k).length) }])),
    loginWays: LOGIN_WAYS,
    siteList: siteList().map((x) => { const a = accOf(x.id), k = keyOf(x.id, a); return { id: x.id, name: x.name,
      logged: !!(siteLogged[k] ?? (accounts ? accounts.isLogged(x.id, a) : false)),
      acc: a, accs: x.id === 'qwen' ? qwenAccIds().filter((id) => id === 'main' ? siteLogged.qwen : accounts.isLogged('qwen', id)) : accounts ? accounts.ofSite(x.id) : [],
      busy: x.id === 'qwen' ? !!(qwenBridges[a] && qwenBridges[a].busy) : !!(webChats[k] && webChats[k].busy),
      captcha: x.id === 'qwen' ? !!(qwenBridges[a] && qwenBridges[a].captcha) : false, open: x.id === 'qwen' || !!webViews[k], mine: !!myViews[k], inOrder: brainOrder().some((o) => o === x.id || o === x.id + 'web') }; }),
    accounts: accounts ? { list: accounts.list(), sites: { ...(cfg.siteAccounts || {}), qwen: qwenAccIds().filter((id) => id === 'main' ? !!siteLogged.qwen : accounts.isLogged('qwen', id)) },
      active: cfg.activeAcc || {}, limitPolicy: accounts.limitPolicy(),
      // вход на сайте по аккаунтам: true - есть, false - потерян (сайт разлогинил), нет ключа - ещё не проверяли
      live: Object.fromEntries(Object.entries(siteLogged).filter(([, v]) => v !== undefined)), loginNow } : null,
    view, start: startOn, tabs: cfg.tabs || [],
    brains: { order: (cfg.brains && cfg.brains.order) || ['qwen', 'deepseekweb', 'kimiweb', 'glmweb', 'mistralweb', 'grokweb', 'chatgptweb', 'geminiweb', 'copilotweb', 'gemini', 'groq', 'openrouter', 'deepseek'], has: Object.fromEntries(Object.keys(PRESETS).map((k) => [k, !!((cfg.brains || {}).keys || {})[k]])),
      models: Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, ((cfg.brains || {}).models || {})[k] || p.model])), presets: PRESETS,
      pin: (cfg.brains || {}).pin || '', pinOnly: !!(cfg.brains || {}).pinOnly, keysFirst: !!(cfg.brains || {}).keysFirst, pinModel: pinModel((cfg.brains || {}).pin),
      choices: [{ id: 'qwen', name: 'Qwen' }, ...Object.entries(SITES).map(([k, x]) => ({ id: k + 'web', name: x.name.replace(/ \(сайт\)$/, '') })),
        ...Object.entries(PRESETS).filter(([k]) => ((cfg.brains || {}).keys || {})[k]).map(([k, p]) => ({ id: k, name: p.name + ' (ключ)' }))],
      now: router ? (router.order().find((b) => b.id === router.lastBrain) || {}).name || '' : '', active: router ? router.order().map((b) => b.name + (router.isResting(b.id) ? ' (отдыхает)' : '')) : [] }, birthYear: cfg.birthYear || '', qwen: cfg.qwen || {}, botBusy: !!(bridge && bridge.busy), captcha: !!(bridge && bridge.captcha),
    voice: voice ? { ...voice.settings(), keys: undefined, piper: voice.piperState(), silero: voice.sileroState(), edge: voice.edgeState(), cloud: voice.cloudState() } : {},
    background: { waiting: background.lines.length, status: background.status, news: ([...memories.values()][0] ? [...memories.values()][0].data.news || [] : []).slice(-3).map((n) => n.text) },
    project: { enabled: projectEnabled(), id: project ? project.id : '', name: PROJECT_NAME, status: projectState.status },
    bots: cfg.bots.map((b) => {
      const l = live.get(b.name);
      return { name: b.name, pick: b.pick !== false, chatMode: b.chatMode || 'normal', aliases: (b.aliases || []).join(', '),
        attention: l && l.brain ? { ...l.brain.attn.count } : null, brain: l && l.brain && l.body && l.body.bot ? l.brain.status() : null, password: b.password, probe: b.probeText || '', persona: b.persona, gender: b.gender || '', chatId: b.chatId || '', chats: b.chats || [], combat: b.combat || 'defend', followDist: b.followDist || 3, limitPolicy: b.limitPolicy || '', voice: b.voice || null, state: l && l.body ? l.body.state() : { status: 'off' },
        log: l ? l.log.slice(-150) : [] };
    }),
  };
}

// панель на всё окно («Жизнь»): окна сайтов уезжают за правый край - не видны, но работают (размер тот же)
let panelFull = false;
function layout() {
  const [w, h] = win.getContentSize();
  // первый запуск: окна сайтов (любые, не только Qwen) не показывать, пока мастер не заполнен - иначе белый лист поверх него
  const hide = !(cfg.setupDone && cfg.host);
  const r = { x: panelFull || hide ? w + 10 : PANEL_WIDTH, y: TAB_H, width: Math.max(0, w - PANEL_WIDTH), height: Math.max(0, h - TAB_H) };
  for (const v of Object.values(qwenViews)) v.setBounds(r);
  for (const v of Object.values(webViews)) v.setBounds(r);
  for (const v of Object.values(myViews)) v.setBounds(r);
  if (overlay) overlay.setBounds(overlayOn ? r : { ...r, x: w + 10 });
  if (startView) startView.setBounds(startOn ? r : { ...r, x: w + 10 });
}

// --- окно входа поверх сайта без входа (login-overlay.html): размытый снимок страницы, логотип, «Войти через браузер».
// Новичку не нужно искать вход в «Мозгах».
let overlay = null, overlayOn = false, overlaySite = '';
// Логотип и снимок страницы для окна входа запоминаются (в памяти и на диске, local/ui-cache): окно входа
// показывается сразу целиком, а не пустым тёмным фоном, на который через долю секунды ложится картинка (28.11).
const UI_CACHE = path.join(LOCAL, 'ui-cache');
const logos = {}, shots = {};
function cacheGet(kind, site, mem) {
  if (mem[site] === undefined) { try { mem[site] = fs.readFileSync(path.join(UI_CACHE, `${kind}-${site}.txt`), 'utf8'); } catch { mem[site] = ''; } }
  return mem[site];
}
function cachePut(kind, site, mem, v) {
  if (!v || mem[site] === v) return;
  mem[site] = v;
  try { fs.mkdirSync(UI_CACHE, { recursive: true }); fs.writeFileSync(path.join(UI_CACHE, `${kind}-${site}.txt`), v); } catch {}
}
const logoOf = (site) => cacheGet('logo', site, logos);
const shotOf = (site) => cacheGet('shot', site, shots);
// Логотип обновляется, как значки в Chrome: показывается сохранённый сразу, а в фоне - проверка.
//  - открылась страница сайта: адрес лучшего значка на ней сменился - скачать новый (сеть только при смене);
//  - раз в неделю - условный запрос (If-None-Match / If-Modified-Since): не изменился - сайт отвечает 304 без
//    картинки, запоминаем только время проверки.
// Рядом с картинкой - logo-<сайт>.json: { url, etag, modified, at }.
const LOGO_TTL = 7 * 24 * 3600 * 1000;
const logoMeta = {};
function metaOf(site) {
  if (logoMeta[site] === undefined) { try { logoMeta[site] = JSON.parse(fs.readFileSync(path.join(UI_CACHE, `logo-${site}.json`), 'utf8')); } catch { logoMeta[site] = {}; } }
  return logoMeta[site];
}
function metaPut(site, m) { logoMeta[site] = m; try { fs.mkdirSync(UI_CACHE, { recursive: true }); fs.writeFileSync(path.join(UI_CACHE, `logo-${site}.json`), JSON.stringify(m)); } catch {} }
const iconScore = (l) => (/apple/i.test(l.rel) ? 1000 : 0) + (/\.svg(\?|$)/i.test(l.href) ? 500 : 0) + Math.min(l.size, 256) + (/\.png(\?|$)/i.test(l.href) ? 50 : 0) - (/\.ico(\?|$)/i.test(l.href) ? 100 : 0);
// ссылки на значки: со страницы (окно открыто) или из заголовка HTML главной (заранее, без окна)
async function logoLinks(site, x, view, ses, fromPage) {
  let base = view ? view.webContents.getURL() : x.home;
  let links = view ? await view.webContents.executeJavaScript(`[...document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]')]
    .map((l) => ({ rel: l.rel, href: l.href, size: parseInt(String(l.sizes || '').split('x')[0]) || 0 }))`).catch(() => []) : [];
  if (!links.length && !fromPage) {
    try {
      const r = await ses.fetch(x.home); base = r.url || x.home;
      // значки - в <head>, а он бывает огромным (у Gemini страница ~0,9 МБ, ссылка дальше 300 тыс. символов, 28.11)
      const all = await r.text(), he = all.search(/<\/head>/i);
      const html = he > 0 ? all.slice(0, he) : all.slice(0, 3000000);
      for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
        const at = (n) => (new RegExp(`\b${n}\s*=\s*["']([^"']*)["']`, 'i').exec(tag) || [])[1] || '';
        if (!/icon/i.test(at('rel')) || !at('href')) continue;
        links.push({ rel: at('rel'), href: new URL(at('href'), base).href, size: parseInt(at('sizes')) || 0 });
      }
    } catch {}
  }
  return { links: links.sort((a, b) => iconScore(b) - iconScore(a)).map((l) => l.href), base };
}
const imgType = (buf) => {
  // тип - по самому файлу: Kimi отдаёт картинки без content-type (28.11)
  const head = buf.subarray(0, 12), txt = buf.subarray(0, 200).toString('utf8');
  return head[0] === 0x89 && head[1] === 0x50 ? 'image/png' : head[0] === 0 && head[2] === 1 ? 'image/x-icon' : head[0] === 0xff && head[1] === 0xd8 ? 'image/jpeg'
    : head.toString('ascii', 0, 4) === 'RIFF' ? 'image/webp' : head.toString('ascii', 0, 3) === 'GIF' ? 'image/gif' : /<svg|<\?xml/i.test(txt) ? 'image/svg+xml' : '';
};
/**
 * Логотип сайта для окна входа - сам файл, скачанный сессией сайта (свои куки: Perplexity за Cloudflare не отдаёт
 * картинку чужому запросу), в data: URL. mode: '' - только если нет; 'page' - открылась страница: сменился адрес
 * значка - скачать; 'stale' - старше недели: условный запрос.
 */
async function fetchLogo(site, mode = '') {
  const x = siteOf(site); if (!x) return '';
  const have = logoOf(site), m = metaOf(site);
  if (have && !mode) return have;
  if (have && mode === 'stale' && Date.now() - (m.at || 0) < LOGO_TTL) return have;
  const view = site === 'qwen' ? qwen : webViews[keyOf(site)] || myViews[keyOf(site)];
  const ses = view ? view.webContents.session : session.fromPartition(partOf(site));
  const { links, base } = await logoLinks(site, x, view, ses, mode === 'page');
  if (have && mode === 'page' && (!links.length || links[0] === m.url)) return have;   // адрес тот же - сеть не нужна
  // запасной /favicon.ico (мелкий) - только когда логотипа ещё нет: хороший сохранённый им не заменять (28.11:
  // Poe без открытой страницы отдаёт в HTML только его, и крупный значок сменился мелким)
  const fallback = new URL('/favicon.ico', base).href;
  for (const url of have && m.url !== fallback ? links : [...links, fallback]) {
    try {
      const same = have && url === m.url;
      const headers = same ? { ...(m.etag ? { 'If-None-Match': m.etag } : {}), ...(m.modified ? { 'If-Modified-Since': m.modified } : {}) } : {};
      const r = await ses.fetch(url, { headers, cache: 'no-cache' });
      if (r.status === 304) { metaPut(site, { ...m, at: Date.now() }); return have; }   // не изменился
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 100 || buf.length > 400000) continue;
      const type = imgType(buf); if (!type) continue;
      cachePut('logo', site, logos, `data:${type};base64,${buf.toString('base64')}`);
      metaPut(site, { url, etag: r.headers.get('etag') || '', modified: r.headers.get('last-modified') || '', at: Date.now() });
      if (overlay && overlayOn && overlaySite.includes(':' + site + ':')) overlay.webContents.send('overlay-show', { site, name: x.name, icon: logos[site], keepStatus: true });
      return logos[site];
    } catch {}
  }
  if (have) metaPut(site, { ...m, at: Date.now() });   // сеть не ответила - старый остаётся, проверим через неделю
  return have;
}
// открылась страница сайта - сверить адрес значка (без сети, если не сменился)
function setFavicon(site) { fetchLogo(site, logoOf(site) ? 'page' : '').catch(() => {}); }
// при запуске, по одному в фоне: нет логотипа - скачать, старше недели - проверить условным запросом
setTimeout(() => { siteList().forEach((x, i) => setTimeout(() => fetchLogo(x.id, 'stale').catch(() => {}), i * 700)); }, 5000);
function loginStatus(t) {
  t = String(t).replace(/ \(сайт\)/g, '');   // «Kimi (сайт)» - служебное имя мозга, человеку - просто «Kimi»
  try { win.webContents.send('qwen-login-status', t); } catch {}
  try { if (overlay && overlayOn) overlay.webContents.send('overlay-status', t); } catch {}
}
// окно входа готово заранее (загрузка его страницы - доли секунды, но заметно при первом показе)
let overlayReady = null;
function ensureOverlay() {
  if (!overlayReady) {
    overlay = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'login-overlay-preload.js') } });
    overlay.setBackgroundColor('#111214');
    overlayReady = overlay.webContents.loadFile(path.join(__dirname, 'login-overlay.html')).catch(() => {}).then(() => { overlayLoaded = true; });
  }
  return overlayReady;
}
// снимок страницы под размытие (пустой, пока сайт не нарисовался - тогда просто тёмный фон)
async function siteShot(site) {
  try {
    const img = await viewOf(view.mode, site).webContents.capturePage();
    // почти одноцветный кадр - страница ещё не нарисовалась: не запоминать, оставить прошлый снимок
    if (!img.isEmpty()) { const sm = img.resize({ width: 32 }).toBitmap(); let mn = 255, mx = 0; for (let k = 0; k < sm.length; k += 4) { const v = sm[k + 1]; if (v < mn) mn = v; if (v > mx) mx = v; } if (mx - mn > 12) { const d = img.resize({ width: 480 }).toJPEG(70); const u = 'data:image/jpeg;base64,' + d.toString('base64'); cachePut('shot', site, shots, u); return u; } }
  } catch {}
  return '';
}
// Вход на сайте: проверен (siteLogged) или, пока проверки не было, - «входил ли когда-нибудь» (cfg.webLogged).
// Ни разу не входил - окно входа сразу, не дожидаясь проверки раз в 10 с: раньше сайт успевал показаться (28.11).
function loggedGuess(site) {
  const a = accOf(site), k = keyOf(site, a);
  if (siteLogged[k] !== undefined) return siteLogged[k];
  if ((site === 'qwen' || site === 'deepseek') && a === 'main') return undefined;
  return accounts && accounts.isLogged(site, a) ? undefined : false;
}
let overlayLoaded = false;
// Стартовый экран (start.html, 29.11): ни одного входа ещё нет - вместо Qwen с окном входа (так было после сброса)
// владелец сам выбирает нейросеть. Показывается, только когда точно известно, что входов нет (Qwen проверен), -
// иначе мелькал бы при каждом запуске, пока идёт проверка; уходит сам, как только появился вход.
let startView = null, startOn = false, startSkip = false, startReady = null;
function anyLogin() { return Object.values(siteLogged).some((v) => v === true) || Object.values(cfg.siteAccounts || {}).some((a) => a && a.length); }
function startWanted() { return !panelFull && !!(cfg.setupDone && cfg.host) && !startSkip && siteLogged.qwen === false && !anyLogin(); }
function updateStart() {
  if (!win) return;
  const want = startWanted();
  if (want === startOn) return;
  startOn = want;
  if (!want) { layout(); updateOverlay().catch(() => {}); return; }
  if (!startView) {
    startView = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'start-preload.js') } });
    startView.setBackgroundColor('#111214');
    startReady = startView.webContents.loadFile(path.join(__dirname, 'start.html')).catch(() => {});
  }
  startReady.then(() => {
    if (!startOn) return;
    startView.webContents.send('start-show', { list: startList() });
    win.contentView.addChildView(startView);   // поверх окон сайтов
    layout(); updateOverlay().catch(() => {});
  });
}
// выбрали сайт - открыть его, на нём окно входа; «Позже» - обычный вид
ipcMain.handle('start-pick', (_e, site) => { startSkip = true; startOn = false; showView('work', site); layout(); updateOverlay().catch(() => {}); return true; });
// вкладки, добавленные «+»: держатся в шапке и без входа, пока их не убрали (29.11)
ipcMain.handle('tab-pin', (_e, { site, on }) => { const t = new Set(cfg.tabs || []); if (on) t.add(String(site)); else t.delete(String(site)); cfg.tabs = [...t].filter((s) => siteOf(s)); saveCfg(); return cfg.tabs; });
ipcMain.handle('start-reset', () => { startSkip = false; updateStart(); return startOn; });   // убрали последнюю вкладку, входов нет - снова стартовый экран
// по ключу - в «Нейросети», к строке этого ключа с открытым полем и «Получить ключ»
ipcMain.handle('start-key', (_e, id) => { startSkip = true; updateStart(); try { win.webContents.send('panel-key', String(id)); } catch {} return true; });
ipcMain.handle('start-skip', () => { startSkip = true; updateStart(); return true; });
ipcMain.handle('start-go', (_e, sec) => { try { win.webContents.send('panel-go', String(sec)); } catch {} return true; });
function overlayWanted(site) {
  if (startOn) return false;   // стартовый экран сам закрывает сайты
  // и в «Моём окне»: вход у него общий с окном бота (одна сессия сайта), без входа оно так же пустое
  return !panelFull && !!(cfg.setupDone && cfg.host) && loggedGuess(site) === false
    && !(webChats[keyOf(site)] && webChats[keyOf(site)].busy);   // бот работает в окне (страница грузится) - это не «нет входа»
}
// Показать окно входа - синхронно, в том же такте, что и окно сайта: раньше оно ложилось поверх после снимка
// страницы, и сайт мелькал (28.11). Снимок под размытие и логотип приходят следом.
function updateOverlay() {
  if (!win || !qwen) return Promise.resolve();
  const site = view.site;
  if (!overlayWanted(site)) { if (overlayOn) { overlayOn = false; overlaySite = ''; layout(); try { overlay.webContents.send('overlay-hide'); } catch {} } return Promise.resolve(); }
  const key = view.mode + ':' + site + ':' + accOf(site);
  if (overlayOn && overlaySite === key) return Promise.resolve();
  overlayOn = true; overlaySite = key;
  const show = () => {
    if (overlaySite !== key) return;   // пока грузилось, переключили вкладку
    const x = siteOf(site);
    overlay.webContents.send('overlay-show', { site, name: x ? x.name : site, icon: logoOf(site), shot: shotOf(site), ...overlayAccounts(site) });   // запомненные - сразу
    win.contentView.addChildView(overlay);   // поверх окна сайта
    layout();
    siteShot(site).then((shot) => { if (shot && overlaySite === key) overlay.webContents.send('overlay-show', { site, name: x ? x.name : site, icon: logoOf(site), shot, keepStatus: true }); });
    if (!logoOf(site)) fetchLogo(site).catch(() => {});
  };
  if (overlayLoaded) { show(); return Promise.resolve(); }
  return ensureOverlay().then(() => { overlayLoaded = true; show(); });
}
// Окно входа: какими аккаунтами войти. Аккаунты, что уже есть в программе, но ещё не вошли на этот сайт, - «войти
// как»: в браузере аккаунта уже есть вход в Google, остаётся выбрать его на сайте. Новичку (один пустой аккаунт)
// - одна кнопка «Войти через <браузер>».
function overlayAccounts(site) {
  if (!accounts) return { accs: [] };
  const used = (id) => Object.values(cfg.siteAccounts || {}).filter((arr) => arr.includes(id)).length;
  const list = accounts.list().filter((a) => !accounts.isLogged(site, a.id)).map((a) => ({ id: a.id, label: a.label, color: a.color, sites: used(a.id) }));
  const simple = accounts.list().length === 1 && !used('main');
  return { accs: simple ? [] : list };
}
// сайт догрузился: проверить вход сразу (а не через 10 с) и обновить размытый снимок под окном входа
async function siteLoaded(site, a) {
  a = accOf(site, a);
  const k = keyOf(site, a);
  try { const v = await Promise.race([site === 'qwen' ? qwenView(a).webContents.executeJavaScript('!!localStorage.getItem("token")') : webChat(site, a).loggedIn(), new Promise((r) => setTimeout(() => r(undefined), 3000))]); if (v !== undefined) siteLogged[k] = v; } catch {}
  if (a !== accOf(site)) return;   // окно не того аккаунта, что сейчас открыт у сайта
  await updateOverlay().catch(() => {});
  if (overlay && overlayOn && overlaySite.includes(':' + site + ':')) { const shot = await siteShot(site); if (shot) overlay.webContents.send('overlay-show', { site, name: (siteOf(site) || {}).name || site, icon: logoOf(site), shot, keepStatus: true }); fetchLogo(site).catch(() => {}); }
}
// Всплывающее меню поверх всего окна (popup.html): панель не может нарисовать меню поверх окон сайтов, а меню
// аккаунта у вкладки сайта уходило бы под сайт. Прозрачный слой на всё окно, пока меню открыто.
let popup = null, popupReady = null, popupWait = null;
function ensurePopup() {
  if (!popupReady) {
    popup = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'popup-preload.js') } });
    popup.setBackgroundColor('#00000000');
    popupReady = popup.webContents.loadFile(path.join(__dirname, 'popup.html')).catch(() => {});
  }
  return popupReady;
}
ipcMain.on('popup-pick', (_e, id) => {
  const [w, h] = win.getContentSize();
  popup.setBounds({ x: w + 10, y: 0, width: w, height: h });
  const done = popupWait; popupWait = null; if (done) done(id);
});
// { x, y, items, align } - координаты окна программы; ответ - id выбранного пункта или null
ipcMain.handle('popup-menu', async (_e, d) => {
  await ensurePopup();
  if (popupWait) popupWait(null);
  const [w, h] = win.getContentSize();
  popup.setBounds({ x: 0, y: 0, width: w, height: h });
  win.contentView.addChildView(popup);   // поверх всего, и окна входа тоже
  popup.webContents.send('popup-open', { ...d, w, h });   // размер окна - сразу: слой только что растянут, его страница ещё не знает
  popup.webContents.focus();
  return new Promise((ok) => { popupWait = ok; });
});
// войти на сайт: аккаунтом id, 'new' - новым аккаунтом, пусто - тем, каким сайт сейчас открыт
ipcMain.handle('overlay-login', async (_e, site, id) => loginTo(site, id));
// какой вход идёт сейчас (сайт или сервис, аккаунт): панель показывает «Идёт вход ... - Отменить»
let loginNow = null;
async function loginTo(site, id, method = '') {
  loginNow = { site, acc: id === 'new' ? '' : id || accOf(site), at: Date.now() };
  try { return await loginToRun(site, id, method); } finally { loginNow = null; }
}
async function loginToRun(site, id, method = '') {
  if (site === 'qwen') {
    const a = id === 'new' ? accounts.add().id : id || accOf(site);
    const r = await loginQwen(a);
    if (r && r.ok) { accounts.markLogged('qwen', a, true); accounts.setActive('qwen', a); view.acc = ''; showView(view.mode, view.site); }
    else if (id === 'new') dropAccount(a);
    await checkLogins();
    return { ...(r || {}), id: a };
  }
  // новый аккаунт - черновик, пока не вошли: не вошли (закрыли браузер) - его нет, ничего не осталось
  const a = id === 'new' ? accounts.add().id : id || accOf(site);
  const r = await loginSite(site, a);
  if (r && r.ok) { accounts.setActive(site, a); if (method && accounts.get(a) && !accounts.get(a).method) { accounts.get(a).method = method; saveCfg(); } showView(view.mode, view.site); }
  else if (id === 'new') dropAccount(a);
  await checkLogins();
  return { ...(r || {}), id: a };
}
function dropAccount(id) { accounts.remove(id); try { fs.rmSync(path.join(app.getPath('userData'), 'accounts', id), { recursive: true, force: true }); } catch {} }
// аватарка Google - в data: URL (панель не грузит картинки из интернета)
async function photoData(url) { try { const r = await require('electron').net.fetch(url.replace(/=s\d+(-c)?$/, '') + '=s96-c'); if (!r.ok) return ''; const b = Buffer.from(await r.arrayBuffer()); return `data:${r.headers.get('content-type') || 'image/jpeg'};base64,${b.toString('base64')}`; } catch { return ''; } }
// «Добавить аккаунт Google»: браузер нового аккаунта на входе в Google; вошли - аккаунт с почтой и аватаркой,
// не вошли - его нет
ipcMain.handle('acc-create-google', async () => createAcc('google'));
// добавить аккаунт через сервис входа (Google, Microsoft, GitHub, Apple): браузер нового аккаунта на его странице;
// вошли - аккаунт есть (имя - почта или ник, если сервис его показал), нет - аккаунта нет
ipcMain.handle('acc-create', async (_e, a) => (a && typeof a === 'object' ? createAcc(a.method, a.label) : createAcc(a)));   // { method, label } - профиль с именем
async function createAcc(method, label = '') {
  if (!['google', 'microsoft', 'github', 'apple'].includes(method)) return { ok: false, error: 'нет такого способа входа' };
  const a = accounts.add(String(label || '').trim().slice(0, 60));
  loginNow = { method, acc: '', at: Date.now() };
  // в журнал входов тоже (logs/login.log): раньше добавление аккаунта туда не писалось - разбирать было нечего
  const status = (t) => { loginStatus(t); try { fs.mkdirSync(path.join(LOCAL, 'logs'), { recursive: true }); fs.appendFileSync(path.join(LOCAL, 'logs', 'login.log'), new Date().toISOString() + ` [аккаунт ${method}] ` + t + String.fromCharCode(10)); } catch {} };
  try {
    const { google, who } = await loginViaChrome(accounts.profileDir(a.id), status, method, { keep: true });
    if (method === 'google') for (const g of google || []) if (g.photo) g.photoData = await photoData(g.photo);
    accounts.confirm(a.id, method === 'google' ? google : [], { method, who });
    status('Готово: профиль ' + accounts.get(a.id).label + ' создан');
    return { ok: true, id: a.id };
  } catch (e) { dropAccount(a.id); status('Профиль не создан: ' + e.message); return { ok: false, error: e.message }; }
  finally { loginNow = null; }
}
ipcMain.handle('login-cancel', () => cancelLogin());
ipcMain.handle('strip-h', (_e, h) => { const v = h > 50 ? 68 : 42; if (v !== TAB_H) { TAB_H = v; layout(); } return TAB_H; });

// Окна лежат друг на друге: показанное - сверху, остальные продолжают работать (бот отвечает и в скрытом окне).
// «Моё окно» сайта - отдельная страница с тем же входом: там владелец меняет настройки, голос, пишет сам, а бот
// туда не заходит. Создаётся при первом открытии.
// Окна сайтов - по аккаунтам (accounts.js): ключ окна - сайт у «Основного», сайт~аккаунт у остальных.
// Без аккаунта в вызове - аккаунт, которым сайт сейчас открыт (активный). Qwen - пока один аккаунт («Основной»).
const accOf = (site, a) => a || (!accounts ? 'main' : site === 'qwen' ? (accounts.get((cfg.activeAcc || {}).qwen) ? cfg.activeAcc.qwen : 'main') : accounts.active(site));
const keyOf = (site, a) => (accounts ? accounts.key(site, accOf(site, a)) : site);
const partOf = (site, a) => (accounts ? accounts.part(site, accOf(site, a)) : 'persist:' + site);
const myViews = {};
function myView(site, a) {
  a = accOf(site, a);
  const k = keyOf(site, a);
  if (myViews[k]) return myViews[k];
  const x = siteOf(site);
  const ses = session.fromPartition(partOf(site, a));
  const v = new WebContentsView({ webPreferences: { preload: SITE_PRELOAD, session: ses } });
  win.contentView.addChildView(v, 0);
  v.webContents.loadURL(x.home);
  v.webContents.on('page-favicon-updated', () => setFavicon(site));
  v.webContents.on('did-finish-load', () => setTimeout(() => siteLoaded(site, a), 800));
  rejectCookies(v.webContents);
  v.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 700, webPreferences: { preload: SITE_PRELOAD, session: ses } } }));
  myViews[k] = v;
  layout();
  return v;
}
function viewOf(mode, site) { return mode === 'mine' ? myView(site) : site === 'qwen' ? qwenView(accOf('qwen')) : webView(site); }
function showView(mode, site) {
  if (!siteOf(site)) site = 'qwen';
  // открыли сайт сами (вкладка, «+», «Открыть») - стартовый экран уходит, на сайте без входа - окно входа (29.11:
  // сайт из «+» ложился поверх стартового экрана голым, окно входа не показывалось - можно было войти прямо в сайте)
  if (startOn) { startSkip = true; startOn = false; layout(); }
  mode = mode === 'mine' ? 'mine' : 'work';
  // та же вкладка ещё раз (нажимают подряд) - ничего не трогать: раньше окно входа пряталось и показывалось
  // заново, и мерцало всё (28.11)
  if (view.mode === mode && view.site === site && view.acc === accOf(site) && win.contentView.children.includes(viewOf(mode, site))) return view;
  view = { mode, site, acc: accOf(site) };
  win.contentView.addChildView(viewOf(view.mode, site));   // уже добавленное окно переносится наверх
  if (overlayOn && overlayWanted(site)) {
    // с сайта без входа на другой без входа: окно входа не прятать, а сразу поверх с новым содержимым
    overlaySite = '';
    updateOverlay();
    return view;
  }
  if (overlayOn) { overlayOn = false; overlaySite = ''; try { overlay.webContents.send('overlay-hide'); } catch {} }
  layout();
  updateOverlay();
  return view;
}
// старые названия вкладок: bot - окно бота Qwen, mine - моё окно Qwen, имя сайта - окно бота на сайте
function showTab(name) { return name === 'mine' ? showView('mine', 'qwen') : showView('work', name === 'bot' ? 'qwen' : name); }
function openMine(url) { showView('mine', 'qwen'); myView('qwen').webContents.loadURL(url); }
function brainOrder() { return (cfg.brains && cfg.brains.order) || ['deepseekweb', 'geminiweb', 'arenaweb', 'qwen']; }
// вошёл ли владелец на сайтах (по окнам бота, которые уже открыты)
async function checkLogins() {
  // страница может не отвечать (грузится, проверка «не робот»): ждать её не больше 3 с, иначе зависала вся проверка
  // и окно входа поверх сайта не появлялось (28.11)
  const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(undefined), ms))]);
  await Promise.all(Object.entries(qwenViews).map(async ([a, v]) => { try { const x = await within(v.webContents.executeJavaScript('!!localStorage.getItem("token")'), 3000); if (x !== undefined) siteLogged[accounts.key('qwen', a)] = x; } catch {} }));
  await Promise.all(Object.entries(viewInfo).map(async ([k, x]) => { try { const v = await within(webChat(x.site, x.acc).loggedIn(), 3000); if (v !== undefined) siteLogged[k] = v; } catch {} }));
  // вошли прямо в окне сайта (не через браузер) - программа замечает сама, отмечать вручную не нужно (было «Уже вошёл
  // прямо в окне» в меню): без отметки бот этим аккаунтом не думал
  for (const [k, x] of Object.entries(viewInfo)) if (siteLogged[k] === true && !accounts.isLogged(x.site, x.acc)) accounts.markLogged(x.site, x.acc, true);
  for (const a of Object.keys(qwenViews)) if (a !== 'main' && siteLogged[accounts.key('qwen', a)] === true && !accounts.isLogged('qwen', a)) accounts.markLogged('qwen', a, true);
  updateStart();
  updateOverlay().catch(() => {});
}
setInterval(checkLogins, 10000);
setTimeout(() => { if (app.isReady()) try { ensureOverlay(); } catch {} }, 3000);
// сайты, где владелец уже входил, открыть заранее в фоне по одному: первое нажатие на вкладку - сразу готовая
// страница, а не загрузка с нуля (28.11). Без входа сайты не грузим заранее: их всё равно закрывает окно входа
setTimeout(() => {
  // окно активного аккаунта каждого сайта со входом (остальные аккаунты - когда понадобятся: лимит, переключение)
  const ids = Object.keys(cfg.siteAccounts || {}).filter((id) => SITES[id] && accounts.ofSite(id).length && !webViews[keyOf(id)]);
  ids.forEach((id, i) => setTimeout(() => { try { if (win && !webViews[keyOf(id)]) webView(id); } catch {} }, i * 1500));
}, 6000);
setTimeout(checkLogins, 2500);   // сразу после загрузки страниц, а не через 10 с («сайты загрузились, а пишет - нет мозгов»)

// Плашки про куки (Grok и др., 29.11): программа сама отказывается от необязательных - «Reject All» / «Отклонить».
// Только кнопка внутри блока, где речь о куки/согласии; ждём её до 30 с после загрузки страницы.
const COOKIE_REJECT = `(() => { if (window.__tbCk) return; window.__tbCk = 1;
  const RE = /^(reject all|reject|reject optional|decline|decline all|deny|deny all|refuse all|only (necessary|essential)( cookies)?|(use )?(strictly )?necessary (cookies )?only|отклонить( все)?|отказаться|только необходимые)$/i;
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const go = () => { for (const b of document.querySelectorAll('button, [role=button], a')) {
    const t = (b.innerText || '').trim(); if (!t || t.length > 40 || !RE.test(t) || !vis(b)) continue;
    for (let p = b, i = 0; p && i < 8; p = p.parentElement, i++) if (/cookie|куки|consent|согласи/i.test((p.innerText || '').slice(0, 800) + ' ' + p.id + ' ' + p.className)) { b.click(); return true; } } return false; };
  if (go()) return; const mo = new MutationObserver(() => { if (go()) mo.disconnect(); });
  mo.observe(document.documentElement, { childList: true, subtree: true }); setTimeout(() => mo.disconnect(), 30000); })()`;
const rejectCookies = (wc) => wc.on('did-finish-load', () => wc.executeJavaScript(COOKIE_REJECT).catch(() => {}));
function qwenView(a = 'main') {
  if (qwenViews[a]) return qwenViews[a];
  const k = accounts.key('qwen', a), ses = session.fromPartition(accounts.part('qwen', a));
  ses.setUserAgent((cfg.siteUA && cfg.siteUA[k]) || CHROME_UA);
  const v = new WebContentsView({ webPreferences: { preload: SITE_PRELOAD, session: ses, backgroundThrottling: false } });
  win.contentView.addChildView(v, 0);
  v.webContents.setAudioMuted(true);
  v.webContents.loadURL(QWEN_URL);
  v.webContents.on('page-favicon-updated', () => setFavicon('qwen'));
  v.webContents.on('did-finish-load', () => setTimeout(() => siteLoaded('qwen', a), 800));
  v.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 700, webPreferences: { preload: SITE_PRELOAD, session: ses } } }));
  qwenViews[a] = v;
  const b = qwenBridges[a] = new QwenBridge(v.webContents);
  b.birthYear = () => cfg.birthYear || '';
  b.onAttention = (t) => { t = String(t).replace(/^Qwen/, `Qwen · ${(accounts.get(a) || {}).label || a}`); for (const name of live.keys()) logTo(name, t); loginStatus(t); };
  layout();
  return v;
}
function qwenBridge(a = 'main') { if (!qwenBridges[a]) qwenView(a); return qwenBridges[a]; }
// аккаунты Qwen: «Основной» (прежний вход) и те, кто вошёл в Qwen
function qwenAccIds() { return [...new Set(['main', ...(accounts ? accounts.ofSite('qwen') : [])])]; }
const webViews = {}, webChats = {}, viewInfo = {};   // viewInfo: ключ окна -> { site, acc }
function webView(site, a) {
  a = accOf(site, a);
  const k = keyOf(site, a);
  if (webViews[k]) return webViews[k];
  const ses = session.fromPartition(partOf(site, a));
  ses.setUserAgent((cfg.siteUA && cfg.siteUA[k]) || CHROME_UA);
  const v = new WebContentsView({ webPreferences: { preload: SITE_PRELOAD, session: ses, backgroundThrottling: false } });
  win.contentView.addChildView(v, 0);
  v.webContents.setAudioMuted(true);
  v.webContents.loadURL(SITES[site].home);
  v.webContents.on('page-favicon-updated', () => setFavicon(site));
  v.webContents.on('did-finish-load', () => setTimeout(() => siteLoaded(site, a), 800));   // SPA дорисовывает поле ввода
  rejectCookies(v.webContents);
  v.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 700, webPreferences: { preload: SITE_PRELOAD, session: ses } } }));
  webViews[k] = v; viewInfo[k] = { site, acc: a };
  layout();
  return v;
}
function webChat(site, a) {
  a = accOf(site, a);
  const k = keyOf(site, a);
  if (webChats[k]) return webChats[k];
  const w = new WebChat(webView(site, a).webContents, site, (t) => { try { loginStatus(t); } catch {} });
  w.acc = a;
  w.inUse = () => view.mode === 'work' && view.site === site && accOf(site) === a;
  return (webChats[k] = w);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 920, minWidth: 1000, minHeight: 600,
    title: 'TotemBots', backgroundColor: '#1e1f22',
    webPreferences: { preload: path.join(__dirname, 'panel-preload.js') },
  });
  win.loadFile(path.join(__dirname, 'panel.html'));

  const qs = session.fromPartition('persist:qwen');
  qs.setUserAgent((cfg.siteUA && cfg.siteUA.qwen) || CHROME_UA);
  qwen = new WebContentsView({ webPreferences: { preload: SITE_PRELOAD, session: qs, backgroundThrottling: false } });
  qwenViews.main = qwen;
  qwen.webContents.on('did-finish-load', () => setTimeout(() => siteLoaded('qwen', 'main'), 800));
  qwen.webContents.on('page-favicon-updated', () => setFavicon('qwen'));
  win.contentView.addChildView(qwen);
  // первый запуск: окно сайта лежит поверх панели и закрывало мастер настройки (23.11, установка у друга) - спрятать до «Готово»
  if (!(cfg.setupDone && cfg.host)) qwen.setVisible(false);
  qwen.webContents.loadURL(QWEN_URL);
  qwen.webContents.setAudioMuted(true);   // сайт сам не звучит: голос идёт только туда, где выбрано в «Голосе»
  bridge = new QwenBridge(qwen.webContents);
  qwenBridges.main = bridge;
  accounts = new Accounts(() => cfg, saveCfg, app.getPath('userData'));
  // браузеры аккаунтов, которых нет (брошенные черновики), - с диска
  try { const ids = new Set(cfg.accounts.map((a) => a.id)), d = path.join(app.getPath('userData'), 'accounts');
    for (const n of fs.readdirSync(d)) if (!ids.has(n) && /^a[a-z0-9]{6}$/.test(n)) fs.rmSync(path.join(d, n), { recursive: true, force: true }); } catch {}
  bridge.birthYear = () => cfg.birthYear || '';
  // мозги по очереди: Qwen-сайт и нейросети по ключу (router.js)
  // DeepSeek и другие сайты: у каждого своё окно со своим входом (под окном бота; показать - вкладка сайта).
  // Окно создаётся, когда нужно: вход, вкладка или сайт уже входил (cfg.webLogged) - чтобы не грузить все сайты сразу.
  dsView = webView('deepseek');
  const dsChat = webChat('deepseek');
  ipcMain.handle('deepseek-test', async () => { try { const r = await dsChat.ask('', 'Это проверка связи. Ответь одним словом: работает'); return 'ответ: ' + r.answer + ' (чат ' + r.chatId + ')'; } catch (e) { return 'ошибка: ' + e.message; } });
  router = new Router({ qwen: bridge, cfg: () => cfg, webs: {}, save: () => saveCfg(), log: (t) => { for (const name of live.keys()) logTo(name, t); } });
  project = new QwenProject({ bridge, cfg: () => cfg, save: saveCfg, dir: path.join(dataDir(), 'project'),
    log: (t) => { for (const name of live.keys()) logTo(name, t); loginStatus(t); } });
  // новые чаты - вне проекта Qwen: создание чата в проекте висело по 40-80 с, а потом Qwen не отвечал (23.11)
  bridge.projectId = () => (cfg.qwenProject && cfg.qwenProject.enabled === true ? project.id : '');
  bridge.beforeNewChat = async () => {
    if (!projectEnabled()) return;
    try { if (!project.id || !(await project.exists())) await project._ensure(); } catch (e) { logAll('проект Qwen: ' + e.message + ' (чат будет вне проекта)'); }
  };
  // память уходит мозгу в сообщениях ([память]), отдельная синхронизация файла в проект Qwen через окно сайта - лишние
  // переходы и зависания (владелец: «зачем опять проект открылся»): выключена
  // startProjectSync();
  voice = new Voice({ cfg: () => cfg, bridge, dir: app.getPath('userData'), toPanel: (ch, d) => win.webContents.send(ch, d),
    log: (name, t) => logTo(name, t) });
  voice.emitPcm = (name, pcm, rate) => {
    const l = live.get(name);
    if (l && l.body) l.body.sendVoice(pcm, rate).then((ok) => logTo(name, ok ? 'голос отправлен в Plasmo Voice' : 'голос в Plasmo Voice: бот не на сервере')).catch((e) => logTo(name, 'голос в Plasmo Voice: ' + e.message));
  };
  bridge.onAttention = (t) => { for (const name of live.keys()) logTo(name, t); loginStatus(t); };
  router.onAttention = bridge.onAttention;
  // сайт как мозг - только аккаунтом, которым на нём вошли (DeepSeek «Основной» - как раньше, всегда)
  router.webFor = (site, a = 'main') => SITES[site] && ((site === 'deepseek' && a === 'main') || accounts.isLogged(site, a)) ? webChat(site, a) : null;
  // аккаунты сайта: активный первым, дальше по порядку входа
  router.accountsFor = (site) => {
    const on = accounts.ofSite(site), act = accounts.active(site);
    const ids = on.length ? [act, ...on.filter((x) => x !== act)].filter((x) => on.includes(x)) : ['main'];
    return ids.map((id) => ({ id, label: (accounts.get(id) || {}).label || id }));
  };
  router.limitPolicy = () => accounts.limitPolicy();
  // Qwen: аккаунты со входом, открытый первым; мост аккаунта создаётся, когда понадобится
  router.qwenAccounts = () => { const act = accOf('qwen'), ids = qwenAccIds().filter((id) => id === 'main' || accounts.isLogged('qwen', id));
    return [act, ...ids.filter((x) => x !== act)].filter((x) => ids.includes(x)).map((id) => ({ id, label: (accounts.get(id) || {}).label || id })); };
  router.qwenFor = (a) => qwenBridge(a);

  // Вход через Google открывается всплывающим окном: в том же профиле, чтобы вход сохранился.
  qwen.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: { width: 520, height: 700, webPreferences: { preload: SITE_PRELOAD, session: qs } },
  }));

  win.on('resize', () => {
    layout();
    // окно поменяло размер, пока открыто меню, - закрыть его (иначе висит не там)
    if (popupWait && popup) { const [w, h] = win.getContentSize(); popup.setBounds({ x: w + 10, y: 0, width: w, height: h }); const done = popupWait; popupWait = null; done(null); }
  });
  layout();
}

// --- фон общего чата: один журнал на всех ботов, сжатие служебным чатом Qwen (CHAT.md)
const background = { lines: [], seen: new Map(), lastRun: Date.now(), busy: false, status: '' };
function onBackground({ from, text, at }) {
  const key = from + '|' + text;
  const prev = background.seen.get(key);
  if (prev && at - prev < 60000) return;   // одно сообщение слышат несколько ботов
  background.seen.set(key, at);
  if (background.seen.size > 500) background.seen.clear();
  const t = new Date(at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  background.lines.push(`${t} ${from}: ${String(text).slice(0, 200)}`);
  if (background.lines.length > 300) background.lines.splice(0, background.lines.length - 300);
}
const SERVICE_INTRO = 'Ты служебный помощник ботов-игроков Minecraft. Я присылаю куски общего чата сервера. ' +
  'Сожми каждый кусок в 3-6 коротких строк по-русски, без лишних слов: кто что искал или просил, о чём договорились, ' +
  'события (рейд, ивент, гриф, ссора, поиск напарника, торговля), упоминания ботов. Пустую болтовню пропускай. ' +
  'Только строки, каждая с новой строки, без нумерации и без markdown. Если важного нет - ответь одним словом: пусто.';
async function summarizeBackground(force = false) {
  const n = background.lines.length;
  if (background.busy || !n || cfg.paused) return;   // пауза - никаких обращений к нейросетям
  if (!force && n < 60 && (n < 5 || Date.now() - background.lastRun < 15 * 60000)) return;
  background.busy = true;
  const chunk = background.lines.splice(0, 120);
  try {
    const sc = cfg.serviceChat || {};
    const q = cfg.qwen || {};
    const opt = { mode: 'fast', models: q.serviceModels && q.serviceModels.length ? q.serviceModels : [] };
    if (!sc.id || (sc.uses || 0) >= 50) {   // новый служебный чат (внутри проекта, если он есть)
      const r = await router.ask('', SERVICE_INTRO + '\n\nОтветь «ок».', opt);
      sc.id = r.chatId; sc.uses = 0;
    }
    const { answer } = await router.ask(sc.id, 'Кусок общего чата:\n' + chunk.join('\n'), opt).catch(async (e) => {
      if (!/PARENT_NOT_FOUND/.test(e.message)) throw e;
      const r = await router.ask('', SERVICE_INTRO + '\n\nОтветь «ок».', opt); sc.id = r.chatId; sc.uses = 0;
      return router.ask(sc.id, 'Кусок общего чата:\n' + chunk.join('\n'), opt);
    });
    sc.uses = (sc.uses || 0) + 1;
    cfg.serviceChat = sc; saveCfg();
    const lines = String(answer).replace(/```[a-z]*|```/gi, '').split('\n').map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
      .filter((l) => l && !/^пусто\.?$/i.test(l)).slice(0, 6);
    if (lines.length) for (const m of memories.values()) m.news(lines);   // новости сервера - каждому
    background.status = `${new Date().toLocaleTimeString('ru-RU')}: сжато ${chunk.length} строк → ${lines.length} новостей`;
    for (const name of live.keys()) logTo(name, 'фон чата: ' + background.status);
  } catch (e) {
    background.lines.unshift(...chunk);   // не потерять - попробуем позже
    background.status = 'ошибка сжатия: ' + e.message;
  } finally { background.busy = false; background.lastRun = Date.now(); }
}
setInterval(() => summarizeBackground(false).catch(() => {}), 60000);

// --- проект Qwen: создать при входе, память туда - если изменилась, не чаще раза в 10 минут
function logAll(t) { for (const name of live.keys()) logTo(name, t); }
function dataDir() { return process.env.TOTEMBOTS_MEMORY || app.getPath('userData'); }
let projectState = { status: '', syncedVersion: -1, syncedAt: 0, busy: false };
function projectEnabled() { return !cfg.qwenProject || cfg.qwenProject.enabled !== false; }
async function projectSync(force = false) {
  if (!projectEnabled() || projectState.busy || cfg.paused) return;
  if (bridge && (bridge.resting || bridge.captcha)) return;
  // память в проект - только в тишине: не во время ответа и не сразу после (22.11: чат ещё грузил ответ, а синхронизация
  // открыла проект поверх и окно застряло). Мозги ботов ждут ответа - тоже не сейчас
  if (bridge && (bridge.busy > 0 || Date.now() - (bridge.lastAskAt || 0) < 30000)) return;
  if ([...live.values()].some((l) => l.brain && (l.brain.busy || (l.brain.pending || []).length))) return;   // лимит или проверка: не открывать проект зря (22.11: «начала новый проект на том же сайте»)
  if (!force && ![...live.values()].some((l) => l.body && l.body.status !== 'off')) return;   // до «Старт» - не трогать Qwen
  const memVer = [...memories.values()].reduce((s, m) => s + m.version, 0);
  if (!force && (memVer === projectState.syncedVersion || Date.now() - projectState.syncedAt < 10 * 60000)) return;
  projectState.busy = true;
  try {
    const logged = await qwen.webContents.executeJavaScript('!!localStorage.getItem("token")').catch(() => false);
    if (!logged) { projectState.status = 'ждёт входа в Qwen'; return; }
    if (!project.id || !(await project.run(() => project.exists()))) await project.ensure();
    const v = memVer;
    projectState.status = 'обновляю память...';
    // в проекте - разделами по ботам: каждый читает только свою (так сказано во вводной)
    // синхронизация зависла (окно проекта не открылось) - бросить через 60 с и вернуть страницу, чтобы мозг не встал
    const r = await Promise.race([project.syncMemory([...memories.entries()].map(([n, m]) => `# ПАМЯТЬ БОТА ${n} (только для ${n}, другим ботам - не их)\n\n` + m.markdown()).join('\n\n')), new Promise((_, no) => setTimeout(() => no(new Error('синхронизация памяти зависла - пропущена')), 60000))]).catch(async (e) => { try { bridge.needReload = true; await qwen.webContents.loadURL('https://chat.qwen.ai/'); } catch {} throw e; });
    projectState.syncedVersion = v; projectState.syncedAt = Date.now();
    projectState.status = r + ', ' + new Date().toLocaleTimeString('ru-RU');
  } catch (e) {
    projectState.status = 'ошибка: ' + e.message;
    projectState.syncedAt = Date.now();   // не долбить при ошибке, повтор через 10 минут
  } finally { projectState.busy = false; }
}
function startProjectSync() {
  setTimeout(() => projectSync(false), 15000);   // только если боты уже работают (см. projectSync)
  setInterval(() => projectSync(false), 60000);
}

// --- панель
ipcMain.handle('qwen-reload', () => qwen.webContents.loadURL(QWEN_URL));
ipcMain.handle('qwen-tab', (_e, name) => showTab(name));
// настоящие текстуры из клиента владельца (mctex.js) и живой вид глазами бота (eyeview.js) для окна «Жизнь»
const mcTex = new (require('./mctex').McTex)(LOCAL);
setTimeout(() => { try { mcTex.ensure(cfg.mcJar); } catch {} }, 3000);   // текстуры вшиты в программу; из исходников без них - клиент с компьютера
const eyes = new Map();
ipcMain.handle('item-icons', (_e, names) => { const out = {}; if (!mcTex.ready) mcTex.ensure(cfg.mcJar); for (const n of (names || []).slice(0, 80)) out[n] = mcTex.icon(n); return out; });
ipcMain.handle('bot-eye', (_e, name) => {
  const l = live.get(name); if (!l || !l.body || !l.body.bot || !mcTex.ready) return '';
  if (!eyes.has(name)) eyes.set(name, new (require('./eyeview').EyeView)(mcTex));
  return eyes.get(name).frame(l.body);
});
// «Жизнь» на видеокарте (glfeed.js): камера 20 раз в секунду, блоки вокруг, текстуры граней
const glFeed = new (require('./glfeed').GlFeed)(mcTex);
// схемы для стройки (schematics.js, 29.11): вкладка «Схемы» рядом с «Бот / Вы»; папка - TOTEMBOTS_SCHEMATICS
let schemMgr = null;
function schem() { if (!schemMgr) schemMgr = new (require('./schematics').Schematics)(process.env.TOTEMBOTS_SCHEMATICS, mcTex); return schemMgr; }
const onlineBodies = () => [...live.values()].map((l) => l.body).filter((b) => b && b.status === 'online' && b.bot && b.bot.entity);
const bodyOf = (name) => { const l = live.get(name); return l && l.body && l.body.status === 'online' && l.body.bot ? l.body : null; };
// что есть у бота: инвентарь и свои сундуки по памяти (obtain.js noteChest)
function haveOf(body) {
  const m = {};
  if (!body) return m;
  try { for (const i of body.bot.inventory.items()) m[i.name] = (m[i.name] || 0) + i.count; } catch {}
  try { for (const c of Object.values((body.memory && body.memory.data.chests) || {})) for (const [n, k] of Object.entries(c.items || {})) m[n] = (m[n] || 0) + k; } catch {}
  return m;
}
const schemTry = (f) => async (_e, a) => { try { return await f(a || {}); } catch (e) { return { error: e.message }; } };
ipcMain.handle('schem-list', schemTry(() => { const s = schem(); return { dir: s.ensure(), items: s.list() }; }));
ipcMain.handle('schem-folder', schemTry((a) => { const s = schem(); s.ensure(); require('electron').shell.openPath(a.rel ? s.safe(a.rel) : s.dir); return true; }));
ipcMain.handle('schem-mkdir', schemTry((a) => schem().mkdir(a.rel, a.name)));
ipcMain.handle('schem-rename', schemTry((a) => schem().rename(a.rel, a.name)));
ipcMain.handle('schem-move', schemTry((a) => schem().move(a.rel, a.to)));
ipcMain.handle('schem-trash', schemTry((a) => schem().trash(a.rel)));
ipcMain.handle('schem-import', schemTry((a) => schem().importFiles(a.files, a.to)));
ipcMain.handle('schem-thumb', schemTry((a) => schem().saveThumb(a.rel, a.png)));
ipcMain.handle('schem-load', schemTry(async (a) => { if (!mcTex.ready) mcTex.ensure(cfg.mcJar); const b = bodyOf(a.bot) || onlineBodies()[0]; return schem().load(a.rel, { rot: a.rot, mirror: a.mirror, reg: b && b.bot.registry, have: haveOf(bodyOf(a.bot)) }); }));
ipcMain.handle('schem-bots', () => onlineBodies().map((b) => { const p = b.bot.entity.position; return { name: b.opts.name, x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }; }));
ipcMain.handle('schem-progress', schemTry((a) => schem().progress(bodyOf(a.bot))));
// «Где я стою» (29.11): угол и поворот по хозяину рядом с ботом - как «поставить сюда» в Litematica
ipcMain.handle('schem-at-player', schemTry(async (a) => {
  const body = bodyOf(a.bot); if (!body) return { error: 'бот не на сервере' };
  const who = (cfg.masters || []).find((n) => body.bot.players[n] && body.bot.players[n].entity);
  if (!who) return { error: `бот вас не видит: встаньте рядом с ним (до ~100 блоков), где строить, и смотрите туда` };
  const blocks = await schem().blocksOf(a.rel), dims = [0, 1, 2].map((k) => Math.max(...blocks.map((q) => [q.x, q.y, q.z][k])) + 1);
  const e = body.bot.players[who].entity;
  return { ...require('./goals').placeNear(e.position, e.yaw, dims), who };
}));
ipcMain.handle('schem-fit', schemTry(async (a) => { const body = bodyOf(a.bot); if (!body) return { error: 'бот не на сервере' }; if (!mcTex.ready) mcTex.ensure(cfg.mcJar); return schem().fit(a.rel, body, glFeed, { x: +a.x, y: +a.y, z: +a.z, rot: a.rot, mirror: a.mirror }); }));
// примерка из чата («построй домик тут» - ждёт «строй»): показать во вкладке
ipcMain.handle('schem-pending', schemTry((a) => { const body = bodyOf(a.bot); const p = body && body.pendingBuild && body.pendingBuild(); if (!p) return null; let rel = ''; try { rel = require('path').relative(schem().dir, p.path); } catch {} return { ...p, rel, blocks: undefined }; }));
ipcMain.handle('schem-pending-clear', schemTry((a) => { const body = bodyOf(a.bot); if (body && body.clearPendingBuild) body.clearPendingBuild(); return true; }));
ipcMain.handle('schem-plan', schemTry(async (a) => { const body = bodyOf(a.bot); if (!body) return { error: 'бот не на сервере' }; return schem().plan(a.rel, body, { x: +a.x, y: +a.y, z: +a.z, rot: a.rot, mirror: a.mirror, have: haveOf(body) }); }));
ipcMain.handle('schem-build', schemTry(async (a) => {
  const body = bodyOf(a.bot); if (!body) return 'бот не на сервере';
  const p = body.bot.entity.position, num = (v, d) => (v !== '' && v !== undefined && v !== null && !isNaN(+v) ? +v : d);
  return body.run([{ act: 'goalFile', file: schem().safe(a.rel), x: num(a.x, Math.floor(p.x) + 2), y: num(a.y, Math.floor(p.y)), z: num(a.z, Math.floor(p.z) + 2), rot: +a.rot || 0, mirror: !!a.mirror, confirmed: true }], 'вкладка «Схемы»: стройка после сводки', 'master');
}));
ipcMain.handle('bot-cam', (_e, name) => { const l = live.get(name); return l && l.body ? glFeed.cam(l.body) : null; });
ipcMain.handle('bot-sphere', (_e, name) => { const l = live.get(name); try { return l && l.body && l.body.sphereView ? l.body.sphereView(150) : null; } catch { return null; } });   // «Восприятие» 5 раз в секунду
ipcMain.handle('bot-region', (_e, name) => { const l = live.get(name); return l && l.body ? glFeed.region(name, l.body) : null; });
ipcMain.handle('block-tex', (_e, keys) => { if (!mcTex.ready) mcTex.ensure(cfg.mcJar); return glFeed.texs(keys); });
ipcMain.handle('panel-full', (_e, on) => { panelFull = !!on; layout(); updateStart(); updateOverlay(); return panelFull; });
ipcMain.handle('view-show', (_e, { mode, site }) => showView(mode, site));
ipcMain.handle('view-nav', (_e, what) => {
  const wc = viewOf(view.mode, view.site).webContents;
  // окно бота, пока он там работает, не перезагружать - сорвётся ответ
  if (view.mode === 'work' && ((view.site === 'qwen' && qwenBridge(accOf('qwen')).busy) || (webChats[keyOf(view.site)] && webChats[keyOf(view.site)].busy))) return 'бот сейчас работает в этом окне - подождите';
  if (what === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  else if (what === 'home') wc.loadURL(siteOf(view.site).home);
  else if (what === 'reload') wc.reload();
  return '';
});
ipcMain.handle('site-login', (_e, site, id, method) => loginTo(site, id, method));

// --- аккаунты (accounts.js): панель - раздел «Аккаунты», значок аккаунта у вкладки сайта, окно входа
ipcMain.handle('acc-add', (_e, label) => accounts.add(label || ''));
ipcMain.handle('acc-rename', (_e, { id, label }) => accounts.rename(id, label));
// удалить аккаунт: его окна сайтов закрываются, входы (профиль браузера и сессии окон) стираются с диска
ipcMain.handle('acc-remove', async (_e, id) => {
  if (id === 'main' || !accounts.get(id)) return false;
  for (const [k, x] of Object.entries(viewInfo)) if (x.acc === id) { try { win.contentView.removeChildView(webViews[k]); webViews[k].webContents.close(); } catch {} delete webViews[k]; delete webChats[k]; delete viewInfo[k]; delete siteLogged[k]; }
  for (const k of Object.keys(myViews)) if (k.endsWith('~' + id)) { try { win.contentView.removeChildView(myViews[k]); myViews[k].webContents.close(); } catch {} delete myViews[k]; }
  if (qwenViews[id]) { try { win.contentView.removeChildView(qwenViews[id]); qwenViews[id].webContents.close(); } catch {} delete qwenViews[id]; delete qwenBridges[id]; delete siteLogged[accounts.key('qwen', id)]; }
  for (const site of [...Object.keys(SITES), 'qwen']) { try { await session.fromPartition(accounts.part(site, id)).clearStorageData(); } catch {} }
  try { fs.rmSync(path.join(app.getPath('userData'), 'accounts', id), { recursive: true, force: true }); } catch {}
  accounts.remove(id);
  showView(view.mode, view.site);
  return true;
});
// какой аккаунт у сайта открыт и думает первым
ipcMain.handle('acc-use', (_e, { site, id }) => { if (accounts.get(id)) { accounts.setActive(site, id); if (view.site === site) showView(view.mode, site); } return accOf(site); });
// выйти аккаунтом с сайта (вход в программе забывается; браузер аккаунта не трогаем)
ipcMain.handle('acc-forget', async (_e, { site, id }) => {
  accounts.markLogged(site, id, false);
  try { await session.fromPartition(accounts.part(site, id)).clearStorageData(); } catch {}
  delete siteLogged[accounts.key(site, id)];
  if (view.site === site) { view.acc = ''; showView(view.mode, site); }
  return true;
});
ipcMain.handle('limit-policy', (_e, p) => { accounts.setLimitPolicy(p); return accounts.limitPolicy(); });
ipcMain.handle('qwen-state', async () => {
  try {
    return await qwen.webContents.executeJavaScript('({ url: location.href, loggedIn: !!localStorage.getItem("token") })');
  } catch (e) {
    return { url: qwen.webContents.getURL(), loggedIn: false, error: String(e) };
  }
});
ipcMain.handle('state', () => stateForPanel());
// Ручной выбор мозга: этот - первым (или только он), модель - для Qwen и для мозгов по ключу; у сайтов модель
// выбирается на самом сайте («Мои окна»: выбранная там модель остаётся и для окна бота - вход общий).
function pinModel(id) { return id === 'qwen' ? ((cfg.qwen || {}).models || [])[0] || '' : PRESETS[id] ? ((cfg.brains || {}).models || {})[id] || PRESETS[id].model : ''; }
ipcMain.handle('brain-pin', (_e, { id, only, model }) => {
  const b = cfg.brains = cfg.brains || {};
  b.pin = id || ''; b.pinOnly = !!only;
  if (id && router) router.rest[id] = 0;   // выбрал сам - не ждать, пока он «отдохнёт»
  if (model !== undefined && id === 'qwen') { const m = String(model).trim(); cfg.qwen = cfg.qwen || {}; cfg.qwen.models = m ? [m, ...(cfg.qwen.models || []).filter((x) => x !== m)] : []; if (bridge) { bridge.limitedBy = {}; bridge.goodModel = ''; } }   // пусто в списке = «как выбрано на сайте»
  if (model !== undefined && PRESETS[id] && String(model).trim()) { b.models = b.models || {}; const m = String(model).trim(); if (m === PRESETS[id].model) delete b.models[id]; else b.models[id] = m; }
  saveCfg();
  logAll(id ? `мозг выбран вручную: ${id}${only ? ' (только он)' : ' (остальные - запасные)'}` : 'мозг: автоматически по порядку');
  return true;
});
// Список моделей для выпадающего списка (28.11, владелец: «опасно, что модель вводится текстом - ошибка в символе,
// и выбрана не та»). Модели спрашиваем у самого сервиса по ключу (тот же ключ, что для ответов), Qwen - из меню
// сайта. Ответ: { list: [{ id, name, free }], model, note }. Сохранённая модель, которой у сервиса нет, остаётся в
// списке с пометкой - чтобы было видно, что её надо поменять, а не молча подменять.
const modelCache = {};
const MODEL_SKIP = /embed|lyria|music|tts|whisper|imagen|veo|aqa|guard|moderat|transcri|speech|audio|image-generation|vision-preview|learnlm|playai|orpheus|compound/i;
async function providerModels(id, key) {
  const p = PRESETS[id];
  const get = async (url, headers) => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch(url, { headers, signal: ctl.signal });
      const body = r.ok ? '' : await r.text().catch(() => '');
      if (r.status === 401 || r.status === 403 || /api.?key|unauthori[sz]ed|invalid.{0,20}key/i.test(body)) throw new Error('ключ не подходит (сервис ответил ' + r.status + ')');
      if (!r.ok) throw new Error('сервис ответил ' + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  };
  if (p.claude) {
    const j = await get('https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': key, 'anthropic-version': '2023-06-01' });
    return (j.data || []).map((m) => ({ id: m.id, name: m.display_name ? `${m.display_name} (${m.id})` : m.id }));
  }
  const base = p.url.replace(/\/chat\/completions$/, '');
  const j = await get(base + '/models', key ? { Authorization: 'Bearer ' + key } : {});   // OpenRouter отдаёт список и без ключа
  // OpenRouter: только модели, которые пишут текст (там же музыка и картинки)
  let list = (j.data || j.models || []).filter((m) => !(m.architecture && m.architecture.output_modalities) || m.architecture.output_modalities.includes('text')).map((m) => {
    const mid = String(m.id || m.name || '').replace(/^models\//, '');
    const free = id === 'openrouter' ? /:free$/.test(mid) || (m.pricing && Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0) : undefined;
    return { id: mid, name: (m.name && m.name !== m.id && id === 'openrouter' ? `${String(m.name).replace(/\s*\(free\)\s*$/i, '')} (${mid})` : mid) + (free ? ' - бесплатно' : ''), free };
  }).filter((m) => m.id && !MODEL_SKIP.test(m.id));
  if (id === 'gemini') list = list.filter((m) => /^(gemini|gemma)/.test(m.id));
  if (id === 'openrouter') list.sort((a, b) => (b.free ? 1 : 0) - (a.free ? 1 : 0) || a.id.localeCompare(b.id));
  else list.sort((a, b) => a.id.localeCompare(b.id));
  return list;
}
ipcMain.handle('brain-models', async (_e, { id, key, refresh } = {}) => {
  const b = cfg.brains || {};
  if (id === 'qwen') {
    const model = ((cfg.qwen || {}).models || [])[0] || '';
    let list = modelCache.qwen;
    if ((!list || refresh) && bridge && !bridge.busy && siteLogged.qwen) { const names = await bridge.menuModels().catch(() => []); if (names.length) list = modelCache.qwen = names.map((n) => ({ id: n, name: n })); }
    const note = list ? '' : (bridge && bridge.busy ? 'Qwen сейчас отвечает боту - список моделей откроется чуть позже' : 'список моделей появится, когда выполнен вход на Qwen');
    return { list: list || [], model, note, auto: 'как выбрано на сайте Qwen' };
  }
  const p = PRESETS[id]; if (!p) return { list: [], model: '', note: 'у сайтов модель выбирается на самом сайте' };
  const model = (b.models || {})[id] || p.model;
  const k = String(key || '').trim() || (b.keys || {})[id];
  if (!k && id !== 'openrouter') return { list: [{ id: p.model, name: p.model + ' (обычная)' }], model, note: '' };   // подсказка про ключ - одна, в начале карточки, а не под каждым сервисом
  const ck = id + ':' + String(k || '').slice(-6);
  try {
    if (!modelCache[ck] || refresh) modelCache[ck] = await providerModels(id, k);
    return { list: modelCache[ck], model, note: modelCache[ck].length ? '' : 'сервис не дал ни одной модели' };
  } catch (e) {
    return { list: [{ id: model, name: model }], model, note: 'список не получен: ' + (e.name === 'AbortError' ? 'сервис не ответил за 12 с' : e.message), bad: /ключ не подходит/.test(e.message) };
  }
});
// мозги: ключи (только на этом компьютере, local/config.json), модели, порядок
// переписка бота с нейросетью дословно (logs/<имя>.qwen.log) - открыть в блокноте для разбора
// кнопка «Начать с нуля» (22.11, владелец: «чтобы каждый раз не просил»): метка сброса и перезапуск программы
// после системного окна (confirm/alert) Electron в Windows теряет фокус ввода: поля не печатаются (22.11: «удалил бота,
// нажал добавить - и не вписать ник»). Вернуть фокус окну и странице
ipcMain.handle('refocus', () => { try { win.blur(); win.focus(); win.webContents.focus(); } catch {} return true; });
// Данные ботов (Настройки): chats - только новые чаты с нейросетью (сразу, без перезапуска); memory - память без карты;
// all - всё (память, карта, чаты, журналы). memory и all - через метку и перезапуск, с копией в local/backup-...
ipcMain.handle('reset-chats', () => {
  for (const b of cfg.bots || []) for (const k of ['chatId', 'chats', 'warmHash', 'chatTurns', 'eyesChat', 'voiceChat']) delete b[k];
  delete cfg.routerChats; delete cfg.serviceChat; saveCfg();
  try { if (router) router.chats.clear(); } catch {}
  return true;
});
ipcMain.handle('full-reset', (_e, scope) => {
  // перезапуск: сначала отпустить блокировку одной копии, иначе новая копия сразу закроется
  try { app.releaseSingleInstanceLock(); } catch {} fs.writeFileSync(path.join(LOCAL, 'reset.flag'), new Date().toISOString() + ' scope:' + (scope === 'memory' ? 'memory' : 'all')); app.relaunch(); app.exit(0); return true; });
ipcMain.handle('open-transcript', (_e, name) => { const f = path.join(LOCAL, 'logs', String(name || '').replace(/[^\w.-]/g, '') + '.qwen.log'); if (fs.existsSync(f)) require('electron').shell.openPath(f); return fs.existsSync(f); });
// буфер обмена - только по просьбе панели после «Получить ключ» (предложить вставить скопированный ключ)
ipcMain.handle('clipboard-text', () => require('electron').clipboard.readText().slice(0, 500));
ipcMain.handle('open-external', (_e, url) => { if (/^https:\/\/[a-z0-9.-]+\//i.test(String(url))) require('electron').shell.openExternal(String(url)); return true; });
// значки для панели: id нейросети (qwen, deepseekweb, openai ...) -> data: URL; сайт - свой свежий, иначе вшитый
ipcMain.handle('brain-logos', () => {
  const out = {};
  for (const [id, , site] of START_LIST) { const u = (site && logoOf(site)) || ownLogo(id); if (u && site) out[site === 'qwen' ? 'qwen' : site + 'web'] = u; }
  for (const [k, id] of Object.entries(KEY_LOGO)) { const site = (START_LIST.find((x) => x[0] === id) || [])[2]; const u = ownLogo(id) || (site ? logoOf(site) : ''); if (u) out[k] = u; }
  return out;
});
ipcMain.handle('brains-save', (_e, v) => {
  const b = cfg.brains = cfg.brains || {};
  b.keys = b.keys || {}; b.models = b.models || {};
  const added = [];
  for (const k of Object.keys(PRESETS)) {
    const key = String((v.keys || {})[k] || '').trim();
    if (key === '-') delete b.keys[k]; else if (key) { if (!b.keys[k]) added.push(k); b.keys[k] = key; }   // пусто - оставить прежний, «-» - удалить
    const m = String((v.models || {})[k] || '').trim(); if (m && m !== PRESETS[k].model) b.models[k] = m; else if (m) delete b.models[k];
  }
  // «-id» - выключенная, но стоит на своём месте в порядке (панель, 29.11); роутер её пропускает
  const okId = (x) => x === 'qwen' || (/web$/.test(x) && SITES[x.replace(/web$/, '')]) || PRESETS[x];
  const ord = String(v.order || '').split(/[\s,>]+/).map((x) => x.trim().toLowerCase()).filter((x) => okId(x.replace(/^-/, '')));
  if (ord.length) b.order = [...new Set(ord)];
  // вставили ключ - нейросеть сразу работает (29.11): выключенная в списке включается, новой в списке - в конец
  for (const k of added) { b.order = (b.order || []).filter((x) => x !== '-' + k); if (!b.order.includes(k)) b.order.push(k); }
  if ('keysFirst' in v) b.keysFirst = !!v.keysFirst;   // «Сначала спрашивать: по ключу» (панель, 29.11)
  saveCfg();
  return true;
});
// Пауза: всё стоит - мозг, жизнь тела, уши, фоновые обращения к нейросетям. Боты остаются на сервере (не выходят),
// сообщения игроков копятся и после «Продолжить» получают ответ. Можно спокойно перезайти на сайт нейросети.
ipcMain.handle('pause', (_e, on) => {
  cfg.paused = !!on; saveCfg();
  for (const [n, l] of live) {
    if (l.body && l.body.setPaused) l.body.setPaused(cfg.paused);
    logTo(n, cfg.paused ? 'ПАУЗА: мозг, жизнь тела и уши стоят; сообщения игроков копятся' : 'продолжаю');
    if (!cfg.paused && l.brain && l.brain.resume) l.brain.resume();
  }
  return cfg.paused;
});
// выключатели частей тела (health.js): включить или выключить, не трогая код; действует на запущенных ботов сразу
ipcMain.handle('feature', (_e, { part, on }) => {
  cfg.features = { ...(cfg.features || {}), [part]: !!on }; saveCfg();
  for (const l of live.values()) if (l.body) l.body.opts.features = cfg.features;
  return cfg.features;
});
ipcMain.handle('save-settings', (_e, s) => {
  cfg.host = String(s.host || '').trim() || cfg.host;
  cfg.port = +s.port || cfg.port || 25565;
  cfg.masters = String(s.masters || '').split(/[\s,]+/).filter(Boolean);
  const MODES = ['fast', 'auto', 'think', ''];
  cfg.qwen = {
    chatMode: MODES.includes(s.chatMode) ? s.chatMode : 'fast',
    planMode: MODES.includes(s.planMode) ? s.planMode : 'auto',
    models: String(s.models || '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean),
    serviceModels: String(s.serviceModels || '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean),
  };
  cfg.birthYear = /^(19|20)\d\d$/.test(String(s.birthYear || '').trim()) ? String(s.birthYear).trim() : '';
  saveCfg();
  return true;
});
ipcMain.handle('bot-add', (_e, { name, persona, gender }) => {
  name = String(name || '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Error('ник: 3-16 латинских букв, цифр или _');
  if (cfg.bots.some((b) => b.name.toLowerCase() === name.toLowerCase())) throw new Error('такой бот уже есть');
  cfg.bots.push({ name, persona: String(persona || '').trim() || DEFAULT_PERSONA, password: crypto.randomBytes(9).toString('base64url'), chatId: '' });
  saveCfg();
  return true;
});
ipcMain.handle('bot-remove', (_e, name) => {
  const l = live.get(name);
  if (l && l.body) l.body.stop();
  live.delete(name);
  cfg.bots = cfg.bots.filter((b) => b.name !== name);
  saveCfg();
  return true;
});
ipcMain.handle('bot-persona', (_e, { name, persona, gender }) => {
  const b = cfg.bots.find((x) => x.name === name);
  if (b) { b.persona = String(persona || '').trim() || DEFAULT_PERSONA; b.chatId = ''; saveCfg(); }   // новый характер - новый чат
  return true;
});
ipcMain.handle('bot-follow-dist', (_e, { name, dist }) => {
  const b = cfg.bots.find((x) => x.name === name); if (!b) return false;
  const l = live.get(name);
  b.followDist = l && l.body ? l.body.setFollowDist(dist) : Math.max(1.5, Math.min(12, +dist || 3));
  saveCfg(); return b.followDist;
});
// скин бота для вкладки «Жизнь»: панель не ходит в интернет сама (политика безопасности) - качает программа, только с textures.minecraft.net
const skinCache = new Map();
ipcMain.handle('bot-skin', async (_e, url) => {
  if (!/^https?:\/\/textures\.minecraft\.net\/texture\/[0-9a-f]+$/i.test(String(url || ''))) return '';
  if (skinCache.has(url)) return skinCache.get(url);
  try { const r = await fetch(url); if (!r.ok) return ''; const d = 'data:image/png;base64,' + Buffer.from(await r.arrayBuffer()).toString('base64'); skinCache.set(url, d); return d; } catch { return ''; }
});
// бот: при лимите - своё правило ('' - как в общих настройках, 'account', 'site'); голос - свой или общий
ipcMain.handle('bot-limit', (_e, { name, policy }) => { const b = cfg.bots.find((x) => x.name === name); if (b) { b.limitPolicy = ['account', 'site'].includes(policy) ? policy : ''; saveCfg(); } return b ? b.limitPolicy : ''; });
ipcMain.handle('bot-voice', (_e, { name, voice: v }) => { const b = cfg.bots.find((x) => x.name === name); if (b) { b.voice = v && v.provider ? { provider: String(v.provider), voice: String(v.voice || '') } : null; saveCfg(); } return b ? b.voice : null; });
ipcMain.handle('bot-quiet', (_e, { name, on }) => {
  const b = cfg.bots.find((x) => x.name === name); if (!b) return false;
  b.quiet = !!on; saveCfg();
  const l = live.get(name); if (l && l.body) l.body.opts.quiet = !!on;
  return b.quiet;
});
ipcMain.handle('bot-combat', (_e, { name, combat }) => {
  const b = cfg.bots.find((x) => x.name === name);
  if (!b || !['defend', 'flee', 'off'].includes(combat)) return false;
  b.combat = combat; saveCfg();
  const l = live.get(name);
  if (l && l.body && l.body.guard) l.body.guard.mode = combat;
  return true;
});
ipcMain.handle('voice-save', (_e, v) => {
  const PROVIDERS = ['silero', 'edge', 'google', 'elevenlabs', 'openai', 'yandex', 'piper', 'rhvoice', 'system'];
  // ключи голосов: пусто - прежний, «-» - удалить; в панель ключи не уходят (только «есть ключ»)
  const keys = { ...((cfg.voice || {}).keys || {}) };
  for (const [k, x] of Object.entries(v.keys || {})) { if (!CLOUD[k]) continue; const t = String(x || '').trim(); if (t === '-') delete keys[k]; else if (t) keys[k] = t.slice(0, 300); }
  const num = (x, lo, hi) => Math.max(lo, Math.min(hi, Math.round(+x || 0)));
  cfg.voice = {
    enabled: !!v.enabled, fallback: !!v.fallback, local: !!v.local, plasmo: !!v.plasmo, echo: v.echo !== false,
    provider: PROVIDERS.includes(v.provider) ? v.provider : 'edge',
    volume: Math.max(0, Math.min(1, +v.volume || 0)),
    piperVoice: PIPER_VOICES[v.piperVoice] ? v.piperVoice : 'ru_RU-denis-medium',
    sileroVoice: /^(xenia|baya|kseniya|aidar|eugene)$/.test(v.sileroVoice) ? v.sileroVoice : 'xenia',
    edgeVoice: EDGE_VOICES[v.edgeVoice] ? v.edgeVoice : 'en-US-BrianMultilingualNeural',
    edgeRate: num(v.edgeRate, -50, 50), edgePitch: num(v.edgePitch, -30, 30),
    rhVoice: RH_VOICES[v.rhVoice] ? v.rhVoice : 'Aleksandr',
    systemVoice: String(v.systemVoice || '').slice(0, 200), sapiRate: num(v.sapiRate, -10, 10),
    elevenVoice: /^\w{8,40}$/.test(v.elevenVoice || '') ? v.elevenVoice : CLOUD.elevenlabs.voice,
    elevenModel: CLOUD.elevenlabs.models[v.elevenModel] ? v.elevenModel : 'eleven_flash_v2_5',
    openaiVoice: CLOUD.openai.voices[v.openaiVoice] ? v.openaiVoice : 'alloy', yandexVoice: CLOUD.yandex.voices[v.yandexVoice] ? v.yandexVoice : 'marina',
    keys,
  };
  saveCfg();
  return true;
});
ipcMain.handle('voice-install-piper', async () => voice.installPiper((t) => win.webContents.send('voice-status', t)));
ipcMain.handle('voice-install-edge', async () => voice.installEdge((t) => win.webContents.send('voice-status', t)));
ipcMain.handle('voice-install-rh', async (_e, name) => voice.installRh(name, (t) => win.webContents.send('voice-status', t)));
// голоса Windows и RHVoice (спрашивать у Windows ~1-2 с, поэтому отдельно от state, по открытию раздела «Голос»)
ipcMain.handle('voice-sapi', async () => { voice.sapiList = await voice.sapiVoices(); return { list: voice.sapiList, rh: voice.rhState(voice.sapiList) }; });
ipcMain.handle('voice-eleven-voices', () => voice.elevenVoices());
ipcMain.handle('voice-install-silero', async () => voice.installSilero((t) => win.webContents.send('voice-status', t)));
ipcMain.handle('voice-test', async (_e, name) => {
  const b = cfg.bots.find((x) => x.name === name) || { name: name || 'проверка', chatId: '' };
  if (!live.get(b.name)) live.set(b.name, { log: [] });
  // проверку слышно всегда в колонках этого компьютера, даже если галочка «в колонках» снята (28.11: молчало)
  const was = cfg.voice && cfg.voice.enabled, wasLocal = cfg.voice && cfg.voice.local;
  cfg.voice = { ...(cfg.voice || {}), enabled: true, local: true };
  let r;
  try { r = await voice.speak('Привет! Это проверка голоса бота.', b); } finally { cfg.voice.enabled = was; cfg.voice.local = wasLocal; }
  // не прозвучало - сказать почему (раньше проверка молчала, причина была только в журнале бота)
  if (!r || !r.ok) throw new Error('голос не сработал: ' + ((r && r.error) || 'причина в журнале бота'));
  return r.how;
});
ipcMain.handle('project-sync', () => projectSync(true));
ipcMain.handle('project-open', () => { if (project.id) openMine(`${QWEN_URL}p/${project.id}`); return true; });
ipcMain.handle('project-enable', (_e, on) => { cfg.qwenProject = { ...(cfg.qwenProject || {}), enabled: !!on }; saveCfg(); if (on) projectSync(true); return true; });
ipcMain.handle('bot-start', (_e, name) => { startBot(name); return true; });
// Старт и стоп всех (кнопки на стартовом экране и в шапке). Старт снимает паузу, оставшуюся с прошлого раза.
ipcMain.handle('bots-start', (_e, names) => {
  const list = Array.isArray(names) ? names : cfg.bots.filter((b) => b.pick !== false).map((b) => b.name);
  for (const b of cfg.bots) b.pick = list.includes(b.name);
  if (!list.length) throw new Error('отметьте хотя бы одного бота');
  cfg.paused = false; saveCfg();
  for (const n of list) { const l = live.get(n); if (!(l && l.body && l.body.status !== 'off')) startBot(n); }
  return list.length;
});
ipcMain.handle('bots-stop', () => { for (const l of live.values()) if (l.body && l.body.status !== 'off') l.body.stop(); return true; });
ipcMain.handle('bot-pick', (_e, { name, pick }) => { const b = cfg.bots.find((x) => x.name === name); if (b) { b.pick = !!pick; saveCfg(); } return true; });
ipcMain.handle('setup-state', () => ({ done: !!cfg.setupDone && !!cfg.host, host: cfg.host, port: cfg.port, masters: cfg.masters, version: cfg.mcVersion || '26.3' }));
ipcMain.handle('setup-save', (_e, s) => {
  const host = String(s.host || '').trim(), master = String(s.master || '').trim(), name = String(s.bot || '').trim();
  if (!host) return { error: 'адрес сервера' };
  if (!/^[A-Za-z0-9_]{3,16}$/.test(master)) return { error: 'ваш ник (3-16 латинских букв, цифр, _)' };
  if (name && !/^[A-Za-z0-9_]{3,16}$/.test(name)) return { error: 'ник бота (3-16 латинских букв, цифр, _)' };
  cfg.host = host; cfg.port = +s.port || 25565; cfg.masters = [master];
  if (MC_VERSIONS.includes(s.version)) cfg.mcVersion = s.version;
  if (name && !cfg.bots.some((x) => x.name === name)) cfg.bots.push({ name, password: String(s.password || ''), persona: String(s.persona || '').slice(0, 600) });
  cfg.setupDone = true; saveCfg();
  try { qwen.setVisible(true); layout(); } catch {}
  return { ok: true };
});
// мастер первого запуска: отвечает ли сервер (как список серверов в игре) - версия и игроки
ipcMain.handle('server-ping', (_e, { host, port } = {}) => new Promise((ok) => {
  host = String(host || '').trim();
  let done = false; const fin = (r) => { if (!done) { done = true; ok(r); } };
  if (!host) return fin({ ok: false, error: 'Нет адреса' });
  setTimeout(() => fin({ ok: false, error: 'Сервер не отвечает' }), 7000);
  const why = (e) => (/ENOTFOUND|EAI_AGAIN/.test(String(e && (e.code || e.message))) ? 'Такого адреса нет' : /ECONNREFUSED/.test(String(e && (e.code || e.message))) ? 'Сервер не принимает подключения на этом порту' : 'Сервер не отвечает');
  try {
    require('minecraft-protocol').ping({ host, port: +port || 25565, closeTimeout: 6000 }, (e, r) => fin(e ? { ok: false, error: why(e) }
      : { ok: true, version: String((r.version && r.version.name) || '').replace(/§./g, '').slice(0, 40), online: r.players ? r.players.online : 0, max: r.players ? r.players.max : 0 }));
  } catch (e) { fin({ ok: false, error: why(e) }); }
}));
// браузер для «Войти через браузер»: список найденных на компьютере, «сам» (пусто) или выбрать файл
// Браузер для «Войти через браузер». Список браузеров компьютера (реестр Windows, ~0,5 с) - один раз при запуске,
// а не при каждом нажатии: меню открывалось с задержкой (28.11). Имена короткие: «Chrome», «Zen».
const browserShort = (n) => String(n || '').replace(/^(google|mozilla|microsoft)\s+/i, '').replace(/\s+browser$/i, '').trim() || n;
let browsersCache = null;
function browsersInfo() {
  if (!browsersCache) browsersCache = listBrowsers().map((b) => ({ ...b, name: browserShort(b.name) }));
  const list = browsersCache.slice();
  if (cfg.browserPath && !list.some((b) => b.exe === cfg.browserPath) && fs.existsSync(cfg.browserPath)) list.push({ name: browserShort(path.basename(cfg.browserPath, '.exe')), exe: cfg.browserPath });
  const sys = (() => { try { return require('./chrome-login').defaultBrowser(); } catch { return ''; } })();
  const a = sys || findChrome();   // без выбора: браузер Windows, нет подходящего - Chrome, нет его - Edge
  const cur = cfg.browserPath || (a ? (list.find((b) => b.exe.toLowerCase() === a.toLowerCase()) || { exe: a }).exe : '');
  const b = list.find((x) => x.exe === cur);
  return { list, current: cur, chosen: !!cfg.browserPath, system: sys, short: b ? b.name : cur ? browserShort(path.basename(cur, '.exe')) : '' };
}
setTimeout(() => { try { browsersInfo(); } catch {} }, 4000);   // заранее, пока владелец не нажал
ipcMain.handle('browsers', () => browsersInfo());
// одна настройка на всю программу: сменили в «Мозгах» - окно входа поверх сайта видит сразу, и наоборот
function browserChanged() {
  const r = browsersInfo();
  try { win.webContents.send('browser-changed', r); } catch {}
  try { if (overlay) overlay.webContents.send('browser-changed', r); } catch {}
  return r;
}
ipcMain.handle('browser-set', (_e, exe) => {
  if (exe && fs.existsSync(String(exe))) { cfg.browserPath = String(exe); process.env.TOTEMBOTS_BROWSER = cfg.browserPath; saveCfg(); }
  if (exe === '') { delete cfg.browserPath; process.env.TOTEMBOTS_BROWSER = (() => { try { return require('./chrome-login').defaultBrowser(); } catch { return ''; } })(); saveCfg(); }   // «Как в системе»
  return browserChanged();
});
// «Указать другой...»: выбрать программу браузера файлом
ipcMain.handle('browser-pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Где ваш браузер', properties: ['openFile'], filters: [{ name: 'Программа', extensions: ['exe'] }] });
  if (!r.canceled && r.filePaths[0]) { cfg.browserPath = r.filePaths[0]; process.env.TOTEMBOTS_BROWSER = cfg.browserPath; saveCfg(); }
  return browserChanged();
});
ipcMain.handle('mc-version', (_e, v) => { if (MC_VERSIONS.includes(v)) { cfg.mcVersion = v; saveCfg(); } return cfg.mcVersion || '26.3'; });
ipcMain.handle('start-on-launch', (_e, on) => { cfg.startOnLaunch = !!on; saveCfg(); return cfg.startOnLaunch; });
// проверка ушей без игрока с Plasmo Voice: подать боту фразу из WAV (48 кГц моно 16 бит), как её прислал бы аддон
ipcMain.handle('debug-hear', (_e, { name, from, wav }) => { const l = live.get(name); if (!l || !l.body) return false; l.body.emit('speech', { from, pcm: fs.readFileSync(wav).subarray(44) }); return true; });
ipcMain.handle('bot-map', (_e, a) => { const name = typeof a === 'string' ? a : a && a.name; const l = live.get(name); return l && l.body && worldMap ? (typeof a === 'string' ? worldMap.view(l.body) : worldMap.mapView(l.body, a)) : null; });
ipcMain.handle('bot-chatmode', (_e, { name, mode, aliases }) => {
  const b = cfg.bots.find((x) => x.name === name);
  if (!b) return false;
  if (['quiet', 'normal', 'social'].includes(mode)) b.chatMode = mode;
  if (aliases !== undefined) {
    b.aliases = String(aliases).split(/[,\n]+/).map((x) => x.trim()).filter(Boolean).slice(0, 10);
    const l = live.get(name);
    if (l && l.brain) l.brain.attn = new (require('./attention').Attention)(b.name, { mode: b.chatMode, aliases: b.aliases });
  }
  saveCfg();
  return true;
});
ipcMain.handle('background-now', () => summarizeBackground(true));
ipcMain.handle('bot-newpass', (_e, name) => {
  const b = cfg.bots.find((x) => x.name === name);
  if (b) { b.password = crypto.randomBytes(9).toString('base64url'); saveCfg(); }
  return true;
});
// Проверка входа: зайти и через пару секунд выйти; пишет, что ответил сервер (вошёл, неверный пароль, нет аккаунта, кик)
ipcMain.handle('bot-probe', async (_e, name) => {
  const b = cfg.bots.find((x) => x.name === name);
  if (!b) throw new Error('нет такого бота');
  const l = live.get(name);
  if (l && l.body && l.body.bot) { b.probeText = 'бот уже на сервере - вход работает'; return true; }
  b.probeText = `проверяю вход на ${cfg.host}:${cfg.port}...`;
  const probe = new TotemBot({ name: b.name, password: b.password, host: cfg.host, port: +cfg.port, combat: 'off', version: b.version || cfg.mcVersion || undefined });
  const chat = [];
  probe.on('chat', (t) => chat.push(t));
  const res = await new Promise((resolve) => {
    const done = (t) => { clearTimeout(timer); resolve(t); };
    const timer = setTimeout(() => done('сервер не ответил за 40 с'), 40000);
    probe.on('event', () => setTimeout(() => {
      const wrong = chat.find((t) => /неверн|wrong|incorrect/i.test(t));
      done(wrong ? 'вошёл в мир, но AuthMe не принял пароль: ' + wrong : 'вход работает: бот зашёл и прошёл AuthMe');
    }, 4000));
    probe.on('log', (t) => { if (/^кикнули/.test(t)) done(t.replace('кикнули: ', 'сервер не пустил: ').slice(0, 300)); });
  });
  probe.stop();
  b.probeText = `${new Date().toLocaleTimeString('ru-RU')} ${res}`;
  saveCfg();
  return true;
});
ipcMain.handle('bot-stop', (_e, name) => { const l = live.get(name); if (l && l.body) l.body.stop(); return true; });
ipcMain.handle('bot-order', (_e, { name, text }) => {
  const l = live.get(name);
  if (!l || !l.brain || !l.body.bot) throw new Error('бот не запущен');
  l.brain.order(text);
  return true;
});
ipcMain.handle('bot-newchat', (_e, name) => {
  const b = cfg.bots.find((x) => x.name === name);
  if (b) { b.chatId = ''; saveCfg(); }
  logTo(name, 'следующий разговор начнётся в новом чате Qwen');
  return true;
});
// --- менеджер чатов Qwen
const chatIdOf = (link) => { const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(String(link || '')); return m ? m[1] : ''; };
ipcMain.handle('chat-use', (_e, { name, link }) => {
  const b = cfg.bots.find((x) => x.name === name);
  const id = chatIdOf(link);
  if (!b || !id) throw new Error('нужна ссылка вида https://chat.qwen.ai/c/...');
  b.chatId = id; saveCfg();
  logTo(name, 'чат Qwen: ' + id);
  return true;
});
ipcMain.handle('chat-open', (_e, id) => { if (chatIdOf(id)) openMine(`${QWEN_URL}c/${chatIdOf(id)}`); return true; });
ipcMain.handle('chat-forget', (_e, { name, id }) => {
  const b = cfg.bots.find((x) => x.name === name);
  if (b) { b.chats = (b.chats || []).filter((c) => c.id !== id); if (b.chatId === id) b.chatId = ''; saveCfg(); }
  return true;
});
ipcMain.handle('chat-note', (_e, { name, id, note }) => {
  const b = cfg.bots.find((x) => x.name === name);
  const c = b && (b.chats || []).find((x) => x.id === id);
  if (c) { c.note = String(note || '').slice(0, 60); saveCfg(); }
  return true;
});
ipcMain.handle('chat-rewarm', async (_e, name) => {
  const l = live.get(name);
  const b = cfg.bots.find((x) => x.name === name);
  if (!b) throw new Error('нет такого бота');
  if (!l || !l.brain) {   // бот не запущен - прогреть всё равно можно
    const tmp = new Brain({ body: { on() {} }, bridge, cfg: () => cfg, botCfg: b, save: saveCfg, log: (t) => logTo(name, t) });
    if (!live.get(name)) live.set(name, { log: [] });
    try { await tmp.warm(b.chatId || ''); } finally { tmp.stop(); }
    return true;
  }
  await l.brain.warm(b.chatId || '');
  return true;
});
ipcMain.handle('bot-chat', (_e, name) => {
  const b = cfg.bots.find((x) => x.name === name);
  // чат бота - в окне бота; пока бот отвечает, страницу не трогаем
  showView('work', 'qwen');
  if (b && b.chatId && !bridge.busy && !qwen.webContents.getURL().includes(b.chatId)) qwen.webContents.loadURL(`${QWEN_URL}c/${b.chatId}`);
  return true;
});

// Вход в любой сайт через настоящий Chrome: куки и localStorage - в окно сайта; сайт отмечается «вошёл»
ipcMain.handle('site-login-chrome', (_e, site) => loginSite(site));
// Вход через Chrome - каждый раз чистый профиль (22.11: Google сразу входил прежним аккаунтом, другой не выбрать).
// Прежний профиль - в .old (на случай отката), старый .old убирается.
/**
 * Вход на сайт аккаунтом a через его постоянный профиль браузера (accounts.js): Google и сайты, куда уже входили в
 * этом профиле, не просят входа заново. Куки и localStorage - в окно сайта этого аккаунта. Аккаунт с именем
 * «Аккаунт N» получает имя по почте Google, в которую вошли в его браузере.
 */
async function loginSite(site, a) {
  a = a || accOf(site);
  const status = (t) => { loginStatus(t); try { fs.mkdirSync(path.join(LOCAL, 'logs'), { recursive: true }); fs.appendFileSync(path.join(LOCAL, 'logs', 'login.log'), new Date().toISOString() + ' ' + t + String.fromCharCode(10)); } catch {} };
  if (!SITES[site]) return { ok: false };
  const acc = accounts.get(a) || {};
  try {
    const { cookies, token, ua, google } = await loginViaChrome(accounts.profileDir(a), status, site, { keep: true });
    const k = keyOf(site, a), v = webView(site, a), ses = v.webContents.session;
    cfg.siteUA = { ...(cfg.siteUA || {}), [k]: ua || '' }; saveCfg();
    ses.setUserAgent(ua || CHROME_UA);
    await importCookies(ses, cookies);
    await v.webContents.loadURL(SITES[site].home);
    if (site === 'deepseek') await v.webContents.executeJavaScript(`localStorage.setItem("userToken", ${JSON.stringify(token)})`).catch(() => {});
    else { try { const ls = JSON.parse(token); for (const [kk, val] of Object.entries(ls)) await v.webContents.executeJavaScript(`localStorage.setItem(${JSON.stringify(kk)}, ${JSON.stringify(val)})`); } catch {} }
    await v.webContents.loadURL(SITES[site].home);
    accounts.markLogged(site, a, true);
    for (const g of google || []) if (g.photo && !(accounts.get(a) || {}).photo) g.photoData = await photoData(g.photo);
    accounts.confirm(a, google);
    // 23.11: вошёл в DeepSeek, пока Qwen без лимитов - а бот так и сидел на Qwen до перезапуска; после перезапуска
    // DeepSeek начал «снова в игре» в пустом чате без вводной
    const bid = a === 'main' ? site + 'web' : `${site}web~${a}`;
    try { if (router) { router.rest[bid] = 0; for (const ch of router.chats.values()) if (ch.webIds) delete ch.webIds[bid]; router.log(`${SITES[site].name} (${(accounts.get(a) || {}).label}): вход есть - можно сразу`); } } catch {}
    status(`Готово: ${SITES[site].name} вошёл в программе`); win.focus();
    return { ok: true };
  } catch (e) { status(`${SITES[site].name}: не вышло - ${e.message}`); return { ok: false, error: e.message }; }
}
// вошли прямо во вкладке сайта - отметить вручную (аккаунт, которым сайт открыт)
ipcMain.handle('site-mark-logged', (_e, site) => { if (SITES[site]) accounts.markLogged(site, accOf(site), true); return true; });
ipcMain.handle('site-test', async (_e, site) => { try { const r = await webChat(site).ask('', 'Это проверка связи. Ответь одним словом: работает'); return 'ответ: ' + String(r.answer).slice(0, 80); } catch (e) { return 'ошибка: ' + e.message; } });

// Вход в DeepSeek через настоящий Chrome (встроенное окно Google не пускает): куки и userToken - в окно DeepSeek
// DeepSeek входит так же, как остальные сайты (аккаунты, 29.11)
ipcMain.handle('deepseek-login-chrome', () => loginTo('deepseek'));

// Вход через настоящий Chrome: забираем куки и token Qwen в профиль программы.
const SAME_SITE = { Strict: 'strict', Lax: 'lax', None: 'no_restriction' };
/**
 * Перенести куки входа из Chrome/Firefox в сессию окна программы. Кука «только для адреса» (домен без точки,
 * например token у chat.z.ai) так и пишется - без domain; с domain Electron делает её кукой всего домена
 * (.chat.z.ai), а сайт тем временем ставит свою гостевую с тем же именем - и читал гостевую (28.11, Z.ai). Старые
 * куки с тем же именем на этом адресе (гостевые, неудачный прошлый перенос) убираются.
 */
async function importCookies(ses, cookies) {
  for (const c of cookies) {
    const host = String(c.domain || '').replace(/^\./, ''), hostOnly = !String(c.domain || '').startsWith('.');
    const url = 'https://' + host + (c.path || '/');
    try { for (const o of await ses.cookies.get({ name: c.name })) { const od = o.domain.replace(/^\./, ''); if (od === host) await ses.cookies.remove('https://' + od + (o.path || '/'), o.name); } } catch {}
    try {
      await ses.cookies.set({ url, name: c.name, value: c.value, ...(hostOnly ? {} : { domain: c.domain }), path: c.path || '/', secure: c.secure !== false, httpOnly: !!c.httpOnly,
        sameSite: SAME_SITE[c.sameSite] || 'unspecified', ...(c.expires > 0 ? { expirationDate: c.expires } : {}) });
    } catch {}
  }
}
ipcMain.handle('qwen-login-chrome', () => loginQwen());
async function loginQwen(a = 'main') {
  const status = (t) => { loginStatus(t); try { fs.mkdirSync(path.join(LOCAL, 'logs'), { recursive: true }); fs.appendFileSync(path.join(LOCAL, 'logs', 'login.log'), new Date().toISOString() + ' ' + t + String.fromCharCode(10)); } catch {} };
  try {
    const { cookies, token, ua, google } = await loginViaChrome(accounts.profileDir(a), status, 'qwen', { keep: true });
    const v = qwenView(a), qs = v.webContents.session;
    // вход из Firefox: сайт привязал его к браузеру - представляться тем же Firefox (23.11 у друга: через 17 мин Qwen
    // перестал принимать сообщения, «Сетевая ошибка»); вход из Chrome - обычный Chrome
    cfg.siteUA = { ...(cfg.siteUA || {}), [accounts.key('qwen', a)]: ua || '' }; saveCfg();
    qs.setUserAgent(ua || CHROME_UA);
    await importCookies(qs, cookies);
    await v.webContents.loadURL(QWEN_URL);
    await v.webContents.executeJavaScript(`localStorage.setItem("token", ${JSON.stringify(token)})`);
    await v.webContents.loadURL(QWEN_URL);
    for (const g of google || []) if (g.photo && !(accounts.get(a) || {}).photo) g.photoData = await photoData(g.photo);
    if (accounts.get(a) && accounts.get(a).draft) accounts.confirm(a, google);
    if (router) router.qwenRest = { ...(router.qwenRest || {}), [a]: 0 };
    status('Готово: Qwen вошёл в программе');
    win.focus();
    return { ok: true, cookies: cookies.length };
  } catch (e) {
    status('Не вышло: ' + e.message);
    return { ok: false, error: e.message };
  }
}

// Начать с чистого листа (метка local/reset.flag, 22.11 «почистим ей базу, я по новой с ней играю»): копия в
// local/backup-<время>/, затем пустая память (места, люди, факты, дневник, симпатии, сундуки, жители), новые чаты
// с нейросетью, старые журналы - в local/logs/old-<время>/. Карта мира и тропы остаются: это рельеф, а не воспоминания.
function resetIfAsked() {
  const flag = path.join(LOCAL, 'reset.flag');
  if (!fs.existsSync(flag)) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const ud = process.env.TOTEMBOTS_MEMORY || app.getPath('userData');
  const bk = path.join(LOCAL, 'backup-' + stamp);
  try {
    fs.mkdirSync(bk, { recursive: true });
    // всё, что она помнит: память, карта, проект Qwen, кэш проходимости, снимки глаз - переносом в копию (не удаление)
    const scope = (fs.readFileSync(flag, 'utf8').match(/scope:(\w+)/) || [])[1] || 'all';   // memory - только память, all - всё
    for (const d of scope === 'memory' ? ['memory', 'project'] : ['memory', 'map', 'project', 'passcache', 'travel']) { const src = path.join(ud, d); if (fs.existsSync(src)) { fs.renameSync(src, path.join(bk, d)); fs.mkdirSync(src, { recursive: true }); } }
    if (scope === 'all') { const v = path.join(LOCAL, 'vision'); if (fs.existsSync(v)) { fs.renameSync(v, path.join(bk, 'vision')); fs.mkdirSync(v, { recursive: true }); } }
    try { fs.copyFileSync(cfgPath(), path.join(bk, 'config.json')); } catch {}
    for (const b of cfg.bots || []) for (const k of ['chatId', 'chats', 'warmHash', 'chatTurns', 'eyesChat', 'voiceChat']) delete b[k];
    delete cfg.routerChats; delete cfg.serviceChat;
    saveCfg();
    const logs = path.join(LOCAL, 'logs'), old = path.join(logs, 'old-' + stamp);
    if (scope === 'all' && fs.existsSync(logs)) { fs.mkdirSync(old, { recursive: true }); for (const f of fs.readdirSync(logs)) if (/\.(log|jsonl)$/.test(f)) fs.renameSync(path.join(logs, f), path.join(old, f)); }
    fs.rmSync(flag, { force: true });
    fs.writeFileSync(path.join(bk, 'ЧТО ЭТО.txt'), 'Копия памяти и настроек перед сбросом ' + stamp + '. Вернуть: закрыть программу, скопировать memory обратно в ' + path.join(ud, 'memory') + ' и config.json в ' + cfgPath());
  } catch (e) { try { fs.writeFileSync(path.join(LOCAL, 'reset-error.txt'), String(e && e.stack || e)); } catch {} }
}

// Одна программа на компьютер (22.11: после сброса с перезапуском работали две копии - два Loki выбивали друг друга
// с сервера каждые 20-30 с, «Connection throttled», и вторая копия открывала проект в своём окне Qwen)
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.on('second-instance', () => { try { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } } catch {} });
app.whenReady().then(() => { loadCfg(); resetIfAsked(); crashLog('запуск: ' + VERSION);
  try { fs.writeFileSync(path.join(require('os').tmpdir(), 'totembots-start.log'), JSON.stringify({ at: new Date().toISOString(), cfg: cfgPath(), userData: app.getPath('userData'), host: cfg.host, port: cfg.port, argv: process.argv, cwd: process.cwd(), env: process.env.TOTEMBOTS_CONFIG || '' }, null, 1)); } catch {} worldMap = new WorldMap(process.env.TOTEMBOTS_MEMORY || app.getPath('userData')); travel = new Travel(process.env.TOTEMBOTS_MEMORY || app.getPath('userData'), worldMap); travel.memory = memory; passCache = new (require('./passcache').PassCache)(process.env.TOTEMBOTS_MEMORY || app.getPath('userData')); travel.passCache = passCache; Menu.setApplicationMenu(null); createWindow();
  // боты заходят по кнопке «Старт»; сами - только если на стартовом экране отмечено «запускать сразу»
  if (cfg.startOnLaunch) setTimeout(() => { cfg.paused = false; for (const b of cfg.bots.filter((x) => x.pick !== false)) { try { startBot(b.name); } catch (e) { logTo(b.name, 'автозапуск: ' + e.message); } } }, 8000);
});
app.on('window-all-closed', () => {
  try { if (passCache) passCache.saveAll(); } catch {}
  for (const l of live.values()) if (l.body) l.body.stop();
  setTimeout(() => app.quit(), 300);
});
