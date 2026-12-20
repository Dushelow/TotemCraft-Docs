const $ = (id) => document.getElementById(id);
const T = window.totem;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
let selected = '';
// черновик характера: ушли на другую вкладку, не сохранив, - текст не пропадает (было: молча терялся)
const personaDraft = new Map();
let st = null;              // последнее состояние из программы
const botTab = new Map();   // ник -> открытая вкладка карточки
const showPass = new Set();
let settingsFilled = false, voiceFilled = false, brainsFilled = false;

// ---------- понятные ошибки: технические сообщения - простыми словами и что сделать
const HUMAN = [
  [/ECONNREFUSED/, 'сервер не принимает подключение: он выключен или неверный адрес и порт («Настройки» → «Сервер»)'],
  [/ENOTFOUND|getaddrinfo|EAI_AGAIN/, 'адрес сервера не найден: проверьте интернет и адрес в «Настройках»'],
  [/ETIMEDOUT|timed? ?out/i, 'сервер не отвечает: проверьте интернет; если интернет есть - сервер может перезапускаться'],
  [/ECONNRESET|socket hang up|EPIPE/, 'связь с сервером оборвалась, бот переподключится сам'],
  [/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_NAME_NOT_RESOLVED/, 'нет интернета'],
  [/No path|noPath/, 'дорога не найдена: цель за стеной или слишком далеко'],
  [/Took to long to decide path/, 'дорога ищется слишком долго: цель далеко или кругом препятствия'],
  [/goal was changed/i, 'цель поменяли по ходу'],
  [/disconnect\.quitting/, 'вышла с сервера'],
  [/duplicate_login|logged in from another location/i, 'под этим ником зашли с другого места'],
  [/whitelist|не в белом списке/i, 'ник не в белом списке сервера'],
  [/(\b429\b|rate.?limit|too many requests)/i, 'нейросеть просит подождать (лимит запросов), возьмётся следующая'],
  [/Cannot read properties of (null|undefined)|is not a function|is not defined/, 'ошибка программы, подробно в журнале'],
];
function human(text) {
  const t = String(text ?? '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  const h = HUMAN.find(([re]) => re.test(t));
  return h ? h[1] : t;
}

// ---------- всплывающие сообщения (вместо красной строки внизу); undo - кнопка «Вернуть» вместо «Вы уверены?»
function toast(text, kind = '', undo) {
  if (!text) return;
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.innerHTML = icon(kind === 'ok' ? 'circle-check' : kind === 'bad' ? 'circle-alert' : 'info') + '<div class="tx"></div>';
  t.querySelector('.tx').textContent = human(text);
  if (undo) {
    const b = document.createElement('button');
    b.className = 'undo'; b.textContent = undo.label || 'Вернуть';
    b.onclick = () => { t.remove(); act(undo.fn, null, undo.done); };
    t.appendChild(b);
  }
  $('toasts').appendChild(t);
  while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  setTimeout(() => t.remove(), undo ? 10000 : kind === 'bad' ? 9000 : 5000);
}
// кнопка во время действия: крутилка и недоступна (видно, что нажатие принято)
// системные окна с возвратом фокуса (иначе поля ввода «мертвеют» после confirm в Electron)
function ask(t) { const r = window.confirm(t); try { T.refocus(); } catch {} return r; }
function tell(t) { window.alert(t); try { T.refocus(); } catch {} }
// вход через браузер идёт долго (человек входит сам): кнопку, которая его начала, на это время делаем «Отменить
// вход» - иначе отменить можно было только закрыв браузер
async function loginAct(fn, btn) {
  if (!btn) return act(fn, null);
  const html = btn.innerHTML, old = btn.onclick;
  btn.innerHTML = icon('x', 14) + 'Отменить вход'; btn.classList.add('ghost'); btn.onclick = (e) => { e.stopPropagation(); T.loginCancel(); };
  try { return await act(fn, null); } finally { btn.innerHTML = html; btn.classList.remove('ghost'); btn.onclick = old; }
}
async function act(fn, btn, okText, undo) {
  if (btn) { btn.classList.add('loading'); btn.disabled = true; }
  try { const r = await fn(); if (okText && okText !== 'сохранено') toast(okText, 'ok', undo); await refresh(); return r; }   // «сохранено» на каждое изменение - шум: сохраняется само
  catch (e) { toast(e.message || e, 'bad'); }
  finally { if (btn) { btn.classList.remove('loading'); btn.disabled = false; } }
}
paintIcons();
T.onLoginStatus((t) => toast(t, /не вышло|ошибка|нужен вход/i.test(t) ? 'bad' : /готово|пройдена/i.test(t) ? 'ok' : ''));

// ---------- разделы
let section = 'bots';
document.querySelectorAll('#nav button').forEach((b) => { b.onclick = () => {
  section = b.dataset.sec;
  document.querySelectorAll('#nav button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('main section').forEach((s) => s.classList.toggle('on', s.id === 'sec-' + section));
  if (st) paintTop();
}; });

// ---------- полоска над окнами сайтов
function paintStrip() {
  if (!st || !st.siteList) return;
  const v = st.view || { mode: 'work', site: 'qwen' };
  // открыта вкладка «Схемы» (schemview.js) - «Бот» и «Вы» не подсвечивать
  const schemOn = $('strip').classList.contains('schem');
  document.querySelectorAll('#modeSeg button[data-mode]').forEach((b) => b.classList.toggle('on', !schemOn && b.dataset.mode === v.mode));
  const sig = JSON.stringify([v, st.siteList, st.accounts, st.start, st.tabs]);
  if ($('siteTabs').dataset.sig !== sig) {
    $('siteTabs').dataset.sig = sig;
    // вкладками - только сайты в деле: Qwen, сайты со входом и открытый сейчас; остальные - под «+» (было 17 вкладок)
    $('siteTabs').innerHTML = st.siteList.filter(tabShown).map((s) => {
      // вход есть, но боты сайт не спрашивают (выключен) - видно прямо на вкладке: ничего не работает тайком
      const idle = s.logged && !s.inOrder;
      const dot = s.captcha ? 'bad' : s.busy ? 'ok pulse' : s.logged && !idle ? 'ok' : '';
      const tip = s.captcha ? 'просит пройти проверку' : s.busy ? 'бот сейчас работает здесь' : idle ? 'вход есть, боты не используют' : s.logged ? 'вход есть, боты используют' : 'вход не выполнен';
      return `<button data-site="${s.id}" class="${s.id === v.site ? 'on' : ''} ${!s.logged ? 'off' : ''} ${idle ? 'idle' : ''}" title="${esc(s.name)}: ${tip}">${s.captcha ? icon('triangle-alert', 14).replace('class="i ', 'style="color:var(--bad)" class="i ') : `<span class="dot ${dot}"></span>`}${esc(s.name)}${idle ? '<span class="toff">выкл</span>' : ''}</button>`;
    }).join('');
    const on = $('siteTabs').querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    tabArrows();
  }
  paintAccPill();   // каждый раз: аккаунт сайта меняется и без смены вкладок
  const cur = st.siteList.find((s) => s.id === v.site) || {};
  let text, cls = '';
  if (v.mode === 'mine' && !cur.logged) text = '';
  else if (v.mode === 'mine') text = `Ваше окно ${cur.name}: бот сюда не заходит.`;
  else if (cur.captcha) { text = `${cur.name} просит пройти проверку «не робот».`; cls = 'bad'; }
  else if (cur.busy) { text = `Бот пишет в этом окне. Писать самому - «Вы».`; cls = 'busy'; }
  else if (!cur.logged) text = '';   // без входа поверх сайта окно входа - строка повторяла бы его
  else text = `${cur.name}: здесь думает бот. Писать самому - «Вы».`;
  $('stripText').textContent = text;
  // всё в порядке - строки нет (окна сайтов поднимаются на её высоту), проблема - есть
  const showHint = !!cls && !st.start;
  if ($('stripHint').hidden !== !showHint) { $('stripHint').hidden = !showHint; $('strip').style.height = showHint ? '68px' : '42px'; T.stripH(showHint ? 68 : 42); }
  if ($('stripHint').className !== 'r2 ' + cls) {
    $('stripHint').className = 'r2 ' + cls;
    $('stripHint').firstElementChild.outerHTML = icon(cls === 'bad' ? 'triangle-alert' : cls === 'busy' ? 'loader-circle' : 'info', 14, cls === 'busy' ? 'spin' : '');
  }
}
// стрелки полосы сайтов: нажатие листает на 2/3 ширины, колёсико мыши листает без Shift
function tabArrows() {
  const t = $('siteTabs'), fits = t.scrollWidth <= t.clientWidth + 1;
  $('tabsLeft').hidden = $('tabsRight').hidden = fits;
  $('tabsLeft').disabled = t.scrollLeft <= 1;
  $('tabsRight').disabled = t.scrollLeft + t.clientWidth >= t.scrollWidth - 1;
}
$('tabsLeft').onclick = () => $('siteTabs').scrollBy({ left: -$('siteTabs').clientWidth * 0.66, behavior: 'smooth' });
$('tabsRight').onclick = () => $('siteTabs').scrollBy({ left: $('siteTabs').clientWidth * 0.66, behavior: 'smooth' });
$('siteTabs').addEventListener('scroll', tabArrows, { passive: true });
$('siteTabs').addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); $('siteTabs').scrollBy({ left: e.deltaY }); } }, { passive: false });
new ResizeObserver(tabArrows).observe($('siteTabs'));
$('siteTabs').onclick = (e) => { const b = e.target.closest('[data-site]'); if (b) T.viewShow({ mode: (st.view || {}).mode || 'work', site: b.dataset.site }).then((v) => { st.view = v; paintStrip(); }); };
document.querySelectorAll('#modeSeg button').forEach((b) => { b.onclick = () => T.viewShow({ mode: b.dataset.mode, site: (st.view || {}).site || 'qwen' }).then((v) => { st.view = v; paintStrip(); }); });
for (const [id, what] of [['navBack', 'back'], ['navReload', 'reload'], ['navHome', 'home']]) $(id).onclick = async () => { const r = await T.viewNav(what); if (r) toast(r); };
// правый щелчок по вкладке сайта (29.11): открыть, обновить, настройки сайта, выйти и убрать из шапки
$('siteTabs').addEventListener('contextmenu', async (e) => {
  const b = e.target.closest('[data-site]'); if (!b) return;
  e.preventDefault();
  const id = b.dataset.site, S = (st.siteList || []).find((x) => x.id === id) || {}, v = st.view || {};
  const acc = accById(S.acc || 'main');
  // коротко: включить/выключить для ботов (вход остаётся), обновить, настройки; ниже - выйти (вход удаляется)
  const items = [...(S.logged ? [{ id: 'bots', label: S.inOrder ? 'Выключить для ботов' : 'Включить для ботов' }] : []),
    { id: 'reload', label: 'Обновить страницу' }, { id: 'set', label: 'Настройки сайта' }, { sep: true },
    S.logged ? { id: 'out', label: `Выйти из профиля «${acc.label}»`, muted: true } : { id: 'hide', label: 'Убрать из шапки', muted: true }];
  const r = await popMenu(b, items);
  if (!r) return;
  if (r === 'bots') {
    const bid = id === 'qwen' ? 'qwen' : id + 'web', off = S.inOrder;
    const flipIn = (list) => { const l = list.some((y) => strip(y) === bid) ? list : list.concat('-' + bid); return combine(l.map((y) => (strip(y) === bid ? (off ? '-' + bid : bid) : y))); };
    if (draftOrder) draftOrder = flipIn(draftOrder);
    act(async () => { await T.brainsSave({ keys: {}, models: {}, order: flipIn(savedFull()).join(', ') }); brainsFilled = false; brainSig = ''; await refresh(); }, null, `${S.name}: ${off ? 'выключен для ботов, вход остался' : 'боты снова используют'}`);
  }
  if (r === 'reload') { await T.viewShow({ mode: v.site === id ? v.mode : 'work', site: id }).then((x) => { st.view = x; paintStrip(); }); const m = await T.viewNav('reload'); if (m) toast(m); }
  if (r === 'set') { document.querySelector('#nav [data-sec=brains]').click(); siteOpen.add(id); brainSig = ''; renderBrainList(); setTimeout(() => { const row = document.querySelector(`[data-b="${id === 'qwen' ? 'qwen' : id + 'web'}"]`); if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 60); }
  // уйти с убранной вкладки на другую вкладку со входом (если она была открыта)
  const away = async () => { if (v.site !== id) return; const next = (st.siteList || []).find((x) => x.id !== id && x.logged); if (next) openSite(next.id, 'work'); else T.startReset(); };
  if (r === 'hide') { st.tabs = (st.tabs || []).filter((x) => x !== id); await T.tabPin({ site: id, on: false }); await away(); paintStrip(); }
  if (r === 'out' && ask(`Выйти из ${S.name} (профиль «${acc.label}»)? Вход будет удалён, вкладка уйдёт из шапки. Вернуть - только войти заново.`))
    act(async () => { await T.accForget({ site: id, id: S.acc || 'main' }); await T.tabPin({ site: id, on: false }); await away(); }, null, `${S.name}: вышли`);
});
function openSite(site, mode) { T.viewShow({ mode, site }).then((v) => { st.view = v; paintStrip(); }); }

// стартовый экран просит открыть раздел панели («по ключу», «добавить аккаунт»)
// со стартового экрана «по ключу»: строка ключа в «Нейросетях» - раскрыта, поле в фокусе, рядом «Получить ключ»
T.onKey((id) => {
  goSection('brains'); keyOpen.add(id); brainSig = ''; renderBrainList();
  setTimeout(() => { const row = document.querySelector(`[data-b="${id}"]`); if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' }); const inp = document.querySelector(`[data-key="${id}"]`); if (inp) inp.focus(); }, 80);
});
T.onGo((sec) => { const b = document.querySelector(`#nav [data-sec="${sec}"]`); if (b) b.click(); if (sec === 'accounts' && pick.pid === null) newProfile(); });
// ---------- аккаунты
const accById = (id) => ((st.accounts || {}).list || []).find((a) => a.id === id) || { id, label: id, color: '#555' };
const accAv = (a, cls = '') => a.photo ? `<span class="av ${cls}" title="${esc(a.label)}"><img src="${esc(a.photo)}" alt=""></span>` : `<span class="av ${cls}" style="background:${esc(a.color)}" title="${esc(a.label)}">${esc((a.label || '?')[0].toUpperCase())}</span>`;
// вкладка в шапке: Qwen, сайты с действующим входом и открытый сейчас; вход потерян (сайт разлогинил) - под «+» (29.11)
const tabShown = (s) => s.logged || (st.tabs || []).includes(s.id) || (s.id === (st.view || {}).site && !st.start);   // со входом, добавленные «+», открытый
// всплывающее меню поверх окон сайтов (popup.html) у элемента el; ответ - id пункта или null
function popMenu(el, items, align = 'left') {
  const r = el.getBoundingClientRect();
  return T.popupMenu({ x: align === 'right' ? r.right : r.left, y: r.bottom + 4, items, align });
}
// Вход на сайт - всегда профилем (29.11, как в Dolphin Anty): у профиля свой браузер и свой способ входа. В меню:
// профили, которых на сайте ещё нет (войти их способом), и «Новый профиль». Один «Основной» без входов - сразу вход.
const wayOn = (site, m) => !m || m === 'mail' || ((st.loginWays || {})[site] || []).includes(METHOD_WAY[m]);
function loginItems(site) {
  const A = st.accounts || { list: [], sites: {} }, on = (A.sites || {})[site] || [];
  return A.list.filter((a) => !on.includes(a.id)).map((a) => ({ id: 'login:' + a.id, label: a.label, color: a.color, letter: a.label[0],
    sub: !a.method ? '' : wayOn(site, a.method) ? `войти через ${METHOD[a.method]}` : `здесь нет входа через ${METHOD[a.method]}` }));
}
async function chooseLogin(el, site, align) {
  const A = st.accounts || { list: [] };
  if (A.list.length === 1 && !accSites('main').length) return loginAct(() => T.siteLogin(site, 'main'), el);
  const items = [{ title: `${siteName(site)}: каким профилем войти` }, ...loginItems(site), { sep: true }, { id: 'new', label: 'Новый профиль', plus: true }];
  const r = await popMenu(el, items, align);
  if (r === 'new') return newProfile(site);
  if (r) loginAct(() => T.siteLogin(site, r.split(':')[1]), el);
}
function paintAccPill() {
  // всегда на одном месте - полоса не прыгает
  const v = st.view || {}, cur = (st.siteList || []).find((s) => s.id === v.site) || {}, pill = $('accPill');
  if (!st.accounts || !cur.id) return;
  const a = accById(cur.acc), logged = (cur.accs || []).includes(cur.acc);
  const chev = `<span class="chev">${icon('chevron-down', 13)}</span>`;
  // имя профиля прячется в компактном виде и плавно выезжает при наведении и пока открыто меню (как профиль в Chrome)
  const html = (logged ? accAv(a) : `<span class="av" style="background:var(--surface-2)">${icon('user-plus', 13)}</span>`) + `<span class="pnm">${esc(logged ? a.label : 'Профили')}</span>${chev}`;   // не вошли - «Профили»: в меню выбрать или добавить профиль (владелец 05.12: «Войти» сбивало)
  if (pill.dataset.h !== html) { pill.dataset.h = html; pill.innerHTML = html; }
  pill.title = logged ? `${cur.name}: профиль ${a.label}. Сменить или войти другим` : `${cur.name}: профили - выбрать, каким войти, или добавить новый`;
}
$('accPill').onclick = async () => {
  const v = st.view || {}, cur = (st.siteList || []).find((s) => s.id === v.site); if (!cur) return;
  const accs = cur.accs || [], other = loginItems(cur.id);
  // всегда своё меню, а не сразу браузер входа (29.11): видно, каким профилем войти, можно передумать
  const items = [{ title: cur.name }, ...accs.map((id) => { const a = accById(id); return { id: 'use:' + id, label: a.label, color: a.color, on: id === cur.acc }; }),
    ...(accs.length && other.length ? [{ sep: true }, { title: 'Войти другим профилем' }] : []), ...other,
    { id: 'new', label: 'Новый профиль', plus: true }, { sep: true }, { id: 'all', label: 'Все профили', muted: true }];
  $('accPill').classList.add('open');
  const r = await popMenu($('accPill'), items);
  $('accPill').classList.remove('open');
  if (!r) return;
  if (r === 'all') return goSection('accounts');
  if (r === 'new') return newProfile(cur.id);
  const [k, id] = r.split(':');
  if (k === 'use') act(async () => { await T.accUse({ site: cur.id, id }); await refresh(); });
  if (k === 'login') loginAct(() => T.siteLogin(cur.id, id), null);
};
$('moreSites').onclick = async () => {
  const rest = (st.siteList || []).filter((s) => !tabShown(s));
  if (!rest.length) return toast('все сайты уже во вкладках');
  const id = await popMenu($('moreSites'), [...rest.map((s) => ({ id: s.id, label: s.name }))], 'right');
  if (id) { st.tabs = [...(st.tabs || []), id]; await T.tabPin({ site: id, on: true }); openSite(id, 'work'); }
};
function goSection(sec) { const b = document.querySelector(`#nav [data-sec="${sec}"]`); if (b) b.click(); }

// Раздел «Профили» (29.11, как в Dolphin Anty): профиль - свой браузер со своим способом входа (Google, Microsoft,
// GitHub, Apple или почта на самом сайте) и своими входами на сайты. «Новый профиль» и «Войти на сайты» в карточке -
// один и тот же список сайтов с галочками и «Выбрать все»; вход проходит отмеченные по очереди. Ниже - сетка
// «где вы вошли» (сайты × профили: сколько запасных у сайта на случай лимита).
const METHOD = { google: 'Google', microsoft: 'Microsoft', github: 'GitHub', apple: 'Apple', mail: 'почта' };
// на каких сайтах способ правда есть - по страницам входа (main.js LOGIN_WAYS, проверено 29.11)
const METHOD_WAY = { google: 'Google', microsoft: 'Microsoft', github: 'GitHub', apple: 'Apple', mail: 'почта' };
const methodSites = (m) => (st.siteList || []).filter((s) => ((st.loginWays || {})[s.id] || []).includes(METHOD_WAY[m]));
const methodSub = (m) => { const l = methodSites(m), n = (st.siteList || []).length; return !l.length ? '' : l.length > 3 ? `${l.length} из ${n} сайтов` : l.map((s) => s.name).join(', '); };
// свёрнутые карточки профилей и блоки раздела - помнятся в этом окне программы
const accFold = new Set(); try { for (const x of JSON.parse(localStorage.getItem('accFold') || '[]')) accFold.add(x); } catch {}
const saveFold = () => { try { localStorage.setItem('accFold', JSON.stringify([...accFold])); } catch {} };
let accSig = '', accEdit = '', accDel = '', accRm = '';   // accRm - «профиль|сайт»: спросить «убрать?»
// выбор сайтов для входа: pid null - закрыт, '' - новый профиль, иначе - карточка профиля pid
const pick = { pid: null, name: '', method: '', sites: new Set() };
let pickRun = null, pickErr = '';
const siteName = (id) => ((st.siteList || []).find((s) => s.id === id) || {}).name || id;
const accKey = (site, id) => (id === 'main' ? site : `${site}~${id}`);
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
// вход профиля на сайте: 'ok' - есть, 'lost' - сайт разлогинил, '' - не входил
function accOn(site, id) {
  const A = st.accounts || {}, marked = ((A.sites || {})[site] || []).includes(id), live = (A.live || {})[accKey(site, id)];
  return live === true || (marked && live !== false) ? 'ok' : marked ? 'lost' : '';
}
const accSites = (id) => Object.keys((st.accounts || {}).sites || {}).filter((s) => accOn(s, id));
// сайты, которые можно отметить: есть способ входа профиля и профиль там ещё не вошёл
const selectable = (pid, m) => (st.siteList || []).map((s) => s.id).filter((id) => wayOn(id, m) && !(pid && accOn(id, pid) === 'ok'));
function newProfile(site) {
  if (!pickRun) { Object.assign(pick, { pid: '', name: '', method: '', sites: new Set(site ? [site] : []) }); pickErr = ''; }
  goSection('accounts'); accSig = ''; renderAccounts();
}
function pickList(pid, m) {
  const rows = (st.siteList || []).map((s) => {
    const done = !!pid && accOn(s.id, pid) === 'ok', can = wayOn(s.id, m), on = pick.sites.has(s.id);
    const note = done ? 'уже вошёл' : !can ? `нет входа через ${METHOD[m]}` : '';
    return `<button class="pitem ${on || done ? 'on' : ''}" role="checkbox" aria-checked="${on || done}" data-s="${s.id}" ${done || !can || pickRun ? 'disabled' : ''}><span class="pbox">${on || done ? icon('check', 12) : ''}</span><span class="grow">${esc(s.name)}</span>${note ? `<span class="pnote">${note}</span>` : ''}</button>`;
  }).join('');
  const free = selectable(pid, m), all = free.length > 0 && free.every((id) => pick.sites.has(id));
  return `<div class="phead"><span>Сайты${pick.sites.size ? `<span class="muted"> · отмечено ${pick.sites.size}</span>` : ''}</span><span class="grow"></span>${free.length ? `<button class="quiet sm" data-a="pall" ${pickRun ? 'disabled' : ''}>${all ? 'Снять все' : 'Выбрать все'}</button>` : ''}</div><div class="plist">${rows}</div>`;
}
const pickFoot = (go) => `<div class="aerr" ${pickErr ? '' : 'hidden'}>${esc(pickErr)}</div>${pickRun ? `<div class="aprog">${icon('loader-circle', 14, 'spin')}<span>${esc(pickRun.text)}</span></div>` : ''}
  <div class="row" style="margin-top:var(--s3)">${pickRun ? '<button class="danger" data-a="pstop">Остановить вход</button>' : `<button class="pri" data-a="pgo">${go}</button><button class="ghost" data-a="pclose">Отмена</button>`}</div>`;
const goLabel = (n, base) => (n ? `${base} на ${n} ${plural(n, 'сайт', 'сайта', 'сайтов')}` : base);
function renderAccounts() {
  const A = st.accounts; if (!A) return;
  if ($('sec-accounts').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  const sig = JSON.stringify([[...accFold], A, accEdit, accDel, accRm, pick.pid, pick.method, [...pick.sites], pickRun && pickRun.text, pickErr, st.loginWays, (st.siteList || []).map((s) => s.name)]);
  if (sig === accSig) return;
  accSig = sig;
  const now = A.loginNow || {};
  $('accList').innerHTML = A.list.map((a) => {
    const sites = accSites(a.id);
    const name = accEdit === a.id ? `<input data-f="accName" value="${esc(a.label)}" aria-label="Имя профиля">` : `<div class="nm">${esc(a.label)}</div>`;
    const rows = sites.map((s) => {
      const on = accOn(s, a.id), going = now.site === s && now.acc === a.id, ask = accRm === a.id + '|' + s;
      if (ask) return `<div class="asite ask"><span class="grow">Убрать ${esc(siteName(s))} из профиля? Вход на сайте забудется.</span><button class="danger sm" data-a="rmYes" data-site="${s}">Убрать</button><button class="ghost sm" data-a="rmNo">Нет</button></div>`;
      return `<div class="asite"><span class="dot ${going ? 'warn' : on === 'ok' ? 'ok' : 'bad'}"></span><button class="sname" data-a="open" data-site="${s}" title="Открыть ${esc(siteName(s))} в программе">${esc(siteName(s))}</button>
        <span class="sst ${on === 'lost' && !going ? 'bad' : ''}">${going ? 'входит...' : on === 'ok' ? 'вошёл' : 'вход потерян'}</span><span class="grow"></span>
        ${going ? `<button class="ghost sm" data-a="cancel">Отменить</button>` : on === 'lost' ? `<button class="sm" data-a="relogin" data-site="${s}">Войти снова</button>` : ''}
        ${going ? '' : `<button class="quiet icon sm" data-a="rm" data-site="${s}" title="Убрать сайт из профиля" aria-label="Убрать ${esc(siteName(s))}">${icon('x', 15)}</button>`}</div>`;
    }).join('');
    const newGoing = now.acc === a.id && now.site && !sites.includes(now.site) && !(pickRun && pick.pid === a.id);
    const fold = accFold.has(a.id) && pick.pid !== a.id, nLost = sites.filter((s) => accOn(s, a.id) === 'lost').length;
    const sum = !sites.length ? 'ещё нигде не вошёл' : `${sites.length} ${plural(sites.length, 'сайт', 'сайта', 'сайтов')}${nLost ? ` · вход потерян: ${nLost}` : ''}`;
    const login = pick.pid === a.id ? `<div class="ppick">${pickList(a.id, a.method)}${pickFoot(goLabel(pick.sites.size, 'Войти'))}</div>`
      : `<button class="quiet sm addsite" data-a="psites">${icon('plus', 14)}Войти на сайты</button>`;
    return `<div class="acard ${fold ? 'fold' : ''}" data-acc="${esc(a.id)}">
      <div class="ahead" data-a="fold">${accAv(a, 'lg')}<div class="grow">${name}<div class="muted">${esc([a.email && a.email !== a.label ? a.email : '', a.method ? 'вход: ' + (METHOD[a.method] || a.method) : '', fold ? sum : ''].filter(Boolean).join(' · ') || sum)}</div></div>
        <button class="quiet icon sm" data-a="menu" aria-label="Ещё" title="Переименовать, удалить">${icon('ellipsis', 16)}</button>
        <button class="quiet icon sm" data-a="fold" aria-expanded="${!fold}" aria-label="${fold ? 'Развернуть' : 'Свернуть'}" title="${fold ? 'Развернуть' : 'Свернуть'}">${icon(fold ? 'chevron-down' : 'chevron-up', 16)}</button></div>
      ${fold ? '' : `<div class="asites">${rows}${newGoing ? `<div class="asite"><span class="dot warn"></span><span class="sname">${esc(siteName(now.site))}</span><span class="sst">входит...</span><span class="grow"></span><button class="ghost sm" data-a="cancel">Отменить</button></div>` : ''}
        ${login}</div>`}
      ${accDel === a.id ? `<div class="row adel"><span class="grow">Удалить «${esc(a.label)}»? Его входы в программе сотрутся.</span><button class="danger sm" data-a="delYes">Удалить</button><button class="ghost sm" data-a="delNo">Отмена</button></div>` : ''}
    </div>`;
  }).join('');
  const inp = $('accList').querySelector('[data-f="accName"]'); if (inp) { inp.focus(); inp.select(); }
  // общая строка «идёт вход» - когда вход начат не из списка сайтов (там свой ход входа)
  $('accBusy').hidden = !A.loginNow || !!pickRun;
  if (A.loginNow) $('accBusy').innerHTML = `${icon('loader-circle', 14, 'spin')}<span class="grow">Идёт вход: ${esc(now.site ? siteName(now.site) : METHOD[now.method] || '')}${now.acc ? ' · ' + esc(accById(now.acc).label) : ''}. Завершите его в окне браузера.</span><button class="ghost sm" data-a="cancel">Отменить вход</button>`;
  // где вы вошли - сайты, где вошёл хоть один профиль, × профили
  const used = Object.keys(A.sites || {}).filter((s) => A.list.some((a) => accOn(s, a.id)) && (st.siteList || []).some((x) => x.id === s));
  const rest = (st.siteList || []).length - used.length;
  $('accGrid').innerHTML = !used.length ? '<div class="muted">Ещё ни одного входа.</div>' : `<table class="agrid"><thead><tr><th></th>${A.list.map((a) => `<th title="${esc(a.label)}">${accAv(a)}</th>`).join('')}</tr></thead><tbody>
    ${used.map((s) => { const n = A.list.filter((a) => accOn(s, a.id) === 'ok').length; return `<tr><td>${esc(siteName(s))}<span class="muted"> ${n > 1 ? '· запасных ' + (n - 1) : ''}</span></td>${A.list.map((a) => { const on = accOn(s, a.id);
      return `<td><span class="gcell ${on}" title="${esc(a.label)} · ${esc(siteName(s))}: ${on === 'ok' ? 'вошёл' : on === 'lost' ? 'вход потерян' : 'не входил'}">${on ? icon(on === 'ok' ? 'circle-check' : 'circle-alert', 16) : '<i class="gnone"></i>'}</span></td>`; }).join('')}</tr>`; }).join('')}
    </tbody></table>${rest > 0 ? `<div class="muted" style="margin-top:var(--s2)">Ещё ${rest} ${plural(rest, 'сайт', 'сайта', 'сайтов')} без входа.</div>` : ''}`;
  // новый профиль: имя, способ входа, сайты
  $('accAdd').innerHTML = pick.pid === '' ? icon('x', 14) + 'Закрыть' : icon('plus', 14) + 'Новый профиль';
  $('accAddBox').hidden = pick.pid !== '';
  if (pick.pid === '') {
    const m = pick.method, dis = pickRun ? 'disabled' : '';
    $('accAddBox').innerHTML = `
      <label>Имя профиля</label><input data-f="pname" value="${esc(pick.name)}" ${dis} placeholder="${!m || m === 'mail' ? `Профиль ${A.list.length + 1}` : `не задано - будет почта или ник из ${METHOD[m]}`}" aria-label="Имя профиля">
      <label>Чем входить на сайты</label>
      <div class="mgrid">${Object.entries(METHOD).map(([k, n]) => `<button class="mbtn ${m === k ? 'on' : ''} ${k === 'mail' ? 'wide' : ''}" data-m="${k}" ${dis}><span>${k === 'mail' ? 'Почта и пароль на самом сайте' : n}</span><span class="msub">${esc(methodSub(k))}</span></button>`).join('')}</div>
      ${m ? pickList('', m) : ''}
      ${pickFoot(m === 'mail' ? goLabel(pick.sites.size, 'Войти') : 'Создать профиль' + (pick.sites.size ? ` и войти на ${pick.sites.size} ${plural(pick.sites.size, 'сайт', 'сайта', 'сайтов')}` : ''))}`;
  }
}
$('accAdd').onclick = () => { if (pickRun) return; if (pick.pid === '') { pick.pid = null; accSig = ''; renderAccounts(); } else newProfile(); };
$('accAddBox').addEventListener('input', (e) => { if (e.target.dataset.f === 'pname') pick.name = e.target.value; });
// список сайтов и кнопки входа - общие для нового профиля и карточки
function pickClick(e) {
  const m = e.target.closest('[data-m]'), s = e.target.closest('[data-s]'), b = e.target.closest('[data-a]');
  const re = () => { pickErr = ''; accSig = ''; renderAccounts(); };
  if (pickRun && !(b && b.dataset.a === 'pstop')) return !!(m || s || b && /^p/.test(b.dataset.a));
  // выбрали способ - сайты без него из выбора убираются (на них этим способом не войти)
  if (m) { pick.method = m.dataset.m; for (const id of [...pick.sites]) if (!wayOn(id, pick.method)) pick.sites.delete(id); re(); return true; }
  if (s) { pick.sites.has(s.dataset.s) ? pick.sites.delete(s.dataset.s) : pick.sites.add(s.dataset.s); re(); return true; }
  if (!b) return false;
  const pm = pick.pid === '' ? pick.method : (accById(pick.pid).method || '');
  if (b.dataset.a === 'pall') { const free = selectable(pick.pid, pm); if (free.every((id) => pick.sites.has(id))) pick.sites.clear(); else free.forEach((id) => pick.sites.add(id)); re(); return true; }
  if (b.dataset.a === 'pclose') { pick.pid = null; re(); return true; }
  if (b.dataset.a === 'pstop') { pickRun.stop = true; T.loginCancel(); return true; }
  if (b.dataset.a === 'pgo') { runPick(); return true; }
  return false;
}
$('accAddBox').addEventListener('click', pickClick);
// вход: новый профиль - сначала вход в его сервис (Google ...) в его браузере, потом отмеченные сайты по очереди
async function runPick() {
  const pid = pick.pid, isNew = pid === '';
  const err = (t) => { pickErr = t; accSig = ''; renderAccounts(); };
  const m = isNew ? pick.method : (accById(pid).method || '');
  const sites = selectable(pid, m).filter((id) => pick.sites.has(id)), label = pick.name.trim();
  if (isNew && !m) return err('Выберите, чем входить');
  if ((!isNew || m === 'mail') && !sites.length) return err(m === 'mail' ? 'Отметьте хотя бы один сайт: на нём войдёте почтой и паролем' : 'Отметьте сайты');
  const run = pickRun = { text: '', stop: false }, step = (t) => { run.text = t; accSig = ''; renderAccounts(); };
  let id = isNew ? '' : pid, okN = 0;
  pickErr = '';
  try {
    if (isNew && m !== 'mail') {
      step(`Войдите в ${METHOD[m]} в открывшемся окне браузера`);
      const r = await T.accCreate({ method: m, label });
      if (!r || !r.ok) { pickRun = null; return err(r && r.error ? 'Профиль не создан: ' + r.error : 'Профиль не создан'); }
      id = r.id;
    }
    for (const [i, s] of sites.entries()) {
      if (run.stop) break;
      step(`Сайт ${i + 1} из ${sites.length}: ${siteName(s)}${m && m !== 'mail' ? ` - нажмите на сайте «Продолжить с ${METHOD[m]}»` : ' - войдите на сайте'}`);
      const r = await T.siteLogin(s, id || 'new', m);
      if (r && r.ok) { okN++; if (!id) { id = r.id; if (label) await T.accRename({ id, label }); } }
    }
  } finally { pickRun = null; }
  if (isNew && !id) return err(run.stop ? '' : 'Профиль не создан: ни на одном сайте вход не получился');
  pick.pid = null; accSig = ''; renderAccounts();
  const tail = sites.length ? `вошёл на ${okN} из ${sites.length} ${plural(sites.length, 'сайта', 'сайтов', 'сайтов')}` : '';
  toast(isNew ? 'Профиль создан' + (tail ? ', ' + tail : '') : tail[0].toUpperCase() + tail.slice(1), okN === sites.length ? 'ok' : 'warn');
}
$('accList').addEventListener('keydown', (e) => {
  if (e.target.dataset.f !== 'accName') return;
  if (e.key === 'Enter') e.target.blur();
  // Esc - отменить: сначала снять фокус (иначе список не перерисуется и поле ввода останется)
  if (e.key === 'Escape') { accEdit = ''; accSig = ''; e.target.blur(); renderAccounts(); }
});
$('accList').addEventListener('focusout', (e) => { if (e.target.dataset.f === 'accName' && accEdit) { const id = accEdit, label = e.target.value.trim(); accEdit = ''; accSig = ''; if (label) act(() => T.accRename({ id, label }), null, 'сохранено'); else renderAccounts(); } });
$('accList').addEventListener('click', async (e) => {
  const card = e.target.closest('[data-acc]'); if (!card || e.target.closest('input')) return;
  if (e.target.closest('.ppick') && pickClick(e)) return;
  const t = e.target.closest('button') || e.target.closest('[data-a=fold]'); if (!t) return;
  const id = card.dataset.acc, a = t.dataset.a, site = t.dataset.site;
  const re = () => { accSig = ''; renderAccounts(); };
  if (a === 'fold') { accFold.has(id) ? accFold.delete(id) : accFold.add(id); saveFold(); return re(); }
  if (a === 'menu') {
    const r = await popMenu(t, [{ id: 'rename', label: 'Переименовать' }, ...(id !== 'main' ? [{ id: 'del', label: 'Удалить профиль', muted: true }] : [])], 'right');
    if (r === 'rename') { accEdit = id; re(); }
    if (r === 'del') { accDel = id; re(); }
  }
  if (a === 'delNo') { accDel = ''; re(); }
  if (a === 'delYes') act(async () => { await T.accRemove(id); accDel = ''; }, t, 'профиль удалён');
  if (a === 'open') { await T.accUse({ site, id }); openSite(site, 'work'); }
  if (a === 'relogin') loginAct(() => T.siteLogin(site, id), t);
  if (a === 'cancel') T.loginCancel();
  if (a === 'rm') { accRm = id + '|' + site; re(); }
  if (a === 'rmNo') { accRm = ''; re(); }
  if (a === 'rmYes') act(async () => { await T.accForget({ site, id }); accRm = ''; }, t, `${siteName(site)} убран`);
  if (a === 'psites' && !pickRun) { Object.assign(pick, { pid: id, name: '', method: '', sites: new Set() }); pickErr = ''; re(); }
});
function paintGridFold() { const f = accFold.has('#grid'); $('accGrid').hidden = f; $('gridFold').setAttribute('aria-expanded', !f); $('gridFold').querySelector('.fchev').innerHTML = icon(f ? 'chevron-down' : 'chevron-up', 16); }
$('gridFold').onclick = () => { accFold.has('#grid') ? accFold.delete('#grid') : accFold.add('#grid'); saveFold(); paintGridFold(); };
paintGridFold();
$('accBusy').addEventListener('click', (e) => { if (e.target.closest('[data-a=cancel]')) T.loginCancel(); });

// ---------- шапка
let pausedNow = false;
function paintTop() {
  pausedNow = !!st.paused;
  // до старта - «Старт»; боты работают - «Пауза/Продолжить» и «Стоп»; рядом с названием - общее состояние
  // «Старт» вверху - только в других разделах: в «Ботах» запуск один - большая кнопка «Запустить» на стартовом экране
  $('startBtn').style.display = st.running ? 'none' : '';   // всегда на месте, пока боты не запущены (было: пропадала на «Ботах»)
  $('stopBtn').style.display = st.running ? '' : 'none';
  $('pauseBtn').style.display = st.running ? '' : 'none';
  const pb = st.paused ? 'Продолжить' : 'Пауза';
  if ($('pauseBtn').dataset.v !== pb) {
    $('pauseBtn').dataset.v = pb;
    $('pauseBtn').innerHTML = icon(st.paused ? 'play' : 'pause') + `<span>${pb}</span>`;
    $('pauseBtn').className = st.paused ? 'go' : '';
  }
  const run = !st.running ? ['', 'остановлено'] : st.paused ? ['warn', 'пауза'] : ['ok', 'работает'];
  const rp = `<span class="dot ${run[0]}${run[0] === 'ok' ? ' pulse' : ''}"></span>${run[1]}`;
  if ($('runPill').innerHTML !== rp) { $('runPill').innerHTML = rp; $('runPill').className = 'pill ' + run[0]; }
  const srv = `${icon('server', 14)}<span>Сервер</span><b>${esc(srvName(st.host))}</b>`;
  if ($('srvChip') && $('srvChip').innerHTML !== srv) $('srvChip').innerHTML = srv;
  // красный кружок - только то, что ждёт человека сейчас (проверка «не робот»), а не «сайты без входа» (было 10)
  const need = (st.siteList || []).filter((s) => s.captcha).length;
  $('brainsBadge').style.display = need ? '' : 'none';
  $('brainsBadge').textContent = need;
  $('brainsBadge').title = 'сайт просит пройти проверку «не робот»';
}
if ($('srvChip')) $('srvChip').onclick = () => goSection('settings');
$('pauseBtn').onclick = () => act(() => T.pause(!pausedNow), $('pauseBtn'));
$('startBtn').onclick = () => act(() => T.botsStart(st.bots.filter((b) => b.pick).map((b) => b.name)), $('startBtn'), 'боты заходят на сервер');
$('stopBtn').onclick = () => {
  const was = st.bots.filter((b) => (b.state || {}).status && b.state.status !== 'off').map((b) => b.name);
  act(() => T.botsStop(), $('stopBtn'), 'боты вышли с сервера', { fn: () => T.botsStart(was), done: 'боты заходят обратно' });
};

// ---------- стартовый экран: пока ни один бот не запущен
const ST_ICON = { ok: 'circle-check', bad: 'circle-alert', warn: 'triangle-alert', spin: 'loader-circle', '': 'info' };
function stIcon(ic) { return `<div class="st ${ic}">${icon(ST_ICON[ic] || 'info', 18, ic === 'spin' ? 'spin' : '')}</div>`; }
function check(ic, title, hint, btn) {
  return `<div class="check">${stIcon(ic)}<div class="t"><b>${esc(title)}</b>${hint ? `<span>${esc(hint)}</span>` : ''}</div>${btn || ''}</div>`;
}
function srvName(h) { return /^(127\.0\.0\.1|localhost)$/.test(h) ? 'этот компьютер' : h; }
function renderStart() {
  const idle = !st.running;
  $('startCard').style.display = idle ? '' : 'none';
  $('nowCard').style.display = idle ? 'none' : '';
  if (!idle) return;
  const sites = st.siteList || [];
  const ready = sites.filter((s) => s.inOrder && s.logged);
  const cap = sites.filter((s) => s.captcha);
  const picked = st.bots.filter((b) => b.pick);   // запуск - только отмеченные тумблером «в запуске»
  const B = st.brains || {};
  const pinName = B.pin ? ((B.choices || []).find((c) => c.id === B.pin) || {}).name || B.pin : '';
  const out = [
    check('ok', 'Сервер: ' + srvName(st.host), `${st.host}:${st.port}`, '<button class="ghost sm" data-go="settings">Сменить</button>'),
    cap.length ? check('bad', `${cap.map((s) => s.name).join(', ')} просит проверку «не робот»`, 'пройдите её в окне справа', '<button class="ghost sm" data-go="brains">Нейросети</button>')
      : ready.length ? check('ok', 'Нейросети: ' + ready.map((s) => s.name).join(', '), pinName ? 'выбран вручную: ' + pinName : 'по порядку, при лимите - следующий', '<button class="ghost sm" data-go="brains">Нейросети</button>')
      : sites.some((s) => s.logged) ? check('bad', 'Вход есть, но нейросеть выключена', `вошли: ${sites.filter((s) => s.logged).map((s) => s.name).join(', ')} - включите галочку в разделе «Нейросети»`, '<button class="pri sm" data-go="brains">Нейросети</button>')
      : check('bad', 'Нет ни одной нейросети со входом', '', '<button class="pri sm" data-go="brains">Выбрать</button>'),
    st.bots.length ? check(picked.length ? 'ok' : 'warn', picked.length ? `Запустятся: ${picked.map((b) => b.name).join(', ')}` : 'Не выбран ни один бот', picked.length ? '' : 'переключатель «Запускать» в карточке бота')
      : check('warn', 'Ботов нет', 'добавьте первого внизу: «Добавить бота»'),
  ];
  const html = out.join('');
  if ($('startChecks').dataset.html !== html) { $('startChecks').dataset.html = html; $('startChecks').innerHTML = html; }

  if (document.activeElement !== $('startAuto')) $('startAuto').checked = !!st.startOnLaunch;
}
function goSection(sec) { const b = document.querySelector(`#nav button[data-sec="${sec}"]`); if (b) b.click(); }
$('startChecks').addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g) goSection(g.dataset.go); });
$('startChecks').addEventListener('change', (e) => { const n = e.target.dataset.pick; if (n) act(() => T.botPick({ name: n, pick: e.target.checked })); });
$('startAuto').onchange = () => act(() => T.startOnLaunch($('startAuto').checked), null, $('startAuto').checked ? 'при включении программы боты зайдут сами' : 'запуск только кнопкой');

// ---------- ручной выбор мозга
let pinFilled = '';
function paintPin() {
  const B = st.brains; if (!B || !B.choices) return;
  const sig = JSON.stringify([B.choices, B.pin, B.pinOnly, B.pinModel]);
  if (pinFilled === sig || document.activeElement === $('pinModel') || document.activeElement === $('pinSel')) return;
  pinFilled = sig;
  $('pinSel').innerHTML = `<option value="">Авто (по порядку)</option>` + B.choices.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  $('pinSel').value = B.pin || '';
  $('pinOnly').checked = !!B.pinOnly;
  $('pinModel').innerHTML = `<option value="${esc(B.pinModel || '')}">${esc(B.pinModel || '...')}</option>`; $('pinModel').value = B.pinModel || '';
  paintPinModel(); loadPinModels();
}
function paintPinModel() {
  const id = $('pinSel').value, withModel = id === 'qwen' || (id && !/web$/.test(id));
  $('pinModel').disabled = !withModel; $('pinModel').style.display = $('pinModelRe').style.display = withModel ? '' : 'none'; if (!withModel) $('pinModelNote').textContent = ''; $('pinOnly').disabled = !id;
  $('pinRow').style.display = withModel ? '' : 'none';
  $('pinOnlyRow').style.display = id ? '' : 'none';
  $('pinLead').textContent = id ? `Выбран: ${$('pinSel').selectedOptions[0].textContent}. ${withModel ? '' : 'Модель выбирается на сайте.'}`
    : '';
}
$('pinSel').onchange = () => {
  paintPinModel(); loadPinModels();
  const B = st.brains || {}, prev = { id: B.pin || '', only: !!B.pinOnly, model: B.pinModel };
  act(() => T.brainPin({ id: $('pinSel').value, only: $('pinOnly').checked, model: $('pinModel').disabled ? undefined : $('pinModel').value }), null,
    $('pinSel').value ? 'мозг: ' + $('pinSel').selectedOptions[0].textContent : 'нейросеть: по порядку', { fn: () => { pinFilled = ''; return T.brainPin(prev); }, done: 'нейросеть прежняя' });
  $('pinSel').blur();
};
$('pinOnly').onchange = () => savePin();
$('pinModel').onchange = () => savePin();
$('pinModelRe').onclick = () => loadPinModels(true);
function savePin() {
  const B = st.brains || {}, prev = { id: B.pin || '', only: !!B.pinOnly, model: B.pinModel };
  act(() => T.brainPin({ id: $('pinSel').value, only: $('pinOnly').checked, model: $('pinModel').disabled ? undefined : $('pinModel').value }), null,
    $('pinSel').value ? 'нейросеть: ' + $('pinSel').selectedOptions[0].textContent : 'нейросеть: авто', { fn: () => { pinFilled = ''; return T.brainPin(prev); }, done: 'мозг как был' });
};

// ---------- «Что сейчас происходит»
function step(ic, title, hint) { return `<div class="step">${stIcon(ic)}<div class="t"><b>${esc(title)}</b>${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</div></div>`; }
function renderNow() {
  const out = [];
  const sites = st.siteList || [];
  const cap = sites.filter((s) => s.captcha);
  if (cap.length) out.push(step('bad', `${cap.map((s) => s.name).join(', ')}: просит пройти проверку`, 'вкладка сайта справа'));
  if (st.paused) out.push(step('warn', 'Пауза', 'ответы игрокам - после «Продолжить»'));
  const logged = sites.filter((s) => s.inOrder && s.logged);
  out.push(logged.length ? step('ok', 'Нейросети готовы: ' + logged.map((s) => s.name).join(', '), st.brains && st.brains.now ? 'сейчас думает через ' + st.brains.now : 'список и вход - раздел «Нейросети»')
    : step('bad', 'Нет ни одной нейросети со входом', 'раздел «Нейросети»: войдите хотя бы в одну («Войти»)'));
  if (!st.bots.length) out.push(step('warn', 'Ботов нет', 'добавьте бота ниже: «Добавить бота»'));
  for (const b of st.bots) {
    const s = b.state || {}, br = b.brain;
    if (s.status === 'connecting') { out.push(step('spin', `${b.name} заходит на сервер`, 'около 10 с')); continue; }
    if (s.status !== 'online') continue;
    if (!br) continue;
    if (br.resting) out.push(step('bad', 'Нейросети отдыхают: лимит у всех', `снова через ${br.resting} мин`));
    else if (br.thinking) out.push(step('spin', `Думает... ${br.thinking.secs} с`, 'о чём: ' + br.thinking.about + (br.queue ? ` · в очереди ещё ${br.queue}` : '')));
    else if (!br.chat) out.push(step('spin', 'Бот просыпается', 'открывает чат с нейросетью'));
    else out.push(step('ok', 'Нейросеть на связи', br.nextFree >= 0 ? `своё дело через ${br.nextFree > 60 ? Math.ceil(br.nextFree / 60) + ' мин' : br.nextFree + ' с'}` : 'свободная воля выключена'));
    if (br.last) {
      const ago = Math.round((Date.now() - br.last.at) / 1000);
      const what = [br.last.say && `сказал «${br.last.say}»`, br.last.acts.length && 'делает: ' + br.last.acts.join(', ')].filter(Boolean).join('; ') || 'решил ничего не делать';
      out.push(step('', `Последнее решение, ${ago < 60 ? ago + ' с' : Math.round(ago / 60) + ' мин'} назад`, what + (br.last.model ? ` · ${br.last.model}` : '')));
    }
    if (br.goal) out.push(step('', 'Цель: ' + br.goal, 'поставил себе сам и продолжает между делами'));
  }
  const html = out.join('');
  if ($('steps').innerHTML !== html) $('steps').innerHTML = html;
}

// ---------- карточки ботов
// вид строки журнала: чат, мозг (что получил и решил), ошибка, остальное - тело
const ERR = /ошибка|не получилось|не смогла|не вышло|кикнули|отклонен|Error|ECONN|ETIMEDOUT/;
function logKind(l) {
  if (/\[(общий|рядом|личка|клан|сервер)\]|\[голос\]/.test(l)) return 'chat';
  if (ERR.test(l)) return 'err';
  if (/ → | ← |мозг|Qwen|DeepSeek|Gemini|Arena|Claude|думает|прогрет/.test(l)) return 'brain';
  return 'body';
}
function logLine(l) {
  const k = logKind(l);
  const cls = / → /.test(l) ? 'in' : / ← /.test(l) ? 'out' : k === 'chat' ? 'chat' : k === 'err' ? 'err' : '';
  const h = k === 'err' ? human(l) : l;
  return `<div class="${cls}">${esc(l)}${h !== l ? `<div class="hint">↳ ${esc(h)}</div>` : ''}</div>`;
}
const logFilter = new Map();   // ник -> что показывать в журнале
const LOGF = [['all', 'Всё', 'list-checks'], ['chat', 'Чат', 'message-square'], ['brain', 'Мозг', 'brain'], ['body', 'Тело', 'footprints'], ['err', 'Ошибки', 'triangle-alert']];
function logLines(b) { const f = logFilter.get(b.name) || 'all'; return b.log.filter((l) => f === 'all' || logKind(l) === f); }
function errCount(b) { return b.log.filter((l) => logKind(l) === 'err').length; }
const TABS = [['life', 'Жизнь', 'heart'], ['log', 'Журнал', 'scroll-text'], ['brainv', 'Нейросеть и голос', 'brain'], ['behave', 'Поведение', 'smile'], ['persona', 'Характер', 'sparkles'], ['map', 'Карта', 'map'], ['server', 'Доступ', 'key-round']];
function meter(ic, val, label) {
  const v = Math.max(0, Math.min(20, +val || 0)), cls = v <= 6 ? 'bad' : v <= 12 ? 'warn' : '';
  return `<div class="meter ${cls}" title="${label} ${v} из 20">${icon(ic, 14)}<div class="bar"><i style="width:${v * 5}%"></i></div><span>${v}</span></div>`;
}
function doingText(s, on) {
  return s.mode === 'follow' ? `идёт за ${s.follow}` : s.mode === 'task' ? `занят: ${s.task}` : s.mode === 'ride' ? 'едет' : s.mode === 'life' ? 'своё: ' + s.task
    : s.mode === 'hold' ? 'ждёт на месте' : s.mode === 'patrol' ? 'ходит в патруле' : s.mode === 'paused' ? 'пауза' : on ? 'свободен' : '';
}
function botCard(b) {
  const s = b.state || {};
  const on = s.status === 'online', conn = s.status === 'connecting', off = !on && !conn;
  const where = on ? `${s.dim} · ${s.pos.join(' ')}` : conn ? 'заходит на сервер…' : 'выключен';
  const power = off && !st.running ? '' : off ? `<button data-a="start" class="go sm" title="Зайти на сервер">${icon('play', 14)}Включить</button>`
    : `<button data-a="stop" class="ghost sm" title="Бот выйдет с сервера">${icon('power', 14)}Выключить</button>`;
  const head = `<div class="bothead"><div class="ava">${esc(b.name[0] || '?').toUpperCase()}<span class="dot ${on ? 'ok' : conn ? 'warn pulse' : ''}"></span></div>
    <div class="grow"><div class="nm">${esc(b.name)}</div><div class="sub">${esc(where)}</div></div>${power}<label class="sw" title="${b.pick ? 'Запускается кнопкой «Старт» и при автозапуске' : 'Кнопкой «Старт» не запускается: включить можно в карточке'}"><input type="checkbox" data-pick="${esc(b.name)}" ${b.pick ? 'checked' : ''}><span class="tr"><span class="th"></span></span><span class="sl">Запускать</span></label><button class="quiet icon sm bchev" data-a="toggle" aria-expanded="${b.name === selected}" aria-label="${b.name === selected ? 'Свернуть' : 'Развернуть'}" title="${b.name === selected ? 'Свернуть' : 'Развернуть'}">${icon(b.name === selected ? 'chevron-up' : 'chevron-down', 16)}</button></div>`;
  const stats = on ? `<div class="meters">${meter('heart', s.health, 'здоровье')}${meter('drumstick', s.food, 'еда')}
    <div class="doing">${icon(s.mode === 'paused' ? 'circle-pause' : s.mode === 'hold' ? 'hand' : s.mode === 'follow' || s.mode === 'patrol' ? 'footprints' : 'activity', 14)}<b>${esc(doingText(s, on))}</b></div></div>` : '';
  // поручение: шаги с отметками - видно, где бот и что не вышло; продолжить и отменить - тут же
  const E = s.errand;
  const errand = E ? `<div class="errand ${E.state}">
    <div class="eh">${icon(E.state === 'run' ? 'loader-circle' : E.state === 'stuck' ? 'triangle-alert' : 'circle-pause', 14, E.state === 'run' ? 'spin' : '')}<b>${E.state === 'run' ? 'Поручение' : E.state === 'stuck' ? 'Поручение застряло' : 'Поручение на паузе'}</b>
      <span class="grow"></span>${E.state !== 'run' ? `<button data-a="errandGo" class="go sm">${icon('play', 14)}Продолжить</button>` : ''}<button data-a="errandStop" class="quiet sm" title="Отменить поручение">${icon('x', 14)}Отменить</button></div>
    <ol>${E.steps.map((x, i) => `<li class="${x.st} ${i === E.cur ? 'cur' : ''}">${icon(x.st === 'done' ? 'check' : x.st === 'fail' ? 'circle-alert' : i === E.cur ? 'activity' : 'hourglass', 13)}<span>${esc(x.title)}${x.note && (x.st === 'fail' || i === E.cur) ? `<em>${esc(x.note)}</em>` : ''}</span></li>`).join('')}</ol></div>` : '';
  const faults = (Array.isArray(s.parts) ? s.parts : []).filter((h) => h.n);
  const health = faults.length ? `<div class="muted" style="margin-top:var(--s2);color:#ffa3a6" title="${esc(faults.map((h) => h.part + ': ' + h.last).join('\n'))}">${icon('triangle-alert', 13)} сбои: ${faults.map((h) => `${esc(h.part)} ×${h.n}`).join(', ')} - подробно в журнале</div>` : '';
  if (b.name !== selected) return `<div class="card bot" data-name="${esc(b.name)}" title="Открыть">${head}${stats}${health}${errand}</div>`;
  const tab = botTab.get(b.name) || 'life';
  const inv = s.items ? Object.entries(s.items).map(([k, v]) => `${k} ×${v}`).join(', ') : '';
  let body = '';
  // чаты с нейросетью - служебное, свёрнуто внизу «Журнала» (была отдельная вкладка)
  const chatsHtml = () => `
    <div class="muted">Текущий чат: ${b.chatId ? esc(b.chatId.slice(0, 8)) + '…' : 'нет (начнётся при первом сообщении)'}</div>
    <div class="row" style="margin-top:var(--s2)"><button data-a="chat" class="sm" ${b.chatId ? '' : 'disabled'}>${icon('app-window', 14)}Показать</button><button data-a="rewarm" class="sm" title="Ещё раз рассказать нейросети, кто этот бот и что он умеет">${icon('sparkles', 14)}Напомнить, кто он</button><button data-a="newchat" class="sm">${icon('plus', 14)}Новый чат</button></div>
    <div class="row" style="margin-top:var(--s2)"><input class="grow" data-f="chatLink" placeholder="ссылка на чат Qwen https://chat.qwen.ai/c/…"><button data-a="chatUse">Взять</button></div>
    <div class="box">${(b.chats || []).map((c) => `<div class="chatrow ${c.id === b.chatId ? 'cur' : ''}" data-id="${esc(c.id)}">
      <span class="grow"><b>${esc(c.note || c.id.slice(0, 8) + '…')}</b> <span class="muted">${new Date(c.at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span></span>
      ${c.id === b.chatId ? '<span class="pill acc">текущий</span>' : `<button data-a="chatPick" class="quiet sm" title="Сделать текущим">${icon('check', 14)}Взять</button>`}
      <button data-a="chatOpen" class="quiet icon sm" title="Открыть в моём окне Qwen" aria-label="Открыть">${icon('external-link', 14)}</button>
      <button data-a="chatNote" class="quiet icon sm" title="Подписать" aria-label="Подписать">${icon('pencil', 14)}</button><button data-a="chatForget" class="quiet icon sm" title="Убрать из списка (в Qwen чат останется)" aria-label="Убрать">${icon('x', 14)}</button>
    </div>`).join('') || `<div class="empty">${icon('message-circle', 22)}чатов пока нет</div>`}</div>`;
  if (tab === 'log') {
    const n = errCount(b), f = logFilter.get(b.name) || 'all';
    body = `
    <div class="logbar"><div class="seg">${LOGF.map(([k, t, ic]) => `<button data-a="logf" data-v="${k}" class="${f === k ? 'on' : ''}" title="${t}">${icon(ic, 13)}${t}${k === 'err' && n ? ` <span class="pill bad" style="height:16px;padding:0 5px">${n}</span>` : ''}</button>`).join('')}</div><button class="quiet icon sm" data-a="transcript" title="Переписка с нейросетью дословно" aria-label="Переписка с нейросетью">${icon('scroll-text', 15)}</button></div>
    <div class="log" data-f="log">${logLines(b).map(logLine).join('') || '<div class="hint">здесь пока пусто</div>'}</div>
    <div class="compose"><input class="grow" data-f="order" placeholder="Приказ, как в игре: иди за мной, отнеси шерсть…"><button data-a="order" class="pri icon" title="Отправить (Enter)" aria-label="Отправить">${icon('send')}</button></div>
    ${inv ? `<div class="muted" style="margin-top:var(--s2)">${icon('folder-open', 13)} ${esc(inv)}</div>` : ''}
    <details class="more" style="margin-top:var(--s3)"><summary class="muted">Чаты с нейросетью</summary>${chatsHtml()}</details>`;
  }
  if (tab === 'behave') body = `
    <label>На что отзывается в чате${b.attention ? ` · обращений ${b.attention.address}, рядом ${b.attention.near}, в фон ${b.attention.background}` : ''}</label>
    <div class="seg">${[['quiet', 'Тихий'], ['normal', 'Обычный'], ['social', 'Общительный']].map(([v, t]) => `<button data-a="chatmode" data-v="${v}" class="${b.chatMode === v ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="muted" style="margin-top:6px">Тихий - только личка и имя. Обычный - ещё ближний чат и хозяин рядом. Общительный - сам заговаривает с теми, кто рядом.</div>
    <label>Прозвища, на которые откликается (через запятую)</label>
    <div class="row"><input class="grow" data-f="aliases" value="${esc(b.aliases || '')}" placeholder="алексик, сашка"></div>
    <label>Как близко идти за вами: <b data-f="fdv">${b.followDist || 3}</b> бл. (в игре можно сказать «ближе» или «подальше»)</label>
    <input type="range" data-f="fd" min="1.5" max="10" step="0.5" value="${b.followDist || 3}">
    <label>Мобы</label>
    <div class="seg">${[['defend', 'Защищать', 'shield'], ['flee', 'Убегать ко мне', 'footprints'], ['off', 'Не трогать', 'hand']].map(([v, t, ic]) => `<button data-a="combat" data-v="${v}" class="${b.combat === v ? 'on' : ''}">${icon(ic, 13)}${t}</button>`).join('')}</div>`;
  if (tab === 'persona') body = `
    <label>Характер (после сохранения начнётся новый чат)</label><textarea data-f="persona" rows="8">${esc(personaDraft.has(b.name) ? personaDraft.get(b.name) : b.persona || '')}</textarea>
    <div class="row" style="margin-top:var(--s3)"><button data-a="savePersona" class="pri">${icon('check', 14)}Сохранить характер</button>${personaDraft.has(b.name) ? `<button data-a="dropPersona" class="ghost">Отменить правку</button><span class="muted">не сохранено</span>` : ''}</div>`;
  if (tab === 'map') body = `<div data-f="mapslot"></div>`;
  if (tab === 'brainv') {
    // своё правило при лимите и свой голос - поверх общих настроек; по умолчанию «как в общих»
    const V = st.voice || {}, bv = b.voice || {}, prov = bv.provider || '';
    const PROV = [['', 'Как в разделе «Голос»'], ['silero', 'Silero'], ['piper', 'Piper'], ['rhvoice', 'RHVoice'], ['system', 'Голоса Windows'], ['edge', 'Edge TTS'], ['google', 'Google'], ['elevenlabs', 'ElevenLabs'], ['openai', 'OpenAI'], ['yandex', 'Яндекс SpeechKit']];
    const voices = prov === 'silero' ? Object.entries((V.silero || {}).voices || {}) : prov === 'edge' ? Object.entries((V.edge || {}).voices || {})
      : prov === 'piper' ? ((V.piper || {}).voices || []).map((n) => [n, VOICE_NAMES[n] || n]) : prov === 'rhvoice' ? [['Aleksandr', 'Александр'], ['Irina', 'Ирина'], ['Anna', 'Анна'], ['Elena', 'Елена']]
      : prov === 'elevenlabs' ? (elevenList || []).map((x) => [x.id, x.name]) : (V.cloud || {})[prov] ? Object.entries(V.cloud[prov].voices || {}) : [];
    body = `
    <label>Когда сайт упёрся в лимит</label>
    <div class="seg">${[['', 'Как в «Профилях»'], ['account', 'Другой профиль'], ['site', 'Другой сайт']].map(([v, t]) => `<button data-a="limit" data-v="${v}" class="${(b.limitPolicy || '') === v ? 'on' : ''}">${t}</button>`).join('')}</div>
    <label>Голос этого бота</label>
    <div class="row"><select data-f="vprov" class="grow">${PROV.map(([v, t]) => `<option value="${v}" ${v === prov ? 'selected' : ''}>${t}</option>`).join('')}</select>
      ${voices.length ? `<select data-f="vname" class="grow">${voices.map(([v, t]) => `<option value="${esc(v)}" ${v === bv.voice ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : ''}</div>
    <div class="muted" style="margin-top:6px">Голоса ставятся в разделе «Голос». Проверить голос бота - кнопка там же.</div>`;
  }
  if (tab === 'life') body = lifeTab(b);
  if (tab === 'server') body = `
    <div class="muted">Один раз выполнить на сервере (консоль или в игре от админа, с «/» в начале):</div>
    ${[['Регистрация бота на сервере', `authme register ${b.name} ${b.password}`], ['Если аккаунт уже есть - новый пароль', `authme changepassword ${b.name} ${b.password}`],
       ['Античит не трогает бота', `lp user ${b.name} permission set totemguard.bypass true`]].map(([t, c]) => `
      <label>${t}</label><div class="row" style="flex-wrap:nowrap"><span class="cmd grow">${esc(showPass.has(b.name) ? c : c.replace(b.password, '•'.repeat(8)))}</span><button data-a="copy" data-cmd="${esc(c)}" class="quiet icon sm" title="Копировать" aria-label="Копировать">${icon('copy', 14)}</button></div>`).join('')}
    <div class="muted" style="margin-top:var(--s2)">Доступ к вашим сундукам LWC даёт администратор через базу LWC.</div>
    <div class="row" style="margin-top:var(--s3)"><button data-a="pass" class="sm">${icon(showPass.has(b.name) ? 'eye-off' : 'eye', 14)}${showPass.has(b.name) ? 'Скрыть пароль' : 'Показать пароль'}</button>
      <button data-a="newpass" class="sm">${icon('key-round', 14)}Новый пароль</button><button data-a="probe" class="sm" title="зайти и сразу выйти: проверить пароль и доступ">${icon('log-in', 14)}Проверить вход</button></div>
    <div class="row" style="margin-top:var(--s3)"><span class="muted grow">${esc(b.probe || '')}</span><button data-a="remove" class="danger sm">${icon('trash-2', 14)}Удалить бота</button></div>`;
  return `<div class="card bot sel" data-name="${esc(b.name)}">${head}${stats}${health}${errand}
    <div class="tabsw ${TABS_ST.fits ? 'fits' : ''}"><button class="tarr" data-a="tabsL" aria-label="Вкладки левее" title="Левее" ${TABS_ST.l ? '' : 'disabled'}>${icon('chevron-left', 16)}</button><div class="tabs2 ${TABS_ST.l ? 'more-l' : ''} ${TABS_ST.r ? 'more-r' : ''}">${TABS.map(([k, t, ic]) => `<button data-a="tab" data-v="${k}" class="${k === tab ? 'on' : ''}">${t}</button>`).join('')}</div><button class="tarr" data-a="tabsR" aria-label="Вкладки правее" title="Правее" ${TABS_ST.r ? '' : 'disabled'}>${icon('chevron-right', 16)}</button></div>${body}</div>`;
}

let lastHtml = '';
function renderBots() {
  const box = $('bots');
  // при запуске ни одна карточка не раскрыта: раскрывается по щелчку (22.11)
  const sel = st.bots.find((b) => b.name === selected);
  const log = box.querySelector('[data-f="log"]');
  // не перерисовывать карточку, пока человек печатает: только журнал
  // (переключатель и галочка - не печать: после них карточка не раскрывалась, 29.11)
  if (box.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName) && !/^(checkbox|radio|range)$/.test(document.activeElement.type)) {
    if (sel && log) { const end = log.scrollTop + log.clientHeight >= log.scrollHeight - 20; log.innerHTML = logLines(sel).map(logLine).join(''); if (end) log.scrollTop = log.scrollHeight; }
    return;
  }
  const html = st.bots.map(botCard).join('') || `<div class="card empty">${icon('bot', 28)}<b>Ботов пока нет</b>добавьте первого кнопкой ниже</div>`;
  if (html === lastHtml) return;
  const atEnd = !log || log.scrollTop + log.clientHeight >= log.scrollHeight - 20, top = log ? log.scrollTop : 0;
  box.innerHTML = html; lastHtml = html;
  const log2 = box.querySelector('[data-f="log"]');
  if (log2) log2.scrollTop = atEnd ? log2.scrollHeight : top;
  if ((botTab.get(selected) || 'life') === 'map') drawMap();
}

$('bots').addEventListener('click', (e) => {
  const card = e.target.closest('.bot');
  if (!card) return;
  const name = card.dataset.name, t = e.target.closest('[data-a]'), a = t && t.dataset.a;
  if (a === 'tabsL' || a === 'tabsR') { const tb = card.querySelector('.tabs2'); tb.scrollBy({ left: (a === 'tabsL' ? -1 : 1) * tb.clientWidth * 0.66, behavior: 'smooth' }); return; }
  if (a === 'toggle') { selected = selected === name ? '' : name; lastHtml = ''; renderBots(); return; }
  // переключатель «Запускать» и поля: не раскрывать карточку (раньше нажатие раскрывало её, перерисовка съедала
  // само нажатие, и переключатель срабатывал только со второго раза, уже в раскрытой карточке)
  if (!a && e.target.closest('label, input, select, textarea')) return;
  if (!a) {
    // раскрытая карточка: нажатие на её шапку сворачивает (было: свернуть можно было только раскрыв другую)
    if (selected === name) { if (e.target.closest('.bothead') && !e.target.closest('input,label,button,select')) { selected = ''; lastHtml = ''; renderBots(); } return; }
    selected = name; lastHtml = ''; renderBots(); return;
  }
  const f = (n) => card.querySelector(`[data-f="${n}"]`);
  const re = () => { lastHtml = ''; };
  if (a === 'tab') { botTab.set(name, t.dataset.v); re(); renderBots(); return; }
  if (a === 'lifeOpen') { lifeOpen(); return; }
  if (a === 'fullreset' && ask('Сбросить данные бота? Он забудет всё: память, карту, людей, чаты с нейросетью, журналы. Остаются сервер, ник хозяина и вход. Перед сбросом сохранится копия, программа перезапустится.')) { T.fullReset(); return; }
  if (a === 'transcript') { T.openTranscript(name).then((ok) => { if (!ok) tell('Переписки пока нет: она появится после первого ответа нейросети'); }); return; }
  if (a === 'logf') { logFilter.set(name, t.dataset.v); re(); renderBots(); const lg = $('bots').querySelector('[data-f="log"]'); if (lg) lg.scrollTop = lg.scrollHeight; return; }
  if (a === 'start') act(() => T.botStart(name), t);
  if (a === 'stop') act(() => T.botStop(name), t, name + ' вышел с сервера', { fn: () => T.botStart(name), done: name + ' заходит обратно' });
  if (a === 'order') { const v = f('order').value.trim(); if (v) act(async () => { await T.botOrder({ name, text: v }); f('order').value = ''; f('order').blur(); }, t, 'приказ отправлен'); }
  if (a === 'chat') act(() => T.botChat(name), t);
  if (a === 'errandGo') act(() => T.botOrder({ name, text: 'продолжай' }), t, 'поручение продолжается');
  if (a === 'errandStop') act(() => T.botOrder({ name, text: 'отбой' }), t, 'поручение отменено');
  if (a === 'pass') { showPass.has(name) ? showPass.delete(name) : showPass.add(name); re(); renderBots(); }
  if (a === 'copy') { navigator.clipboard.writeText(t.dataset.cmd); toast('скопировано', 'ok'); }
  if (a === 'newpass' && ask('Сделать новый пароль? Потом выполните на сервере «authme changepassword», иначе бот не войдёт.')) act(() => T.botNewPass(name), t, 'новый пароль создан');
  if (a === 'probe') act(() => T.botProbe(name), t);
  if (a === 'rewarm') act(() => T.chatRewarm(name), t, 'вводная отправлена заново');
  if (a === 'chatUse') act(async () => { await T.chatUse({ name, link: f('chatLink').value }); f('chatLink').value = ''; f('chatLink').blur(); re(); }, t);
  const cid = t.closest('.chatrow') && t.closest('.chatrow').dataset.id;
  if (a === 'chatOpen') act(() => T.chatOpen(cid), t);
  if (a === 'chatPick') act(async () => { await T.chatUse({ name, link: cid }); re(); }, t);
  if (a === 'chatForget') act(async () => { await T.chatForget({ name, id: cid }); re(); }, t);
  if (a === 'chatNote') {   // подпись прямо в строке: Enter - сохранить, Esc - отмена
    const label = t.closest('.chatrow').querySelector('b');
    const inp = document.createElement('input');
    inp.value = label.textContent.endsWith('…') ? '' : label.textContent; inp.placeholder = 'подпись, Enter';
    label.replaceWith(inp); inp.focus();
    inp.addEventListener('keydown', (k) => {
      if (k.key === 'Enter') { const v = inp.value; inp.blur(); act(async () => { await T.chatNote({ name, id: cid, note: v }); re(); }); }
      if (k.key === 'Escape') { inp.blur(); re(); renderBots(); }
    });
  }
  if (a === 'chatmode') act(async () => { await T.botChatMode({ name, mode: t.dataset.v }); re(); });
  if (a === 'aliases') act(async () => { await T.botChatMode({ name, aliases: f('aliases').value }); f('aliases').blur(); re(); }, t, 'прозвища сохранены');
  if (a === 'combat') act(async () => { await T.botCombat({ name, combat: t.dataset.v }); re(); });
  if (a === 'limit') act(async () => { await T.botLimit({ name, policy: t.dataset.v }); re(); }, null, 'сохранено');
  if (a === 'newchat') act(() => T.botNewChat(name), t, 'начнётся новый чат');
  if (a === 'savePersona') act(async () => { await T.botPersona({ name, persona: f('persona').value }); personaDraft.delete(name); f('persona').blur(); re(); }, t, 'характер сохранён');
  if (a === 'dropPersona') { personaDraft.delete(name); re(); renderBots(); }
  if (a === 'remove' && ask(`Удалить бота ${name}? Пароль его аккаунта на сервере забудется.`)) act(() => T.botRemove(name), t);
});
// тумблер «в запуске» в карточке бота
$('bots').addEventListener('change', (e) => { const n = e.target.dataset && e.target.dataset.pick; if (n) { e.stopPropagation(); act(async () => { await T.botPick({ name: n, pick: e.target.checked }); lastHtml = ''; }, null, e.target.checked ? `${n}: запускается вместе со всеми` : `${n}: не запускается вместе со всеми`); } });
$('bots').addEventListener('input', (e) => { if (e.target.dataset.f === 'fd') { const c = e.target.closest('.bot'); c.querySelector('[data-f="fdv"]').textContent = e.target.value; } });
$('bots').addEventListener('change', (e) => {
  if (e.target.dataset.f === 'aliases') { const name = e.target.closest('.bot').dataset.name; act(async () => { await T.botChatMode({ name, aliases: e.target.value }); lastHtml = ''; }, null, 'прозвища сохранены'); return; } if (e.target.dataset.f === 'fd') { const name = e.target.closest('.bot').dataset.name; e.target.blur(); act(async () => { await T.botFollowDist({ name, dist: +e.target.value }); lastHtml = ''; }); } });
// вкладки бота: колёсико листает, выбранная видна, край затухает, если дальше есть ещё
// стрелки и прокрутка вкладок помнятся между перерисовками карточки: при смене вкладки карточка рисуется заново,
// и стрелки сначала выходили яркими, а через миг гасли - мелькали (29.11)
const TABS_ST = { fits: true, l: false, r: false, left: 0 };
function tabs2Fade(t) {
  const l = t.scrollLeft > 2, r = t.scrollLeft + t.clientWidth < t.scrollWidth - 2, w = t.parentElement;
  t.classList.toggle('more-l', l); t.classList.toggle('more-r', r);
  // стрелки - только когда вкладки не помещаются; у края - неактивна
  Object.assign(TABS_ST, { fits: !l && !r, l, r, left: t.scrollLeft });
  if (w && w.classList.contains('tabsw')) { w.classList.toggle('fits', !l && !r); const [a, b] = w.querySelectorAll('.tarr'); a.disabled = !l; b.disabled = !r; }
}
$('bots').addEventListener('wheel', (e) => { const t = e.target.closest('.tabs2'); if (t && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); t.scrollBy({ left: e.deltaY }); tabs2Fade(t); } }, { passive: false });
$('bots').addEventListener('scroll', (e) => { if (e.target.classList && e.target.classList.contains('tabs2')) tabs2Fade(e.target); }, true);
new MutationObserver(() => { const t = $('bots').querySelector('.tabs2'); if (t && !t.dataset.f) { t.dataset.f = 1; t.scrollLeft = TABS_ST.left; const on = t.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' }); tabs2Fade(t); } }).observe($('bots'), { childList: true, subtree: true });
// свой голос бота: способ и голос; смена способа - голос по умолчанию у этого способа
$('bots').addEventListener('change', (e) => {
  const f = e.target.dataset.f; if (f !== 'vprov' && f !== 'vname') return;
  const card = e.target.closest('.bot'), name = card.dataset.name;
  const provider = card.querySelector('[data-f="vprov"]').value, vn = card.querySelector('[data-f="vname"]');
  const voice = f === 'vname' && vn ? vn.value : '';
  act(async () => { await T.botVoice({ name, voice: provider ? { provider, voice } : null }); lastHtml = ''; await refresh(); }, null, 'голос бота сохранён');
});
$('bots').addEventListener('input', (e) => { if (e.target.dataset.f === 'persona') { const n = e.target.closest('.bot').dataset.name; const had = personaDraft.has(n); personaDraft.set(n, e.target.value); if (!had) { const row = e.target.parentElement.querySelector('[data-a=savePersona]').parentElement; row.insertAdjacentHTML('beforeend', '<button data-a="dropPersona" class="ghost">Отменить правку</button><span class="muted">не сохранено</span>'); } } });
$('bots').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.dataset.f === 'order') { e.preventDefault(); e.target.closest('.bot').querySelector('[data-a="order"]').click(); }
});
function addOpen(open) { $('addBox').style.display = open ? '' : 'none'; $('addToggle').style.display = open ? 'none' : ''; if (open) $('newName').focus(); }
$('addToggle').onclick = () => addOpen(true);
$('newName').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('add').click(); });
// отменить добавление: кнопка «Отмена» или Esc в любом поле формы (было: только Esc в поле ника)
$('addCancel').onclick = () => { $('newName').value = ''; $('newPersona').value = ''; addOpen(false); };
$('addBox').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('addCancel').click(); });
$('add').onclick = () => act(async () => {
  const name = $('newName').value.trim();
  if (!name) throw new Error('впишите ник');
  await T.botAdd({ name, persona: $('newPersona').value });
  selected = name; botTab.set(name, 'server'); $('newName').value = ''; $('newPersona').value = ''; addOpen(false); lastHtml = '';
}, $('add'), 'бот добавлен: выполните команды на сервере');

// ---------- мозги: все сайты одинаково
let sitesSig = '';
// Нейросети - один список (было: «Сайты», «По ключу», «Порядок» - три списка одного и того же). Сверху вниз - порядок,
// в котором боты их спрашивают; перетаскивание меняет порядок, выключатель - спрашивать ли вообще.
let brainSig = '';
const keyOpen = new Set();
// Черновик порядка (как в tokencalculator, PresetsPage): перетаскивание и выключатели не сохраняются сразу -
// копятся, снизу плашка «Несохранённые изменения» с «Отменить» и «Сохранить». Случайный сдвиг мышью откатывается.
// Порядок - полный список: включённые как есть, выключенные «-id» на своём месте (29.11: выключенная нейросеть
// уползала вниз, а включённая обратно вставала в конец). Роутер «-id» пропускает.
let draftOrder = null;
const strip = (x) => String(x).replace(/^-/, '');
const savedFull = () => { const o = (st.brains && st.brains.order) || [], ids = o.map(strip); return o.concat(Object.keys(BRAIN_NAMES).filter((k) => !ids.includes(k)).map((k) => '-' + k)); };
const curFull = () => draftOrder || savedFull();
const savedOn = () => savedFull().filter((x) => !String(x).startsWith('-'));
const curOn = () => curFull().filter((x) => !String(x).startsWith('-'));
// Порядок хранится одним списком (по нему спрашивает роутер), показывается двумя: сайты и по ключу. Свести обратно:
// сайты и ключи подряд, кто первый - «Сначала спрашивать».
const isKey = (id) => id !== 'qwen' && !/web$/.test(id);
const keysFirst = () => !!(st.brains && st.brains.keysFirst);
function combine(on, kf = keysFirst()) { const s = on.filter((x) => !isKey(strip(x))), k = on.filter((x) => isKey(strip(x))); return kf ? k.concat(s) : s.concat(k); }
const siteOpen = new Set();   // у каких сайтов раскрыты настройки
function brainItems() {
  const B = st.brains;
  const full = curFull(), on = curOn();
  return full.map(strip).filter((id, i, a) => a.indexOf(id) === i && BRAIN_NAMES[id]).map((id) => {
    const sid = id === 'qwen' ? 'qwen' : /web$/.test(id) ? id.replace(/web$/, '') : '';
    const site = sid ? (st.siteList || []).find((x) => x.id === sid) : null;
    const p = sid ? null : (B.presets || {})[id];
    return { id, on: on.includes(id), site, key: !sid, has: !sid && !!(B.has || {})[id], name: site ? site.name : p ? p.name + ' по ключу' : BRAIN_NAMES[id] || id, url: p ? p.keyUrl : '' };
  });
}
// значки нейросетей (main.js brain-logos: со страницы сайта или вшитые при сборке) - узнать сервис с одного взгляда
let LOGOS = {};
const logosLoad = () => T.brainLogos && T.brainLogos().then((m) => { const n = JSON.stringify(Object.keys(m || {})); if (n !== JSON.stringify(Object.keys(LOGOS))) { LOGOS = m || {}; brainSig = ''; renderBrainList(); } else LOGOS = m || {}; }).catch(() => {});
setTimeout(logosLoad, 300); setInterval(logosLoad, 60000);
function rowHtml(x) {
  const S = x.site;
  const st1 = S ? (S.captcha ? ['bad', 'просит проверку'] : S.busy ? ['ok', 'работает'] : S.logged ? ['ok', 'вошёл'] : ['', 'нет входа']) : x.has ? ['ok', 'ключ есть'] : ['', 'нет ключа'];
  // аватарки аккаунтов - только при входе: программа помнит вход, а сайт вышел - иначе «О» рядом с «нет входа»
  const accs = S && S.logged && (S.accs || []).length && (S.id !== 'qwen' || S.accs.length > 1) ? `<span class="accs">${S.accs.map((a) => accAv(accById(a))).join('')}</span>` : '';
  const main = S ? (S.captcha ? `<button class="pri sm" data-a="work">Пройти проверку</button>` : S.logged ? `<button class="sm" data-a="work">Открыть</button>` : `<button class="pri sm" data-a="login">Войти</button>`)
    : `<button class="${x.has ? '' : 'pri'} sm" data-a="key">Ключ</button>`;
  const clip = x.key && clipOffer && clipOffer.svc === x.id ? `<div class="vclip"><span>Скопирован ключ ${esc(x.name.replace(/ по ключу$/, ''))} ${keyTail(clipOffer.key)}</span><button class="pri sm" data-a="clipYes">Вставить</button><button class="ghost sm" data-a="clipNo">Нет</button></div>` : '';
  const keyBox = x.key && keyOpen.has(x.id) ? `<div class="bkey">${clip}<div class="row"><span class="pw grow"><input type="password" autocomplete="off" spellcheck="false" data-key="${x.id}" placeholder="${x.has ? 'вставьте новый ключ' : 'вставьте ключ'}" aria-label="Ключ"><button type="button" class="quiet icon eye" data-eye aria-label="Показать ключ" title="Показать ключ">${icon('eye', 15)}</button></span><button class="sm" data-a="getkey">${icon('external-link', 14)}Получить ключ</button></div><div class="row" style="margin-top:var(--s2)"><select class="grow" data-model="${x.id}" aria-label="Модель"></select></div><div class="muted" data-mnote="${x.id}"></div></div>` : '';
  // настройки сайта: у Qwen - свои (режимы, модели, проект); у остальных - честно, что настроек в программе пока нет
  const sp = S && siteOpen.has(S.id) ? (S.id === 'qwen' ? '<div data-spslot="qwen"></div>'
    : `<div class="spanel"><p class="muted" style="margin:0">Режим и модель выбираются на самом сайте.</p></div>`) : '';
  return `<div class="brow ${x.on ? '' : 'off'}" data-b="${x.id}" data-on="${x.on ? 1 : 0}"><span class="grip">${icon('grip-vertical', 14)}</span>
    <button class="mini ${x.on ? 'on' : ''}" data-a="use" role="switch" aria-checked="${x.on}" title="${x.on ? 'Боты спрашивают эту нейросеть' : 'Боты её не спрашивают'}"></button>
    <span class="blogo">${LOGOS[x.id] ? `<img src="${LOGOS[x.id]}" alt="">` : ''}</span><span class="bn">${esc(x.key ? x.name.replace(/ по ключу$/, "") : x.name)}${accs}<span class="bst ${st1[0]}">${st1[1]}</span></span>${main}<button class="quiet icon sm" data-a="menu" title="Ещё" aria-label="Ещё">${icon('ellipsis', 16)}</button></div>${keyBox}${sp}`;
}
// Фильтр списков (значок в заголовке карточки): какие строки показывать. Порядок не меняется - он и есть очередь,
// в которой боты спрашивают нейросети; лишние строки только прячутся. Выбор помнится в этом окне программы.
const FLT = { site: [['all', 'Все'], ['on', 'Включённые'], ['in', 'Со входом'], ['out', 'Без входа']], key: [['all', 'Все'], ['on', 'Включённые'], ['has', 'С ключом']] };
const flt = { site: 'all', key: 'all' };
try { Object.assign(flt, JSON.parse(localStorage.getItem('brainFilter') || '{}')); } catch {}
const pass = (x) => { const f = flt[x.key ? 'key' : 'site']; return f === 'on' ? x.on : f === 'in' ? !!(x.site && x.site.logged) : f === 'out' ? !(x.site && x.site.logged) : f === 'has' ? x.has : true; };
// Сортировка (только показ): «Очередь» - порядок, в котором боты спрашивают нейросети, в нём можно перетаскивать;
// в других видах перетаскивание выключено - иначе непонятно, что двигаешь.
const SRT = { site: [['queue', 'Очередь ботов'], ['name', 'По названию'], ['in', 'Сначала со входом'], ['on', 'Сначала включённые']],
  key: [['queue', 'Очередь ботов'], ['name', 'По названию'], ['has', 'Сначала с ключом'], ['on', 'Сначала включённые']] };
const srt = { site: 'queue', key: 'queue' };
try { Object.assign(srt, JSON.parse(localStorage.getItem('brainSort') || '{}')); } catch {}
function sortItems(list, g) {
  const s = srt[g], up = (f) => list.map((x, i) => [x, i]).sort((a, b) => (f(b[0]) - f(a[0])) || a[1] - b[1]).map((p) => p[0]);
  if (s === 'name') return [...list].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  if (s === 'in') return up((x) => (x.site && x.site.logged ? 1 : 0));
  if (s === 'has') return up((x) => (x.has ? 1 : 0));
  if (s === 'on') return up((x) => (x.on ? 1 : 0));
  return list;
}
function paintFlt() {
  const lab = (L, v) => (L.find((o) => o[0] === v) || [])[1] || '';
  document.querySelectorAll('[data-flt]').forEach((b) => { const g = b.dataset.flt, v = flt[g];
    // выбран не «Все» - рядом со значком его название: иначе фильтр незаметен и кажется, что он не работает
    b.classList.toggle('on', v !== 'all'); b.innerHTML = icon('list-filter', 14) + (v !== 'all' ? `<span>${lab(FLT[g], v)}</span>` : ''); b.title = 'Показать: ' + lab(FLT[g], v).toLowerCase(); });
  document.querySelectorAll('[data-srt]').forEach((b) => { const g = b.dataset.srt, v = srt[g];
    b.classList.toggle('on', v !== 'queue'); b.innerHTML = icon('arrow-up-down', 14) + (v !== 'queue' ? `<span>${lab(SRT[g], v)}</span>` : ''); b.title = 'Сортировка: ' + lab(SRT[g], v).toLowerCase(); });
  $('brainList').classList.toggle('nodrag', srt.site !== 'queue'); $('keyList').classList.toggle('nodrag', srt.key !== 'queue');
}
document.querySelectorAll('[data-srt]').forEach((b) => { b.onclick = async () => {
  const g = b.dataset.srt, r = await popMenu(b, [{ title: 'Сортировка' }, ...SRT[g].map(([id, label]) => ({ id, label, on: srt[g] === id }))], 'right');
  if (!r) return;
  srt[g] = r; try { localStorage.setItem('brainSort', JSON.stringify(srt)); } catch {}
  paintFlt(); brainSig = ''; renderBrainList();
}; });
paintFlt();
document.addEventListener('click', (e) => { const b = e.target.closest('[data-fall]'); if (!b) return; flt[b.dataset.fall] = 'all'; try { localStorage.setItem('brainFilter', JSON.stringify(flt)); } catch {} paintFlt(); brainSig = ''; renderBrainList(); });
function renderBrainList() {
  const boxes = [$('brainList'), $('keyList')]; if (!boxes[0] || !st.brains) return;
  if (boxes.some((b) => b.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName))) return;   // печатают ключ или настройку
  if (boxes.some((b) => b.querySelector('.lift'))) return;   // тащат строку - не перерисовывать под рукой
  const items = brainItems();
  const sig = JSON.stringify([items.map((x) => [x.id, x.on, x.has, x.site && [x.site.logged, x.site.busy, x.site.captcha, x.site.accs]]), st.accounts, [...keyOpen], [...siteOpen], flt, srt, clipOffer && clipOffer.svc]);
  if (sig === brainSig) return;
  brainSig = sig;
  $('siteSettings').appendChild($('sp-qwen'));   // настройки Qwen - живой блок: убрать перед перерисовкой, иначе пропадёт
  // пусто по фильтру - сказать, по какому, и как вернуть всё
  const none = (g) => `<div class="fempty">${{ on: 'Нет включённых', in: 'Нет сайтов со входом', out: 'Все сайты со входом', has: 'Нет нейросетей с ключом' }[flt[g]] || 'Ничего нет'}. <button class="linkb" data-fall="${g}">Показать все</button></div>`;
  $('brainList').innerHTML = sortItems(items.filter((x) => !x.key && pass(x)), 'site').map(rowHtml).join('') || none('site');
  $('keyList').innerHTML = sortItems(items.filter((x) => x.key && pass(x)), 'key').map(rowHtml).join('') || none('key');
  const slot = document.querySelector('[data-spslot="qwen"]'); if (slot) slot.replaceWith($('sp-qwen'));
  for (const k of keyOpen) loadKeyModels(k);
}
function saveOrder(list) { draftOrder = list; brainSig = ''; renderBrainList(); paintFab(); }
// сколько изменений в черновике: включено/выключено + сдвинуто
function draftCount() {
  if (!draftOrder) return 0;
  const a = savedFull(), b = draftOrder, onA = new Set(a.filter((x) => !x.startsWith('-'))), onB = new Set(b.filter((x) => !x.startsWith('-')));
  let n = [...onA].filter((x) => !onB.has(x)).length + [...onB].filter((x) => !onA.has(x)).length;   // включили / выключили
  // порядок - одно изменение, сколько бы строк ни сдвинулось
  const sa = a.map(strip), sb = b.map(strip);
  if (sb.some((x, i) => sa[i] !== x)) n += 1;
  return n;
}
function paintFab() {
  const n = draftCount();
  if (!n) draftOrder = null;
  $('fab').classList.toggle('on', !!n); document.body.classList.toggle('fab-on', !!n);
  $('fabN').textContent = n;
}
$('fabCancel').onclick = () => { flip(() => { draftOrder = null; brainSig = ''; renderBrainList(); }); paintFab(); };
$('fabSave').onclick = () => act(async () => { $('brainOrder').value = draftOrder.join(', '); st.brains.order = draftOrder; await saveBrains(null); draftOrder = null; paintFab(); }, $('fabSave'), 'порядок сохранён');
// FLIP: строки плавно переезжают с прежних мест на новые (вместо скачка)
function flip(change) {
  const all = () => document.querySelectorAll('.blist .brow'), before = new Map([...all()].map((r) => [r.dataset.b, r.getBoundingClientRect().top]));
  change();
  for (const r of all()) {
    const was = before.get(r.dataset.b); if (was === undefined) continue;
    const dy = was - r.getBoundingClientRect().top; if (!dy) continue;
    r.style.transition = 'none'; r.style.transform = `translateY(${dy}px)`;
    requestAnimationFrame(() => { r.style.transition = 'transform .22s cubic-bezier(.22,1,.36,1)'; r.style.transform = ''; });
  }
}
for (const L of ['brainList', 'keyList']) $(L).addEventListener('click', async (e) => {
  const t = e.target.closest('button'); if (!t) return;
  const row = t.closest('[data-b]'); if (!row) return;
  const id = row.dataset.b, x = brainItems().find((y) => y.id === id), S = x.site, on = curOn();
  const a = t.dataset.a;
  if (a === 'getkey') getKey(id, t);
  if (a === 'clipYes' && clipOffer) { const inp = $('keyList').querySelector(`[data-key="${id}"]`); if (inp) { inp.value = clipOffer.key; clipOffer = null; inp.dispatchEvent(new Event('change', { bubbles: true })); } }
  if (a === 'clipNo') { clipOffer = null; brainSig = ''; renderBrainList(); }
  if (a === 'use') saveOrder(combine(curFull().map((y) => (strip(y) === id ? (x.on ? '-' + id : id) : y))));   // строка остаётся на месте
  if (a === 'work') openSite(S.id, 'work');
  if (a === 'login') chooseLogin(t, S.id, 'right');
  if (a === 'key') { keyOpen.has(id) ? keyOpen.delete(id) : keyOpen.add(id); brainSig = ''; if (document.activeElement) document.activeElement.blur(); renderBrainList(); const inp = $('keyList').querySelector(`[data-key="${id}"]`); if (inp) inp.focus(); }
  if (a === 'menu') {
    if (S) return siteMenu(t, S.id);
    const r = await popMenu(t, [{ id: 'url', label: 'Получить ключ' }, ...(x.has ? [{ id: 'del', label: 'Удалить ключ', muted: true }] : [])], 'right');
    if (r === 'url') getKey(id, t);
    if (r === 'del') act(async () => { await T.brainsSave({ keys: { [id]: '-' }, models: {}, order: $('brainOrder').value }); keyOpen.delete(id); brainsFilled = false; brainSig = ''; }, null, 'ключ удалён');
  }
});
// ключ и модель сохраняются сами: вставили ключ - список моделей сервиса, сохранено
for (const L of ['brainList', 'keyList']) $(L).addEventListener('change', async (e) => {
  const k = e.target.dataset.key, m = e.target.dataset.model;
  if (k) { await loadKeyModels(k, e.target.value.trim()); saveBrains(null); }
  if (m) saveBrains(null);
});
// Перетаскивание (как @dnd-kit в tokencalculator): тянуть можно за любое место строки, кроме кнопок и полей;
// перенос начинается после сдвига на 4 px (простое нажатие - не перенос). Строка едет за курсором, соседи плавно
// расступаются, отпустили - встаёт на место. Только включённые нейросети (их порядок и спрашивают боты).
for (const L of ['brainList', 'keyList']) $(L).addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button, input, select, a, .bkey, .spanel, .nodrag')) return;
  const row = e.target.closest('.brow'); if (!row) return;
  const box = row.closest('.blist'), rows = [...box.querySelectorAll('.brow')];
  const from = rows.indexOf(row); if (from < 0) return;
  e.preventDefault(); row.setPointerCapture(e.pointerId);   // без выделения текста
  const tops = rows.map((r) => r.getBoundingClientRect().top), h = row.getBoundingClientRect().height, y0 = e.clientY;
  let to = from, started = false;
  const move = (ev) => {
    if (!started) {
      if (Math.abs(ev.clientY - y0) < 4) return;
      started = true; row.classList.add('lift'); document.body.style.cursor = 'grabbing';
      for (const r of rows) if (r !== row) r.style.transition = 'transform .2s cubic-bezier(.22,1,.36,1)';
    }
    const dy = Math.max(tops[0] - tops[from], Math.min(tops[rows.length - 1] - tops[from], ev.clientY - y0));
    row.style.transform = `translateY(${dy}px)`;
    const mid = tops[from] + dy + h / 2;
    // место - строка, к чьей середине ближе середина перетаскиваемой
    to = 0; for (let k = 1; k < rows.length; k++) if (Math.abs(mid - (tops[k] + h / 2)) < Math.abs(mid - (tops[to] + h / 2))) to = k;
    rows.forEach((r, k) => { if (r === row) return; r.style.transform = from < to && k > from && k <= to ? `translateY(${-h}px)` : from > to && k < from && k >= to ? `translateY(${h}px)` : ''; });
  };
  const up = () => {
    row.removeEventListener('pointermove', move); row.removeEventListener('pointerup', up); row.removeEventListener('pointercancel', up);
    if (!started) return;
    document.body.style.cursor = '';
    const target = tops[to] - tops[from];
    row.style.transition = 'transform .18s cubic-bezier(.22,1,.36,1)'; row.style.transform = `translateY(${target}px)`;
    setTimeout(() => {
      rows.forEach((r) => { r.style.transition = ''; r.style.transform = ''; }); row.classList.remove('lift');
      if (to !== from) {
        // видимые строки встают по новому порядку на свои же места; спрятанные фильтром и другой список не двигаются
        const ids = rows.map((r) => r.dataset.b); ids.splice(to, 0, ids.splice(from, 1)[0]);
        const seen = new Set(ids); let k = 0;
        const onNow = new Set(curOn());
        saveOrder(combine(curFull().map((x) => (seen.has(strip(x)) ? (onNow.has(ids[k]) ? ids[k++] : '-' + ids[k++]) : x))));
      }
    }, 180);
  };
  row.addEventListener('pointermove', move); row.addEventListener('pointerup', up); row.addEventListener('pointercancel', up);
});
// «…» у сайта: всё, что нужно реже главной кнопки
// «…» у сайта - только то, чего нет в самой строке («Войти» / «Открыть» - кнопка строки)
async function siteMenu(el, id) {
  const sObj = (st.siteList || []).find((x) => x.id === id) || {};
  const items = [{ id: 'set', label: siteOpen.has(id) ? 'Скрыть настройки сайта' : 'Настройки сайта' },
    ...(sObj.logged ? [{ id: 'more', label: 'Войти другим профилем' }] : [])];
  const r = await popMenu(el, items, 'right');
  if (r === 'set') { siteOpen.has(id) ? siteOpen.delete(id) : siteOpen.add(id); brainSig = ''; renderBrainList(); }
  if (r === 'more') chooseLogin(el, id, 'right');
}
// Заполнить выпадающий список моделей ответом 'brain-models'. Сохранённой модели нет у сервиса - оставить её с пометкой,
// чтобы человек видел и выбрал другую (молча подменять нельзя: бот вдруг станет думать иначе)
function fillModels(sel, r, keep) {
  const cur = keep !== undefined ? keep : r.model, list = r.list || [];
  const opts = (r.auto !== undefined ? [{ id: '', name: r.auto }] : []).concat(list);
  if (cur && !opts.some((m) => m.id === cur)) opts.unshift({ id: cur, name: cur + (list.length ? ' - такой модели у сервиса нет, выберите другую' : '') });
  sel.innerHTML = opts.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');
  sel.value = cur || (opts[0] || {}).id || '';
}
async function loadKeyModels(k, key) {
  const sel = document.querySelector(`[data-model="${k}"]`), note = document.querySelector(`[data-mnote="${k}"]`); if (!sel) return;
  if (note) note.textContent = 'спрашиваю список моделей...';
  const r = await T.brainModels({ id: k, key: key || '' }).catch((e) => ({ list: [], note: e.message }));
  fillModels(sel, r, sel.value || r.model);
  // без ключа - ничего (было «моделей у сервиса: 1» - неправда); с ключом - сколько моделей или что не так
  if (note) { note.textContent = r.note || (key || (st.brains && st.brains.has[k]) || k === 'openrouter' ? 'моделей у сервиса: ' + (r.list || []).length : ''); note.style.color = r.bad ? 'var(--bad, #c33)' : ''; }
}
async function loadPinModels(refresh) {
  const id = $('pinSel').value, sel = $('pinModel'); if (!id || sel.disabled) { $('pinModelNote').textContent = ''; return; }
  $('pinModelNote').textContent = 'спрашиваю список моделей...';
  const r = await T.brainModels({ id, refresh: !!refresh }).catch((e) => ({ list: [], note: e.message }));
  if ($('pinSel').value !== id) return;
  fillModels(sel, r, (st.brains || {}).pin === id ? st.brains.pinModel : r.model);
  $('pinModelNote').textContent = r.note || '';
}
function renderBrains() {
  const B = st.brains; if (!B) return;
  document.querySelectorAll('#limitSeg button').forEach((b) => b.classList.toggle('on', st.accounts && b.dataset.v === st.accounts.limitPolicy));
  document.querySelectorAll('#firstSeg button').forEach((b) => b.classList.toggle('on', (b.dataset.v === 'keys') === keysFirst()));
  $('brainsNow').textContent = B.now ? 'сейчас думает: ' + B.now.replace(/ \(сайт\)/, '') : '';
  if (!brainsFilled) { brainsFilled = true; $('brainOrder').value = B.order.join(', '); }
  renderBrainList();
}
document.querySelectorAll('#limitSeg button').forEach((b) => { b.onclick = () => act(() => T.limitPolicy(b.dataset.v), null, 'сохранено'); });
document.querySelectorAll('#firstSeg button').forEach((b) => { b.onclick = () => act(async () => {
  const kf = b.dataset.v === 'keys'; await T.brainsSave({ keys: {}, models: {}, order: combine(savedFull(), kf).join(', '), keysFirst: kf }); brainsFilled = false; brainSig = '';
}, null, 'сохранено'); });
function saveBrains(btn) {
  return act(async () => {
    const keys = {}, models = {};
    document.querySelectorAll('[data-key]').forEach((i) => { keys[i.dataset.key] = i.value; i.value = ''; });
    document.querySelectorAll('[data-model]').forEach((i) => { models[i.dataset.model] = i.value; });
    await T.brainsSave({ keys, models, order: $('brainOrder').value });
    brainsFilled = false;
  }, btn, 'сохранено');
}
$('brainOrder').addEventListener('change', () => saveBrains(null));
$('pEnabled').onchange = () => act(() => T.projectEnable($('pEnabled').checked));
$('pOpen').onclick = () => act(() => T.projectOpen(), $('pOpen'));
$('pSync').onclick = () => act(() => T.projectSync(), $('pSync'), 'память обновлена');

// ---------- голос
// Раздел «Голос» (29.11) - как «Нейросети»: сверху что звучит сейчас, ниже способы по категориям (на компьютере /
// через интернет / по ключу). Строка способа: кружок «выбран», состояние, одна главная кнопка (Скачать / Получить ключ
// / Выбрать); настройки - под строкой (одна раскрыта за раз). Всё сохраняется сразу.
const VOICE_NAMES = { 'ru_RU-denis-medium': 'Денис (мужской)', 'ru_RU-dmitri-medium': 'Дмитрий (мужской)', 'ru_RU-ruslan-medium': 'Руслан (мужской)', 'ru_RU-irina-medium': 'Ирина (женский)' };
const ENG_NAME = { silero: 'Silero', piper: 'Piper', rhvoice: 'RHVoice', system: 'Голоса Windows', edge: 'Edge TTS', google: 'Google', elevenlabs: 'ElevenLabs', openai: 'OpenAI', yandex: 'Яндекс SpeechKit' };
const CLOUD_FIELD = { elevenlabs: 'elevenVoice', openai: 'openaiVoice', yandex: 'yandexVoice' };
const CLOUD_NOTE = { elevenlabs: 'Бесплатно около 20 000 символов в месяц (модель Flash), дальше платно.', openai: 'Платно.', yandex: 'Яндекс SpeechKit, платно. Ключ - API-ключ сервисного аккаунта Yandex Cloud.' };
let voiceSaved = null, sapiInfo = null, elevenList = null, engOpen = '';
const prov = () => $('vProvider').value;
// готов ли способ и что про него сказать: [готов, текст состояния]
function engState(p, v = voiceSaved || {}) {
  const edgeOk = !!(v.edge && v.edge.program);
  if (p === 'silero') return v.silero && v.silero.program && v.silero.voice ? [true, 'готов'] : [false, 'не скачан'];
  if (p === 'piper') return v.piper && v.piper.program && v.piper.voice ? [true, 'готов'] : v.piper && v.piper.program ? [false, 'голос не скачан'] : [false, 'не скачан'];
  if (p === 'rhvoice') { if (!sapiInfo) return [false, '...']; const n = Object.values(sapiInfo.rh.voices).filter((x) => x.installed).length; return n ? [true, `установлено голосов: ${n}`] : [false, 'не установлен']; }
  if (p === 'system') { if (!sapiInfo) return [false, '...']; return sapiInfo.list.some((x) => /^ru/i.test(x.lang)) ? [true, 'готов'] : [false, 'нет русского голоса']; }
  if (p === 'edge') return edgeOk ? [true, 'готов'] : [false, 'не скачан'];
  if (p === 'google') return edgeOk ? [true, 'готов'] : [false, 'нужен пакет Edge'];
  const c = (v.cloud || {})[p]; return c && c.has ? [true, 'ключ есть'] : [false, 'нет ключа'];
}
// главная кнопка строки: что сделать, чтобы способ заработал, или «Выбрать»
function engMain(p, ready) {
  if (ready) return p === prov() ? '' : 'Выбрать';
  if (CLOUD_FIELD[p]) return 'Получить ключ';
  return p === 'rhvoice' ? 'Установить' : p === 'system' ? '' : 'Скачать';
}
function voiceLabel(p, v = voiceSaved || {}) {
  const sel = (id) => { const o = $(id) && $(id).selectedOptions[0]; return o ? o.textContent.replace(/ - не установлен$/, '') : ''; };
  const name = p === 'silero' ? sel('vSileroVoice') : p === 'piper' ? sel('vPiperVoice') : p === 'rhvoice' ? sel('vRhVoice') : p === 'system' ? sel('vSystemVoice') : p === 'edge' ? sel('vEdgeVoice')
    : CLOUD_FIELD[p] ? (p === 'elevenlabs' ? ((elevenList || []).find((x) => x.id === v.elevenVoice) || {}).name || '' : ((v.cloud || {})[p] || { voices: {} }).voices[v[CLOUD_FIELD[p]]] || '') : '';
  return ENG_NAME[p] + (name ? ' · ' + name.replace(/ \((мужской|женский)\)$/, '') : '');
}
function paintVoice() {
  const v = voiceSaved; if (!v) return;
  const p = prov();
  for (const row of document.querySelectorAll('.vrow')) {
    const e = row.dataset.p, [ready, text] = engState(e), on = e === p;
    row.classList.toggle('picked', on);
    row.querySelector('.vsel').setAttribute('aria-checked', on);
    const st1 = row.querySelector('.bst'); st1.textContent = on && !ready ? 'выбран, но ' + text : text; st1.className = 'bst ' + (ready ? 'ok' : on ? 'bad' : '');
    const m = row.querySelector('[data-a=main]'), lab = engMain(e, ready);
    m.hidden = !lab; if (lab && m.textContent !== lab) m.innerHTML = (lab === 'Получить ключ' ? icon('external-link', 14) : '') + lab;
    m.className = 'sm ' + (lab && lab !== 'Выбрать' ? 'pri' : '');
    const ch = row.querySelector('.vchev'); if (ch) { const open = engOpen === e; ch.innerHTML = icon(open ? 'chevron-up' : 'chevron-down', 16); ch.setAttribute('aria-expanded', open); }
  }
  const [ready] = engState(p);
  $('vNow').textContent = $('vEnabled').checked ? (ready ? voiceLabel(p) : voiceLabel(p) + ' - не готов') : 'выключено';
  $('vNow').className = $('vEnabled').checked && !ready ? 'bad' : '';
  $('vEnabledSw').classList.toggle('on', $('vEnabled').checked); $('vEnabledSw').setAttribute('aria-checked', $('vEnabled').checked);
  $('vFallbackSw').classList.toggle('on', $('vFallback').checked); $('vFallbackSw').setAttribute('aria-checked', $('vFallback').checked);
  document.querySelectorAll('#vWhere button').forEach((b) => b.classList.toggle('on', $(b.dataset.w === 'local' ? 'vLocal' : 'vPlasmo').checked));
  // кнопки установки внутри настроек: уже стоит - «Обновить», нет - «Скачать»
  const lab = (b, ok) => { if (b && b.dataset.ok !== String(ok)) { b.dataset.ok = ok; b.innerHTML = icon(ok ? 'rotate-cw' : 'plus', 14) + (ok ? 'Обновить' : 'Скачать'); } };
  lab($('vInstallSilero'), engState('silero')[0]); lab($('vInstallEdge'), engState('edge')[0]); lab($('vInstall'), engState('piper')[0]);
  const pc = (x, u) => `${+x > 0 ? '+' : ''}${x}${u}`;
  $('vEdgeRateV').textContent = pc($('vEdgeRate').value, '%'); $('vEdgePitchV').textContent = pc($('vEdgePitch').value, ' Гц');
  $('vSapiRateV').textContent = $('vSapiRateV2').textContent = pc($('vSapiRate').value, '');
}
// раскрыть настройки способа под его строкой (одна за раз; у трёх «по ключу» - одна общая панель)
function openEng(e) {
  engOpen = engOpen === e ? '' : e;
  for (const d of document.querySelectorAll('.vpanel')) d.hidden = true;
  if (engOpen) {
    const panel = document.querySelector(`.vpanel[data-eng="${CLOUD_FIELD[engOpen] ? 'cloud' : engOpen}"]`);
    if (panel) { document.querySelector(`.vrow[data-p="${engOpen}"]`).after(panel); panel.hidden = false; }
    if (CLOUD_FIELD[engOpen]) fillCloud();
  }
  paintVoice();
}
function fillCloud() {
  const p = engOpen, v = voiceSaved || {}, c = (v.cloud || {})[p]; if (!c) return;
  $('vCloudNote').textContent = CLOUD_NOTE[p] || '';
  $('vKey').placeholder = c.has ? 'ключ есть - вставьте новый, чтобы заменить' : 'вставьте ключ';
  const cur = v[CLOUD_FIELD[p]] || '';
  const list = p === 'elevenlabs' ? (elevenList || []).map((x) => [x.id, x.name]) : Object.entries(c.voices || {});
  if (p === 'elevenlabs' && !list.some((x) => x[0] === cur)) list.unshift([cur, elevenList ? 'выбранный раньше голос' : 'голос по умолчанию']);
  $('vCloudVoice').innerHTML = list.map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('');
  $('vCloudVoice').value = cur;
  $('vCloudRe').hidden = p !== 'elevenlabs';
  $('vModelRow').hidden = !c.models;
  if (c.models) { $('vCloudModel').innerHTML = Object.entries(c.models).map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join(''); $('vCloudModel').value = v.elevenModel || 'eleven_flash_v2_5'; }
  if (p === 'elevenlabs' && c.has && !elevenList && !fillCloud.loading) loadEleven();
  paintClip();
}
async function loadEleven() {
  fillCloud.loading = true;
  try { elevenList = await T.voiceElevenVoices(); if (CLOUD_FIELD[engOpen]) fillCloud(); paintVoice(); } catch (e) { $('vStatus').textContent = e.message; } finally { fillCloud.loading = false; }
}
function fillVoice(v) {
  if (!v || !v.piper) return;
  if (!voiceFilled) {
    $('vEnabled').checked = !!v.enabled; $('vProvider').value = v.provider; $('vFallback').checked = !!v.fallback;
    $('vLocal').checked = !!v.local; $('vPlasmo').checked = !!v.plasmo; $('vVolume').value = v.volume;
    $('vPiperVoice').innerHTML = v.piper.voices.map((n) => `<option value="${n}">${VOICE_NAMES[n] || n}</option>`).join('');
    $('vPiperVoice').value = v.piperVoice;
    if (v.edge) { $('vEdgeVoice').innerHTML = Object.entries(v.edge.voices).map(([k, n]) => `<option value="${k}">${n}</option>`).join(''); $('vEdgeVoice').value = v.edgeVoice; }
    $('vEdgeRate').value = v.edgeRate || 0; $('vEdgePitch').value = v.edgePitch || 0; $('vSapiRate').value = $('vSapiRate2').value = v.sapiRate || 0;
    voiceSaved = v; loadSapi();
    if (v.silero) { $('vSileroVoice').innerHTML = Object.entries(v.silero.voices).map(([k, n]) => `<option value="${k}">${n}</option>`).join(''); $('vSileroVoice').value = v.sileroVoice || 'xenia'; }
    voiceFilled = true;
  }
  // состояние скачанного и ключей - каждый раз (поменялось после «Скачать» или ключа)
  voiceSaved = { ...voiceSaved, piper: v.piper, silero: v.silero, edge: v.edge, cloud: v.cloud };
  paintVoice();
}
// голоса Windows и RHVoice: Windows отвечает 1-2 с, спрашиваем отдельно
async function loadSapi() {
  try { sapiInfo = await T.voiceSapi(); } catch { return; }
  const v = voiceSaved || {};
  $('vRhVoice').innerHTML = Object.entries(sapiInfo.rh.voices).map(([k, x]) => `<option value="${k}">${x.name}${x.installed ? '' : ' - не установлен'}</option>`).join('');
  $('vRhVoice').value = v.rhVoice || 'Aleksandr';
  $('vSystemVoice').innerHTML = '<option value="">Первый русский голос</option>' + sapiInfo.list.filter((x) => /^ru/i.test(x.lang)).map((x) => `<option value="${esc(x.name)}">${esc(x.name.replace(/^Microsoft /, '').replace(/ Desktop$/, ''))}</option>`).join('');
  $('vSystemVoice').value = v.systemVoice || '';
  paintVoice();
}
const voiceForm = () => ({ enabled: $('vEnabled').checked, provider: prov(), fallback: $('vFallback').checked,
  local: $('vLocal').checked, plasmo: $('vPlasmo').checked, volume: $('vVolume').value, piperVoice: $('vPiperVoice').value, sileroVoice: $('vSileroVoice').value,
  edgeVoice: $('vEdgeVoice').value, edgeRate: $('vEdgeRate').value, edgePitch: $('vEdgePitch').value,
  rhVoice: $('vRhVoice').value || (voiceSaved || {}).rhVoice, systemVoice: $('vSystemVoice').options.length ? $('vSystemVoice').value : (voiceSaved || {}).systemVoice,
  sapiRate: $('vSapiRate').value,
  // голоса по ключу: поле раскрытого сервиса - из формы, остальные - как сохранены; ключ - только если вставили новый
  ...Object.fromEntries(Object.entries(CLOUD_FIELD).map(([k, f]) => [f, k === engOpen && $('vCloudVoice').value ? $('vCloudVoice').value : (voiceSaved || {})[f]])),
  elevenModel: engOpen === 'elevenlabs' && $('vCloudModel').value ? $('vCloudModel').value : (voiceSaved || {}).elevenModel,
  keys: CLOUD_FIELD[engOpen] && $('vKey').value.trim() ? { [engOpen]: $('vKey').value.trim() } : {} });
function voiceSaveNow(msg = 'сохранено') {
  const f = voiceForm();
  voiceSaved = { ...voiceSaved, ...f, keys: undefined };
  if (f.keys[engOpen]) { $('vKey').value = ''; voiceSaved.cloud = { ...voiceSaved.cloud, [engOpen]: { ...voiceSaved.cloud[engOpen], has: true } }; if (engOpen === 'elevenlabs') elevenList = null; }
  paintVoice(); if (CLOUD_FIELD[engOpen]) fillCloud();
  return act(() => T.voiceSave(f), null, msg);
}
// выбрать способ; не готов - сначала сделать его готовым (скачать / получить ключ) и раскрыть его настройки
function pickEng(e) {
  const [ready] = engState(e);
  if (!ready) { engAction(e); return; }
  $('vProvider').value = e; if (!$('vEnabled').checked) $('vEnabled').checked = true;
  voiceSaveNow('голос: ' + ENG_NAME[e]);
}
function engAction(e) {
  const [ready] = engState(e);
  if (ready) return pickEng(e);
  if (engOpen !== e) openEng(e);
  if (e === 'silero') $('vInstallSilero').click();
  else if (e === 'piper') $('vInstall').click();
  else if (e === 'edge' || e === 'google') $('vInstallEdge').click();
  else if (CLOUD_FIELD[e]) getKey(e, $('vKeyUrl'));
  // RHVoice: выбрать голос в раскрытых настройках и «Установить»; голоса Windows ставятся в самой Windows
}
for (const row of document.querySelectorAll('.vrow')) row.addEventListener('click', (ev) => {
  const a = ev.target.closest('[data-a]'), e = row.dataset.p;
  if (!a) { if (row.querySelector('.vchev')) openEng(e); return; }
  if (a.dataset.a === 'pick') pickEng(e);
  if (a.dataset.a === 'main') engAction(e);
  if (a.dataset.a === 'open') openEng(e);
});
$('vEnabledSw').onclick = () => { $('vEnabled').checked = !$('vEnabled').checked; voiceSaveNow($('vEnabled').checked ? 'озвучка включена' : 'озвучка выключена'); };
$('vFallbackSw').onclick = () => { $('vFallback').checked = !$('vFallback').checked; voiceSaveNow(); };
document.querySelectorAll('#vWhere button').forEach((b) => { b.onclick = () => { const c = $(b.dataset.w === 'local' ? 'vLocal' : 'vPlasmo'); c.checked = !c.checked; voiceSaveNow(); }; });
// изменения в настройках способа - сразу сохранить
$('sec-voice').addEventListener('change', (e) => {
  if (!e.target.closest('.vpanel, #vVolume') || e.target.id === 'vKey') return;
  if (e.target.id === 'vSapiRate2') $('vSapiRate').value = e.target.value;
  voiceSaveNow();
});
$('sec-voice').addEventListener('input', (e) => { if (e.target.type === 'range') { if (e.target.id === 'vSapiRate2') $('vSapiRate').value = e.target.value; if (e.target.id === 'vSapiRate') $('vSapiRate2').value = e.target.value; paintVoice(); } });
$('vKey').addEventListener('change', () => { if ($('vKey').value.trim()) voiceSaveNow('ключ сохранён'); });
$('vKeyUrl').onclick = () => getKey(engOpen, $('vKeyUrl'));
$('vCloudRe').onclick = () => act(() => loadEleven(), $('vCloudRe'), 'голоса загружены');
const installBtn = (id, call, done) => { $(id).onclick = () => act(async () => {
  await T.voiceSave(voiceForm());
  $('vStatus').dataset.busy = '1';
  try { await call(); } finally { delete $('vStatus').dataset.busy; }
}, $(id), done); };
installBtn('vInstallEdge', () => T.voiceInstallEdge(), 'Edge TTS установлен');
installBtn('vInstall', () => T.voiceInstallPiper(), 'Piper скачан');
installBtn('vInstallSilero', () => T.voiceInstallSilero(), 'Silero установлен');
$('vInstallRh').onclick = () => act(async () => { await T.voiceSave(voiceForm()); await T.voiceInstallRh($('vRhVoice').value); }, $('vInstallRh'));
$('vSapiRe').onclick = $('vSapiRe2').onclick = () => act(() => loadSapi(), null, 'список голосов обновлён');
$('vTest').onclick = () => act(async () => { await T.voiceSave(voiceForm()); await T.voiceTest(selected); }, $('vTest'), 'голос работает');
T.onVoiceStatus((t) => { $('vStatus').textContent = t; });

// ---------- ключи: «Получить ключ» открывает страницу ключей в браузере; вернулись в программу со скопированным
// ключом этого сервиса - предложить вставить его одним нажатием (буфер читается только после такой кнопки и 15 мин)
const KEY_LOOK = { elevenlabs: /^sk_[a-f0-9]{40,}$/, openai: /^sk-(proj-|svcacct-)?(?!ant-|or-)[A-Za-z0-9_-]{30,}$/, yandex: /^AQVN[A-Za-z0-9_-]{30,}$/,
  groq: /^gsk_[A-Za-z0-9]{40,}$/, gemini: /^AIza[0-9A-Za-z_-]{30,}$/, openrouter: /^sk-or-v1-[a-f0-9]{40,}$/, claude: /^sk-ant-[A-Za-z0-9_-]{30,}$/,
  xai: /^xai-[A-Za-z0-9]{30,}$/, deepseek: /^sk-[a-f0-9]{32}$/, moonshot: /^sk-[A-Za-z0-9]{40,}$/, zai: /^[a-f0-9]{32}\.[A-Za-z0-9]{16}$/, mistral: /^[A-Za-z0-9]{32}$/, dashscope: /^sk-[a-f0-9]{32}$/ };
const KEY_URL = () => ({ ...Object.fromEntries(Object.entries(((voiceSaved || {}).cloud) || {}).map(([k, c]) => [k, c.keyUrl])),
  ...Object.fromEntries(Object.entries((st.brains || {}).presets || {}).map(([k, p]) => [k, p.keyUrl])) });
let keyWait = null, clipOffer = null;   // keyWait: { svc, until }; clipOffer: { svc, key }
// «глаз» у поля ключа: показать / скрыть ключ (одно место на все поля ключей); фокус остаётся в поле
document.addEventListener('mousedown', (e) => { if (e.target.closest('[data-eye]')) e.preventDefault(); });
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-eye]'); if (!b) return;
  e.stopPropagation();
  const inp = b.parentElement.querySelector('input'), show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  b.classList.toggle('on', show); b.innerHTML = icon(show ? 'eye-off' : 'eye', 15);
  b.title = b.ariaLabel = show ? 'Скрыть ключ' : 'Показать ключ';
}, true);
function paintKeyClip() { brainSig = ''; renderBrainList(); }
function getKey(svc, el) {
  const url = KEY_URL()[svc]; if (!url) return;
  T.openExternal(url);
  keyWait = { svc, until: Date.now() + 15 * 60000 };
  toast('Страница ключей открыта в браузере. Скопируйте ключ - здесь его можно будет вставить одним нажатием', 'ok');
}
window.addEventListener('focus', async () => {
  if (!keyWait || Date.now() > keyWait.until) return;
  let t = ''; try { t = String(await T.clipboardText() || '').trim(); } catch { return; }
  if (!KEY_LOOK[keyWait.svc] || !KEY_LOOK[keyWait.svc].test(t)) return;
  clipOffer = { svc: keyWait.svc, key: t }; keyWait = null;
  if (CLOUD_FIELD[clipOffer.svc]) { if (engOpen !== clipOffer.svc) openEng(clipOffer.svc); paintClip(); document.querySelector('#sec-voice .vpanel[data-eng=cloud]').scrollIntoView({ block: 'nearest' }); }
  else { keyOpen.add(clipOffer.svc); brainSig = ''; renderBrainList(); paintKeyClip(); }
});
const keyTail = (k) => '…' + k.slice(-4);
function paintClip() {
  const on = clipOffer && clipOffer.svc === engOpen;
  $('vClip').hidden = !on;
  if (on) $('vClip').firstElementChild.textContent = `Скопирован ключ ${ENG_NAME[engOpen]} ${keyTail(clipOffer.key)}`;
}
$('vClipYes').onclick = () => { if (!clipOffer) return; $('vKey').value = clipOffer.key; clipOffer = null; paintClip(); voiceSaveNow('ключ сохранён'); };
$('vClipNo').onclick = () => { clipOffer = null; paintClip(); };
// проигрывание: реплики по очереди, не накладываются
let audioCtx = null, playUntil = 0;
T.onVoicePcm(({ pcm, rate, volume }) => {
  audioCtx = audioCtx || new AudioContext();
  const bytes = pcm instanceof Uint8Array ? pcm : new Uint8Array(pcm);
  const n = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  const buf = audioCtx.createBuffer(1, n, rate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < n; i++) ch[i] = view.getInt16(i * 2, true) / 32768;
  const src = audioCtx.createBufferSource(), gain = audioCtx.createGain();
  gain.gain.value = +volume;
  src.buffer = buf; src.connect(gain).connect(audioCtx.destination);
  const at = Math.max(audioCtx.currentTime + 0.05, playUntil);
  src.start(at); playUntil = at + buf.duration + 0.15;
});
T.onVoiceSystem(({ text, volume }) => {
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ru-RU'; u.volume = +volume;
  const ru = speechSynthesis.getVoices().find((v) => /^ru/i.test(v.lang));
  if (ru) u.voice = ru;
  speechSynthesis.speak(u);
});

// ---------- настройки
document.querySelectorAll('#srvSeg button').forEach((b) => { b.onclick = () => { $('host').value = b.dataset.h; $('port').value = b.dataset.p; paintSrvSeg(); }; });
function paintSrvSeg() { document.querySelectorAll('#srvSeg button').forEach((b) => b.classList.toggle('on', b.dataset.h === $('host').value.trim() && b.dataset.p === $('port').value.trim())); }
$('host').oninput = paintSrvSeg; $('port').oninput = paintSrvSeg;
const saveSettings = () => act(() => T.saveSettings({ host: $('host').value, port: $('port').value, masters: $('masters').value, birthYear: $('birthYear').value, chatMode: $('chatMode').value, planMode: $('planMode').value, models: $('models').value, serviceModels: $('serviceModels').value }),
  null, 'сохранено' + (st.running ? ' (новый сервер - после перезапуска ботов)' : ''));
$('sec-settings').addEventListener('change', (e) => { if (e.target.closest('input,select') && !e.target.dataset.part) saveSettings(); });
$('sp-qwen').addEventListener('change', (e) => { if (e.target.closest('input,select') && e.target.id !== 'pEnabled') saveSettings(); });
$('birthYear').addEventListener('change', () => saveSettings());
document.querySelectorAll('#srvSeg button').forEach((b) => b.addEventListener('click', () => saveSettings()));

// ---------- части тела: выключатели (health.js)
const PARTS = [['nav', 'Ходьба по форме блоков', ''], ['passcache', 'Память дорог', ''], ['senses', 'Чувства: кто приближается, угроза', ''],
  ['hearing', 'Слух', ''], ['marks', 'Метки по ситуации', ''], ['torches', 'Факелы в пещерах', ''], ['atlas', 'Атлас: ледяные ветки, таблички', ''], ['hands', 'Что держать в руках', ''], ['reflexes', 'Рефлексы (огонь, вода, еда)', ''], ['gestures', 'Жесты', ''], ['companion', 'Компаньон: занятия рядом с хозяином', ''], ['balance', 'Равновесие после толчка', '']];
let featSig = '';
function renderFeatures() {
  const F = st.features || {}, sig = JSON.stringify(F);
  if (sig === featSig) return; featSig = sig;
  $('features').innerHTML = PARTS.map(([k, t, h]) => `<label class="chk" title="${esc(h)}"><input type="checkbox" data-part="${k}" ${F[k] === false ? '' : 'checked'}> ${esc(t)}</label>`).join('');
}
$('features').addEventListener('change', (e) => { const k = e.target.dataset.part; if (k) act(() => T.feature({ part: k, on: e.target.checked }), null, (e.target.checked ? 'включено: ' : 'выключено: ') + PARTS.find((p) => p[0] === k)[1]); });

// ---------- карта бота: чанки вокруг (бот в центре, север сверху)
// ---------- карта бота (22.11: «дёргается и неудобная»). Холст живёт сам по себе и не пересоздаётся с карточкой;
// чанки рисуются один раз в маленькие картинки и только переставляются; вид в координатах мира: тянуть мышью,
// колесо - ближе/дальше, двойной щелчок или «К боту» - снова следить за ботом (плавно, без скачков по чанкам).
const A64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const ZOOMS = [1, 2, 3, 4, 6, 8, 12];
const POI_COL = { 'сундуки': '#ffd23f', 'портал': '#b05cff', 'ферма': '#3ba55d', 'деревня': '#5fd3ff', 'кровать': '#ffffff', 'спавнер': '#ff4d4d', 'мастерская': '#ff9ff3' };
const ENT_COL = { enemy: '#ff4d4d', animal: '#f2f2f2', villager: '#58d68d', vehicle: '#a0703c', player: '#5fa8ff' };
const MAP = { wrap: null, cv: null, tiles: new Map(), slices: new Map(), data: null, bot: '', dim: '', x: 0, z: 0, zoom: 3, follow: true, layer: 'auto', hover: null, drag: null, dirty: true, busy: false };
function mapTile(colors, c) {
  const [, , , k, built, px, hy, wd, my] = c;
  const t = document.createElement('canvas'); t.width = t.height = 16;
  const g = t.getContext('2d'), img = g.createImageData(16, 16), D = img.data;
  const OLD = { w: [47, 95, 158], l: [168, 56, 44], g: [74, 77, 82] };
  const hAt = (i) => { const hv = A64.indexOf(hy[i * 2]) * 64 + A64.indexOf(hy[i * 2 + 1]); return hv ? hv - 1 + my : null; };
  for (let i = 0; i < 256; i++) {
    let col;
    if (px) {
      col = colors[A64.indexOf(px[i])] || [0, 0, 0];
      let f = 1;
      const h0 = hy ? hAt(i) : null, hn = hy && i >= 16 ? hAt(i - 16) : null;
      if (h0 !== null && hn !== null) f = h0 > hn ? 1.15 : h0 < hn ? 0.82 : 1;
      if (wd) { const d = A64.indexOf(wd[i]); if (d) f = 1.1 - Math.min(0.55, d * 0.05); }
      col = [col[0] * f, col[1] * f, col[2] * f];
    } else col = built >= 12 ? [200, 129, 58] : OLD[k] || OLD.g;
    D[i * 4] = col[0]; D[i * 4 + 1] = col[1]; D[i * 4 + 2] = col[2]; D[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return t;
}
function mapEnsure() {
  if (MAP.wrap) return MAP.wrap;
  const w = document.createElement('div');
  w.className = 'mapw';
  w.innerHTML = `<div class="mapbar"><button class="ghost sm" data-m="follow" title="Следить за ботом (двойной щелчок по карте)">${icon('bot', 13)}К боту</button>
    <button class="ghost sm" data-m="in" title="Ближе (колесо мыши)">${icon('plus', 13)}</button><button class="ghost sm" data-m="out" title="Дальше (колесо мыши)">−</button>
    <div class="seg"><button data-m="auto" title="Под землёй и в Незере - срез на высоте бота">Авто</button><button data-m="surface" title="Всегда поверхность сверху">Поверхность</button></div>
    <span class="grow"></span><span class="muted" data-m="pos"></span></div>
    <canvas class="mapc"></canvas>
    <details class="maplegend"><summary class="muted">Что на карте</summary><div class="muted">Север сверху, бот - белая стрелка (куда смотрит). Круги: жёлтый - сундуки, фиолетовый - портал, зелёный - ферма, голубой - деревня, белый - кровать, красный - спавнер. Квадратики: красные - враги, белые - животные, зелёные - жители, синие - игроки. Ромбы с подписью - места из памяти. Тянуть мышью - двигать карту, колесо - ближе или дальше.</div></details>
    <div class="muted" data-m="info"></div>`;
  MAP.wrap = w; MAP.cv = w.querySelector('canvas');
  const cv = MAP.cv;
  const toWorld = (e) => { const r = cv.getBoundingClientRect(); return { x: MAP.x + (e.clientX - r.left - r.width / 2) / MAP.zoom, z: MAP.z + (e.clientY - r.top - r.height / 2) / MAP.zoom }; };
  cv.addEventListener('mousedown', (e) => { MAP.drag = { x: e.clientX, y: e.clientY, mx: MAP.x, mz: MAP.z }; });
  window.addEventListener('mouseup', () => { if (MAP.drag && !MAP.follow) mapFetch(); MAP.drag = null; });
  cv.addEventListener('mousemove', (e) => {
    if (MAP.drag) { const dx = e.clientX - MAP.drag.x, dy = e.clientY - MAP.drag.y; if (Math.abs(dx) + Math.abs(dy) > 3) MAP.follow = false; if (!MAP.follow) { MAP.x = MAP.drag.mx - dx / MAP.zoom; MAP.z = MAP.drag.mz - dy / MAP.zoom; } }
    MAP.hover = toWorld(e); MAP.dirty = true;
  });
  cv.addEventListener('mouseleave', () => { MAP.hover = null; MAP.dirty = true; });
  cv.addEventListener('dblclick', () => { MAP.follow = true; MAP.dirty = true; mapFetch(); });
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const before = toWorld(e), i = ZOOMS.indexOf(MAP.zoom), ni = Math.max(0, Math.min(ZOOMS.length - 1, i + (e.deltaY < 0 ? 1 : -1)));
    if (ni === i) return;
    MAP.zoom = ZOOMS[ni];
    if (!MAP.follow) { const after = toWorld(e); MAP.x += before.x - after.x; MAP.z += before.z - after.z; }
    MAP.dirty = true; mapFetch();
  }, { passive: false });
  w.addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    const m = b.dataset.m, i = ZOOMS.indexOf(MAP.zoom);
    if (m === 'follow') MAP.follow = true;
    if (m === 'in') MAP.zoom = ZOOMS[Math.min(ZOOMS.length - 1, i + 1)];
    if (m === 'out') MAP.zoom = ZOOMS[Math.max(0, i - 1)];
    if (m === 'auto' || m === 'surface') { MAP.layer = m; try { localStorage.setItem('mapLayer', m); } catch {} }
    MAP.dirty = true; mapFetch();
  });
  try { MAP.layer = localStorage.getItem('mapLayer') || 'auto'; MAP.zoom = +localStorage.getItem('mapZoom') || 3; } catch {}
  if (!ZOOMS.includes(MAP.zoom)) MAP.zoom = 3;
  new ResizeObserver(() => { MAP.dirty = true; }).observe(cv);
  requestAnimationFrame(mapFrame);
  return w;
}
async function mapFetch() {
  if (MAP.busy || !MAP.wrap || !MAP.wrap.isConnected || !selected) return;
  MAP.busy = true;
  try {
    if (MAP.bot !== selected) { MAP.bot = selected; MAP.tiles.clear(); MAP.follow = true; MAP.data = null; }
    const cv = MAP.cv, r = Math.min(28, Math.ceil(Math.max(cv.clientWidth, cv.clientHeight) / MAP.zoom / 32) + 2);
    const known = {};
    for (const [k, t] of MAP.tiles) known[k] = t.t;
    const v = await T.botMap({ name: selected, known, layer: MAP.layer, r, ...(MAP.follow ? {} : { cx: MAP.x, cz: MAP.z }) });
    if (!v) return;
    if (v.dim !== MAP.dim) { MAP.dim = v.dim; MAP.tiles.clear(); MAP.follow = true; MAP.data = null; return mapLater(); }
    for (const c of v.chunks) { const k = c[0] + ',' + c[1]; if (c.length > 3) MAP.tiles.set(k, { t: c[2], img: mapTile(v.colors, c) }); }
    MAP.slices = new Map(v.slice.map((s) => [s[0] + ',' + s[1], mapTile(v.colors, [s[0], s[1], 0, 'g', 0, s[2], s[3], '', s[4]])]));
    if (!MAP.data) { MAP.x = v.me[0]; MAP.z = v.me[2]; }
    MAP.data = v; MAP.dirty = true;
    { const lv = LIFE.open && LIFE.gl ? LIFE.gl.sph.track.at() : null; MAP.camDim = lv ? lv.dim : null; }
  } catch {} finally { MAP.busy = false; }
}
function mapLater() { setTimeout(() => { MAP.busy = false; mapFetch(); }, 50); }
function mapFrame() {
  requestAnimationFrame(mapFrame);
  const cv = MAP.cv, v = MAP.data;
  if (!cv || !cv.isConnected || !v) return;
  // в «Жизни» - бот по живому положению камеры (20 раз в секунду, сглажено), а не по ответу карты раз в 2 с; то же
  // измерение - сверка с тем, что было при последнем ответе карты (в портале координаты другие)
  const lv = LIFE.open && LIFE.gl ? LIFE.gl.sph.track.at() : null;
  const me = lv && lv.fresh && lv.dim === MAP.camDim ? [lv.x, lv.y, lv.z, lv.yaw] : v.me;
  if (me !== v.me && (!MAP.me || Math.abs(me[0] - MAP.me[0]) + Math.abs(me[2] - MAP.me[2]) + Math.abs(me[3] - MAP.me[3]) > 0.01)) MAP.dirty = true;
  MAP.me = me;
  // плавно за ботом: центр подтягивается к нему, без скачков
  if (MAP.follow) { const dx = me[0] - MAP.x, dz = me[2] - MAP.z; if (Math.abs(dx) + Math.abs(dz) > 0.05) { MAP.x += dx * 0.2; MAP.z += dz * 0.2; MAP.dirty = true; } }
  if (!MAP.dirty) return;
  MAP.dirty = false;
  const dpr = window.devicePixelRatio || 1, Wc = cv.clientWidth, Hc = cv.clientHeight;
  if (!Wc || !Hc) return;
  if (cv.width !== Math.round(Wc * dpr) || cv.height !== Math.round(Hc * dpr)) { cv.width = Math.round(Wc * dpr); cv.height = Math.round(Hc * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.imageSmoothingEnabled = false;
  g.fillStyle = '#111214'; g.fillRect(0, 0, Wc, Hc);
  const Z = MAP.zoom, sx = (x) => Wc / 2 + (x - MAP.x) * Z, sz = (z) => Hc / 2 + (z - MAP.z) * Z;
  const c0x = Math.floor((MAP.x - Wc / 2 / Z) / 16), c1x = Math.floor((MAP.x + Wc / 2 / Z) / 16), c0z = Math.floor((MAP.z - Hc / 2 / Z) / 16), c1z = Math.floor((MAP.z + Hc / 2 / Z) / 16);
  const under = !!v.layer;
  for (let cx = c0x; cx <= c1x; cx++) for (let cz = c0z; cz <= c1z; cz++) {
    const k = cx + ',' + cz, s = under && MAP.slices.get(k), t = MAP.tiles.get(k);
    const img = s || (t && t.img);
    if (!img) continue;
    if (under && !s) g.globalAlpha = 0.35;   // под землёй: дальние чанки - поверхность бледно
    const X = Math.round(sx(cx * 16)), Y = Math.round(sz(cz * 16));
    g.drawImage(img, X, Y, Math.round(sx(cx * 16 + 16)) - X, Math.round(sz(cz * 16 + 16)) - Y);
    g.globalAlpha = 1;
  }
  // точки мест: одна на клетку 10x10 пикселей одного вида (в городе сотни сундуков - иначе каша)
  const seenPoi = new Set();
  // свет по времени суток (как у миникарт): день - как есть, сумерки - тёплые, ночь - тёмно-синяя; под землёй и в Незере - без
  const lt = mapLight(v);
  if (lt) { g.fillStyle = lt; g.fillRect(0, 0, Wc, Hc); }
  // зоны: запрет - красная штриховая область, опасно - жёлтая
  for (const q of v.zones || []) {
    const red = q.k === 'запрет';
    g.beginPath();
    if (q.poly) q.poly.forEach(([x, z], i) => (i ? g.lineTo(sx(x), sz(z)) : g.moveTo(sx(x), sz(z))));
    else g.arc(sx(q.x + 0.5), sz(q.z + 0.5), q.r * Z, 0, 7);
    g.closePath();
    g.fillStyle = red ? 'rgba(229,72,77,.18)' : 'rgba(233,162,59,.16)'; g.fill();
    g.setLineDash([5, 4]); g.lineWidth = 1.5; g.strokeStyle = red ? 'rgba(229,72,77,.9)' : 'rgba(233,162,59,.9)'; g.stroke(); g.setLineDash([]);
    if (q.r * Z > 18) { g.font = '600 11px Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.8)'; const t = (red ? 'нельзя: ' : 'опасно: ') + q.n; g.strokeText(t, sx(q.x + 0.5), sz(q.z + 0.5)); g.fillStyle = red ? '#ffb4b6' : '#ffd99a'; g.fillText(t, sx(q.x + 0.5), sz(q.z + 0.5)); }
  }
  for (const [x, z, kind] of v.poi) {
    const X = sx(x + 0.5), Y = sz(z + 0.5);
    if (X < -8 || Y < -8 || X > Wc + 8 || Y > Hc + 8) continue;
    const key = kind + ':' + Math.floor(X / 10) + ',' + Math.floor(Y / 10);
    if (seenPoi.has(key)) continue; seenPoi.add(key);
    g.fillStyle = POI_COL[kind] || '#bbb'; g.strokeStyle = '#000'; g.lineWidth = 1; g.beginPath(); g.arc(X, Y, Math.max(2.5, Z * 0.6), 0, 7); g.fill(); g.stroke();
  }
  for (const [x, z, k] of v.ents) { const s = Math.max(4, Z); g.fillStyle = ENT_COL[k] || '#ccc'; g.strokeStyle = '#000'; g.lineWidth = 1; g.fillRect(sx(x + 0.5) - s / 2, sz(z + 0.5) - s / 2, s, s); g.strokeRect(sx(x + 0.5) - s / 2, sz(z + 0.5) - s / 2, s, s); }
  // подписи мест: без наложения (ближние к боту - первыми), мелким шрифтом
  g.font = '600 12px Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'bottom';
  const boxes = [];
  for (const [x, z, name] of [...v.labels].sort((a, c) => Math.hypot(a[0] - me[0], a[1] - me[2]) - Math.hypot(c[0] - me[0], c[1] - me[2]))) {
    const X = sx(x + 0.5), Y = sz(z + 0.5);
    if (X < -40 || Y < -20 || X > Wc + 40 || Y > Hc + 20) continue;
    g.fillStyle = '#ffd23f'; g.beginPath(); g.moveTo(X, Y - 5); g.lineTo(X + 4, Y); g.lineTo(X, Y + 5); g.lineTo(X - 4, Y); g.closePath(); g.fill();
    const tw = g.measureText(name).width, bx = { l: X - tw / 2 - 2, r: X + tw / 2 + 2, t: Y - 22, b: Y - 6 };
    if (boxes.some((o) => o.l < bx.r && bx.l < o.r && o.t < bx.b && bx.t < o.b)) continue;
    boxes.push(bx);
    g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.85)'; g.strokeText(name, X, Y - 7); g.fillStyle = '#fff'; g.fillText(name, X, Y - 7);
  }
  // бот: стрелка по взгляду (в Minecraft вперёд = (-sin yaw, -cos yaw))
  const bx = sx(me[0]), bz = sz(me[2]), yaw = me[3], fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  g.save(); g.translate(bx, bz); g.rotate(Math.atan2(fz, fx) + Math.PI / 2);
  g.fillStyle = '#fff'; g.strokeStyle = '#e5484d'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -8); g.lineTo(6, 6); g.lineTo(0, 3); g.lineTo(-6, 6); g.closePath(); g.fill(); g.stroke(); g.restore();
  // масштаб и север
  const len = [8, 16, 32, 64, 128].find((n) => n * Z >= 60) || 128;
  g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(8, Hc - 26, len * Z + 16, 20); g.fillStyle = '#fff'; g.fillRect(16, Hc - 14, len * Z, 2);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.font = '11px Segoe UI, sans-serif'; g.fillText(len + ' бл.', 18, Hc - 17);
  g.textAlign = 'center'; g.font = '700 12px Segoe UI, sans-serif'; g.lineWidth = 3; g.strokeStyle = '#000'; g.strokeText('С', Wc - 14, 18); g.fillStyle = '#fff'; g.fillText('С', Wc - 14, 18);
  // под курсором: координаты и что там
  const pos = MAP.wrap.querySelector('[data-m="pos"]');
  if (MAP.hover) {
    const hx = Math.floor(MAP.hover.x), hz = Math.floor(MAP.hover.z), rr = Math.max(1, 6 / Z);
    const near = (list) => list.find((q) => Math.abs(q[0] - hx) <= rr && Math.abs(q[1] - hz) <= rr && q[2]);
    const what = near(v.ents.map((e) => [Math.floor(e[0]), Math.floor(e[1]), e[3] || e[2]])) || near(v.labels) || near(v.poi);
    pos.textContent = `${hx} ${hz}${what ? ' - ' + what[2] : ''} (${Math.round(Math.hypot(hx - me[0], hz - me[2]))} бл. от бота)`;
  } else pos.textContent = `бот: ${Math.floor(me[0])} ${Math.floor(me[1])} ${Math.floor(me[2])}`;
  MAP.wrap.querySelectorAll('[data-m="auto"],[data-m="surface"]').forEach((b) => b.classList.toggle('on', b.dataset.m === MAP.layer));
  MAP.wrap.querySelector('[data-m="follow"]').classList.toggle('on', MAP.follow);
  const info = MAP.wrap.querySelector('[data-m="info"]');
  const it = `${v.layer ? 'Сейчас: ' + v.layer + ' (тёмное - стены, чёрное - обрыв). ' : ''}Исследовано чанков: ${v.total}.`;
  if (info.textContent !== it) info.textContent = it;
  try { localStorage.setItem('mapZoom', String(MAP.zoom)); } catch {}
}
/** Цвет «света» поверх карты по времени суток (0 - полдень). null - не затемнять. */
function mapLight(v) {
  if (v.layer || !/overworld/.test(v.dim || '')) return null;
  const t = ((v.time || 0) % 24000 + 24000) % 24000;
  // доля ночи 0..1: 12000-13800 темнеет, 22200-24000 светает
  const night = t < 12000 ? 0 : t < 13800 ? (t - 12000) / 1800 : t < 22200 ? 1 : (24000 - t) / 1800;
  const dusk = (t > 11000 && t < 13800) || (t > 22000 || t < 800) ? 0.12 : 0;
  const rain = v.rain ? 0.12 : 0;
  if (night > 0.02) return `rgba(8, 14, 42, ${Math.min(0.62, night * 0.58 + rain)})`;
  if (dusk) return `rgba(255, 140, 60, ${dusk})`;
  return rain ? `rgba(30, 40, 60, ${rain})` : null;
}
function drawMap() {
  const slot = document.querySelector('.bot.sel [data-f="mapslot"]');
  if (!slot || LIFE.open) return;
  const w = mapEnsure();
  if (w.parentNode !== slot) slot.appendChild(w);
  MAP.dirty = true;
  mapFetch();
}
setInterval(() => { if ((botTab.get(selected) || 'life') === 'map') mapFetch(); }, 2000);

// ---------- «Жизнь»: окно наблюдения в духе фэнтези-RPG (22.11, бриф владельца по образцу Merchant RPG).
// В центре - живой вид глазами бота из настоящих текстур клиента владельца (eyeview.js), а не нарисованная сцена;
// значки предметов - настоящие (mctex.js). Шапка, персонаж, миникарта, вкладки (инвентарь, задания, отношения,
// журнал), мысли. Всё из данных тела, без выдумок. Выход - «Выйти» или Esc; раскладка 1920-1366 и узкие окна.
const LIFE = { wrap: null, sig: {}, skins: {}, open: false, lastNote: 0, art: {}, icons: {}, iconAsk: new Set(), tab: 'inv', filter: 'all', eyeAt: 0 };
const MOOD_COL = { ok: '#8fc45a', warn: '#e8a33d', bad: '#e0533d', muted: '#b7a68a', accent: '#e6c36a' };
const ART = { frame: 'ui/frames/ui_frame_panel_9s', wood: 'textures/tex_wood_tile', parchment: 'textures/tex_parchment_tile', slot: 'ui/frames/ui_slot', portrait: 'ui/frames/ui_frame_portrait', banner: 'ui/frames/ui_banner_title', icons: 'ui/icons/ui_icons_atlas',
  scene_day: 'scenes/bg_scene_overworld_day', scene_dusk: 'scenes/bg_scene_overworld_dusk', scene_night: 'scenes/bg_scene_overworld_night', scene_dawn: 'scenes/bg_scene_overworld_dawn', scene_cave: 'scenes/bg_scene_cave', scene_nether: 'scenes/bg_scene_nether', scene_snow: 'scenes/bg_scene_snow' };
function artLoad(w) {
  for (const [n, f] of Object.entries(ART)) {
    const im = new Image(), src = `assets/${f}.png`;
    im.onload = () => { LIFE.art[n] = true; w.style.setProperty('--art-' + n, `url("${src}")`); w.classList.add('art-' + n); LIFE.sig = {}; };
    im.src = src;
  }
}
function skinFace(url, s = 9) {
  if (!url) return `<div class="lface ghost" style="width:${8 * s}px;height:${8 * s}px"></div>`;
  const p = (x, y) => `<div style="position:absolute;inset:0;background:url('${url}') -${x * s}px -${y * s}px / ${64 * s}px ${64 * s}px;image-rendering:pixelated"></div>`;
  return `<div class="lface" style="width:${8 * s}px;height:${8 * s}px">${p(8, 8)}${p(40, 8)}</div>`;
}
// значок предмета: настоящий из клиента; пока не пришёл или нет такого - аккуратная подпись, а не фигура
function itemIcon(name) {
  const n = String(name || '');
  const url = LIFE.icons[n];
  if (url === undefined) LIFE.iconAsk.add(n);
  if (url) return `<img class="lic" src="${url}" alt="" draggable="false">`;
  return `<span class="lic none">${esc(n.replace(/_/g, ' ').slice(0, 10))}</span>`;
}
function iconsFetch() {
  if (!LIFE.iconAsk.size) return;
  const ask = [...LIFE.iconAsk].slice(0, 60); ask.forEach((n) => LIFE.iconAsk.delete(n));
  for (const n of ask) LIFE.icons[n] = LIFE.icons[n] ?? null;
  T.itemIcons(ask).then((m) => { for (const [k, v] of Object.entries(m || {})) LIFE.icons[k] = v || ''; LIFE.sig.tabbody = LIFE.sig.gear = LIFE.sig.bars = LIFE.sig.wealth = null; if (LIFE.open) lifeDraw(); }).catch(() => {});
}
// вид предмета (для фильтра и подсказки)
const KIND = (n) => /_sword$|^bow$|^crossbow$|^trident$|^mace$|_spear$|_axe$/.test(n) ? 'оружие' : /_helmet$|_chestplate$|_leggings$|_boots$|^shield$|elytra/.test(n) ? 'броня' : /_pickaxe$|_shovel$|_hoe$|^shears$|^fishing_rod$|flint_and_steel|bucket/.test(n) ? 'инструмент'
  : /bread|beef|pork|chicken|mutton|cod|salmon|apple|carrot|potato|cookie|cake|pie|stew|soup|melon_slice|berries|beetroot|kelp|rabbit/.test(n) ? 'еда' : /^(diamond|emerald|gold_ingot|iron_ingot|netherite_ingot|netherite_scrap|copper_ingot|amethyst_shard|lapis_lazuli|redstone|quartz|coal)$|_nugget$|raw_/.test(n) ? 'ценности' : 'блоки и прочее';
const RARE = (n) => /netherite|elytra|totem|enchanted|nether_star|beacon|dragon/.test(n) ? 'epic' : /diamond|emerald|golden_apple/.test(n) ? 'rare' : /iron|gold|copper|lapis|redstone/.test(n) ? 'fine' : '';
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'только что' : s < 3600 ? Math.round(s / 60) + ' мин назад' : s < 86400 ? Math.round(s / 3600) + ' ч назад' : Math.round(s / 86400) + ' дн назад'; };
// тип записи журнала - цвет и подпись
const LOGKIND = (e) => /дерётся|бой|убегает|отбила|погиб|удержалась/.test(e.x) ? 'fight' : /отметила|в путь|осматрива|деревн|нашла|место/.test(e.x) ? 'explore' : /не вышло/.test(e.x) ? 'fail' : /жест|сказала|присела|приседает|кивнул|мотает|машет/.test(e.x) ? 'social' : /достала|взяла|подобрала|бросила|подарила|постригла/.test(e.x) ? 'loot' : 'life';
const RU_SLOT = { hand: 'в руке', off: 'вторая рука', head: 'шлем', chest: 'нагрудник', legs: 'поножи', feet: 'ботинки' };

function lifeEnsure() {
  if (LIFE.wrap) return LIFE.wrap;
  const w = document.createElement('div');
  w.className = 'lifeov';
  w.innerHTML = `<header class="lhud">
      <div class="llogo">TotemBots<span>наблюдение</span></div>
      <div class="lpill live" title="Тело и мозг действуют сами, вы только смотрите"><i></i>сама живёт</div>
      <div class="lpill" data-l="clock"></div>
      <div class="lpill lgrow" data-l="doinghud"></div>
      <div class="lpill" data-l="wealth"></div>
      <label class="lpill lquiet" title="Не пишет в общий и ближний чат - можно молча наблюдать. Личка хозяину остаётся. В игре: «тихо» / «можешь говорить»"><input type="checkbox" data-l="quiet"><span>Тихо</span></label>
      <button class="lpill lbtn" data-l="close" title="Вернуться (Esc)">${icon('x', 15)}<span>Выйти</span></button></header>
    <main class="lmain">
      <aside class="lcard lchar">
        <div class="lchead"><div class="lportrait" data-l="face"></div><div class="lwho"><div class="lname" data-l="name"></div><div class="lclass">компаньон · <span data-l="mood"></span></div><div class="lxp" data-l="xp"></div></div></div>
        <div class="lbars" data-l="bars"></div>
        <h3>Снаряжение</h3><div class="lgear" data-l="gear"></div>
        <h3>Жизнь в цифрах</h3><div class="lstats" data-l="stats"></div>
      </aside>
      <div class="lview">
        <div class="lscreen" data-l="screen"><canvas class="lsph" data-l="sph"></canvas><div class="lscene" data-l="scene"></div>
          <div class="lover"><div class="lsense" data-l="sense"></div>
          <div class="lmode"><button data-vm="sph" class="on" title="3D: что бот ощущает вокруг - блоки, лучи во все стороны, кто рядом">Восприятие</button><button data-vm="eye" title="Вид глазами бота">Глазами</button></div>
          <img class="leye" data-l="eye" alt=""><canvas class="leye leyegl" data-l="eyegl"></canvas><div class="lact" data-l="act"></div><span class="lplace" data-l="place"></span><span class="lcomp" data-l="compass"></span></div>
          <div class="ltags" data-l="tags"></div><div class="lnotes" data-l="notes"></div></div>
      </div>
      <aside class="lright">
        <div class="lcard lmini"><h3>${icon('map', 14)} Карта</h3><div data-l="mapslot" class="lmapslot"></div><div class="lwhere" data-l="where"></div></div>
        <div class="lcard lthink"><h3>${icon('message-circle', 14)} Мысли</h3><div data-l="thoughts"></div></div>
      </aside>
      <div class="lcard ltabs">
        <nav class="ltabbar" data-l="tabbar"></nav>
        <div class="ltabbody" data-l="tabbody"></div>
      </div>
    </main>`;
  w.querySelector('[data-l="quiet"]').addEventListener('change', (e) => { T.botQuiet({ name: selected, on: e.target.checked }); });
  w.querySelector('[data-l="close"]').addEventListener('click', () => lifeClose());
  w.addEventListener('click', (e) => {
    const vm = e.target.closest('[data-vm]');
    if (vm) { LIFE.vm = vm.dataset.vm; w.querySelector('[data-l="screen"]').classList.toggle('eyebig', LIFE.vm === 'eye'); w.querySelectorAll('[data-vm]').forEach((b) => b.classList.toggle('on', b === vm)); if (!LIFE.gl) eyeTags(); return; }
    const t = e.target.closest('[data-tab],[data-flt]'); if (!t) return;
    if (t.dataset.tab) LIFE.tab = t.dataset.tab; if (t.dataset.flt) LIFE.filter = t.dataset.flt;
    LIFE.sig.tabbar = LIFE.sig.tabbody = null; lifeDraw();
  });
  LIFE.wrap = w;
  // на видеокарте (glview.js), если есть WebGL2; нет - прежняя отрисовка процессором (lifesphere.js, eyeview.js)
  LIFE.gl = null;
  if (window.GLV && GLV.ok) {
    try { const G = { eye: new GLV.EyeGL(w.querySelector('[data-l="eyegl"]'), T), sph: new GLV.SphereGL(w.querySelector('[data-l="sph"]'), T), busy: false }; LIFE.gl = G; w.classList.add('gl'); } catch (e) { LIFE.gl = null; }
  }
  LIFE.sv = LIFE.gl ? { set: (sp) => LIFE.gl.sph.set(sp), start() {}, stop() {} } : new SphereView(w.querySelector('[data-l="sph"]'));
  return w;
}
function lifeOpen() {
  const w = lifeEnsure();
  if (!w.isConnected) document.body.appendChild(w);
  LIFE.open = true; LIFE.sig = {};
  try { T.panelFull(true); } catch {}
  setTimeout(() => w.classList.add('on'), 16);
  const slot = w.querySelector('[data-l="mapslot"]'), m = mapEnsure();
  if (m.parentNode !== slot) slot.appendChild(m);
  MAP.dirty = true; mapFetch();
  LIFE.sv.start();
  if (LIFE.gl) { LIFE.gl.eye.track = new GLV.Track(); LIFE.gl.sph.track = new GLV.Track(); LIFE.gl.eye.region = null; LIFE.gl.sph.yaw = null; LIFE.lastNow = 0; if (!LIFE.raf) LIFE.raf = requestAnimationFrame(glLoop); }
  lifeDraw();
}
// кадр на видеокарте: видимая сцена 60 раз в секунду (requestAnimationFrame сам стоит, пока окно свёрнуто)
function glLoop(now) {
  if (!LIFE.open || !LIFE.gl) { LIFE.raf = 0; return; }
  const G = LIFE.gl, scr = LIFE.wrap.querySelector('[data-l="screen"]');
  let tags = [];
  const dt = LIFE.lastNow ? now - LIFE.lastNow : 0; LIFE.lastNow = now;
  let has = true;
  if (LIFE.vm !== 'eye') { has = G.sph.render(now); G.sph.gl.timed(dt); tags = G.sph.tags; }
  const live = G.eye.render(now); G.eye.gl.timed(dt);
  if (LIFE.vm === 'eye') tags = G.eye.tags;
  scr.classList.toggle('live', live);
  scr.classList.toggle('nodata', LIFE.vm === 'eye' ? !live : !has);
  glTags(tags);
  LIFE.raf = requestAnimationFrame(glLoop);
}
// подписи поверх сцены: постоянные элементы, двигаются сдвигом (без перестройки страницы каждый кадр)
function glTags(tags) {
  const box = LIFE.wrap.querySelector('[data-l="tags"]'), scr = LIFE.wrap.querySelector('[data-l="screen"]'); if (!box) return;
  const w = scr.clientWidth, h = scr.clientHeight;
  while (box.children.length < tags.length) box.appendChild(document.createElement('span'));
  [...box.children].forEach((s, i) => {
    const t = tags[i]; if (!t) { s.style.display = 'none'; return; }
    s.style.display = ''; if (s.textContent !== t.name) s.textContent = t.name; s.className = t.p ? 'p' : '';
    s.style.left = '0'; s.style.top = '0'; s.style.transform = `translate(${Math.round(t.x * w)}px, ${Math.round(t.y * h)}px) translate(-50%, -100%)`;
  });
}
// камера 20 раз в секунду, «Восприятие» 5 раз (было раз в секунду со всей страницей - блоки и лучи шли слайдами),
// блоки вокруг для «Глазами» - когда бот ушёл или прошло 5 с (glfeed.js)
setInterval(() => {
  if (!LIFE.open || !LIFE.gl || !selected) return;
  const G = LIFE.gl, name = selected;
  T.botCam(name).then((c) => { if (c && name === selected) { G.eye.push(c); G.sph.push(c); } }).catch(() => {});
  if (LIFE.vm !== 'eye' && !G.sphBusy && Date.now() - (G.sphAt || 0) >= 200) { G.sphBusy = true; G.sphAt = Date.now(); T.botSphere(name).then((sp) => { if (sp && name === selected) G.sph.set(sp); }).catch(() => {}).finally(() => { G.sphBusy = false; }); }
  if (!G.busy && G.eye.wantRegion()) { G.busy = true; T.botRegion(name).then((r) => (r && name === selected ? G.eye.setRegion(r) : null)).catch(() => {}).finally(() => { G.busy = false; }); }
}, 50);
function lifeClose() {
  if (!LIFE.wrap) return;
  LIFE.open = false;
  if (LIFE.sv) LIFE.sv.stop();
  try { T.panelFull(false); } catch {}
  LIFE.wrap.classList.remove('on');
  setTimeout(() => { if (!LIFE.open && LIFE.wrap.isConnected) LIFE.wrap.remove(); lastHtml = ''; renderBots(); }, 220);
}
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && LIFE.open) lifeClose(); });
// Esc вне полей ввода - свернуть раскрытую карточку бота
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !LIFE.open && selected && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '')) { selected = ''; lastHtml = ''; renderBots(); } });
setInterval(() => { if (LIFE.open) mapFetch(); }, 2000);
// живой вид: кадр раз в ~0,4 с, пока окно открыто
setInterval(async () => {
  if (!LIFE.open || !LIFE.wrap || !selected || LIFE.gl) return;
  try {
    const f = await T.botEye(selected), img = LIFE.wrap.querySelector('[data-l="eye"]'), src = f && (f.img || f);
    if (src && img) { if (img.src !== src) img.src = src; LIFE.eyeAt = Date.now(); LIFE.tags = (f && f.tags) || []; eyeTags(); }
  } catch {}
  LIFE.wrap.querySelector('[data-l="screen"]').classList.toggle('live', Date.now() - LIFE.eyeAt < 4000);
}, 400);
// ники поверх вида «Глазами» (только на весь экран: в маленьком окошке не прочесть). Картинка вписана с полями
// (object-fit: contain) - место подписи считается от её настоящего прямоугольника
function eyeTags() {
  const q = (k) => LIFE.wrap && LIFE.wrap.querySelector(`[data-l="${k}"]`), box = q('tags'), img = q('eye'), scr = q('screen');
  if (!box || !img || !scr) return;
  if (LIFE.vm !== 'eye' || !(LIFE.tags || []).length || !img.naturalWidth) { box.innerHTML = ''; return; }
  const s = scr.getBoundingClientRect(), k = Math.min(s.width / img.naturalWidth, s.height / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k, ox = (s.width - w) / 2, oy = (s.height - h) / 2;
  box.innerHTML = LIFE.tags.map((t) => `<span class="${t.p ? 'p' : ''}" style="left:${Math.round(ox + t.x * w)}px;top:${Math.round(oy + t.y * h)}px">${esc(t.name)}</span>`).join('');
}
function lifeSet(key, html) { if (LIFE.sig[key] === html) return; LIFE.sig[key] = html; const el = LIFE.wrap.querySelector(`[data-l="${key}"]`); if (el) el.innerHTML = html; }
function lifeTab(b) {
  const v = b.state && b.state.life;
  return `<div class="lifeteaser"><div><b>${v ? esc(v.doing) : 'бот не в игре'}</b><div class="muted">${v ? esc(v.mood.w) + ' · ' + esc(v.time) + ' · ' + esc(v.weather) : ''}</div></div>
    <button class="pri" data-a="lifeOpen">${icon('eye', 15)}Открыть «Жизнь» ${esc(b.name)}</button></div>`;
}
function lifeDraw() {
  if (!LIFE.open || !LIFE.wrap) return;
  const b = st.bots.find((x) => x.name === selected), v = b && b.state && b.state.life;
  if (!v) { lifeSet('doinghud', 'бот не в игре'); if (LIFE.sv) LIFE.sv.set(null); return; }
  if (v.skin && LIFE.skins[v.skin] === undefined) { LIFE.skins[v.skin] = ''; T.botSkin(v.skin).then((d) => { LIFE.skins[v.skin] = d || ''; LIFE.sig.face = null; }).catch(() => {}); }
  const skin = LIFE.skins[v.skin] || '';
  // шапка
  lifeSet('clock', `${icon(v.time === 'ночь' ? 'circle-pause' : 'sparkles', 14)}<b>День ${v.day}</b> ${esc(v.clock)} · ${esc(v.time)}${v.weather !== 'ясно' ? ' · ' + esc(v.weather) : ''}`);
  lifeSet('doinghud', `${icon('activity', 14)} ${esc(v.doing)}`);
  lifeSet('wealth', `${itemIcon('emerald')}<b>${v.emeralds}</b>${itemIcon('diamond')}<b>${v.diamonds}</b>`);
  const q = LIFE.wrap.querySelector('[data-l="quiet"]'); if (document.activeElement !== q) q.checked = !!v.quiet;
  // персонаж
  lifeSet('face', skinFace(skin, window.innerWidth < 760 ? 7 : 9));
  lifeSet('name', esc(v.name));
  lifeSet('mood', `<span class="lmood" style="--mc:${MOOD_COL[v.mood.c] || '#b7a68a'}">${esc(v.mood.w)}</span>`);
  lifeSet('xp', `<span>ур. ${v.xp}</span><div><i style="width:${v.xpp}%"></i></div><span>${v.xpp}%</span>`);
  const bar = (ic, val, max, cls, t) => `<div class="lbar ${cls}" title="${t}">${itemIcon(ic)}<div><i style="width:${Math.max(0, Math.min(100, val / max * 100))}%"></i><span>${val} / ${max}</span></div></div>`;
  lifeSet('bars', bar('red_dye', v.hp, 20, 'hp', 'здоровье') + bar('cooked_beef', v.food, 20, 'food', 'сытость') + bar('iron_chestplate', v.armor, 4, 'arm', 'броня, частей'));
  lifeSet('gear', ['hand', 'off', 'head', 'chest', 'legs', 'feet'].map((k) => `<div class="lslot ${v.gear[k] ? RARE(v.gear[k]) : 'empty'}" title="${RU_SLOT[k]}: ${esc((v.gear[k] || 'пусто').replace(/_/g, ' '))}">${v.gear[k] ? itemIcon(v.gear[k]) : `<em>${RU_SLOT[k]}</em>`}</div>`).join(''));
  lifeSet('stats', [['пройдено', Math.round(v.stats['пройдено блоков'] || 0).toLocaleString('ru-RU') + ' бл.'], ['событий', v.stats['событий в дневнике'] || 0], ['знает людей', v.stats['людей знает'] || 0], ['мест в памяти', v.places || 0]]
    .map(([k, n]) => `<div class="lstat"><b>${n}</b><span>${k}</span></div>`).join(''));
  // вид: живой кадр или (пока кадра нет) сцена по времени суток
  const tod = MAP.data && MAP.data.time !== undefined ? MAP.data.time : 6000;
  const scr = LIFE.wrap.querySelector('[data-l="screen"]');
  scr.dataset.tod = tod > 13000 && tod < 23000 ? 'night' : tod > 11500 && tod <= 13000 ? 'dusk' : 'day';
  lifeSet('place', esc([v.where.split(';')[0], v.biome].filter(Boolean).join(' · ')));
  lifeSet('compass', `${esc(v.dim)} ${v.pos.join(' ')}`);
  lifeSet('act', v.doing ? `<span>${esc(v.doing)}</span>` : '');
  const top = v.diary[0];
  if (top && top.t > LIFE.lastNote) {
    if (LIFE.lastNote) { const n = document.createElement('div'); n.className = 'lnote ' + LOGKIND(top); n.textContent = top.x; LIFE.wrap.querySelector('[data-l="notes"]').appendChild(n); setTimeout(() => n.remove(), 4200); }
    LIFE.lastNote = top.t;
  }
  // восприятие: 3D-сцена и коротко - что вокруг (только то, что бот правда ощущает сферой)
  const sp = v.sphere;
  LIFE.sv.set(sp, v.yaw);
  if (sp) {
    const near = (sp.moving || []).find((m) => m.closing > 0.3 && m.tta !== null && m.tta < 8);
    lifeSet('sense', [
      `<span><b>${sp.enclosed ? 'закрыто' : 'открыто'}</b> · стены ближе 6 бл.: ${Math.round((sp.closed || 0) * 100)}%</span>`,
      sp.ceil !== null && sp.ceil !== undefined ? `<span>потолок <b>${sp.ceil}</b> бл.</span>` : `<span>небо <b>${Math.round((sp.sky || 0) * 100)}%</b></span>`,
      sp.floor ? `<span class="${sp.floor > 3 ? 'bad' : 'warn'}">под ногами пусто <b>${sp.floor}</b> бл.</span>` : '',
      near ? `<span class="${near.d < 3 ? 'bad' : 'warn'}">${esc(near.name)} ближе на ${near.closing} бл/с · рядом через ${near.tta} с</span>` : (sp.moving || []).length ? `<span>движется рядом: <b>${sp.moving.length}</b></span>` : '',
    ].join(''));
  } else lifeSet('sense', '<span>восприятия пока нет</span>');
  // справа
  lifeSet('where', esc([v.where, v.near.length ? 'рядом: ' + v.near.join(', ') : ''].filter(Boolean).join(' · ')));
  lifeSet('thoughts', v.thoughts.length ? v.thoughts.slice(0, 4).map((x) => `<div class="lth ${x.said ? 'said' : ''}"><em>${x.said ? 'вслух' : 'мысль'} · ${ago(x.t)}</em>${esc(x.x)}</div>`).join('') : '<div class="lmuted">пока молчит</div>');
  // вкладки
  const TABS = [['inv', 'Инвентарь', v.items.length], ['quest', 'Задания', (v.quest ? 1 : 0) + (v.goal ? 1 : 0)], ['rel', 'Отношения', v.rel.length], ['log', 'Журнал', v.diary.length]];
  lifeSet('tabbar', TABS.map(([k, t, n]) => `<button data-tab="${k}" class="${LIFE.tab === k ? 'on' : ''}">${t}<i>${n}</i></button>`).join(''));
  let body = '';
  if (LIFE.tab === 'inv') {
    const kinds = ['all', 'оружие', 'броня', 'инструмент', 'еда', 'ценности', 'блоки и прочее'];
    const list = v.items.filter(([n]) => LIFE.filter === 'all' || KIND(n) === LIFE.filter);
    const cells = list.map(([n, c]) => `<div class="lslot ${RARE(n)}" title="${esc(n.replace(/_/g, ' '))} ×${c} · ${KIND(n)}">${itemIcon(n)}${c > 1 ? `<b>${c}</b>` : ''}</div>`);
    const total = v.items.reduce((s, x) => s + x[1], 0);
    while (cells.length < 27) cells.push('<div class="lslot empty"></div>');
    body = `<div class="lflt">${kinds.map((k) => `<button data-flt="${k}" class="${LIFE.filter === k ? 'on' : ''}">${k === 'all' ? 'всё' : k}</button>`).join('')}<span class="lmuted">${v.items.length} видов, ${total} шт.</span></div><div class="lslots">${cells.join('')}</div>`;
  } else if (LIFE.tab === 'quest') {
    if (v.quest) body += `<div class="lq act"><div class="lqt">${icon('list-checks', 14)} ${esc(v.quest.title || 'поручение')}</div>${v.quest.steps.map((s) => `<div class="lqs ${s.st}">${s.st === 'done' ? icon('check', 12) : s.st === 'fail' ? icon('x', 12) : '<i></i>'} ${esc(s.t)}</div>`).join('')}</div>`;
    if (v.goal) body += `<div class="lq"><div class="lqt">${icon('sparkles', 14)} Своя цель</div><div class="lqs">${esc(v.goal)}</div></div>`;
    body += `<div class="lq"><div class="lqt">${icon('map', 14)} Исследование</div><div class="lqs">мест в памяти: ${v.places}; пройдено ${Math.round(v.stats['пройдено блоков'] || 0).toLocaleString('ru-RU')} бл.</div></div>`;
    if (!v.quest && !v.goal) body = `<div class="lmuted" style="margin-bottom:8px">Поручений нет.</div>` + body;
  } else if (LIFE.tab === 'rel') {
    body = v.rel.length ? v.rel.map((r) => `<div class="lrel" title="${esc(r.last || '')}"><span class="lrn">${esc(r.n)}</span><div><i style="${r.v >= 0 ? 'left:50%;width:' + r.v / 2 + '%;background:#8fc45a' : 'right:50%;width:' + -r.v / 2 + '%;background:#e0533d'}"></i></div><b>${r.v > 0 ? '+' : ''}${Math.round(r.v)}</b><em>${esc(r.last || '')}</em></div>`).join('') : '<div class="lmuted">Отношений пока нет.</div>';
  } else {
    let day = '';
    for (const e of v.diary.slice(0, 60)) {
      const d = new Date(e.t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
      if (d !== day) { day = d; body += `<div class="lday">${d}</div>`; }
      body += `<div class="lent ${LOGKIND(e)}"><span class="lt">${new Date(e.t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</span><span class="ld">${icon(e.i, 13)}</span><span>${esc(e.x)}</span></div>`;
    }
    body = `<div class="llog">${body || '<div class="lmuted">Журнал пишется сам, по делам бота.</div>'}</div>`;
  }
  lifeSet('tabbody', body);
  iconsFetch();
}

// ---------- общий цикл
async function refresh() {
  try { st = await T.state(); } catch { return; }
  paintTop(); paintPin(); paintStrip(); renderStart(); renderNow(); renderFeatures(); renderBrains(); renderAccounts(); fillVoice(st.voice);
  if (!settingsFilled) {
    $('host').value = st.host; $('port').value = st.port; $('masters').value = st.masters.join(', '); $('birthYear').value = st.birthYear || '';
    $('chatMode').value = st.qwen.chatMode ?? 'fast'; $('planMode').value = st.qwen.planMode ?? 'auto'; $('models').value = (st.qwen.models || []).join(', '); $('serviceModels').value = (st.qwen.serviceModels || []).join(', ');
    settingsFilled = true; paintSrvSeg();
  }
  if (st.project) {
    if (document.activeElement !== $('pEnabled')) $('pEnabled').checked = st.project.enabled;
    $('pStatus').textContent = (st.project.id ? `«${st.project.name}»` : 'создастся сам после входа в Qwen') + (st.project.status ? ': ' + st.project.status : '');
  }
  renderBots();
  if (LIFE.open) lifeDraw();
}
setInterval(refresh, 1000);
refresh();


// Данные ботов (Настройки): три уровня очистки, каждый с подтверждением
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-reset]'); if (!b) return;
  const k = b.dataset.reset;
  if (k === 'chats' && ask('Начать все чаты с нейросетью заново? Память и карта останутся.')) act(() => T.resetChats(), b, 'чаты начнутся заново со следующего сообщения');
  if (k === 'memory' && ask('Очистить память всех ботов (места, люди, дневник, зоны, чаты)? Карта мира останется. Перед сбросом сохранится копия, программа перезапустится.')) T.fullReset('memory');
  if (k === 'all' && ask('Сбросить всё у всех ботов: память, карту, чаты, журналы? Остаются сервер, хозяева, ники и пароли. Перед сбросом сохранится копия, программа перезапустится.')) T.fullReset('all');
});

// Версия игры (Настройки): каким клиентом заходят боты
(async () => {
  const sel = document.getElementById('mcver'), st = document.getElementById('mcver-st');
  if (!sel || !T.mcVersion) return;
  try { sel.value = await T.mcVersion(null); } catch {}
  sel.addEventListener('change', async () => { const v = await T.mcVersion(sel.value); sel.value = v; st.textContent = 'сохранено: ' + v + ' - перезапустите ботов'; });
})();

// Мастер первого запуска (29.11, по образцу TokenCalculator): один вопрос на экран, полоска шагов, «Назад / Далее»,
// в конце «Всё готово» со сводкой. Спрашивает только то, без чего бот не зайдёт: сервер, ваш ник, ник бота. Голос,
// нейросеть, профили и версия игры работают по умолчанию и меняются потом. Пропуска нет: без сервера бот никуда не зайдёт.
(async () => {
  if (!T.setupState) return;
  let s0; try { s0 = await T.setupState(); } catch { return; }
  if (s0.done) return;
  const NICK = /^[A-Za-z0-9_]{3,16}$/, N = 4;
  const d = { host: s0.host || '', port: String(s0.port || 25565), master: (s0.masters || [])[0] || '', bot: '', password: '', persona: '' };
  let step = 0, ping = null, pingT = 0, pingN = 0, saving = false;
  const box = document.createElement('div');
  box.className = 'onb';
  box.innerHTML = `<div class="onb-card" role="dialog" aria-modal="true" aria-labelledby="onbT">
    <div class="onb-head"><span class="onb-badge">TB</span><div class="onb-progress"><div class="onb-bars"></div><div class="onb-ptext"></div></div></div>
    <div class="onb-body"></div><div class="onb-err" role="alert" hidden></div>
    <div class="onb-actions"><button class="ghost" data-a="back">Назад</button><button class="pri" data-a="next">Далее</button></div></div>`;
  document.body.appendChild(box);
  const q = (s) => box.querySelector(s);
  const err = (t) => { q('.onb-err').textContent = t || ''; q('.onb-err').hidden = !t; };
  const field = (k, label, extra = '') => `<label for="onb-${k}">${label}</label><input id="onb-${k}" data-k="${k}" value="${esc(d[k])}" autocomplete="off" spellcheck="false" ${extra}>`;
  const pingLine = () => {
    if (!d.host.trim()) return '';
    if (!ping || ping.busy) return `<div class="onb-ping"><span class="dot warn pulse"></span>Проверяю сервер...</div>`;
    return ping.ok ? `<div class="onb-ping"><span class="dot ok"></span>Сервер отвечает: ${esc(ping.version || '')}${ping.max ? `, игроков ${ping.online} из ${ping.max}` : ''}</div>`
      : `<div class="onb-ping"><span class="dot bad"></span>${esc(ping.error)}. Проверьте адрес и порт; если сервер скрыт от списка серверов, всё равно можно продолжить.</div>`;
  };
  const STEPS = [
    () => `<h2 class="onb-title" id="onbT">На какой сервер заходит бот</h2><p class="onb-lead">Адрес и порт - как в списке серверов в игре.</p>
      <div class="onb-row"><div class="grow">${field('host', 'Адрес сервера', 'placeholder="play.example.net"')}</div><div class="onb-port">${field('port', 'Порт', 'inputmode="numeric"')}</div></div><div data-ping>${pingLine()}</div>`,
    () => `<h2 class="onb-title" id="onbT">Ваш ник в игре</h2><p class="onb-lead">Бот слушается только хозяина: команды в чате он принимает от этого ника.</p>${field('master', 'Ваш ник', 'placeholder="Steve"')}`,
    () => `<h2 class="onb-title" id="onbT">Ваш бот</h2><p class="onb-lead">Бот заходит на сервер как отдельный игрок со своим ником.</p>
      ${field('bot', 'Ник бота', 'placeholder="Loki"')}
      <label for="onb-password">Пароль бота на сервере, если сервер просит /login</label><span class="pw"><input id="onb-password" data-k="password" type="password" value="${esc(d.password)}" autocomplete="new-password"><button type="button" class="quiet icon eye" data-eye aria-label="Показать пароль" title="Показать пароль">${icon('eye', 15)}</button></span>
      <p class="onb-hint">Бот уже есть на сервере - его пароль. Новый бот зарегистрируется с этим паролем сам.</p>
      <details class="onb-more"${d.persona ? ' open' : ''}><summary>Характер бота (по желанию)</summary><textarea data-k="persona" rows="3" placeholder="весёлый, любит рыбалку">${esc(d.persona)}</textarea></details>
      <p class="onb-hint">Сервер должен пускать ботов: на некоторых белый список или вход только с лицензией. Пользуйтесь ботом по правилам сервера.</p>`,
    () => `<div class="onb-done"><div class="onb-check"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
      <h2 class="onb-title" id="onbT">Всё готово</h2>
      <div class="onb-list"><div><span>Сервер</span><b>${esc(d.host)}${+d.port !== 25565 ? ':' + esc(d.port) : ''}</b></div><div><span>Хозяин</span><b>${esc(d.master)}</b></div><div><span>Бот</span><b>${esc(d.bot)}</b></div></div>
      <p class="onb-hint">Дальше: выберите, чем бот думает (нейросеть), и нажмите «Старт». Изменить всё это можно в «Ботах» и «Настройках».</p></div>`,
  ];
  function show() {
    err('');
    q('.onb-bars').innerHTML = Array.from({ length: N - 1 }, (_, i) => `<i class="${i < step ? 'done' : i === step ? 'cur' : ''}"></i>`).join('');
    q('.onb-ptext').textContent = step < N - 1 ? `Шаг ${step + 1} из ${N - 1}` : 'Готово';
    const b = q('.onb-body'); b.innerHTML = `<div class="onb-step">${STEPS[step]()}</div>`;
    q('[data-a=back]').hidden = step === 0 || step === N - 1;
    q('[data-a=next]').textContent = step === N - 1 ? 'Начать' : step === N - 2 ? 'Сохранить' : 'Далее';
    const f = b.querySelector('input'); if (f) setTimeout(() => f.focus(), 30);
  }
  function doPing() {
    clearTimeout(pingT);
    if (!d.host.trim() || !T.serverPing) { ping = null; return; }
    ping = { busy: true }; const n = ++pingN;
    pingT = setTimeout(async () => {
      let r; try { r = await T.serverPing({ host: d.host, port: d.port }); } catch (e) { r = { ok: false, error: 'не отвечает' }; }
      if (n !== pingN) return;
      ping = r; const p = q('[data-ping]'); if (p) p.innerHTML = pingLine();
    }, 600);
    const p = q('[data-ping]'); if (p) p.innerHTML = pingLine();
  }
  function check() {
    if (step === 0 && !d.host.trim()) return 'Впишите адрес сервера';
    if (step === 0 && !/^\d{2,5}$/.test(d.port.trim())) return 'Порт - число, обычно 25565';
    if (step === 1 && !NICK.test(d.master.trim())) return 'Ник - от 3 до 16 латинских букв, цифр или _';
    if (step === 2 && !NICK.test(d.bot.trim())) return 'Ник бота - от 3 до 16 латинских букв, цифр или _';
    if (step === 2 && d.bot.trim().toLowerCase() === d.master.trim().toLowerCase()) return 'Ник бота должен отличаться от вашего';
    return '';
  }
  async function next() {
    if (saving) return;
    if (step === N - 1) { box.classList.add('out'); setTimeout(() => { box.remove(); location.reload(); }, 220); return; }
    const e = check(); if (e) return err(e);
    if (step === N - 2) {
      saving = true;
      let r; try { r = await T.setupSave({ host: d.host.trim(), port: d.port.trim(), master: d.master.trim(), bot: d.bot.trim(), password: d.password, persona: d.persona }); } catch (x) { r = { error: x.message }; }
      saving = false;
      if (!r || !r.ok) return err('Не сохранилось: ' + ((r && r.error) || 'ошибка'));
    }
    step++; show();
  }
  box.addEventListener('input', (e) => {
    const k = e.target.dataset.k; if (!k) return;
    d[k] = e.target.value; err('');
    if (k === 'host' || k === 'port') {
      // адрес с портом через двоеточие (как в игре) - разложить по полям
      const m = k === 'host' && d.host.match(/^\s*([^:\s]+):(\d{2,5})\s*$/);
      if (m) { d.host = m[1]; d.port = m[2]; e.target.value = m[1]; q('#onb-port').value = m[2]; }
      doPing();
    }
  });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    if (b.dataset.a === 'next') next();
    if (b.dataset.a === 'back' && step > 0) { step--; show(); }
  });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && !e.target.closest('summary')) { e.preventDefault(); next(); } });
  show();
  if (d.host) doPing();
})();

// Порядок мозгов - списком с кнопками: выше - спрашивается первым; галочка - включён (выключенные не спрашиваются)
const BRAIN_NAMES = { qwen: 'Qwen', deepseekweb: 'DeepSeek', geminiweb: 'Gemini', arenaweb: 'LMArena', kimiweb: 'Kimi', glmweb: 'Z.ai GLM', mistralweb: 'Mistral', grokweb: 'Grok', chatgptweb: 'ChatGPT', copilotweb: 'Copilot', huggingweb: 'HuggingChat', perplexityweb: 'Perplexity', poeweb: 'Poe', characteraiweb: 'Character AI', claude: 'Claude по ключу', gemini: 'Gemini по ключу', xai: 'Grok по ключу', groq: 'Groq по ключу', openrouter: 'OpenRouter по ключу', deepseek: 'DeepSeek по ключу',
  openai: 'ChatGPT по ключу', mistral: 'Mistral по ключу', dashscope: 'Qwen по ключу', moonshot: 'Kimi по ключу', zai: 'Z.ai GLM по ключу' };

// браузер для «Войти через браузер»: строка «Браузер для входа», справа выбранный, по нажатию своё меню
let browsersNow = null;
async function showBrowser(r) {
  const b = $('browserBtn'); if (!b || !T.browsers) return;
  browsersNow = r || await T.browsers();
  b.firstElementChild.textContent = (browsersNow.short || 'не найден') + (browsersNow.chosen ? '' : ' (как в системе)');
}
function browserMenu(open) {
  const m = $('browserMenu'), b = $('browserBtn');
  if (!open) { m.hidden = true; b.setAttribute('aria-expanded', 'false'); return; }
  const r = browsersNow || { list: [], current: '' };
  // первым - «Как в системе» (браузер Windows по умолчанию); выбран свой - галочка у него
  const sysName = r.system ? ((r.list.find((x) => x.exe.toLowerCase() === r.system.toLowerCase()) || {}).name || '') : '';
  m.innerHTML = `<button role="menuitemradio" aria-checked="${!r.chosen}" class="${!r.chosen ? 'on' : ''}" data-exe=""><span>Как в системе${sysName ? ` (${esc(sysName)})` : ''}</span>${!r.chosen ? icon('check', 14) : ''}</button><hr>`
    + r.list.map((x) => `<button role="menuitemradio" aria-checked="${r.chosen && x.exe === r.current}" class="${r.chosen && x.exe === r.current ? 'on' : ''}" data-exe="${esc(x.exe)}"><span>${esc(x.name)}</span>${r.chosen && x.exe === r.current ? icon('check', 14) : ''}</button>`).join('')
    + (r.list.length ? '<hr>' : '') + '<button role="menuitem" class="mu" data-pick="1">Указать другой...</button>';
  m.hidden = false; b.setAttribute('aria-expanded', 'true');
}
if ($('browserBtn')) {
  $('browserBtn').onclick = (e) => { e.stopPropagation(); browserMenu($('browserMenu').hidden); };
  $('browserMenu').onclick = async (e) => {
    const it = e.target.closest('button'); if (!it) return;
    browserMenu(false);
    showBrowser(it.dataset.pick ? await T.browserPick() : await T.browserSet(it.dataset.exe ?? ''));
  };
  document.addEventListener('click', (e) => { if (!e.target.closest('#browserMenu')) browserMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') browserMenu(false); });
  showBrowser();
  T.onBrowserChanged((r) => showBrowser(r));   // сменили в окне входа поверх сайта
}
