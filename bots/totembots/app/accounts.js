// Аккаунты (29.11): у каждого аккаунта - свой постоянный профиль браузера (входы в Google и на сайты живут там и
// не удаляются) и свои окна сайтов в программе. Как профили в антидетект-браузерах: аккаунты друг о друге не знают.
//   cfg.accounts      [{ id, label, color, browser }]   - browser: свой браузер аккаунта (пусто - общий)
//   cfg.siteAccounts  { site: [id, ...] }              - на каком сайте какими аккаунтами вошли, по порядку
//   cfg.activeAcc     { site: id }                     - каким аккаунтом бот думает на сайте в первую очередь
//   cfg.limitPolicy   'account' | 'site'               - при лимите: другой аккаунт этого сайта или сразу другой сайт
// Аккаунт 'main' («Основной») - входы, что были до аккаунтов: его окна сайтов прежние (persist:<сайт>).
const fs = require('fs');
const path = require('path');

const COLORS = ['#5a5fe0', '#1f7a44', '#a8292e', '#b0791f', '#2b7fa8', '#8a3fb0', '#4f6b2a', '#a8476a'];

class Accounts {
  /** cfg() - настройки, save() - сохранить, dir - папка данных программы */
  constructor(cfg, save, dir) { Object.assign(this, { cfg, save, dir }); this.migrate(); }

  migrate() {
    const c = this.cfg();
    if (!Array.isArray(c.accounts) || !c.accounts.length) c.accounts = [{ id: 'main', label: 'Основной', color: COLORS[0], browser: '' }];
    if (!c.siteAccounts) {
      c.siteAccounts = {};
      for (const [site, on] of Object.entries(c.webLogged || {})) if (on) c.siteAccounts[site] = ['main'];
    }
    // DeepSeek до аккаунтов считался вошедшим всегда (отдельный вход) - он тоже «Основной». Только у старых настроек
    // (есть webLogged): на чистой установке так выходило, что вход уже есть, и стартовый экран не появлялся (29.11)
    if (!c.accDeepseek) { if (c.webLogged && !c.siteAccounts.deepseek) c.siteAccounts.deepseek = ['main']; c.accDeepseek = true; }
    c.activeAcc = c.activeAcc || {};
    // пустые аккаунты (создан, но ни разу не вошли - до 29.11 аккаунт появлялся сразу по нажатию) и брошенные
    // черновики - убрать: аккаунт теперь появляется только после входа
    const used = (id) => Object.values(c.siteAccounts).some((arr) => arr.includes(id));
    // черновик (вход не закончен или отменён) - всегда; добавленный через сервис (GitHub ...) без сайтов - оставить
    c.accounts = c.accounts.filter((a) => a.id === 'main' || (!a.draft && (a.email || a.method || used(a.id))));
    if (!['account', 'site'].includes(c.limitPolicy)) c.limitPolicy = 'account';
    this.save();
  }

  /** Аккаунты без черновиков: черновик - аккаунт, в который ещё не вошли (виден только после первого входа). */
  list() { return this.cfg().accounts.filter((a) => !a.draft); }
  get(id) { return this.cfg().accounts.find((a) => a.id === id) || null; }

  /** Новый профиль: имя - «Профиль N», после входа в Google станет его почтой (если не переименован). */
  add(label) {
    const c = this.cfg();
    let n = c.accounts.filter((a) => !a.draft).length + 1, id;
    do { id = 'a' + Math.random().toString(36).slice(2, 8); } while (this.get(id));
    const a = { id, label: label || `Профиль ${n}`, color: COLORS[(c.accounts.length) % COLORS.length], auto: !label, draft: true };
    c.accounts.push(a); this.save();
    return a;
  }
  rename(id, label) { const a = this.get(id); if (a && label) { a.label = String(label).slice(0, 60); a.auto = false; this.save(); } return a; }
  /** Вошли - аккаунт настоящий: имя по почте Google (если не переименован), аватарка. */
  confirm(id, google, extra = {}) {
    const a = this.get(id); if (!a) return null;
    a.draft = false;
    if (extra.method && !a.method) a.method = extra.method;
    if (google && google.length && !a.method) a.method = 'google';
    if (extra.who) { if (a.auto) { a.label = extra.who; a.auto = false; } if (/@/.test(extra.who)) a.email = extra.who; }
    const g = (google || [])[0];
    if (g) { if (a.auto) { a.label = g.email; a.auto = false; } a.email = g.email; if (g.photoData) a.photo = g.photoData; }
    this.save();
    return a;
  }
  /** Удалить аккаунт из программы (профиль браузера - на диске, в корзину не идёт: папку убирает main). */
  remove(id) {
    if (id === 'main') return false;
    const c = this.cfg();
    c.accounts = c.accounts.filter((a) => a.id !== id);
    for (const s of Object.keys(c.siteAccounts)) c.siteAccounts[s] = c.siteAccounts[s].filter((x) => x !== id);
    for (const s of Object.keys(c.activeAcc)) if (c.activeAcc[s] === id) delete c.activeAcc[s];
    this.save();
    return true;
  }

  /** Аккаунты, вошедшие на сайт, по порядку (первый - основной у сайта, если не выбран другой). */
  ofSite(site) { const ids = (this.cfg().siteAccounts || {})[site] || []; return ids.filter((id) => this.get(id)); }
  isLogged(site, id) { return this.ofSite(site).includes(id); }
  /** Каким аккаунтом открыт сайт и думает бот в первую очередь. */
  active(site) {
    const on = this.ofSite(site), a = (this.cfg().activeAcc || {})[site];
    return a && this.get(a) ? a : on[0] || 'main';
  }
  setActive(site, id) { if (this.get(id)) { this.cfg().activeAcc[site] = id; this.save(); } }
  markLogged(site, id, on = true) {
    const c = this.cfg(), arr = c.siteAccounts[site] = (c.siteAccounts[site] || []).filter((x) => x !== id);
    if (on) arr.push(id);
    if (!arr.length) delete c.siteAccounts[site];
    this.save();
  }

  /** Сессия окна сайта: у «Основного» прежняя (входы до аккаунтов), у остальных - своя. */
  part(site, id) { return id === 'main' ? 'persist:' + site : `persist:${site}~${id}`; }
  /** Ключ окна сайта в программе: сайт у «Основного», сайт~аккаунт у остальных. */
  key(site, id) { return id === 'main' ? site : `${site}~${id}`; }
  /** Постоянный профиль браузера аккаунта - сюда входят в Google и на сайты, его никто не удаляет. */
  profileDir(id) { const d = path.join(this.dir, 'accounts', id, 'browser'); fs.mkdirSync(d, { recursive: true }); return d; }
  limitPolicy() { return this.cfg().limitPolicy || 'account'; }
  setLimitPolicy(p) { if (['account', 'site'].includes(p)) { this.cfg().limitPolicy = p; this.save(); } }
}

module.exports = { Accounts };
