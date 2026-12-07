// Вход в Qwen через настоящий Chrome: Google не пускает вход во встроенные окна, а в обычном Chrome пускает.
// Запускаем Chrome с отдельным чистым профилем (основной Chrome владельца не трогаем) и портом отладки,
// ждём, пока владелец войдёт в Qwen, забираем куки chat.qwen.ai и token из localStorage, закрываем Chrome.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const PORT = 9333;
const QWEN = 'https://chat.qwen.ai/';
const CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  // нет Chrome - Edge: он есть в любой Windows 10/11 и входит так же (Chromium)
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
/**
 * Браузер, выбранный в Windows для ссылок (29.11, владелец: «браузер системы»): ProgId из UserChoice -> его команда
 * открытия -> exe. Подходит любой на Chromium (Chrome, Edge, Brave, Opera, Яндекс, Vivaldi) и Firefox; иначе - пусто.
 */
function defaultBrowser() {
  const { execSync } = require('child_process');
  const q = (k, v) => { try { return execSync(`reg query "${k}" ${v ? '/v ' + v : '/ve'}`, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
  const id = (/ProgId\s+REG_SZ\s+(\S+)/.exec(q(String.raw`HKCU\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice`, 'ProgId')) || [])[1];
  if (!id) return '';
  const cmd = ((/REG_SZ\s+(.*)$/m.exec(q('HKCR\\' + id + String.raw`\shell\open\command`)) || [])[1] || '').trim();
  const exe = (/^"([^"]+)"/.exec(cmd) || [null, cmd.split(/\s+-/)[0]])[1];
  return exe && fs.existsSync(exe) && /chrome|msedge|brave|opera|browser|vivaldi|firefox|librewolf|waterfox|zen/i.test(path.basename(exe)) ? exe : '';
}

function findChrome() {
  return CANDIDATES.find((p) => p && fs.existsSync(p));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Маленький клиент протокола отладки Chrome поверх WebSocket.
function cdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const wait = new Map();
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && wait.has(msg.id)) {
        const { ok, fail } = wait.get(msg.id);
        wait.delete(msg.id);
        msg.error ? fail(new Error(msg.error.message)) : ok(msg.result);
      }
    };
    ws.onerror = () => reject(new Error('нет связи с браузером'));
    ws.onopen = () => resolve({
      send: (method, params = {}) => new Promise((ok, fail) => {
        wait.set(++id, { ok, fail });
        ws.send(JSON.stringify({ id, method, params }));
      }),
      close: () => ws.close(),
    });
  });
}

// сайты: где войти, какой ключ в localStorage - признак входа (Qwen - token, DeepSeek - userToken не на странице входа)
const SITES = {
  // добавить аккаунт Google: вход на accounts.google.com, после входа Google уводит на myaccount.google.com
  google: { url: 'https://accounts.google.com/AddSession?continue=https%3A%2F%2Fmyaccount.google.com%2F', name: 'Google', match: /(^|\.)google\.com$/,
    ready: 'location.hostname === "myaccount.google.com" ? "ok" : ""' },
  // Microsoft, GitHub, Apple (29.11): как Google - войти один раз в браузере аккаунта, потом на сайтах «Продолжить с ...».
  // Признак входа - по странице после входа (имя или почта, если видны); не узнали - вход засчитывается, когда
  // окно закрыли (closeOk): страницы этих сервисов меняются, а потерять аккаунт из-за этого хуже.
  microsoft: { url: 'https://account.microsoft.com/account', name: 'Microsoft', match: /(^|\.)(microsoft|live|microsoftonline)\.com$/, closeOk: true,
    ready: '(location.hostname === "account.microsoft.com" && document.querySelector("#mectrl_currentAccount_secondary, #mectrl_currentAccount_primary")) ? ((document.querySelector("#mectrl_currentAccount_secondary") || document.querySelector("#mectrl_currentAccount_primary")).textContent.trim() || "ok") : ""' },
  github: { url: 'https://github.com/login', name: 'GitHub', match: /(^|\.)github\.com$/, closeOk: true,
    ready: '(location.hostname === "github.com" && !/^\\/(login|session)/.test(location.pathname) && document.querySelector("meta[name=user-login]") && document.querySelector("meta[name=user-login]").content) || ""' },
  apple: { url: 'https://account.apple.com/sign-in', name: 'Apple', match: /(^|\.)apple\.com$/, closeOk: true,
    ready: '(/(^|\\.)apple\\.com$/.test(location.hostname) && /\\/account\\/manage/.test(location.pathname)) ? "ok" : ""' },
  qwen: { url: QWEN, name: 'Qwen', key: 'token', ready: 'localStorage.getItem("token")' },
  deepseek: { url: 'https://chat.deepseek.com/', name: 'DeepSeek', key: 'userToken',
    ready: '(!/sign_in|login/.test(location.pathname) && localStorage.getItem("userToken") && localStorage.getItem("userToken").length > 20) ? localStorage.getItem("userToken") : ""' },
};

// остальные сайты: вход - та же проверка, что в окне программы (web-chat loggedIn: поле ввода есть, окна и кнопки
// «Войти» нет). Раньше хватало поля ввода, а у Kimi оно есть и без входа: Chrome закрывался через 6 с с «вход
// получен», хотя владелец не входил (28.11). Берём куки и весь localStorage
for (const [id, s] of Object.entries(require('./web-chat').SITES)) {
  if (SITES[id]) continue;
  SITES[id] = { url: s.home, name: s.name, all: true, ready: `(${s.loggedIn} && !/sign_in|login|auth/.test(location.pathname)) ? JSON.stringify(Object.assign({}, localStorage)) : ''` };
}

// вкладка сайта в Chrome - по адресу сайта, а не по точному началу ссылки: после входа Mistral открылся не на
// /chat, и программа его не видела, пока владелец не закрыл Chrome (28.11)
async function sitePage(url, match) {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const host = new URL(url).hostname;
  const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
  return list.find((t) => t.type === 'page' && t.url.startsWith(url)) || list.find((t) => t.type === 'page' && (match ? match.test(hostOf(t.url)) : hostOf(t.url) === host));
}

/**
 * Открывает Chrome и ждёт входа. onStatus(text) - что показать в панели.
 * Возвращает { cookies, token }. Таймаут 10 минут.
 */
/** Почты аккаунтов Google, в которые вошли в этом Chrome (для имени аккаунта программы). [] - нет или не вышло. */
async function googleAccounts() {
  try {
    const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?https://accounts.google.com/ListAccounts?gpsia=1&source=ChromiumBrowser&json=standard`, { method: 'PUT' })).json();
    await sleep(2500);
    const c = await cdp(t.webSocketDebuggerUrl);
    try {
      const r = await c.send('Runtime.evaluate', { expression: 'document.body ? document.body.innerText : ""', returnByValue: true });
      const j = JSON.parse(r.result.value || '[]');
      return (j[1] || []).filter((x) => x && x[3]).map((x) => ({ name: x[2] || '', email: x[3], photo: /^https:/.test(x[4] || '') ? x[4] : '' }));
    } finally { c.close(); fetch(`http://127.0.0.1:${PORT}/json/close/${t.id}`).catch(() => {}); }
  } catch { return []; }
}

/**
 * opts.exe - браузер аккаунта; opts.keep - профиль постоянный (аккаунты, 29.11): вход, что уже есть в нём, берётся
 * сразу (окно браузера мелькнёт и закроется), а не «выйдите и войдите заново».
 */
// идущий сейчас вход: его браузер (отменить - закрыть браузер, вход завершится ошибкой «отменён»)
let current = null, cancelled = false;
function cancelLogin() { if (!current) return false; cancelled = true; try { current.kill(); } catch {} return true; }

async function loginViaChrome(profileDir, onStatus, siteId = 'qwen', opts = {}) {
  const S = SITES[siteId];
  const own = opts.exe || process.env.TOTEMBOTS_BROWSER;   // браузер аккаунта или общий («Браузер для входа»)
  if (own && fs.existsSync(own) && (isGecko(own) || (listBrowsers().find((b) => b.exe === own) || {}).gecko)) return loginViaFirefox(profileDir + '-firefox', onStatus, S, own);
  const keep = !!opts.keep;
  const exe = own && fs.existsSync(own) ? own : findChrome();
  if (!exe) { if (findFirefox()) return loginViaFirefox(profileDir + '-firefox', onStatus, S); throw new Error('браузер не найден: нажмите «Выбрать браузер» в разделе «Мозги» и укажите chrome.exe или firefox.exe'); }
  // свой профиль входа без навязчивых окон Chrome (28.11, владелец): «Sign in to Chrome?», предложение войти в сам
  // Chrome после входа через Google, окно «входить через Google» (FedCM), «сохранить пароль?». Обычный Chrome не трогаем
  try {
    const pf = path.join(profileDir, 'Default', 'Preferences');
    fs.mkdirSync(path.dirname(pf), { recursive: true });
    let p = {}; try { p = JSON.parse(fs.readFileSync(pf, 'utf8')); } catch {}
    // 07.12: одного allowed мало. Chrome (проверено на 158.0.8127.108) при каждом запуске перезаписывает
    // signin.allowed значением signin.allowed_on_next_startup, а оно по умолчанию true: запрет слетал и после входа
    // через Google всплывали «Sign in to Chrome?» и «Make Chrome your own». Ставим оба ключа.
    p.signin = { ...(p.signin || {}), allowed: false, allowed_on_next_startup: false };
    p.credentials_enable_service = false;
    p.profile = { ...(p.profile || {}), password_manager_enabled: false };
    fs.writeFileSync(pf, JSON.stringify(p));
  } catch {}
  const proc = spawn(exe, [`--user-data-dir=${profileDir}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-search-engine-choice-screen',
    '--disable-features=FedCm,SigninInterceptBubbleV2,ExplicitBrowserSigninUIOnDesktop',
    '--new-window', S.url], { detached: false, stdio: 'ignore' });
  current = proc; cancelled = false;
  // закрыт ли браузер: у процесса, убитого «Отменить вход», нет кода выхода (exitCode = null, есть signalCode) -
  // раньше программа этого не видела и ждала входа 10 минут: вход «зависал», черновик аккаунта оставался (29.11)
  const gone = () => proc.exitCode !== null || proc.signalCode !== null;
  try {
    onStatus(`Войдите в ${S.name} в открывшемся окне Chrome`);
    const until = Date.now() + 10 * 60 * 1000;
    // В профиле входа уже может быть прошлый вход: раньше программа сразу забирала его и закрывала Chrome через
    // секунду (21.11: владелец хотел войти в другой аккаунт - лимиты). Теперь прошлый вход не берём: ждём, пока
    // вход сменится (выйти и войти в другой аккаунт). Закрыли Chrome, ничего не меняя, - остаётся прошлый вход.
    let first, seen = 0;
    while (Date.now() < until) {
      await sleep(2000);
      if (gone() && S.closeOk && !cancelled) return { cookies: [], token: '', google: [], who: '' };   // закрыли окно - вход в сервис засчитан
      if (gone()) throw new Error(cancelled ? 'вход отменён' : first ? 'Chrome закрыли - вход не менялся, остался прежний аккаунт' : 'Chrome закрыли до входа');
      let page;
      try { page = await sitePage(S.url, S.match); } catch { continue; }
      if (!page) continue;
      const c = await cdp(page.webSocketDebuggerUrl);
      try {
        const r = await c.send('Runtime.evaluate', { expression: S.ready, returnByValue: true });
        const token = r.result && r.result.value;
        if (first === undefined) {
          first = keep ? '' : token || '';
          if (first) { onStatus(`В Chrome уже есть вход в ${S.name}. Чтобы сменить аккаунт - выйдите там и войдите в другой; окно закроется само. Менять не нужно - просто закройте Chrome`); continue; }
        }
        if (!token || token === first) { seen = 0; continue; }
        // вход подтверждён дважды подряд (2 с): страница могла на миг показать поле ввода до окна входа
        if (++seen < 2) continue;
        const { cookies } = await c.send('Network.getCookies', S.all ? {} : { urls: [S.url] });
        const google = await googleAccounts();
        onStatus('Вход получен, закрываю Chrome');
        return { cookies, token, google, who: S.closeOk && token !== 'ok' ? String(token).slice(0, 80) : '' };
      } finally {
        c.close();
      }
    }
    throw new Error('не дождались входа за 10 минут');
  } finally {
    proc.kill(); if (current === proc) current = null;
  }
}

// Нет Chrome - Firefox (23.11: у друга только Firefox). Протокол WebDriver BiDi: отдельный чистый профиль, порт
// отладки, ждём вход, забираем куки и признак входа так же, как у Chrome.
const FF = ['C:/Program Files/Mozilla Firefox/firefox.exe', 'C:/Program Files (x86)/Mozilla Firefox/firefox.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Mozilla Firefox/firefox.exe')];
function findFirefox() {
  const hit = FF.find((p) => p && fs.existsSync(p));
  if (hit) return hit;
  // стоит не в обычной папке (другой диск, своя папка, 23.11 у друга) - путь из реестра Windows
  const { execSync } = require('child_process');
  for (const k of [String.raw`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\firefox.exe`, String.raw`HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\firefox.exe`,
    String.raw`HKLM\SOFTWARE\Clients\StartMenuInternet\FIREFOX.EXE\shell\open\command`, String.raw`HKLM\SOFTWARE\WOW6432Node\Clients\StartMenuInternet\FIREFOX.EXE\shell\open\command`]) {
    try {
      const out = execSync(`reg query "${k}" /ve`, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const m = out.match(/REG_SZ\s+"?([^"\r\n]+?firefox\.exe)/i);
      if (m && fs.existsSync(m[1])) return m[1];
    } catch {}
  }
  try { const w = require('child_process').execSync('where firefox', { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/)[0].trim(); if (w && fs.existsSync(w)) return w; } catch {}
  return null;
}
// браузеры на движке Firefox (Gecko): у них свой способ забрать вход (WebDriver BiDi), у остальных - Chromium
const isGecko = (exe) => /firefox|zen|librewolf|waterfox|floorp|mercury/i.test(path.basename(String(exe || '')));

/**
 * Браузеры этого компьютера для списка «войти через»: Windows записывает их в реестр (StartMenuInternet), плюс
 * обычные папки Edge и Яндекса. [{ name, exe, gecko }]
 */
function listBrowsers() {
  const { execSync } = require('child_process');
  const out = [];
  const roots = [String.raw`HKLM\SOFTWARE\Clients\StartMenuInternet`, String.raw`HKCU\SOFTWARE\Clients\StartMenuInternet`, String.raw`HKLM\SOFTWARE\WOW6432Node\Clients\StartMenuInternet`];
  for (const root of roots) {
    let txt = '';
    try { txt = execSync(`reg query "${root}" /s /ve`, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { continue; }
    const names = {};
    let key = '';
    for (const line of txt.split(/\r?\n/)) {
      if (/^HKEY_/.test(line)) { key = line.trim(); continue; }
      const m = /REG_SZ\s+(.*)$/.exec(line); if (!m) continue;
      const rel = key.split(/StartMenuInternet\\?/i)[1] || '';
      const [id, ...rest] = rel.split('\\');
      if (!id) continue;
      if (!rest.length) names[id] = m[1].trim();
      if (rest.join('\\').toLowerCase() === String.raw`shell\open\command`) {
        const v = m[1].trim();
        const exe = (/^"([^"]+)"/.exec(v) || [null, v.split(/\s+-/)[0]])[1];
        if (/iexplore/i.test(exe) || !fs.existsSync(exe)) continue;
        out.push({ name: names[id] || id, exe, gecko: isGecko(exe) || /^firefox/i.test(id) });
      }
    }
  }
  const L = process.env.LOCALAPPDATA || '';
  const known = [['Microsoft Edge', String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`], ['Microsoft Edge', String.raw`C:\Program Files\Microsoft\Edge\Application\msedge.exe`],
    ['Яндекс Браузер', path.join(L, 'Yandex', 'YandexBrowser', 'Application', 'browser.exe')], ...CANDIDATES.map((x) => ['Google Chrome', x]), ...FF.map((x) => ['Firefox', x])];
  for (const [name, exe] of known) if (exe && fs.existsSync(exe)) out.push({ name, exe, gecko: isGecko(exe) });
  const seen = new Set();
  return out.filter((b) => { const k = path.resolve(b.exe).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

async function loginViaFirefox(profileDir, onStatus, S, exe) {
  fs.mkdirSync(profileDir, { recursive: true });
  exe = exe || findFirefox();
  // 1) обычный Firefox без управления: Google не пускает вход в браузер под управлением программы («браузер не
  // безопасен», 23.11). Вошли - закрыли окно. 2) тот же профиль скрыто с портом отладки - забрать вход.
  // firefox.exe на Windows открывает окно и сразу завершается сам (23.11: программа решила, что окно закрыто, и запустила
  // второй Firefox на том же профиле - «Firefox уже запущен»). -wait-for-browser держит процесс до закрытия окна, а
  // надёжнее всего - замок профиля parent.lock: пока Firefox открыт, файл занят и не удаляется
  const plain = spawn(exe, ['-profile', profileDir, '-no-remote', '-wait-for-browser', S.url], { stdio: 'ignore' });
  onStatus(`Войдите в ${S.name} в открывшемся окне Firefox, потом ЗАКРОЙТЕ это окно Firefox`);
  const lock = path.join(profileDir, 'parent.lock');
  const running = () => { if (plain.exitCode === null && plain.signalCode === null) return true; if (!fs.existsSync(lock)) return false; try { fs.unlinkSync(lock); return false; } catch { return true; } };
  const until0 = Date.now() + 15 * 60 * 1000;
  await sleep(8000);
  while (running() && Date.now() < until0) await sleep(1000);
  if (running()) { try { plain.kill(); } catch {} throw new Error('не дождались входа за 15 минут'); }
  await sleep(2000);
  const proc = spawn(exe, ['-profile', profileDir, '-no-remote', '-headless', '--remote-debugging-port', String(PORT), S.url], { stdio: 'ignore' });
  try {
    onStatus(`Забираю вход в ${S.name} из Firefox`);
    let ws;
    for (let i = 0; i < 30 && !ws; i++) { await sleep(1000); try { ws = await cdp(`ws://127.0.0.1:${PORT}/session`); } catch {} }
    if (!ws) throw new Error('Firefox не дал подключиться');
    const raw = (method, params = {}) => ws.send(method, params);   // тот же формат {id, method, params}
    await raw('session.new', { capabilities: {} });
    const until = Date.now() + 40 * 1000;
    let first = '';
    try {
      while (Date.now() < until) {
        await sleep(2000);
        if (proc.exitCode !== null || proc.signalCode !== null) throw new Error('Firefox закрылся');
        const tree = await raw('browsingContext.getTree', {});
        const ctx = (tree.contexts || []).find((c) => String(c.url).startsWith(S.url)) || (tree.contexts || [])[0];
        if (!ctx) continue;
        let token = '';
        try { const r = await raw('script.evaluate', { expression: S.ready, target: { context: ctx.context }, awaitPromise: false }); token = r.result && r.result.value || ''; } catch { continue; }
        if (first === undefined) { first = token; if (first) onStatus(`В Firefox уже есть вход в ${S.name}. Чтобы сменить аккаунт - выйдите и войдите заново`); }
        if (!token || token === first) continue;
        const host = new URL(S.url).hostname.replace(/^chat\./, '');
        const { cookies } = await raw('storage.getCookies', {});
        const out = cookies.filter((c) => S.all || c.domain.includes(host)).map((c) => ({ name: c.name, value: c.value && c.value.value, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite === 'none' ? 'None' : c.sameSite === 'strict' ? 'Strict' : 'Lax', expires: c.expiry || -1 }));
        onStatus('Вход получен, закрываю Firefox');
        let ua = '';
        try { const u = await raw('script.evaluate', { expression: 'navigator.userAgent', target: { context: ctx.context }, awaitPromise: false }); ua = String(u.result && u.result.value || '').replace(/\s*Headless/i, ''); } catch {}
        return { cookies: out, token, ua };
      }
      throw new Error(`в Firefox нет входа в ${S.name}: войдите и закройте окно ещё раз`);
    } finally { ws.close(); }
  } finally { proc.kill(); }
}

module.exports = { loginViaChrome, cancelLogin, findChrome: () => findChrome() || findFirefox(), defaultBrowser, listBrowsers, SITES, PORT };
