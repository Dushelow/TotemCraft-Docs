// Окно входа поверх сайта (login-overlay.html): main.js присылает сайт, снимок страницы и логотип, кнопки уходят
// обратно в main.js через login-overlay-preload.js.
const $ = (id) => document.getElementById(id);
let site = '', name = '';
const busy = (on, text) => {
  $('login').disabled = on;
  if (on) $('login').innerHTML = '<span class="spin"></span>Войдите в открывшемся браузере'; else paintLogin();
  if (text !== undefined) { $('status').textContent = text; $('status').className = ''; }
};
// картинка готова к показу (раскодирована), но не дольше 150 мс - иначе показываем без неё
const ready = (src) => new Promise((ok) => { if (!src) return ok(null); const img = new Image(); img.alt = ''; img.src = src; const t = setTimeout(() => ok(null), 150); img.decode().then(() => { clearTimeout(t); ok(img); }, () => { clearTimeout(t); ok(null); }); });
let showSeq = 0;
window.overlay.onShow(async (d) => {
  const seq = ++showSeq;
  site = d.site; name = d.name;
  const [shotImg, logoImg] = await Promise.all([ready(d.shot), $('logo').dataset.src === d.icon ? null : ready(d.icon)]);
  if (seq !== showSeq) return;   // пришёл более новый показ
  if (d.shot && shotImg) $('shot').style.backgroundImage = `url("${d.shot}")`;
  $('title').textContent = `Войдите в ${name}`;
  const logo = $('logo');
  if (!d.keepStatus && !logoImg && logo.dataset.src !== d.icon) { logo.textContent = name.slice(0, 1).toUpperCase(); logo.className = 'logo'; logo.dataset.src = ''; }
  if (logoImg) placeLogo(logo, d.icon, logoImg);
  if (!d.keepStatus) { busy(false, ''); showBrowser(); }   // браузер могли сменить в «Мозгах»
  if (d.accs) paintAccs(d.accs);
  document.querySelector('.card').classList.remove('blank'); $('shot').classList.remove('blank');
});
// окно спрятано (переключили на сайт со входом) - очистить, чтобы при следующем показе не мелькнул прошлый сайт
window.overlay.onHide(() => { showSeq++; document.querySelector('.card').classList.add('blank'); $('shot').classList.add('blank'); $('shot').style.backgroundImage = ''; });
// Логотип: смотрим саму картинку. Углы непрозрачные - у логотипа свой фон, показываем как есть во всю плитку.
// Прозрачный - подложка по яркости рисунка: тёмный рисунок на светлой, светлый на тёмной (28.11: чёрный квадрат
// на белой подложке выглядел уродливо).
function placeLogo(logo, src, img) {
  // Логотип выравнивается по самому рисунку: прозрачные поля вокруг срезаются, рисунок ставится ровно по центру
  // (28.11: часть логотипов стояла криво, круглые обрезались - картинки с полями разной ширины, растянутые cover).
  let kind = 'glyph', light = false, out = src;
  try {
    const n = 128, c = document.createElement('canvas'); c.width = c.height = n;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, n, n);
    const px = g.getImageData(0, 0, n, n).data, a = (x, y) => px[(y * n + x) * 4 + 3];
    let x0 = n, y0 = n, x1 = -1, y1 = -1, op = 0, sum = 0, cnt = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const k = (y * n + x) * 4;
      if (px[k + 3] > 72) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (px[k + 3] > 200) op++;
      if (px[k + 3] > 128) { sum += 0.2126 * px[k] + 0.7152 * px[k + 1] + 0.0722 * px[k + 2]; cnt++; }
    }
    if (x1 < 0) throw 0;
    const w = x1 - x0 + 1, h = y1 - y0 + 1, side = Math.max(w, h);
    const corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].every(([x, y]) => a(x, y) > 230);
    // свой фон: квадрат без прозрачности (как есть, во всю плитку) или залитая фигура - круг, скруглённый квадрат
    kind = corners ? 'square' : op / (w * h) > 0.72 ? 'shape' : 'glyph';
    light = kind === 'glyph' && cnt > 0 && sum / cnt < 110;   // тёмный рисунок без фона - на светлую подложку
    const S = 112, pad = kind === 'glyph' ? 0.2 : 0;           // у рисунка без фона - поля, у фигуры - нет
    const o = document.createElement('canvas'); o.width = o.height = S;
    const sc = (S * (1 - 2 * pad)) / side, iw = img.naturalWidth / n, ih = img.naturalHeight / n;
    o.getContext('2d').drawImage(img, x0 * iw, y0 * ih, w * iw, h * ih, (S - w * sc) / 2, (S - h * sc) / 2, w * sc, h * sc);
    out = o.toDataURL('image/png');
  } catch {}
  const im = new Image(); im.alt = ''; im.src = out;
  logo.className = 'logo ' + kind + (light ? ' light' : '');
  logo.dataset.src = src; logo.replaceChildren(im);
}
window.overlay.onStatus((t) => {
  $('status').textContent = t;
  $('status').className = /не вышло|ошибка|нужен вход/i.test(t) ? 'bad' : /готово|вошёл/i.test(t) ? 'ok' : '';
});
let accsNow = [];
// Аккаунты, которых на сайте ещё нет: «войти как» (у них свой браузер со входом в Google - на сайте только выбрать
// аккаунт). Есть такие - главная кнопка становится «Новый аккаунт», нет - «Войти через <браузер>» (новичок).
function paintAccs(list) {
  accsNow = list;
  const E = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  $('accs').innerHTML = list.map((a) => `<button class="acc" data-acc="${E(a.id)}"><span class="av" style="background:${E(a.color)}">${E((a.label || '?')[0].toUpperCase())}</span><span class="tx">Войти как ${E(a.label)}<span class="sub">${a.sites ? `уже вошёл на ${a.sites} ${a.sites === 1 ? 'сайте' : 'сайтах'}` : 'ещё нигде не входил'}</span></span></button>`).join('');
  $('login').className = list.length ? 'ghost' : 'pri';
  if (!$('login').disabled) paintLogin();
}
async function doLogin(id) {
  busy(true, '');
  try { const r = await window.overlay.login(site, id); if (r && r.ok === false) busy(false); } catch (e) { busy(false, 'не вышло: ' + e.message); }
  busy(false);
}
$('login').onclick = () => doLogin(accsNow.length ? 'new' : '');
$('accs').onclick = (e) => { const b = e.target.closest('[data-acc]'); if (b) doLogin(b.dataset.acc); };

// главная кнопка называет браузер; «Другой браузер» - своё меню (как в «Мозгах»)
let br = { list: [], current: '' };
function paintLogin() { $('login').textContent = accsNow.length ? 'Новый аккаунт' : br.short ? `Войти через ${br.short}` : 'Войти через браузер'; }
async function showBrowser(r) { br = r || await window.overlay.browsers(); if (!$('login').disabled) paintLogin(); }
function menu(open) {
  const m = $('menu');
  if (!open) { m.hidden = true; return; }
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const check = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  m.innerHTML = br.list.map((x) => `<button role="menuitemradio" aria-checked="${x.exe === br.current}" class="${x.exe === br.current ? 'on' : ''}" data-exe="${esc(x.exe)}"><span>${esc(x.name)}</span>${x.exe === br.current ? check : ''}</button>`).join('')
    + (br.list.length ? '<hr>' : '') + '<button role="menuitem" class="mu" data-pick="1">Указать другой...</button>';
  m.hidden = false;
}
$('browser').onclick = (e) => { e.stopPropagation(); menu($('menu').hidden); };
$('browser').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); menu($('menu').hidden); } };
$('menu').onclick = async (e) => {
  const it = e.target.closest('button'); if (!it) return;
  e.stopPropagation(); menu(false);
  showBrowser(it.dataset.pick ? await window.overlay.browserPick() : await window.overlay.browserSet(it.dataset.exe));
};
window.overlay.onBrowserChanged((r) => showBrowser(r));   // сменили в «Мозгах»
document.addEventListener('click', () => menu(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') menu(false); });
showBrowser();
