/* Онлайн-карта TotemCraft для посетителей: поиск, места, заявки, маршруты, «Где я». Подключает map.php.
   Картинки мира рисует Overviewer (/livemap/), всё остальное здесь. В админ-панели (map?embed=1) работает прежняя карта, map-ui.js.
   Устройство, решения и проверки: docs/network and proxy/Online Map.md */
(function () {
'use strict';
var CFG = window.TC_MAP;
/* Вход игроков (login.js). Нет его или серверной части: карта работает без «Где я» */
var Who = window.tcWho || { me: function () { return null; }, seen: function () { return []; }, down: function () { return false; }, on: function () { return function () {}; }, watch: function () { return function () {}; } };

/* ---------- Помощники ---------- */
function el(tag, props, kids) { var e = document.createElement(tag); Object.keys(props || {}).forEach(function (k) { if (k === 'on') Object.keys(props.on).forEach(function (n) { e.addEventListener(n, props.on[n]); }); else if (k.indexOf('-') > 0) e.setAttribute(k, props[k]); else if (k === 'style') e.style.cssText = props.style; else e[k] = props[k]; }); [].concat(kids === undefined ? [] : kids).forEach(function (c) { if (c !== null) e.appendChild(typeof c === 'object' ? c : document.createTextNode(c)); }); return e; }
function num(n) { var s = String(n).split('.'); return s[0].replace(/\B(?=(\d{3})+$)/g, '\u00a0') + (s[1] ? ',' + s[1] : ''); }
function word(n, a, b, c) { var x = n % 100, y = n % 10; return x > 10 && x < 20 ? c : y === 1 ? a : y > 1 && y < 5 ? b : c; }
function copy(t, done) { function old() { var a = el('textarea', { value: t, style: 'position:fixed;opacity:0' }); document.body.appendChild(a); a.select(); var ok = document.execCommand('copy'); a.remove(); toast(ok ? done : 'Не скопировалось, выделите текст сами'); } if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t).then(function () { toast(done); }, old); else old(); }
function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem('tcm-' + k)); localStorage.setItem('tcm-' + k, JSON.stringify(v)); } catch (e) { return null; } }
function px(x, y, z) { return [393216 + 12 * (x - z), 396966 + 6 * (x + z) - 12 * y]; }
function world(p, y) { var u = (p[0] - 393216) / 12, v = (p[1] - 396966 + 12 * (y || 64)) / 6; return [Math.round((u + v) / 2), Math.round((v - u) / 2)]; }
var toastTimer; function toast(t) { var e = document.querySelector('.tc-toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { e.classList.remove('on'); }, Math.max(2200, t.length * 65)); }
  function parseCoords(s) {
    var nether = /the_nether/.test(s), tp = /\btp\b/.test(s);
    s = s.replace(/−/g, '-').replace(/^.*\btp\s+@s\s+/, '').trim();
    if (!/^(?:[xyzхуз]{0,3}\s*[:=]?\s*-?\d{1,6}(?:\.\d+)?(?:[\s,;\/]+|$)){2,5}$/i.test(s)) return null;
    var n = s.match(/-?\d+(?:\.\d+)?/g).map(Number).map(Math.floor);
    if (n.length > 3 && !tp) return null;
    var c = n.length === 2 ? { x: n[0], y: 64, z: n[1] } : { x: n[0], y: Math.max(-64, Math.min(320, n[1])), z: n[2] };
    if (nether) c = { x: c.x * 8, y: 64, z: c.z * 8 };
    return c;
  }

/* ---------- Движок: куски карты, перетаскивание, масштаб, метки и линии. Точки в единицах самого крупного масштаба Overviewer ---------- */
function TMap(box, opt) {
  opt = opt || {}; box.classList.add('mp'); var me = this, L = el('div', { className: 'mp-l' }), T = el('div', { className: 'mp-l' }), NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), P = el('div', { className: 'mp-p' }), base = el('div', { className: 'mp-b' }), pins = [], lines = [], tiles = {}, sheets = {}, raf = 0;
  svg.setAttribute('class', 'ln'); L.appendChild(base);
  function url(z, x, y) { var u = ''; for (var n = z - 1; n >= 0; n--) u += '/' + ((x >> n & 1) + 2 * (y >> n & 1)); return opt.tiles + u + opt.ext; }
  /* Дальний край мира: над землёй картинка залита фоном. Вырезаем его по точкам один раз при загрузке, и за деревьями и горами видно космос (map-air.js) */
  box.tile = url; function put(t, z, x, y, under) { // under: крупная картинка под чёткой, её край чуть подрезаем, чтобы не выглядывал размытым
    var S = 384 * Math.pow(2, 11 - z), tip = px(-10000, 64, -10000), X = x * S - tip[0], far = Math.max(Math.abs(X), Math.abs(X + S)), u = url(z, x, y); t.at = [z, x, y]; // номер и адрес нужны живой карте (map-world.js)
    /* Ближние и боковые края тоже режем в самой картинке: резать весь слой на каждом кадре дорого */
    var low = px(10000, 0, 10000)[1] - 20, wide = 24e4 - 1728, near = Math.max(0, X, -X - S), rim = y * S <= tip[1] + far / 2 + 1000, cut = far > wide || (y + 1) * S > low - far / 2;
    if (near >= wide || y * S >= low - near / 2) { setTimeout(function () { t.dispatchEvent(new Event('error')); }); return; }
    if (!rim && !cut || !t.addEventListener) { t.src = u; return; }
    var i = new Image(); if (t.fetchPriority) i.fetchPriority = t.fetchPriority; t.wait = i;
    i.onerror = function () { t.dispatchEvent(new Event('error')); };
    i.onload = function () {
      if (t.wait !== i) return; var n = i.naturalWidth, c = document.createElement('canvas'), q, m; c.width = c.height = n; q = c.getContext('2d', { willReadFrequently: true }); q.drawImage(i, 0, 0);
      if (rim) { m = q.getImageData(0, 0, n, n); var a = m.data, top = [];
      for (var j = 0; j < n; j++) { var end = Math.min(n, Math.ceil((tip[1] + Math.abs(X + (j + .5) * S / n) / 2 + 1000 - y * S) * n / S)); for (var h = 0; h < end; h++) { var o = (h * n + j) * 4; if (Math.max(Math.abs(a[o] - 26), Math.abs(a[o + 1] - 26), Math.abs(a[o + 2] - 26)) > 16) break; } top[j] = Math.max(0, h); }
      for (j = 0; j < n; j++) { h = under && top[j] ? Math.min(n, Math.max(top[j], top[j - 1] || 0, top[j + 1] || 0) + 1) : top[j]; while (h-- > 0) a[(h * n + j) * 4 + 3] = 0; }
      q.putImageData(m, 0, 0); }
      if (cut) { var e = n / S, v = under ? 1 : 0; q.globalCompositeOperation = 'destination-in'; q.setTransform(e, 0, 0, e, -X * e, -y * S * e - v); q.beginPath(); q.moveTo(-wide, tip[1] - 1e5); q.lineTo(wide, tip[1] - 1e5); q.lineTo(wide, low - wide / 2); q.lineTo(0, low); q.lineTo(-wide, low - wide / 2); q.fill(); }
      c.toBlob(function (b) { if (t.wait !== i || !b) return; var l = URL.createObjectURL(b); if (rim) t.dataset.rim = 1; t.addEventListener('load', function () { URL.revokeObjectURL(l); }, { once: true }); t.src = l; });
    }; i.src = u;
  }
  /* Подложка: весь мир крупными кусками, всегда под картой. Пока грузится чёткое, видно её, а не пустоту */
  for (var bx = 1; bx <= 6; bx++) for (var by = 2; by <= 5; by++) base.appendChild(el('img', { alt: '', style: 'opacity:0;left:' + bx * 12.5 + '%;top:' + by * 12.5 + '%', on: { load: function () { this.style.opacity = 1; }, error: function () { this.remove(); } } })), put(base.lastChild, 3, bx, by, true); /* за краем мира картинок нет: оставляем пусто */ [L, T, svg, P].forEach(function (e) { box.appendChild(e); });
  /* Размер экрана помним: каждый вопрос браузеру посреди кадра заставляет его заново считать страницу */
  var BW = 0, BH = 0; function measure() { BW = box.clientWidth; BH = box.clientHeight; } measure();
  me.s = [0, 0]; me.c = opt.c || [393216, 396198]; me.z = opt.z === undefined ? 2.4 : opt.z; var MIN = 1.6, MAX = 10;
  function k() { return Math.pow(2, me.z - 11); }
  me.screen = function (p) { return [(p[0] - me.c[0]) * k() + BW / 2, (p[1] - me.c[1]) * k() + BH / 2]; };
  me.at = function (sx, sy) { return [(sx - BW / 2) / k() + me.c[0], (sy - BH / 2) / k() + me.c[1]]; };
  var lastZ, turned = -1e4, still = 0, from = null, full = true, homeZ, size = ''; function snap(v) { var d = window.devicePixelRatio || 1; return Math.round(v * d) / d; }
  /* Перетаскивание: слои сдвигаются целиком, это делает видеокарта. Картинки, метки и линии расставляются заново, только когда сдвинулись дальше запаса STEP */
  function rest() { goal = null; me.draw(); }
  var STEP = 96, cover = null, scaled = false; function slide() {
    if (full || !from || size !== BW + '_' + BH) return false; var s = Math.pow(2, me.z - homeZ);
    if (me.z !== homeZ) { /* щипок или перелёт: слои растягиваются, метки остаются своего размера. Вышли за нарисованное или масштаб ушёл далеко: рисуем заново */
      var a = me.at(0, 0), b = me.at(BW, BH); if (s < .7 || s > 1.38 || a[0] < cover[0] || a[1] < cover[1] || b[0] > cover[2] || b[1] > cover[3]) return false;
      if (me.z !== lastZ) { lastZ = me.z; turned = performance.now(); clearTimeout(still); still = setTimeout(rest, 130); }
      scaled = true; me.s = [0, 0]; shift(s); setPins(); return true;
    }
    if (scaled) return false; var o = me.screen([0, 0]), dx = snap(o[0] - from[0]), dy = snap(o[1] - from[1]); if (Math.abs(dx) > STEP || Math.abs(dy) > STEP) return false;
    me.s = [dx, dy]; shift(1); return true;
  }
  /* Метку двигает видеокарта: через left и top браузер раскладывал бы и рисовал все метки заново в каждом кадре */
  function pin(n, x, y) { n.e.xy = [x, y]; n.e.style.translate = snap(x) + 'px ' + snap(y) + 'px'; }
  function setPins() { var w = BW, h = BH, q = k(); /* размер экрана читаем один раз: если читать между сдвигами меток, браузер пересчитывает страницу на каждую метку */ pins.forEach(function (n) { var p = [(n.p[0] - me.c[0]) * q + w / 2, (n.p[1] - me.c[1]) * q + h / 2]; var d = p[0] < -90 - STEP || p[1] < -10 - STEP || p[0] > w + 90 + STEP || p[1] > h + 40 + STEP || (n.min && me.z < n.min) ? 'none' : ''; if (!d || n.d !== d) pin(n, p[0], p[1] - 5); if (n.d !== d) { n.d = d; n.e.style.display = d; } }); }
  /* Крупные размытые картинки под чёткими не видно, а рисовать их стоит столько же: прячем, пока чёткие закрывают весь экран. Прозрачностью, а не visibility: так они готовы вернуться в тот же кадр */
  function void_(x, y, S) { var X = Math.max(0, x - 393216, 393216 - x - S), Y = Math.max(0, y - 396198, 396198 - y - S); return X / 24e4 + Y / 121600 > 1.02; } /* за краем мира картинок нет и ждать их незачем */
  function cull() {
    var a = me.at(-2, -2), b = me.at(BW + 2, BH + 2), top = 0; Object.keys(sheets).forEach(function (lv) {
      var S = sheets[lv].S; if (+lv < top) return; for (var x = Math.floor(a[0] / S); x <= b[0] / S; x++) for (var y = Math.floor(a[1] / S); y <= b[1] / S; y++) { var t = tiles[lv + '_' + x + '_' + y]; if (void_(x * S, y * S, S)) continue; if (!t || !t.dataset.ok || t.dataset.none) return; } top = +lv;
    });
    function see(e, on) { if (e.dim !== !on) { e.dim = !on; e.style.opacity = on ? '' : 0; } } see(base, !top); Object.keys(sheets).forEach(function (lv) { see(sheets[lv].e, +lv >= top); });
  }
  function shift(s) {
    var o = me.screen([0, 0]), sc = s === 1 ? '' : ' scale(' + s + ')', q = k(), going = performance.now() - turned < 120, X = going ? o[0] : snap(o[0]), Y = going ? o[1] : snap(o[1]);
    /* Каждый масштаб картинок лежит на своём листе в родном размере: листы только двигает и растягивает видеокарта, сами картинки больше не раскладываются и не рисуются заново */
    function place(e, x, y, u) { e.style.transform = 'translate3d(' + (X + x * q) + 'px,' + (Y + y * q) + 'px,0) scale(' + u * q + ')'; } place(base, 0, 0, 256);
    Object.keys(sheets).forEach(function (lv) { var h = sheets[lv]; place(h.e, h.x * h.S, h.y * h.S, h.S / 384); }); cull();
    P.style.transform = 'translate3d(' + me.s[0] + 'px,' + me.s[1] + 'px,0)'; svg.style.transform = s === 1 ? P.style.transform : 'translate3d(' + (o[0] - s * from[0]) + 'px,' + (o[1] - s * from[1]) + 'px,0)' + sc;
    box.view = { x: o[0], y: o[1], k: q, w: BW, h: BH, s: s, zoom: going }; if (box.onview) box.onview();
  }
  function draw() {
    raf = 0; if (!BW) measure(); var w = BW, h = BH, q = k(); if (!w) return;
    me.c[0] = Math.max(153216, Math.min(633216, me.c[0])); me.c[1] = Math.max(274598, Math.min(517798, me.c[1])); if (slide()) return; full = scaled = false; me.s = [0, 0]; size = w + '_' + h;
    var o = me.screen([0, 0]), going = me.z !== lastZ && lastZ !== undefined, M = going ? Math.max(w, h) * .23 : STEP + 32; from = o; homeZ = me.z;
    var tz = Math.max(0, Math.min(11, Math.ceil(me.z - .35))), seen = {}, a = me.at(-M, -M), b = me.at(w + M, h + M); cover = [a[0], a[1], b[0], b[1]];
    /* Сначала вид в четыре раза крупнее: его картинок две-четыре, приходят сразу и видно, что где. Поверх ложится чёткий, но только когда масштаб остановился: иначе колесо запрашивает картинки всех масштабов по пути */
    var now = performance.now(); if (me.z !== lastZ) { turned = lastZ === undefined ? -1e4 : now; lastZ = me.z; clearTimeout(still); still = setTimeout(rest, 130); }
    /* Масштаб едет к известной цели: чёткие картинки цели просим сразу, к концу движения они уже на месте */
    var jobs = [[tz - 2, a, b]]; if (goal) { var gk = Math.pow(2, goal.z - 11), gz = Math.max(0, Math.min(11, Math.ceil(goal.z - .35))), gx = (w / 2 + STEP + 32) / gk, gy = (h / 2 + STEP + 32) / gk; jobs.push([gz, [goal.c[0] - gx, goal.c[1] - gy], [goal.c[0] + gx, goal.c[1] + gy]]); } else if (now - turned >= 120) jobs.push([tz, a, b]);
    jobs.forEach(function (job) { var lv = job[0], a = job[1], b = job[2];
      var S = 384 * Math.pow(2, 11 - lv); if (lv > 3) for (var x = Math.floor(a[0] / S); x <= b[0] / S; x++) for (var y = Math.floor(a[1] / S); y <= b[1] / S; y++) {
        var id = lv + '_' + x + '_' + y, t = tiles[id]; seen[id] = 1;
        if (!t) { t = tiles[id] = el('img', { alt: '', style: 'opacity:0', on: { load: function () { this.dataset.ok = 1; this.style.opacity = 1; cull(); clearTimeout(clean); clean = setTimeout(sweep, 250); }, error: function () { this.dataset.ok = this.dataset.none = 1; } } }); var rough = job === jobs[0]; if (rough) t.fetchPriority = 'high'; put(t, lv, x, y, rough); var h = sheets[lv]; if (!h) { h = sheets[lv] = { e: el('div', { className: 'mp-v', style: 'z-index:' + lv }), S: S, x: x, y: y }; T.appendChild(h.e); } t.style.zIndex = lv; t.style.left = (x - h.x) * 384 + 'px'; t.style.top = (y - h.y) * 384 + 'px'; h.e.appendChild(t); }
      }
    });
    /* Проскочили масштаб или место, а картинка ещё в пути: отменяем, чтобы не задерживала нужные */
    Object.keys(tiles).forEach(function (id) { var t = tiles[id]; if (!seen[id] && !t.dataset.ok) { if (t.wait) { t.wait.onload = null; t.wait.src = 'data:,'; t.wait = null; } t.src = 'data:,'; t.remove(); delete tiles[id]; } });
    Object.keys(tiles).forEach(function (id) { var t = tiles[id], on = seen[id] ? '1' : ''; if (t.dataset.on !== on) t.dataset.on = on; });
    clearTimeout(clean); clean = setTimeout(sweep, 400);
    setPins();
    shift(1); if (opt.after) opt.after(w, h); svg.textContent = ''; lines.forEach(function (l) {
      if (l.ring) { var g = document.createElementNS(NS, 'polygon'); [['points', l.ring.map(function (p) { return me.screen(p).join(','); }).join(' ')], ['stroke', '#f2c14e'], ['stroke-width', 3], ['stroke-dasharray', '9 7'], ['fill', '#f2c14e'], ['fill-opacity', .13]].forEach(function (z) { g.setAttribute(z[0], z[1]); }); svg.appendChild(g); return; }
      if (l.path) { [['rgba(12,12,13,.6)', l.w + 3], [l.c, l.w]].forEach(function (y) { var g = document.createElementNS(NS, 'polyline'); [['points', l.path.map(function (p) { return me.screen(p).map(Math.round).join(','); }).join(' ')], ['fill', 'none'], ['stroke', y[0]], ['stroke-width', y[1]], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['stroke-dasharray', l.dash || 'none']].forEach(function (z) { g.setAttribute(z[0], z[1]); }); svg.appendChild(g); }); return; }
      var A = me.screen(l[0]), B = me.screen(l[1]), s = l[3]; (s ? [['rgba(12,12,13,.6)', s.w + 3], [l[2], s.w]] : [[l[2] || '#ffd36b', 3]]).forEach(function (y) { // [откуда, куда, цвет, {w: толщина, dash: штрих}], с тёмной обводкой, чтобы читалась на любой земле
        var e = document.createElementNS(NS, 'line'); [['x1', A[0]], ['y1', A[1]], ['x2', B[0]], ['y2', B[1]], ['stroke', y[0]], ['stroke-width', y[1]], ['stroke-linecap', 'round'], ['stroke-dasharray', s ? s.dash || 'none' : '9 7']].forEach(function (z) { e.setAttribute(z[0], z[1]); }); svg.appendChild(e);
      });
    });
  }
  var clean; function sweep() { var wait = performance.now() - turned < 200 || Object.keys(tiles).some(function (i) { return tiles[i].dataset.on && !tiles[i].dataset.ok; }); if (!wait) Object.keys(tiles).forEach(function (i) { if (!tiles[i].dataset.on) { tiles[i].remove(); delete tiles[i]; } }); if (!wait) Object.keys(sheets).forEach(function (lv) { if (!sheets[lv].e.firstChild) { sheets[lv].e.remove(); delete sheets[lv]; } }); }
  me.pan = function () { if (!raf) raf = requestAnimationFrame(draw); }; me.draw = function () { full = true; if (!raf) raf = requestAnimationFrame(draw); };
  me.pin = function (p, text, cls, fn, min) { var e = el('button', { type: 'button', className: 'pin ' + (cls || '') }, text), n = { p: p, e: e, min: min }; e.addEventListener('click', function (v) { v.stopPropagation(); if (fn) fn(v); }); P.appendChild(e); pins.push(n); me.draw(); return n; };
  me.put = function (n) { var p = me.screen(n.p); pin(n, p[0] - me.s[0], p[1] - me.s[1] - 5); }; // сдвинуть одну метку, не перерисовывая карту
  me.drop = function (n) { if (!n) return; n.e.remove(); pins = pins.filter(function (x) { return x !== n; }); }; me.line = function (l) { lines = l; me.draw(); };
  var fly = 0, goal = null; me.stop = function () { cancelAnimationFrame(fly); goal = null; };
  me.fly = function (p, z, ms, done) {
    me.stop(); var c0 = me.c.slice(), z0 = me.z, d = Math.hypot(p[0] - c0[0], p[1] - c0[1]), dip = Math.max(0, Math.min(z0, z) - (11 - Math.log2(Math.max(1, d) / BW * 1.4))), t0 = 0; if (matchMedia('(prefers-reduced-motion: reduce)').matches || !ms) { me.c = p.slice(); me.z = z; me.draw(); if (done) done(); return; }
    fly = requestAnimationFrame(function step(t) { t0 = t0 || t; var u = Math.min(1, (t - t0) / ms), e = u < .5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; me.c = [c0[0] + (p[0] - c0[0]) * e, c0[1] + (p[1] - c0[1]) * e]; me.z = z0 + (z - z0) * e - Math.sin(Math.PI * u) * dip; draw(); if (u < 1) fly = requestAnimationFrame(step); else if (done) done(); });
  };
  me.fit = function (a, b) { var w = Math.abs(a[0] - b[0]) + 1, h = Math.abs(a[1] - b[1]) + 1, z = 11 + Math.log2(Math.min((BW - 120) / w, (BH - 160) / h)); me.fly([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], Math.max(MIN, Math.min(7, z)), 700); };
  function zoom(d, sx, sy) { me.stop(); var p = me.at(sx, sy); me.z = Math.max(MIN, Math.min(MAX, me.z + d)); var q = me.at(sx, sy); me.c = [me.c[0] + p[0] - q[0], me.c[1] + p[1] - q[1]]; me.pan(); }
  /* Колесо, кнопки и двойное нажатие: масштаб плавно едет, точка под курсором стоит на месте */
  function glide(d, sx, sy) {
    var z1 = Math.max(MIN, Math.min(MAX, (goal ? goal.z : me.z) + d)), p = me.at(sx, sy), z0 = me.z, t0 = 0, dx = sx - BW / 2, dy = sy - BH / 2; if (matchMedia('(prefers-reduced-motion: reduce)').matches) { zoom(z1 - me.z, sx, sy); return; } me.stop(); if (Math.abs(z1 - z0) < .001) return;
    function at(z) { var q = Math.pow(2, z - 11); return [p[0] - dx / q, p[1] - dy / q]; } goal = { z: z1, c: at(z1) }; full = true;
    fly = requestAnimationFrame(function step(t) { t0 = t0 || t - 16; var u = Math.min(1, (t - t0) / 260), e = 1 - Math.pow(1 - u, 3); me.z = u < 1 ? z0 + (z1 - z0) * e : z1; me.c = at(me.z); draw(); if (u < 1) fly = requestAnimationFrame(step); });
  }
  box.addEventListener('wheel', function (e) { e.preventDefault(); var r = box.getBoundingClientRect(); glide(Math.max(-.5, Math.min(.5, -e.deltaY * (e.deltaMode ? 33 : 1) / (e.ctrlKey ? 40 : 200))), e.clientX - r.left, e.clientY - r.top); if (opt.moved) opt.moved(); }, { passive: false });
  var pt = {}, moved = 0, gap = 0, wait = 0, undo = null; box.addEventListener('pointerdown', function (e) { if (e.button || e.target.closest('button,.tour')) return; me.stop(); pt[e.pointerId] = [e.clientX, e.clientY]; if (Object.keys(pt).length === 1) moved = 0; gap = 0; try { box.setPointerCapture(e.pointerId); } catch (x) {} });
  box.addEventListener('pointermove', function (e) { var o = pt[e.pointerId]; if (!o) return; var ids = Object.keys(pt), n = [e.clientX, e.clientY], dx = n[0] - o[0], dy = n[1] - o[1]; pt[e.pointerId] = n; moved += Math.abs(dx) + Math.abs(dy); if (moved > 5) box.classList.add('drag'); me.c = [me.c[0] - dx / ids.length / k(), me.c[1] - dy / ids.length / k()]; if (ids.length === 2) { var a = pt[ids[0]], b = pt[ids[1]], g = Math.hypot(a[0] - b[0], a[1] - b[1]), r = box.getBoundingClientRect(); if (gap) zoom(Math.log2(g / gap), (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top); gap = g; } me.pan(); if (moved > 5 && opt.moved) opt.moved(); });
  function up(e) { if (!pt[e.pointerId]) return; delete pt[e.pointerId]; gap = 0; box.classList.remove('drag'); if (e.type === 'pointerup' && moved < 6 && opt.click) { var r = box.getBoundingClientRect(); if (!opt.dbl) { opt.click(me.at(e.clientX - r.left, e.clientY - r.top)); return; } var sx = e.clientX - r.left, sy = e.clientY - r.top, p = me.at(sx, sy); if (wait) { clearTimeout(wait); wait = 0; if (undo) undo(); undo = null; glide(1, sx, sy); return; } undo = opt.now ? opt.now(p, e.pointerType) : null; wait = setTimeout(function () { wait = 0; if (!undo) opt.click(p, e.pointerType); undo = null; }, 230); } } // двойное нажатие приближает, как на живой карте
  box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
  box.appendChild(el('div', { className: 'mp-z' }, [['+', 'Приблизить', 1], ['−', 'Отдалить', -1]].map(function (b) { return el('button', { type: 'button', title: b[1], 'aria-label': b[1], on: { click: function () { glide(b[2], BW / 2, BH / 2); if (opt.moved) opt.moved(); } } }, b[0]); })));
  new ResizeObserver(function () { measure(); me.draw(); }).observe(box); me.draw();
}

/* ---------- Пеший путь ---------- */
/* Путь пешком и на лодке с учётом воды и гор. Данные land.bin собирает land.py: клетка 32 на 32 блока, байт на клетку: старшие 2 бита сколько воды (0-3), младшие 6 высота по 4 блока от Y 40.
   Скорости в блоках за секунду: бег 5,6; лодка по воде 8. Подъём на блок стоит 0,4 с, спуск 0,1 с, сесть в лодку или выйти 4 с. Поиск A*, потом лишние изгибы выпрямляются, если прямая не дольше */
var Land = (function () {
  var N = 625, S = 32, E0 = 10000, W = null, H = null, memo = {}, WALK = 1 / 5.6, ROW = 1 / 8, UP = .4, DOWN = .1, BOARD = 4;
  function load(buf) { var s = new Uint8Array(buf), n = s.length; if (n !== N * N) return; W = new Float32Array(n); H = new Float32Array(n); for (var i = 0; i < n; i++) { var c = s[i]; W[i] = (c >> 6) / 3; H[i] = 40 + (c & 63) * 4; } }
  function lim(v) { return Math.max(0, Math.min(N - 1, v)); }
  function cell(x, z) { return lim(Math.floor((z + E0) / S)) * N + lim(Math.floor((x + E0) / S)); }
  function mid(i) { return [i % N * S + S / 2 - E0, Math.floor(i / N) * S + S / 2 - E0]; }
  function step(i, j, d) { var w = (W[i] + W[j]) / 2, h = W[i] > .5 && W[j] > .5 ? 0 : H[j] - H[i]; return d * (w * ROW + (1 - w) * WALK) + (h > 0 ? h * UP : -h * DOWN) + ((W[i] > .5) !== (W[j] > .5) ? BOARD : 0); }
  /* Сколько секунд идти по прямой между двумя точками */
  function straight(p, q) { var d = Math.hypot(p[0] - q[0], p[1] - q[1]), n = Math.max(1, Math.ceil(d / 16)), t = 0, i = cell(p[0], p[1]); for (var k = 1; k <= n; k++) { var j = cell(p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n); t += step(i, j, d / n); i = j; } return t; }
  function search(from, to) {
    var G = new Float32Array(N * N).fill(Infinity), P = new Int32Array(N * N).fill(-1), done = new Uint8Array(N * N), hi = [], hf = [], tx = to % N, tz = Math.floor(to / N);
    function far(i) { return Math.hypot(i % N - tx, Math.floor(i / N) - tz) * S * ROW; }
    function push(i, f) { var k = hi.length; while (k) { var u = k - 1 >> 1; if (hf[u] <= f) break; hi[k] = hi[u]; hf[k] = hf[u]; k = u; } hi[k] = i; hf[k] = f; }
    function pop() { var r = hi[0], i = hi.pop(), f = hf.pop(), n = hi.length, k = 0; if (n) { for (;;) { var c = 2 * k + 1; if (c >= n) break; if (c + 1 < n && hf[c + 1] < hf[c]) c++; if (hf[c] >= f) break; hi[k] = hi[c]; hf[k] = hf[c]; k = c; } hi[k] = i; hf[k] = f; } return r; }
    G[from] = 0; push(from, far(from));
    while (hi.length) {
      var i = pop(); if (i === to) break; if (done[i]) continue; done[i] = 1; var x = i % N, z = (i - x) / N;
      for (var b = -1; b <= 1; b++) for (var a = -1; a <= 1; a++) {
        if (!a && !b || x + a < 0 || z + b < 0 || x + a >= N || z + b >= N) continue; var j = i + b * N + a; if (done[j]) continue;
        var g = G[i] + step(i, j, a && b ? S * 1.41421 : S); if (g < G[j]) { G[j] = g; P[j] = i; push(j, g + far(j)); }
      }
    }
    var way = [to]; while (way[0] !== from) { if (P[way[0]] < 0) return null; way.unshift(P[way[0]]); } return way.map(mid);
  }
  /* Путь: точки, секунды, длина и куски «пешком» и «на лодке» */
  function find(a, b) {
    var id = [a.x, a.z, b.x, b.z].join(); if (memo[id]) return memo[id]; if (!W) return null;
    var R = search(cell(a.x, a.z), cell(b.x, b.z)); if (!R) return null; R[0] = [a.x, a.z]; if (R.length > 1) R[R.length - 1] = [b.x, b.z]; else R.push([b.x, b.z]);
    var C = [0]; for (var i = 1; i < R.length; i++) C.push(C[i - 1] + straight(R[i - 1], R[i])); var keep = [0], todo = [[0, R.length - 1]];
    while (todo.length) { // выпрямляем: прямая не дольше найденного пути, значит изгиб не нужен
      var s = todo.pop(), p = R[s[0]], q = R[s[1]]; if (s[1] - s[0] < 2 || straight(p, q) <= (C[s[1]] - C[s[0]]) * 1.02 + .5) { keep.push(s[1]); continue; }
      var top = -1, m = s[0] + s[1] >> 1, L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; for (var k = s[0] + 1; k < s[1]; k++) { var o = Math.abs((R[k][0] - p[0]) * (q[1] - p[1]) - (R[k][1] - p[1]) * (q[0] - p[0])) / L; if (o > top + .01) { top = o; m = k; } } todo.push([m, s[1]], [s[0], m]);
    }
    var pts = keep.map(function (k) { return R[k]; }), t = 0, len = 0, runs = [];
    for (var n = 1; n < pts.length; n++) {
      var u = pts[n - 1], v = pts[n], d = Math.hypot(v[0] - u[0], v[1] - u[1]), c = Math.max(1, Math.ceil(d / 16)), was = u; t += straight(u, v); len += d;
      for (var e = 1; e <= c; e++) { var y = [u[0] + (v[0] - u[0]) * e / c, u[1] + (v[1] - u[1]) * e / c], wet = W[cell((was[0] + y[0]) / 2, (was[1] + y[1]) / 2)] > .5, r = runs[runs.length - 1]; if (!r || r.wet !== wet) runs.push(r = { wet: wet, d: 0, p: [was] }); r.d += d / c; r.p.push(y); was = y; }
    }
    /* Ручей на пути или мостик не отдельный шаг: короткие куски вливаются в соседние. Для карты порог 90 блоков, для шагов растёт, пока их больше девяти. w: сколько блоков по воде */
    function join(L, min) {
      L = L.map(function (r) { return { wet: r.wet, d: r.d, w: r.w === undefined ? r.wet ? r.d : 0 : r.w, p: r.p }; });
      for (;;) { var low = -1; L.forEach(function (r, i) { if (L.length > 1 && r.d < min && (low < 0 || r.d < L[low].d)) low = i; }); if (low < 0) return L; var f = Math.max(0, low - 1), G = L.slice(f, low + 2), main = L[low ? low - 1 : 1]; L.splice(f, G.length, G.reduce(function (s, r) { return { wet: s.wet, d: s.d + r.d, w: s.w + r.w, p: s.p.concat(s.p.length ? r.p.slice(1) : r.p) }; }, { wet: main.wet, d: 0, w: 0, p: [] })); }
    }
    runs = join(runs, 90); var legs = runs; for (var min = 126; legs.length > 9; min *= 1.4) legs = join(legs, min);
    return memo[id] = { t: t, d: Math.round(len), runs: runs, legs: legs };
  }
  return { load: load, find: find, straight: straight, ready: function () { return !!W; } };
})();

/* ---------- Страница ---------- */
/* Карта: слева столбик кнопок, как на живом сайте (поиск, добавить место), ниже отдельно маленькая кнопка маршрута.
   Панель вырастает из нажатой кнопки. Щелчок по пустому месту ставит точку.
   Механика поиска и маршрута взята из Яндекс Карт (разбор 23.12 в PLAN.md) */
function mapPage(root) {
  var PL = CFG.places.slice(), MINE = 'tcMapMine', my = store('marks2') || [], view = 'idle', cur = null, way = null, field = null, how = null, tmp = [], drop = null, pins = {};
  var mb = el('div'), top = el('div', { className: 'm2-s' }), box = el('div', { className: 'm2-c' }), panel = el('section', { className: 'm2-p', 'aria-label': 'Панель карты' }, [top, box]), rail = el('div', { className: 'm3-n' }), wrap = el('div', { className: 'tcm' }, [mb, panel, rail, el('div', { className: 'tc-toast', role: 'status' }), el('div', { className: 'm3-r', title: 'Север', innerHTML: '<svg width="64" height="44" viewBox="0 0 64 44" aria-hidden="true"><path fill="#f2c14e" d="M43.200 18.400 30 30 26 22z"/><path fill="#85878c" d="M12.800 33.600 30 30 26 22z"/><text x="52" y="19" text-anchor="middle" fill="#f3f1ea" font-family="Roboto-Bold,Arial,sans-serif" font-size="14">С</text></svg>' })]); root.appendChild(wrap);
  var phone = matchMedia('(max-width: 860px)'), calm = matchMedia('(prefers-reduced-motion: reduce)'), draft = {}, opened = false, gone = 0, tall = 0, want = null, kind = null, back = null, full = false, path = [], mine = [], modes = null, menu = el('div', { className: 'm4-m', hidden: true }), ghost = el('div', { className: 'm4-g', hidden: true });
  var KINDS = { start: 'Спавн', city: 'Город', build: 'Постройка', trade: 'Торговля' };
  function dot(k) { return el('i', { className: 'm4-l ' + k }, k === 'a' ? 'А' : 'Б'); }
  function ico(n, s) { return el('span', { className: 'ic-i', innerHTML: tcIcon(n, s || 24) }); }
  /* Значки действий линиями, как в «Как зайти»; значки способов по клеткам, как места на карте */
  var LINE = { edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>', geo: '<path d="M20.500 3.500 3.500 10.600l7.200 2.700 2.700 7.200z"/>', search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>', add: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 6.5v6M9 9.5h6"/>', close: '<path d="m6 6 12 12M18 6 6 18"/>', home: '<path d="M4 11.5 12 4.5l8 7M6.5 10v9.5h11V10"/>', way: '<circle cx="6" cy="19" r="2.6"/><circle cx="18" cy="5" r="2.6"/><path d="M8.6 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.4"/>', copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5v-3a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/>', book: '<path d="M12 6.5C10 5 7 4.5 3 4.5v14c4 0 7 .5 9 2 2-1.5 5-2 9-2v-14c-4 0-7 .5-9 2zM12 6.5v14"/>', link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4L12 5.6M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/>', star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z"/>', bin: '<path d="M4 6.5h16M9 6.5v-3h6v3M6.5 6.5l1 14h9l1-14"/>', back: '<path d="M19.5 12h-15M11 5.5 4.5 12l6.5 6.5"/>', pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.2"/>', right: '<path d="M6.5 20.5V12a3.5 3.5 0 0 1 3.5-3.5h8.5M14 4l4.5 4.5L14 13"/>', left: '<path d="M17.5 20.5V12A3.5 3.5 0 0 0 14 8.5H5.5M10 4 5.5 8.5 10 13"/>', ahead: '<path d="M12 20.5v-16M6.5 10 12 4.5l5.5 5.5"/>', walk: '<circle cx="13.2" cy="3.8" r="1.6"/><path d="M12.6 7.8 11.2 13.5l3.6 2.8 1 5M11.2 13.5 7.8 21M12.6 7.8 8.6 9.8l-.6 3.400M12.6 7.8l2.700 3.400 3.2.8"/>', swap: '<path d="M8 20V4M4 8l4-4 4 4M16 4v16M12 16l4 4 4-4"/>' };
  function line(n) { return el('span', { className: 'm2-i2', innerHTML: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + LINE[n] + '</svg>' }); }
  function act(n, t, fn, cls) { return el('button', { type: 'button', className: 'm2-k ' + (cls || ''), on: { click: fn } }, [line(n), t]); }
  var WING = ['...gddg...', '..ggddgg..', '.gggddggg.', '.ggg..ggg.', 'ggg....ggg', 'ggg....ggg', 'gg......gg', 'gg......gg', 'dg......gd', 'd........d'];
  function MODE(n, s) { if (n !== 'fly') return ico(n === 'nether' ? 'portal' : 'boat', s); var q = ''; WING.forEach(function (r, y) { r.split('').forEach(function (c, x) { if (c !== '.') q += '<rect x="' + x + '" y="' + y + '" width="1.02" height="1.02" fill="' + (c === 'g' ? '#c9c4d8' : '#8d86a3') + '"/>'; }); }); return el('span', { className: 'ic-i', innerHTML: '<svg width="' + s + '" height="' + s + '" viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">' + q + '</svg>' }); }
  function place(p) { return { id: p.id, n: p.name, x: p.x, y: p.y, z: p.z, icon: p.icon, t: p.text, wiki: p.wiki, kind: p.kind, by: p.by, r: p.radius, zoom: p.zoom, pic: p.pic, wait: p.wait, reason: p.reason }; }
  function point(x, z) { return { n: 'Точка на карте', x: x, y: 64, z: z, icon: 'flag', free: true }; }
  function mark(m) { return { n: m[0], x: m[1], y: 64, z: m[2], icon: 'star', my: true }; }
  function at(o) { var p = o.pin || o; return px(p.x, p.y, p.z); } // pin: человек за краем карты, метка стоит на краю
  var SP = place(PL.filter(function (p) { return p.id === 'spawn'; })[0]);
  var DIR = ['юг', 'юго-запад', 'запад', 'северо-запад', 'север', 'северо-восток', 'восток', 'юго-восток'];
  function yaw(a, b) { return Math.round(Math.atan2(a.x - b.x, b.z - a.z) * 180 / Math.PI); } function dir(a, b) { return DIR[(Math.round(yaw(a, b) / 45) + 8) % 8]; } function dist(a, b) { return Math.round(Math.hypot(a.x - b.x, a.z - b.z)); }
  function bl(n) { return num(n) + '\u00a0' + word(n, 'блок', 'блока', 'блоков'); } function xz(x, z) { return ('X\u00a0' + Math.round(x) + '  Z\u00a0' + Math.round(z)).replace(/-/g, '−'); }
  function plain(s) { return s.toLowerCase().replace(/ё/g, 'е'); } var EDGE = 10000, BRINK = EDGE - 100; function outside(c) { return Math.abs(c.x) > EDGE || Math.abs(c.z) > EDGE; }
  function time(s) { var m = Math.round(s / 60); return m < 1 ? 'до 1\u00a0мин' : m < 60 ? m + '\u00a0мин' : Math.floor(m / 60) + '\u00a0ч ' + m % 60 + '\u00a0мин'; }
  /* Тесно: виден главный значок с числом соседей, при приближении они расходятся. Ни одно место не пропадает молча */
  function crowd() {
    var kept = [], ends = view === 'route' && way ? [way.a, way.b].map(function (o) { return o && o.id; }) : [];
    PL.map(function (p, i) { return [cur && view === 'place' && cur.id === p.id ? -1 : p.rank || 9, i, p]; }).sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).forEach(function (r) {
      var n = pins[r[2].id]; if (!n) return; n.more = 0; n.host = null; if (kind && r[2].kind !== kind) { n.e.style.display = 'none'; return; } if (ends.indexOf(r[2].id) >= 0) { n.e.style.display = 'none'; return; }
      var s = map.screen(n.p), near = kept.filter(function (k) { return Math.abs(k.s[0] - s[0]) < 70 && Math.abs(k.s[1] - s[1]) < 58; })[0]; if (near) { near.n.more++; n.host = near.n; n.e.style.display = 'none'; } else kept.push({ n: n, s: s });
    });
    if (kind && kind !== 'my') mine.forEach(function (n) { n.e.style.display = 'none'; });
    var FP = Object.keys(folk).map(function (k) { return folk[k]; }).sort(function (a, b) { return RANK[a.w.rel] - RANK[b.w.rel]; }), stay = [], left = [], whos = view === 'route' && way ? [way.a, way.b].map(function (o) { return o && o.who; }) : []; FP.forEach(function (n) { n.more = 0; n.host = null; if (whos.indexOf(n.w.nick) >= 0) { n.e.style.display = 'none'; return; } var s = map.screen(n.p); if (!n.w.on) { stack(n, []); left.push({ n: n, s: s }); return; } var near = map.z < APART && stay.filter(function (k) { return Math.abs(k.s[0] - s[0]) < 34 && Math.abs(k.s[1] - s[1]) < 40; })[0]; if (near) (near.with = near.with || []).push({ n: n, s: s }); else stay.push({ n: n, s: s }); });
    /* Издалека стоящие рядом складываются в одну метку. Ники видны всегда, лица до четырёх, дальше одно лицо и число */
    stay.forEach(function (k) { var L = (k.with || []).map(function (g) { g.n.host = k.n; g.n.e.style.display = 'none'; return g.n; }); if (L.length >= FACES) k.n.more = L.length; stack(k.n, L); });
    row = map.z < APART ? [] : stay.slice(); fanOut();
    /* «Вы вышли здесь» не прячет тех, кто сейчас в игре: лежит под ними, а если стоят вплотную, отступает вбок */
    left.forEach(function (k) { k.n.e.classList.toggle('by', stay.some(function (f) { return Math.abs(f.s[0] - k.s[0]) < 40 && Math.abs(f.s[1] - k.s[1]) < 44; })); }); stay = stay.concat(left);
    kept.forEach(function (k) { k.n.e.classList.toggle('mu', stay.some(function (f) { return Math.abs(f.s[0] - k.s[0]) < 70 && f.s[1] - k.s[1] > -26 && f.s[1] - k.s[1] < 44; })); }); kept = kept.concat(stay);
    kept.forEach(function (k) { var e = k.n.e.querySelector('.ic-m'); if (!e && k.n.more) e = k.n.e.appendChild(el('span', { className: 'ic-m' })); if (e) { e.hidden = !k.n.more; e.textContent = '+' + k.n.more; } });
  }
  /* n: чья метка, L: кто ещё в ней */
  function stack(n, L) {
    var key = L.map(function (m) { return m.w.nick + m.e.className + m.w.where + !!person(m.w).pin; }).join(); if (n.key === key) return; n.key = key; n.set = L; n.e.style.setProperty('--dx', '0px');
    n.e.querySelectorAll('.pp-2, .pp-b').forEach(function (e) { e.remove(); }); n.e.classList.toggle('duo', L.length > 0); n.e.classList.toggle('many', L.length > 9); var names = n.e.querySelector('.ic-n'), few = L.length < FACES; n.e.style.setProperty('--n', few ? L.length : 0);
    L.forEach(function (m, i) {
      names.appendChild(el('span', { className: 'pp-b', 'data-i': String(i) }, m.e.querySelector('.pp-a').textContent)); if (!few) return;
      var f = m.e.querySelector('.hd:not(.pp-2)').cloneNode(true); f.classList.add('pp-2'); f.classList.toggle('hell', m.w.where === 'nether'); f.dataset.i = i; f.style.setProperty('--i', i + 1); f.style.setProperty('--c', getComputedStyle(m.e).getPropertyValue('--c')); n.e.insertBefore(f, n.e.firstChild);
    });
  }
  /* Вблизи каждый сам по себе. Стоят вплотную: метки раздвигаются в ряд, чтобы лица и ники не закрывали друг друга. Чем ближе карта, тем меньше сдвиг */
  function fanOut() {
    var rest = row.sort(function (a, b) { return a.s[0] - b.s[0] || (a.n.w.nick < b.n.w.nick ? -1 : 1); }); rest.forEach(function (k) { k.w = k.w || k.n.e.offsetWidth || 60; k.x = k.s[0]; });
    for (var again = 0; again < 12; again++) { var ok = true; for (var i = 0; i < rest.length; i++) for (var j = i + 1; j < rest.length; j++) {
      var a = rest[i], b = rest[j], need = (a.w + b.w) / 2 + 6, d = b.x - a.x; if (Math.abs(a.s[1] - b.s[1]) > 58 || Math.abs(d) > need - .5) continue; var m = (need - d) / 2; a.x -= m; b.x += m; ok = false;
    } if (ok) break; }
    rest.forEach(function (k) { k.n.e.style.setProperty('--dx', Math.round(k.x - k.s[0]) + 'px'); });
  }
  var row = [], APART = 7.5, FACES = 4; // ближе этого масштаба игроки не складываются; столько лиц ещё влезает к первому, с пятого человека лицо одно
  var folk = {}, RANK = { me: 0, clan: 1, ally: 2, near: 3, all: 3 }, follow = false, live = null; // люди на карте, раздел «Где я»
  var held = false, map = new TMap(mb, { z: 3.4, tiles: CFG.tiles, ext: CFG.ext, after: function () { crowd(); later(); }, dbl: true, moved: function () { free(); }, now: function (p, by) {
    /* Метка встаёт сразу, не дожидаясь, будет ли второе нажатие. Было двойное: возвращаем как было и приближаем */
    if (Date.now() - (wrap.tcShut || 0) < 600 || held || !menu.hidden) return null;
    if (view === 'list' || view === 'place') { aside(); return function () {}; } /* окошко закрываем сразу, двойное нажатие ещё и приблизит */
    if (by === 'touch' || !(view === 'idle' || view === 'route' && !field)) return null;
    var w = world(p), o = point(w[0], w[1]), was = noted && noted.o; if (outside(o)) return null; note(o); return function () { if (was) note(was); else unnote(); };
  }, click: function (p, by) {
    if (Date.now() - (wrap.tcShut || 0) < 600) return; /* этим нажатием закрыли чат */ if (held) { held = false; return; } if (!menu.hidden) { shut(); return; } var w = world(p), o = point(w[0], w[1]); if (outside(o)) return;
    if (view === 'add' || view === 'route' && field) choose(o, true); else if (view === 'idle' || view === 'route') { if (by !== 'touch') note(o); } else talk() ? hush() : aside(); // левая кнопка ставит только меточку, ничего не открывая; меню и карточка по правой (владелец 23.12), пальцем долгое нажатие
  } });
  function show(p) { var n = map.pin(px(p.x, p.y, p.z), '', 'ic', function () { if (n.more && map.z < 9.5 && !(cur && view === 'place' && cur.id === p.id)) spread(n); else choose(place(p), 'pin'); }, 0); n.e.appendChild(ico(p.icon, 26)); n.e.appendChild(el('span', { className: 'ic-n' }, p.name)); if (p.wait) n.e.classList.add('wt'); pins[p.id] = n; } PL.forEach(show);
  function drawMine() { mine.forEach(map.drop); mine = my.map(function (m) { var n = map.pin(px(m[1], 64, m[2]), '', 'ic my2', function () { choose(mark(m), 'pin'); }); n.e.appendChild(ico('star', 22)); n.e.appendChild(el('span', { className: 'ic-n' }, m[0])); return n; }); } drawMine();
  /* За значком спрятались соседи (+6): нажатие приближает, пока они не разойдутся */
  function spread(n) { var P = PL.filter(function (p) { return pins[p.id].host === n; }).map(function (p) { return pins[p.id].p; }).concat([n.p]), z = map.z; fit(P, 9.6); if (P.length > 1 && map.z === z) map.fly(n.p, Math.min(9.6, z + 1.5), 500); }
  /* Нажали значок на карте: масштаб не трогаем, двигаем, только если его закрыла панель */
  function reveal(o) { var s = map.screen(at(o)); if (phone.matches ? s[1] > wrap.clientHeight - tall - 40 || s[1] < 60 : s[0] < 440) shift(o, map.z, 500); }
  function shift(o, z, ms) { free(); map.fly(aim(at(o), z, true), z, ms); }
  /* Куда поставить середину карты, чтобы точка была видна рядом с открытой панелью */
  function aim(q, z, on) { var k = Math.pow(2, z - 11); return !on ? q : phone.matches ? [q[0], q[1] + tall / 2 / k] : [q[0] - 200 / k, q[1]]; }
  /* Нажали место в списке, метку или землю. Кто выбран, решает открытая панель. Готовый маршрут нажатием по земле не сбить */
  function choose(o, still) {
    if (view === 'add') { draft.x = Math.round(o.x); draft.z = Math.round(o.z); render(); return; }
    if (view === 'route' && field) { put(field, o); return; }
    if (view === 'route' && o.free) return;
    back = view === 'route' ? 'route' : view === 'list' && kind ? 'list' : view === 'place' ? back : null; if (!back) { way = null; kind = null; }
    if (still !== true && !o.who) remember(o); cur = o; view = 'place'; render(); if (o.off && !o.pin) return; if (still === 'pin') reveal(o); else if (!still) shift(o, Math.max(5, Math.min(9.6, 11 + (o.zoom || -2))), 800); // масштаб каждому месту задан в админ-панели
  }
  function put(k, o, still) {
    if (o.off) { toast(o.n + ' ' + o.off + ', маршрут не построить'); return; }
    var other = way[k === 'a' ? 'b' : 'a']; if (other && dist(other, o) < 1) { toast('Это та же самая точка'); return; }
    if (o.id || o.my) remember(o); way[k] = o; how = null; full = false; kind = null; field = !way.a ? 'a' : !way.b ? 'b' : null; field ? render() : route(still);
  }
  function start(a, b) { way = { a: a, b: b }; how = null; full = false; back = kind = null; view = 'route'; field = !a ? 'a' : !b ? 'b' : null; field ? render() : route(); }
  /* Недавнее: последние выбранные места, живёт в браузере. Место, убранное с карты, пропадает и отсюда */
  function remember(o) { var k = o.id ? { id: o.id } : { n: o.my ? o.n : '', x: Math.round(o.x), z: Math.round(o.z) }, s = JSON.stringify(k), list = (store('recent') || []).filter(function (r) { return JSON.stringify(r) !== s; }); store('recent', [k].concat(list).slice(0, 6)); }
  function recent() { return (store('recent') || []).map(function (r) { if (!r.id) return r.n ? my.some(function (m) { return m[0] === r.n && m[1] === r.x && m[2] === r.z; }) ? mark([r.n, r.x, r.z]) : null : point(r.x, r.z); var p = PL.filter(function (p) { return p.id === r.id; })[0]; return p ? place(p) : null; }).filter(Boolean); }
  /* Меточка от левой кнопки: одна на карту, следующее нажатие её переносит, нажатие на неё убирает. Пока выбирают точку маршрута или место, она сама становится этой точкой */
  var noted = null; function unnote() { map.drop(noted); noted = null; }
  function note(o) {
    unnote(); noted = map.pin(at(o), '', 'nt', function () { unnote(); if (view === 'add' || view === 'route' && field) choose(o, true); }); noted.o = o; var fresh = noted.e; fresh.style.pointerEvents = 'none'; setTimeout(function () { fresh.style.pointerEvents = ''; }, 300); /* второе нажатие должно попасть в карту, а не в метку */ noted.e.appendChild(ico('pin', 30)); noted.e.title = xz(o.x, o.z); noted.e.setAttribute('aria-label', 'Метка ' + xz(o.x, o.z) + ', убрать');
  }
  /* Слева открыто что-то одно. Чат всегда в своём углу: пока он раскрыт, панель спрятана, но маршрут и карточка не теряются */
  function talk() { return wrap.classList.contains('ch-open'); } function hush() { wrap.querySelector('.ch-h button').click(); }
  function rb(n, t, v, fn, cls) { return el('button', { type: 'button', className: cls || '', 'aria-label': t, 'data-tip': t, 'data-v': v, innerHTML: '', on: { click: function () { if (talk() && view === v) { hush(); return; } view === v ? close() : fn(); } } }, line(n)); }
  /* Назад на один шаг, как стрелка в панели. Дальше идти некуда: закрыть */
  function step() {
    if (!menu.hidden) shut(); else if (view === 'route' && full) { full = false; route(); } else if (view === 'route' && field && way.a && way.b) { field = kind = null; route(); }
    else if (view === 'place' && back === 'route') { view = 'route'; cur = back = null; route(); } else if (view === 'place' && back === 'list') { view = 'list'; cur = back = null; render(); } else close();
  }
  /* Нажали мимо окошка: оно закрывается целиком. Карточка точки маршрута возвращает к маршруту, чтобы его не потерять */
  function aside() { if (view === 'place' && back === 'route') step(); else close(); }
  function esc(e) { if (e.key === '/' && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) { e.preventDefault(); if (view !== 'list') rail.querySelector('[data-v=list]').click(); } if (e.key !== 'Escape') return; if (talk()) hush(); else if (view !== 'idle' || !menu.hidden) step(); else unnote(); } document.addEventListener('keydown', esc);
  rail.appendChild(el('div', { className: 'm3-g' }, [rb('search', 'Поиск', 'list', function () { cur = way = field = kind = back = null; view = 'list'; render(); }), rb('add', 'Добавить место', 'add', function () { addHere(view === 'place' && cur.free ? cur : null); })]));
  rail.appendChild(rb('way', 'Проложить маршрут', 'route', function () { var to = view === 'place' && cur.id !== 'spawn' ? cur : null; start(base(), to); }, 'm3-w'));
  wrap.appendChild(el('button', { type: 'button', className: 'm3-h', 'aria-label': 'К спавну', title: 'К спавну', on: { click: function () { free(); map.fly(at(SP), 5.4, 700); } } }, line('home')));
  function addHere(o) { if (o) { draft.x = Math.round(o.x); draft.z = Math.round(o.z); } cur = way = field = kind = back = null; view = 'add'; render(); }

  /* Правая кнопка мыши (на телефоне долгое нажатие): маршрут отсюда и сюда без панели */
  wrap.appendChild(menu); function shut() { menu.hidden = true; }
  /* Нажали мимо меню: закрываем в тот же миг. Нажатие по карте на это и ушло, метку оно не ставит */
  function away(e) { if (menu.hidden || menu.contains(e.target) || e.button === 2 && mb.contains(e.target) && !e.target.closest('.mp-z')) return; shut(); if (!e.button && mb.contains(e.target)) wrap.tcShut = Date.now(); } document.addEventListener('pointerdown', away);
  /* Нажали вне карты (шапка сайта): поиск и карточка закрываются, как от нажатия по карте. Маршрут и новое место остаются, их и карта не сбрасывает */
  function outer(e) { if (view === 'list' && Date.now() - (wrap.tcShut || 0) < 50) { close(); return; } /* закрыли чат, а под ним был поиск: не возвращаем */ if (wrap.contains(e.target) || !e.target.closest || e.target.closest('.tc-login, dialog') || Date.now() - (wrap.tcShut || 0) < 600) return; if (view === 'list' || view === 'place') aside(); } document.addEventListener('pointerdown', outer);
  mb.addEventListener('wheel', shut, { passive: true });
  /* Мышью меню открывается в момент нажатия, а не когда кнопку отпустили. Событие contextmenu придёт следом, второй раз не открываем */
  var early = false; mb.addEventListener('pointerdown', function (e) { early = e.button === 2 && e.pointerType === 'mouse'; if (early) context(e); });
  menu.addEventListener('contextmenu', function (e) { e.preventDefault(); early = false; });
  mb.addEventListener('contextmenu', function (e) { e.preventDefault(); if (early) { early = false; return; } context(e); });
  function context(e) {
    if (e.target.closest('.mp-z')) return; held = e.pointerType === 'touch' || e.long; if (held && !menu.hidden) return; var r = mb.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, w = world(map.at(x, y)), hit = PL.filter(function (p) { return pins[p.id].e.contains(e.target); })[0], my3 = !!noted && noted.e.contains(e.target), o = hit ? place(hit) : my3 ? noted.o : point(w[0], w[1]);
    function it(i, t, fn) { return el('button', { type: 'button', className: 'm2-k', on: { click: function () { shut(); if (my3 && t !== 'Скопировать координаты') unnote(); fn(); } } }, [i, t]); }
    menu.textContent = ''; [it(line('pin'), hit ? hit.name : 'Что здесь', function () { view = 'idle'; back = null; choose(o, true); }), it(dot('a'), 'Маршрут отсюда', function () { start(o, way && way.b && dist(way.b, o) > 1 ? way.b : null); }), it(dot('b'), 'Маршрут сюда', function () { var a = way && way.a || base(); start(dist(a, o) > 1 ? a : null, o); }), it(line('copy'), 'Скопировать координаты', function () { copy(Math.round(o.x) + ' ' + Math.round(o.z), 'Координаты скопированы'); }), hit ? null : it(line('add'), 'Добавить место здесь', function () { addHere(o); })].forEach(function (b) { if (b) menu.appendChild(b); });
    menu.hidden = false; menu.style.left = Math.max(8, Math.min(x, r.width - menu.offsetWidth - 8)) + 'px'; menu.style.top = Math.max(8, Math.min(y, r.height - menu.offsetHeight - 8)) + 'px';
  }
  /* Айфон не сообщает о долгом нажатии сам: считаем время */
  var hold = 0, h0 = null; mb.addEventListener('pointerdown', function (e) { held = false; clearTimeout(hold); if (e.pointerType !== 'touch' || !e.isPrimary || e.target.closest('.pt,.mp-z')) return; h0 = [e.clientX, e.clientY]; hold = setTimeout(function () { var v = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: h0[0], clientY: h0[1] }); v.long = true; e.target.dispatchEvent(v); }, 650); });
  ['pointerup', 'pointercancel'].forEach(function (t) { mb.addEventListener(t, function () { clearTimeout(hold); }); }); mb.addEventListener('pointermove', function (e) { if (h0 && Math.hypot(e.clientX - h0[0], e.clientY - h0[1]) > 8) clearTimeout(hold); });
  /* Пока ждём точку, у курсора висит её буква: видно, что поставит нажатие */
  wrap.appendChild(ghost); mb.addEventListener('pointerleave', function () { ghost.hidden = true; });
  mb.addEventListener('pointermove', function (e) { var k = wrap.dataset.pick; ghost.hidden = !k || e.pointerType !== 'mouse'; if (ghost.hidden) return; if (ghost.dataset.k !== k) { ghost.dataset.k = k; ghost.textContent = ''; [k === 'add' ? null : dot(k), k === 'add' ? 'Здесь' : k === 'a' ? 'Отсюда' : 'Сюда'].forEach(function (n) { if (n) ghost.append(n); }); } var r = mb.getBoundingClientRect(); ghost.style.transform = 'translate(' + (e.clientX - r.left + 16) + 'px,' + (e.clientY - r.top + 14) + 'px)'; });
  /* Координаты под курсором, как на живой карте: пишем раз в кадр, за краем мира и на телефоне их нет */
  var coords = el('div', { className: 'tc-coords', hidden: true }), over = el('b'), hell = el('span'), mouse = null; coords.append(over, hell); wrap.appendChild(coords);
  mb.addEventListener('pointerleave', function () { mouse = null; coords.hidden = true; });
  mb.addEventListener('pointermove', function (e) {
    if (e.pointerType !== 'mouse') return; if (!mouse) requestAnimationFrame(function () { if (!mouse) return; var r = mb.getBoundingClientRect(), w = world(map.at(mouse[0] - r.left, mouse[1] - r.top)); mouse = null; coords.hidden = outside({ x: w[0], z: w[1] }); over.textContent = xz(w[0], w[1]); hell.textContent = 'Незер ' + xz(Math.floor(w[0] / 8), Math.floor(w[1] / 8)); }); mouse = [e.clientX, e.clientY];
  });
  window.tcMapRoot = wrap; // сюда встанет чат (map-live.js)
  /* Через Незерхаб: порталы у городов и ветки метро собирает ways.py. Ездят только по метро, крыши Незера в маршрутах нет.
     Сеть из порталов и веток, по ней самый быстрый путь. Скорости в блоках за секунду: бег 5,6; лодка по льду 30 (в теории 40, но разгон и повороты); элитры с ракетами 30.
     Пешком по Незеру вдвое дольше, чем по ровному.
     Игрок ставит портал прямо там, откуда идёт, и второй на выходе (владелец 23.12). Есть готовый портал не дальше NEAR блоков: идём через него. BUILD: сложить рамку, поджечь и перейти */
  var RUN = 5.6, ICE = 30, FLY = 30, NEAR = 400, BUILD = 60, METRO = [], GATES = [], paths = 0; // paths: 0 не просили, 1 грузятся, 2 готово
  /* От Незерхаба прямая ветка есть всегда в каждую из четырёх сторон, до края карты (владелец 23.12). Из ways.json берём остальные: те, что отходят в сторону */
  function gates(WAYS) { var R = EDGE / 8; METRO = [[-R, 0, R, 0], [0, -R, 0, R]].concat(WAYS.metro.filter(function (s) { return (s[1] || s[3]) && (s[0] || s[2]); })); GATES = [{ n: 'Торговая зона', hub: true, o: { x: 0, z: 0 }, u: { x: 0, z: 0 } }].concat(PL.filter(function (p) { return WAYS.portals[p.id]; }).map(function (p) { var w = WAYS.portals[p.id]; return { n: p.name, o: { x: w[0][0], z: w[0][2] }, u: { x: w[1][0], z: w[1][2] } }; })); }
  /* Метро и рельеф грузим, только когда открыли маршрут. Не пришли за 8 секунд или совсем: путь считается по прямой, маршрут всё равно есть */
  function need() {
    if (paths) return; paths = 1; gates({ metro: [], portals: {} }); function get(f, as, fn) { return fetch('/livemap/tc/' + f).then(function (r) { if (!r.ok) throw r.status; return as ? r.json() : new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); }).then(fn).catch(function () {}); } var late = false;
    function done() { if (late) return; late = true; paths = 2; if (view === 'route' && way && way.a && way.b && !field) route(); }
    Promise.all([get('ways.json', true, gates), get('land.bin', false, Land.load)]).then(done); setTimeout(done, 8000);
  }
  function under(a, b) {
    if (!METRO.length) return null;
    var N = [], E = [], own = [a, b].map(function (o, i) { return { own: i ? 'out' : 'in', o: o, u: { x: Math.round(o.x / 8), z: Math.round(o.z / 8) } }; }).filter(function (g) { return !GATES.some(function (r) { return dist(r.o, g.o) <= NEAR; }); }), clamp = function (v, p, q) { return Math.max(p, Math.min(q, v)); };
    function node(x, z, g) { N.push({ x: x, z: z, g: g }); E.push([]); return N.length - 1; }
    function edge(i, j, s, k, one) { E[i].push([j, s, k]); if (!one) E[j].push([i, s, k]); }
    var from = node(a.x, a.z), to = node(b.x, b.z), L = METRO.map(function (s) { return { s: s, p: [] }; });
    function stop(l, x, z) { var p = { x: clamp(x, l.s[0], l.s[2]), z: clamp(z, l.s[1], l.s[3]) }, i = node(p.x, p.z); l.p.push(i); return i; }
    GATES.concat(own).forEach(function (g) {
      var u = node(g.u.x, g.u.z, g); if (g.own === 'in') edge(from, u, BUILD, 'in', true); else if (g.own) edge(u, to, BUILD, 'out', true); else { edge(from, u, dist(a, g.o) / RUN + 10, 'in', true); edge(u, to, dist(g.o, b) / RUN + 10, 'out', true); }
      L.forEach(function (l) { var i = stop(l, g.u.x, g.u.z); edge(u, i, dist(g.u, N[i]) / RUN * 2, 'walk'); });
    });
    N.forEach(function (p, i) { if (p.g) N.forEach(function (q, j) { if (j > i && q.g) edge(i, j, dist(p, q) / RUN * 2, 'walk'); }); }); // от портала к порталу напрямую, если метро в стороне
    L.forEach(function (l, n) { stop(l, l.s[0], l.s[1]); stop(l, l.s[2], l.s[3]); L.slice(n + 1).forEach(function (m) { var i = stop(l, m.s[0], m.s[1]), j = stop(m, N[i].x, N[i].z); i = stop(l, N[j].x, N[j].z); if (dist(N[i], N[j]) <= 6) edge(i, j, 2, 'turn'); }); });
    L.forEach(function (l) { l.p.sort(function (i, j) { return N[i].x - N[j].x || N[i].z - N[j].z; }).forEach(function (i, k, p) { if (k) edge(p[k - 1], i, dist(N[p[k - 1]], N[i]) / ICE, 'ride'); }); });
    var T = N.map(function () { return Infinity; }), P = [], done = []; T[from] = 0;
    for (;;) { var i = -1; T.forEach(function (v, k) { if (!done[k] && v < Infinity && (i < 0 || v < T[i])) i = k; }); if (i < 0 || i === to) break; done[i] = true; E[i].forEach(function (e) { if (T[i] + e[1] < T[e[0]]) { T[e[0]] = T[i] + e[1]; P[e[0]] = [i, e[2]]; } }); }
    if (T[to] === Infinity) return null; var way2 = [], k = to; while (k !== from) { way2.unshift([P[k][1], N[P[k][0]], N[k]]); k = P[k][0]; }
    var legs = []; way2.slice(1, -1).forEach(function (l) { var q = legs[legs.length - 1]; if (l[0] === 'turn' || dist(l[1], l[2]) < 1) return; if (q && q[0] === l[0] && (l[0] === 'walk' || dir(q[1], q[2]) === dir(l[1], l[2]))) q[2] = l[2]; else legs.push([l[0], l[1], l[2]]); });
    legs = legs.filter(function (l) { return dist(l[1], l[2]) > 8; }); return legs.length ? { t: T[to], ride: legs.some(function (l) { return l[0] === 'ride'; }), g: way2[0][2].g, e: way2[way2.length - 1][1].g, legs: legs } : null;
  }
  function XZ(o) { return 'X\u00a0' + Math.round(o.x) + ', Z\u00a0' + Math.round(o.z); }
  function big(u) { return { x: u.x * 8, y: 64, z: u.z * 8 }; }
  function gate(g) { return g.hub ? 'в Торговой зоне' : '«' + g.n + '»'; }
  function plan(a, b, w) {
    var S = [], G = w.g, E = w.e, d = dist(a, G.o), zero = function (o) { return Math.hypot(o.x, o.z) < 8; };
    if (G.own) {
      var R = GATES.slice().sort(function (p, q) { return dist(a, p.o) - dist(a, q.o); })[0], r = dist(a, R.o);
      S.push(['Поставьте портал здесь', (E.own ? 'Возьмите 20 блоков обсидиана и огниво: 10 сюда и 10 на выход. ' : 'Нужно 10 блоков обсидиана и огниво. ') + 'В Незере выйдете около ' + XZ(G.u) + '.' + (r < 1500 ? ' Готовый портал ' + gate(R) + ', ' + bl(r) + ' на ' + dir(a, R.o) + '.' : ''), 'nether', [a]]);
    } else S.push(['Портал ' + gate(G), (d < 20 ? 'Он прямо здесь. ' : bl(d) + ' на ' + dir(a, G.o) + ', ' + XZ(G.o) + '. ') + (G.hub ? 'Ведёт в Незерхаб, это центр Незера.' : 'Войдите в него.') + (E.own ? ' Возьмите 10 блоков обсидиана и огниво: на выходе понадобится свой портал.' : ''), 'nether', [G.o]]);
    w.legs.forEach(function (l, i) {
      var q = w.legs[i - 1], to = l[2], n = bl(dist(l[1], to)), side = dir(l[1], to), end = zero(to) ? 'Незерхаба' : side === 'север' || side === 'юг' ? 'Z\u00a0' + Math.round(to.z) : 'X\u00a0' + Math.round(to.x);
      var turn = q && q[0] === 'ride' ? (q[2].x - q[1].x) * (to.z - l[1].z) - (q[2].z - q[1].z) * (to.x - l[1].x) > 0 ? 'right' : 'left' : '', P = [big(l[1]), big(to)], word2 = turn === 'right' ? 'направо' : 'налево'; // z растёт на юг, поэтому плюс это поворот направо
      if (l[0] === 'ride') S.push([!turn ? 'Ветка метро на ' + side : zero(l[1]) ? 'В Незерхабе ' + word2 + ', на ' + side : 'Поверните ' + word2 + ', на ' + side, n + ' на лодке по льду' + (l[1].x * to.x < 0 || l[1].z * to.z < 0 ? ' через Незерхаб' : '') + ', до ' + end + '.', turn || 'boat', P]);
      else S.push(['Пешком на ' + side, n + (w.legs[i + 1] ? ' до ветки метро, она на высоте Y\u00a031, ' : E.own ? ', ' : ' до портала, ') + XZ(to) + '.' + (w.ride ? '' : ' Дороги там нет, возьмите блоки для мостов.'), 'walk', P]);
    });
    var out = dist(E.o, b);
    if (E.own) S.push([G.own ? 'Поставьте второй портал' : 'Поставьте портал', 'В Незере на ' + XZ(E.u) + '. Выйдете у цели.', 'nether', [E.o]]);
    else S.push(['Портал ' + gate(E), (E.hub ? 'Он в центре Незерхаба. ' : 'В Незере на ' + XZ(E.u) + '. ') + (out < 20 ? 'Выйдете у цели.' : 'Выйдете за ' + bl(out) + ' от цели' + (out > 150 ? ', дальше на ' + dir(E.o, b) : '') + '.'), 'nether', [E.o]]);
    return S;
  }
  /* Полёт по прямой. Пешком и на лодке: куски пути по рельефу (land.js), вода и суша отдельными шагами */
  function straight(a, b, v) {
    if (v[0] === 'fly') return [['Летите на ' + dir(a, b), bl(dist(a, b)) + ' по прямой.', 'fly', [a, b]]]; if (!v[5]) return [['Держитесь на ' + dir(a, b), bl(dist(a, b)) + ' по прямой. По земле пешком, по воде на лодке.', 'walk', [a, b]]];
    /* Длинный кусок делим по крупным поворотам, чтобы направление в шаге было верным. Шагов не больше восьми */
    function o2(p) { return { x: p[0], z: p[1] }; }
    function bend(P, tol) { var p = P[0], q = P[P.length - 1], L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, top = tol, m = 0; P.forEach(function (o, k) { var h = Math.abs((o[0] - p[0]) * (q[1] - p[1]) - (o[1] - p[1]) * (q[0] - p[0])) / L; if (h > top) { top = h; m = k; } }); return m ? bend(P.slice(0, m + 1), tol).concat(bend(P.slice(m), tol)) : [P]; }
    function cut(tol) { var out = []; v[5].legs.forEach(function (r) { var side2 = Math.round((r.wet ? r.d - r.w : r.w) / 10) * 10; bend(r.p, tol).forEach(function (P, k) { var side = dir(o2(P[0]), o2(P[P.length - 1])), last = out[out.length - 1]; if (k && last.side === side) last.P = last.P.concat(P.slice(1)); else out.push({ wet: r.wet, more: k > 0, side: side, P: P, mix: k || side2 < 90 ? 0 : side2 }); }); }); return out; }
    var tol = 150, S = cut(tol); while (S.length > 8 && tol < 4000) { tol *= 1.5; S = cut(tol); }
    return S.map(function (s, i) {
      var next = S[i + 1], B = o2(s.P[s.P.length - 1]), n = Math.round(s.P.reduce(function (d, p, k) { return d + (k ? Math.hypot(p[0] - s.P[k - 1][0], p[1] - s.P[k - 1][1]) : 0); }, 0));
      return [(s.more ? 'Поверните на ' : s.wet ? 'На лодке на ' : 'Пешком на ') + s.side, bl(n) + (s.mix ? ', по пути ' + bl(s.mix) + (s.wet ? ' пешком' : ' по воде') : '') + (next ? ', до ' + (next.more ? '' : s.wet ? 'берега ' : 'воды ') + XZ(B) + '.' : '.'), s.wet ? 'boat' : 'walk', s.P.map(o2)];
    });
  }
  /* [код, название, блоков в пути, секунд, путь через Незер, путь по земле] */
  function variants() {
    var a = way.a, b = way.b, d = dist(a, b), L = Land.find(a, b), run = L ? L.t : d / 6.5, v = [['fly', 'На элитрах с ракетами', d, d / FLY], ['run', !L ? 'Пешком и на лодке' : L.runs.every(function (r) { return !r.wet; }) ? 'Пешком' : L.runs.every(function (r) { return r.wet; }) ? 'На лодке' : 'Пешком и на лодке', L ? L.d : d, run, null, L]], w = d > 600 ? under(a, b) : null;
    if (w && w.t < run * .8) v.push(['nether', w.ride ? 'Через Незерхаб на лодке' : 'Через Незер пешком', w.legs.reduce(function (n, l) { return n + dist(l[1], l[2]); }, dist(a, w.g.o) + dist(w.e.o, b)), w.t, w]); return v.sort(function (x, y) { return x[3] - y[3]; });
  }
  /* Показать точки целиком, с учётом панели */
  function fit(P, top) {
    free();
    var low = phone.matches && opened ? tall + 16 : 0, left = phone.matches || !opened ? 0 : 400, X = P.map(function (p) { return p[0]; }), Y = P.map(function (p) { return p[1]; }), x0 = Math.min.apply(null, X), x1 = Math.max.apply(null, X), y0 = Math.min.apply(null, Y), y1 = Math.max.apply(null, Y);
    var W = wrap.clientWidth - left - (low ? 110 : 200), H = Math.max(110, wrap.clientHeight - low - (low ? 90 : 160)), z = Math.max(1.6, Math.min(top || 7.5, 11 + Math.log2(Math.min(W / (x1 - x0 + 1), H / (y1 - y0 + 1))))), k = Math.pow(2, z - 11);
    map.fly([(x0 + x1) / 2 - left / 2 / k, (y0 + y1) / 2 + low / 2 / k], z, 700);
  }
  /* Адрес страницы меняется вместе с картой: место, точка или то, что видно. Маршрут и чужие места в адрес не пишем */
  var said = '', sayAt = 0; function later() { clearTimeout(sayAt); sayAt = setTimeout(say, 450); }
  function say() {
    if (view === 'route' || view === 'add' || view === 'place' && (cur.who || cur.my)) return; var c = world(map.c), h = view === 'place' ? '#' + (cur.id || 'point/' + Math.round(cur.x) + '/' + Math.round(cur.z)) : '#/' + c[0] + '/64/' + c[1] + '/' + (Math.round(map.z) - 11);
    if (h !== said) { said = h; try { history.replaceState(null, '', location.pathname + location.search + h); } catch (e) {} }
  }
  var wish = false; // пришли за собой (#me), а список людей ещё не загрузился
  function open2(h) {
    try { h = decodeURIComponent(h); } catch (e) { h = ''; } if (h === '#me') { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} said = ''; if (Who.ready) { if (Who.me() && !Who.seen().length) wish = true; else locate(); } return false; } var lim = function (v) { return Math.max(-10000, Math.min(10000, +v)); }, m = /^#\/(-?\d{1,6})\/(-?\d{1,4})\/(-?\d{1,6})\/(-\d{1,2}|max|min)(?:\/|$)/.exec(h); view = 'idle'; back = null;
    if (m) { render(); map.fly(px(lim(m[1]), 64, lim(m[3])), m[4] === 'max' ? 10 : m[4] === 'min' ? 1.6 : Math.max(1.6, Math.min(10, 11 + +m[4])), 0); return true; }
    if ((m = /^#point\/(-?\d{1,5})\/(-?\d{1,5})$/.exec(h))) { choose(point(lim(m[1]), lim(m[2]))); return true; }
    var p = PL.filter(function (q) { return '#' + q.id === h; })[0]; if (p) choose(place(p)); return !!p;
  }
  /* Выбрали другой способ: список стоит на месте, меняется выделение и путь на карте. Открыты шаги: они другие, рисуем заново */
  function other2(id) {
    if (how === id) return; if (!modes || full) { how = id; route(true); return; } how = id; tmp.forEach(map.drop); tmp = [];
    var v = modes.V.filter(function (x) { return x[0] === id; })[0]; modes.L.forEach(function (r) { var on = r.x === v; r.e.className = on ? 'on' : ''; r.b.setAttribute('aria-pressed', on); r.m.hidden = !on; }); paint(modes.V, v); tall = panel.offsetHeight;
  }
  function route(still) { field = null; render(); if (!still && paths === 2) fit(path); }
  function close() { view = 'idle'; cur = way = field = kind = back = null; full = false; render(); }
  function rows(q) {
    var c = parseCoords(q), low = plain(q), out = [], late = [], last = []; if (c) return outside(c) ? [] : [point(c.x, c.z)]; // понимает и строку из F3, и то, что копирует F3+C
    Who.seen().forEach(function (w) { if (plain(w.nick).indexOf(low) >= 0) out.push(person(w)); }); my.forEach(function (x) { if (plain(x[0]).indexOf(low) >= 0) out.push(mark(x)); });
    PL.forEach(function (p) { if (plain(p.name).indexOf(low) >= 0) out.push(place(p)); else if (plain(p.keys || '').indexOf(low) >= 0) late.push(place(p)); else if (low.length > 2 && plain(p.text || '').indexOf(low) >= 0) last.push(place(p)); }); return out.concat(late, last);
  }
  function bold(n, q) { var i = q ? plain(n).indexOf(plain(q)) : -1; return !q ? [el('b', {}, n)] : i < 0 ? [n] : [n.slice(0, i), el('b', {}, n.slice(i, i + q.length)), n.slice(i + q.length)]; }
  function item(o, q, from, sub) {
    var d = dist(from, o), far = o.off ? o.off : d < 60 ? 'рядом' : from === SP ? bl(d) + ' от спавна' : bl(d) + ' на ' + dir(from, o), what = o.who ? REL[o.rel] : o.my ? 'Моя метка' : o.free ? '' : KINDS[o.kind], s = sub || (o.id === 'spawn' ? 'Здесь появляются новички' : [what, far].filter(Boolean).join(', '));
    return el('button', { type: 'button', className: 'm2-r', on: { mousedown: function (e) { e.preventDefault(); }, click: function () { if (document.activeElement) document.activeElement.blur(); choose(o); } } }, [o.who ? Who.head(o.who, 24) : ico(o.icon), el('span', {}, [el('span', { className: 'm4-n' }, o.free ? [el('b', {}, xz(o.x, o.z))] : bold(o.n, q)), el('small', {}, s.charAt(0).toUpperCase() + s.slice(1))])]);
  }
  /* Подсказки как в больших картах: пока ничего не написано, только рубрики и недавнее. Список появляется после букв или рубрики */
  var TILES = [['spawn', 'Спавн', SP.icon], ['city', 'Города', 'house'], ['build', 'Постройки', 'castle'], ['trade', 'Торговля', 'emerald'], ['my', 'Мои метки', 'star']];
  function group(k) { return k === 'my' ? my.map(mark) : PL.filter(function (p) { return p.kind === k && !p.wait; }).map(place); }
  function suggest(q) {
    q = (q || '').trim(); if (q) kind = null; box.textContent = ''; box.scrollTop = 0; var skip = field && way ? way[field === 'a' ? 'b' : 'a'] : null, from = skip || SP; function ok(o) { return !skip || dist(skip, o) > 1; }
    if (q) {
      var r = rows(q).filter(ok); r.slice(0, 7).forEach(function (o) { box.appendChild(item(o, q, from)); });
      if (!r.length) { box.appendChild(el('p', { className: 'm2-hint' }, parseCoords(q) ? 'На карте только центр мира: до 10 000 блоков в каждую сторону.' : 'Такого места нет. Можно ввести координаты, например: -2320 -30')); if (!field) box.appendChild(act('add', 'Добавить место', function () { addHere(null); })); }
    } else {
      if (field) box.appendChild(el('p', { className: 'm2-hint' }, 'Нажмите на карту или выберите место')); if (field && here() && ok(here())) box.appendChild(item(here(), '', from, 'Вы сейчас здесь'));
      box.appendChild(el('div', { className: 'm4-t' }, TILES.filter(function (t) { return t[0] === 'spawn' ? ok(SP) : group(t[0]).filter(ok).length; }).map(function (t) {
        var b = el('button', { type: 'button', on: { mousedown: function (e) { e.preventDefault(); }, click: function () { if (t[0] === 'spawn') { choose(SP); return; } kind = kind === t[0] ? null : t[0]; grow(function () { suggest(''); }); if (kind) fit(group(kind).map(at), 6.5); } } }, [ico(t[2], 26), t[1]]); if (t[0] !== 'spawn') b.setAttribute('aria-pressed', kind === t[0]); return b;
      })));
      var L = kind ? group(kind).filter(ok).sort(function (a, b) { return dist(from, a) - dist(from, b); }) : recent().filter(ok).slice(0, 3);
      if (!kind && L.length) box.appendChild(el('p', { className: 'm2-hint' }, 'Недавнее')); L.forEach(function (o) { box.appendChild(item(o, '', from)); });
      if (!field) box.appendChild(el('p', { className: 'm4-u' }, 'Карта обновлена ' + new Date(CFG.rendered * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' })));
    }
    map.draw(); tall = panel.offsetHeight;
  }
  function grow(fn) { var a = panel.offsetHeight; fn(); var b = tall = panel.offsetHeight; if (a !== b && !calm.matches) panel.animate([{ height: a + 'px' }, { height: b + 'px' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' }); }
  /* Поле с подсказками: стрелки ходят по списку, Enter берёт выбранное или первое */
  function search(ph, val, on, focus) {
    function go2(d) { var L = [].slice.call(box.querySelectorAll('.m2-r')), i = L.findIndex(function (e) { return e.classList.contains('hi'); }); if (!d) return L[Math.max(0, i)]; if (L[i]) L[i].classList.remove('hi'); i = (i + d + L.length) % L.length; if (L[i]) { L[i].classList.add('hi'); L[i].scrollIntoView({ block: 'nearest' }); } }
    return el('input', { placeholder: ph, 'aria-label': ph, value: val, autocomplete: 'off', spellcheck: false, enterKeyHint: 'search', on: { focus: function () { this.select(); if (focus) focus(); }, input: function () { on(this.value); }, keydown: function (e) { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); go2(e.key === 'ArrowDown' ? 1 : -1); } if (e.key === 'Enter' && (this.value.trim() || box.querySelector('.hi'))) { var f = go2(0); if (f) f.click(); } } } });
  }
  function save(o, name) { my.push([name || 'Метка', o.x, o.z]); store('marks2', my); drawMine(); cur = mark(my[my.length - 1]); render(); toast('Метка сохранена в этом браузере'); }
  function tool(i, t, fn) { return el('button', { type: 'button', className: 'm3-x', title: t, 'aria-label': t, on: { click: fn } }, line(i)); }
  function head(ic, t, arrow) { top.appendChild(el('div', { className: 'm3-t' + (arrow ? ' bk' : '') }, [arrow ? tool('back', 'Назад', step) : ic, el('b', {}, t), tool('close', 'Закрыть', close)])); }
  function render() {
    clearTimeout(gone); live = null; modes = null; shut(); if (view !== 'idle' && talk()) hush(); var was = opened ? panel.offsetHeight : 0, on = view !== 'idle';
    tmp.forEach(map.drop); tmp = []; map.line([]); Object.keys(pins).forEach(function (i) { pins[i].e.classList.toggle('on', !!(cur && view === 'place' && cur.id === i)); });
    rail.querySelectorAll('button').forEach(function (b) { var me = b.dataset.v === view; b.setAttribute('aria-pressed', me); if (me && !opened) panel.style.setProperty('--y', b.getBoundingClientRect().top - rail.getBoundingClientRect().top + 'px'); }); if (view === 'place' && !opened) panel.style.setProperty('--y', '0px');
    wrap.dataset.v = view; wrap.classList.toggle('tc-open', on); opened = on; panel.inert = !on; pick(view === 'add' ? 'add' : view === 'route' ? field : null);
    if (!on) { panel.classList.remove('open'); gone = setTimeout(function () { top.textContent = box.textContent = ''; }, 220); return; }
    top.textContent = box.textContent = ''; if (view === 'list') finder(); else if (view === 'add') adding(); else if (view === 'place') card(); else routing();
    panel.classList.add('open'); if (want) want.focus({ preventScroll: true }); want = null; var h = tall = panel.offsetHeight; if (was && was !== h && !calm.matches) panel.animate([{ height: was + 'px' }, { height: h + 'px' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
  function pick(k) { if (k) wrap.dataset.pick = k; else { delete wrap.dataset.pick; ghost.hidden = true; } }
  function ready(i) { if (phone.matches) return; want = i; if (panel.classList.contains('open')) i.focus({ preventScroll: true }); } // пока панель закрыта, поле не выбрать
  /* Крестик сначала очищает написанное или рубрику, потом закрывает */
  function finder() { var i = search('Место или координаты', '', suggest); top.appendChild(el('div', { className: 'm2-q' }, [i, tool('close', 'Очистить или закрыть', function () { if (!i.value && !kind) { close(); return; } i.value = ''; kind = null; grow(function () { suggest(''); }); ready(i); })])); suggest(''); ready(i); }
  /* Своё место: те же поля, что на живом сайте, значки спрятаны под кнопкой */
  function mines() { try { return JSON.parse(localStorage.getItem(MINE)) || []; } catch (e) { return []; } } function saveMine(L) { try { localStorage.setItem(MINE, JSON.stringify(L)); } catch (e) {} }
  function forget(id) { saveMine(mines().filter(function (p) { return p.id !== id; })); PL = PL.filter(function (p) { return p.id !== id; }); map.drop(pins[id]); delete pins[id]; }
  /* Свои заявки видны только в этом браузере, пока их не проверят */
  function loadMine() {
    var L = mines().filter(function (m) { return !PL.some(function (p) { return p.id === m.id; }); }); saveMine(L); if (!L.length) return; L.forEach(function (p) { p.wait = true; p.rank = 9; PL.push(p); show(p); });
    fetch('/map-add.php?ids=' + L.map(function (p) { return p.id; }).join(',')).then(function (r) { return r.json(); }).then(function (r) {
      L.forEach(function (p) { var s = r.places[p.id]; if (!s) forget(p.id); else if (s.status === 'no') p.reason = s.reason || 'не подошло'; else if (s.status === 'ok') { p.wait = false; pins[p.id].e.classList.remove('wt'); } });
      if (view === 'place' && cur.id) { var c = PL.filter(function (p) { return p.id === cur.id; })[0]; if (c) { cur = place(c); render(); } else close(); }
    }).catch(function () {});
  }
  function adding() {
    if (!draft.nick) try { draft.nick = (Who.me() && !Who.me().admin && Who.me().nick) || localStorage.getItem('tcMapNick') || ''; } catch (e) {} var send = el('button', { type: 'submit', className: 'm3-b' }, 'Отправить'), trap = el('input', { className: 'm3-z', tabIndex: -1, autocomplete: 'off', 'aria-hidden': 'true' });
    var err = el('p', { className: 'm3-e', role: 'alert' }), spot = null, KIND = [['build', 'Постройка'], ['city', 'Город'], ['trade', 'Торговля']]; draft.kind = draft.kind || 'build'; draft.icon = draft.icon || 'house';
    function dot() { if (spot) { map.drop(spot); spot = null; } if (draft.x !== undefined) { spot = map.pin(px(draft.x, 64, draft.z), draft.name || 'Здесь', 'b'); tmp = [spot]; } }
    function fld(t, k, max, ph, tag) { var i = el(tag || 'input', { maxLength: max, placeholder: ph, value: draft[k] || '', autocomplete: 'off', on: { input: function () { draft[k] = i.value; } } }); return el('label', {}, [t, i]); }
    var xy = el('input', { maxLength: 90, placeholder: 'Нажмите на карту или впишите', autocomplete: 'off', value: draft.x === undefined ? '' : draft.x + ' ' + draft.z, on: { input: function () { var c = parseCoords(xy.value); if (c && !outside(c)) { draft.x = c.x; draft.z = c.z; } else delete draft.x; dot(); } } });
    var kinds = el('div', { className: 'm3-k' }, KIND.map(function (x) { var b = el('button', { type: 'button', on: { click: function () { draft.kind = x[0]; [].forEach.call(kinds.children, function (n) { n.setAttribute('aria-pressed', n === b); }); } } }, x[1]); b.setAttribute('aria-pressed', draft.kind === x[0]); return b; }));
    var pick = el('div', { className: 'm3-p', hidden: true }), art = el('button', { type: 'button', className: 'm3-a', on: { click: function () { if (!pick.firstChild) pick.appendChild(window.tcIconPicker(draft.icon, function (k) { draft.icon = k; art.firstChild.replaceWith(ico(k, 24)); pick.hidden = true; art.setAttribute('aria-expanded', false); })); pick.hidden = !pick.hidden; art.setAttribute('aria-expanded', !pick.hidden); } } }, [ico(draft.icon, 24), 'Сменить значок']); art.setAttribute('aria-expanded', false);
    head(null, 'Своё место на карте');
    box.appendChild(el('form', { className: 'm3-f', noValidate: true, on: { submit: function (e) {
      e.preventDefault(); if (send.disabled) return; err.textContent = (draft.name || '').trim().length < 3 ? 'Напишите название, хотя бы 3 буквы.' : draft.x === undefined ? 'Нажмите на карту или впишите координаты, например: 100 -200' : !/^\.?[A-Za-z0-9_]{3,16}$/.test((draft.nick || '').trim()) ? 'Проверьте ник: латинские буквы, цифры и _.' : '';
      if (err.textContent) return; var o = { name: draft.name.trim(), kind: draft.kind, icon: draft.icon, x: draft.x, y: 64, z: draft.z, text: (draft.text || '').trim(), nick: draft.nick.trim() }; send.disabled = true; send.textContent = 'Отправляем…';
      fetch('/map-add.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ site: trap.value }, o)) }).then(function (r) { return r.json(); }).then(function (r) {
        if (!r.id) throw r; try { localStorage.setItem('tcMapNick', o.nick); } catch (x) {} var p = { id: r.id, name: o.name, kind: o.kind, icon: o.icon, x: o.x, y: o.y, z: o.z, text: o.text, rank: 9, zoom: -2, wait: true };
        saveMine(mines().concat(p)); draft = {}; PL.push(p); show(p); if (view === 'add') { view = 'idle'; choose(place(p), true); }
      }).catch(function (r) { err.textContent = r && r.error ? r.error : 'Не отправилось. Проверьте интернет и попробуйте ещё раз.'; send.disabled = false; send.textContent = 'Отправить'; });
    } } }, [fld('Название', 'name', 40, 'Например, Маяк у моря'), el('label', {}, ['Координаты X Z', xy]), kinds, art, pick, fld('Пара слов о месте, можно не писать', 'text', 200, '', 'textarea'), fld('Ваш ник в игре', 'nick', 17, 'Как в Minecraft'), trap, el('p', { className: 'm3-m' }, 'Мы проверим место, и его вместе с координатами увидят все.'), err, send])); dot();
  }
  /* Маршрут: точки А и Б, пустая ждёт нажатия на карту. Способы строками, шаги под «Подробнее» */
  function routing() {
    need(); if (way.a && way.b && !field && paths < 2) { head(null, 'Маршрут'); box.appendChild(el('p', { className: 'm2-hint' }, 'Считаем путь…')); return; }
    var both = way.a && way.b, V = both ? variants() : [], v = V.filter(function (x) { return x[0] === how; })[0] || V[0]; if (v) how = v[0];
    if (both && full) { head(null, [time(v[3]), el('small', {}, v[1] + ', ' + bl(v[2]))], true); paint(V, v); details(v); return; }
    head(null, 'Маршрут', both && field);
    function f(k, ph) {
      var o = way[k], i = search(ph, o ? o.free ? xz(o.x, o.z) : o.n : '', suggest, function () { if (field === k) return; var back2 = !!(way.a && way.b); field = k; kind = null; pick(k); L.forEach(function (l) { l.classList.toggle('on', l === lab); }); if (back2) { top.firstChild.remove(); head(null, 'Маршрут', true); top.insertBefore(top.lastChild, top.firstChild); } grow(function () { suggest(''); }); });
      var lab = el('label', { className: field === k ? 'on' : '' }, [dot(k), i, o ? tool('close', k === 'a' ? 'Убрать начало' : 'Убрать конец', function (e) { e.preventDefault(); way[k] = null; how = null; field = k; render(); }) : null]); return lab;
    }
    var L = [f('a', 'Откуда'), f('b', 'Куда')]; top.appendChild(el('div', { className: 'm2-w' }, [el('div', {}, L), tool('swap', 'Поменять местами', function () { way = { a: way.b, b: way.a }; how = null; field = !way.a ? 'a' : !way.b ? 'b' : null; field ? render() : route(); })]));
    ['a', 'b'].forEach(function (k) { if (way[k] && (field || !both)) tmp.push(end(k)); });
    if (field) { suggest(''); ready(L[field === 'a' ? 0 : 1].querySelector('input')); return; }
    paint(V, v);
    modes = { V: V, L: [] }; box.appendChild(el('div', { className: 'm4-v' }, V.map(function (x) {
      var on = x === v, b = el('button', { type: 'button', on: { click: function () { other2(x[0]); } } }, [MODE(x[0], 28), el('span', {}, [el('b', {}, time(x[3])), el('small', {}, x[1])]), el('small', {}, bl(x[2]))]); b.setAttribute('aria-pressed', on);
      var m = el('button', { type: 'button', className: 'm4-d', hidden: !on, on: { click: function () { full = true; render(); fit(path); } } }, 'Подробнее'), e = el('div', { className: on ? 'on' : '' }, [b, m]); modes.L.push({ x: x, e: e, b: b, m: m }); return e;
    })));
  }
  function details(v) {
    var a = way.a, b = way.b, S = v[4] ? plan(a, b, v[4]) : straight(a, b, v);
    function li(ic, t, s, P) { return el('li', {}, el('button', { type: 'button', on: { click: function () { fit(P, 8); } } }, [ic, el('span', {}, [el('b', {}, t), el('small', {}, s.replace(/([\s\u00a0])-(?=\d)/g, '$1−'))])])); }
    box.appendChild(el('ol', { className: 'm4-s' }, [li(dot('a'), a.free ? 'Отсюда' : a.n, XZ(a), [at(a)])].concat(S.map(function (s) { return li(s[2] === 'fly' || s[2] === 'nether' || s[2] === 'boat' ? MODE(s[2], 24) : line(s[2]), s[0], s[1], s[3].map(function (o) { return px(o.x, 64, o.z); })); }), [li(dot('b'), b.free ? 'Сюда' : b.n, XZ(b) + '. Координаты показывает клавиша F3.', [at(b)])])));
    box.appendChild(el('div', { className: 'm2-a' }, [act('copy', 'Скопировать маршрут', function () { copy((a.n + ' - ' + b.n + '\n' + S.concat([[b.free ? 'Точка на карте' : b.n, XZ(b)]]).map(function (s, i) { return i + 1 + '. ' + s[0] + '. ' + s[1]; }).join('\n')).replace(/−/g, '-'), 'Маршрут скопирован'); })]));
  }
  /* На карте все пути: выбранный цветной, другой серый, на каждом время, по нему можно нажать. Метро сплошной линией, полёт штрихом, пешком точками */
  function paint(V, v) {
    var a = way.a, b = way.b, on = function (o) { return px(o.x, 64, o.z); }, N = V.filter(function (x) { return x[4]; })[0], air = V.filter(function (x) { return !x[4]; }), mid = function (p, q) { return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; }, G = '#a9abb0', Y = '#ffd36b', U = '#c98bff', B2 = '#8fdcff';
    function under2(me) { var W = N[4], R = W.legs.map(function (l) { return [on(big(l[1])), on(big(l[2])), me ? U : G, { w: 5, dash: l[0] === 'ride' ? '' : '1 9' }]; }); return [[at(a), on(W.g.o), me ? Y : G, { w: 5, dash: '1 9' }]].concat(R, [[on(W.e.o), at(b), me ? Y : G, { w: 5, dash: '1 9' }]]).filter(function (l, i, L) { return i && i < L.length - 1 || dist(i ? b : a, i ? W.e.o : W.g.o) > 1; }); }
    function sky(x, me) { return x[5] ? x[5].runs.map(function (r) { return { path: r.p.map(function (o) { return px(o[0], 64, o[1]); }), c: me ? r.wet ? B2 : Y : G, w: 5, dash: r.wet ? '' : '1 9' }; }) : [[at(a), at(b), me ? Y : G, { w: x[0] === 'fly' ? 4 : 5, dash: x[0] === 'fly' ? '12 9' : '1 9' }]]; }
    function tag(p, x, me) { tmp.push(map.pin(p, time(x[3]), me ? 'tm on' : 'tm', function () { other2(x[0]); })); }
    var other = v[4] ? air[0] : N || air.filter(function (x) { return x !== v; })[0], mine2 = v[4] ? under2(true) : sky(v, true), rest = other[4] ? under2(false) : sky(other, false); map.line(rest.concat(mine2)); path = [].concat.apply([], rest.concat(mine2).map(function (l) { return l.path || [l[0], l[1]]; }));
    function longest(L) { if (L[0].path) { var Q = [].concat.apply([], L.map(function (l) { return l.path; })), sum = 0, D = Q.map(function (q, i) { return sum += i ? Math.hypot(q[0] - Q[i - 1][0], q[1] - Q[i - 1][1]) : 0; }), at3 = Q[D.findIndex(function (d) { return d >= sum * .38; })]; return [at3, at3]; } return L.slice().sort(function (p, q) { return Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]) - Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]); })[0]; }
     var m = longest(mine2), main = mid(m[0], m[1]), X = path.map(function (p) { return p[0]; }), Z2 = path.map(function (p) { return p[1]; }), big2 = Math.max(Math.max.apply(null, X) - Math.min.apply(null, X), Math.max.apply(null, Z2) - Math.min.apply(null, Z2)), best = null;
    rest.forEach(function (l) { var P = l.path || [l[0], l[1]]; P.forEach(function (p, i) { if (i) [.5, .25, .75].forEach(function (k) { var q = [P[i - 1][0] + (p[0] - P[i - 1][0]) * k, P[i - 1][1] + (p[1] - P[i - 1][1]) * k], d = Math.min(big2 * .3, Math.hypot((q[0] - main[0]) / 2, q[1] - main[1])), e = Math.min(big2 * .15, Math.hypot(q[0] - at(a)[0], q[1] - at(a)[1]), Math.hypot(q[0] - at(b)[0], q[1] - at(b)[1])), s = d + e + (k === .5 ? big2 * .01 : 0); if (!best || s > best.s + 1) best = { s: s, p: q }; }); }); }); // подпись второго пути там, где до первой и до букв подальше
    if (best) tag(best.p, other, false); tag(main, v, true);
    tmp.push(end('a'), end('b'));
  }
  /* Буква на карте. Её можно перетащить: рядом с местом прилипает к нему */
  function end(k) {
    var o = way[k], n = map.pin(at(o), '', 'pt ' + k); n.e.appendChild(dot(k)); if (!o.free) n.e.appendChild(el('span', { className: 'ic-n' }, o.n)); n.e.title = 'Можно перетащить'; n.e.setAttribute('aria-label', (k === 'a' ? 'Начало: ' : 'Конец: ') + o.n);
    n.e.addEventListener('pointerdown', function (e) {
      if (e.button) return; var s = map.screen(n.p), go3 = false; map.stop(); n.e.setPointerCapture(e.pointerId);
      function mv(q) { var dx = q.clientX - e.clientX, dy = q.clientY - e.clientY; if (!go3 && Math.hypot(dx, dy) < 6) return; go3 = true; n.e.classList.add('go'); n.p = map.at(s[0] + dx, s[1] + dy); map.draw(); }
      function up() {
        n.e.removeEventListener('pointermove', mv); n.e.removeEventListener('pointerup', up); n.e.removeEventListener('pointercancel', up); if (!go3) return; var t = map.screen(n.p), w = world(n.p), hit = PL.filter(function (p) { var q = map.screen(px(p.x, p.y, p.z)); return Math.hypot(q[0] - t[0], q[1] - t[1]) < 24; })[0], was = way[k];
        var q = hit ? place(hit) : point(w[0], w[1]), other = way[k === 'a' ? 'b' : 'a']; if (other && dist(other, q) < 1) { way[k] = was; render(); return; } var f0 = field; put(k, q, true); if (f0 && field) render();
      }
      n.e.addEventListener('pointermove', mv); n.e.addEventListener('pointerup', up); n.e.addEventListener('pointercancel', up);
    }); return n;
  }
  /* Карточка человека: место меняется на глазах. Ссылки нет, чужое место никому не отправить */
  function human() {
    var o = cur, dl = el('dl'), w = spotted(o.who) || o.w; head(Who.head(o.who, 26), o.rel === 'me' ? 'Вы, ' + o.who : o.who, back); box.appendChild(el('div', { className: 'm2-d' }, dl));
    live = function (w) {
      cur = o = person(w); var h = here(), f = w.rel !== 'me' && h ? h : SP, d = dist(f, o); dl.textContent = ''; (w.where === 'end' ? [['В Энде', xz(w.x, w.z)], ['Высота', 'Y\u00a0' + Math.round(w.y)], w.clan ? ['Клан', w.clan + (w.rel === 'ally' ? ', союзный' : '')] : null] : [w.where === 'nether' ? ['В Незере', xz(w.x, w.z)] : null, [w.where === 'nether' ? 'Над этим местом' : 'Координаты', xz(o.x, o.z)], o.off ? ['На карте', 'за краем'] : null, ['Высота', 'Y\u00a0' + Math.round(w.y)], w.on ? null : ['Вышли из игры', w.ago], [f === SP ? 'От спавна' : 'От вас', d < 20 ? 'рядом' : bl(d) + ' на ' + dir(f, o)], w.clan ? ['Клан', w.clan + (w.rel === 'ally' ? ', союзный' : '')] : null, w.by ? ['Кто видит', w.by] : null, w.old ? ['Видели', w.old + ' сек. назад'] : null]).forEach(function (r) { if (r) dl.appendChild(el('div', {}, [el('dt', {}, r[0]), el('dd', {}, r[1])])); });
    }; live(w);
    box.appendChild(el('div', { className: 'm2-a' }, [o.off ? null : act('way', o.rel === 'me' ? 'Маршрут отсюда' : 'Маршрут сюда', function () { o.rel === 'me' ? start(o, null) : start(base(), o); }, 'gold'), act('copy', 'Скопировать координаты', function () { copy(o.x + ' ' + o.z, 'Координаты скопированы'); }), o.rel === 'me' && !o.off ? act('add', 'Добавить место здесь', function () { addHere(o); }) : null]));
  }
  function card() {
    if (cur.who) { human(); return; }
    var share = navigator.share && matchMedia('(hover: none)').matches, o = cur, d = dist(SP, o), pic = o.pic; if (o.free) tmp.push(map.pin(at(o), xz(o.x, o.z), 'b'));
    if (o.r) { var ring = []; for (var i = 0; i < 72; i++) ring.push(px(o.x + o.r * Math.cos(i * Math.PI / 36), o.y, o.z + o.r * Math.sin(i * Math.PI / 36))); map.line([{ ring: ring }]); }
    head(ico(o.icon, 26), o.n, back); if (pic) box.appendChild(el('img', { className: 'm2-f', src: pic, alt: '' }));
    box.appendChild(el('div', { className: 'm2-d' }, [o.reason ? el('p', { className: 'm3-e' }, 'Не добавлено: ' + o.reason) : o.wait ? el('p', { className: 'm3-m' }, 'Отправлено. Пока место видно только вам, после проверки его увидят все.') : null, o.t ? el('p', {}, o.t) : null, el('dl', {}, [['Координаты', xz(o.x, o.z)], ['В Незере', xz(o.x / 8, o.z / 8)], ['От спавна', d < 60 ? 'рядом' : bl(d) + ' на ' + dir(SP, o)]].concat(o.by ? [['От игрока', o.by]] : []).map(function (r) { return el('div', {}, [el('dt', {}, r[0]), el('dd', {}, r[1])]); }))]));
    box.appendChild(el('div', { className: 'm2-a' }, [act('way', o.id === 'spawn' ? 'Маршрут отсюда' : 'Маршрут сюда', function () { o.id === 'spawn' ? start(o, null) : start(base(), o); }, 'gold'), act('copy', 'Скопировать координаты', function () { copy(o.x + ' ' + o.z, 'Координаты скопированы'); }),
      o.wiki ? el('a', { className: 'm2-k', href: 'https://wiki.totemcraft.net' + o.wiki, target: '_blank', rel: 'noopener' }, [line('book'), 'Читать в вики']) : null, o.wait ? null : act('link', share ? 'Поделиться' : 'Скопировать ссылку', function () { var u = CFG.site + '#' + (o.id || 'point/' + Math.round(o.x) + '/' + Math.round(o.z)); if (share) navigator.share({ title: o.n, url: u }).catch(function () {}); else copy(u, 'Ссылка скопирована'); }),
      o.free ? act('add', 'Добавить место здесь', function () { addHere(o); }) : null,
      o.free ? act('star', 'Сохранить для себя', function () { var i = el('input', { maxLength: 30, placeholder: 'Название метки', 'aria-label': 'Название метки' }); this.replaceWith(el('form', { className: 'm3-s', on: { submit: function (e) { e.preventDefault(); save(o, i.value.trim()); } } }, [i, el('button', { type: 'submit', className: 'm3-b' }, 'Сохранить')])); i.focus(); }) : null,
      o.my ? act('bin', 'Убрать метку', function () { my = my.filter(function (m) { return !(m[0] === o.n && m[1] === o.x && m[2] === o.z); }); store('marks2', my); drawMine(); close(); }) : null,
      o.reason ? act('bin', 'Убрать', function () { forget(o.id); close(); }) : null, CFG.admin && o.id && !o.wait ? el('a', { className: 'm2-k', href: '/admin#edit=' + o.id }, [line('edit'), 'Править']) : null]));
    var N = PL.map(place).filter(function (p) { return p.id !== o.id && !p.wait && dist(o, p) < 3000; }).sort(function (a, b) { return dist(o, a) - dist(o, b); }).slice(0, 3); if (N.length) box.appendChild(el('p', { className: 'm2-hint' }, 'Рядом')); N.forEach(function (p) { box.appendChild(item(p, '', o, dist(o, p) < 60 ? 'Рядом' : bl(dist(o, p)) + ' на ' + dir(o, p))); });
  }
  /* Где я: место приходит раз в две секунды, между ответами значок идёт сам. Кого показать, решает сервер (who.js) */
  var REL = { me: 'Вы', clan: 'Соклановец', ally: 'Союзник', near: 'Рядом с вами', all: 'В игре' }, slide = 0, geo = el('button', { type: 'button', className: 'm3-h m5-g', 'aria-label': 'Где я', title: 'Где я', on: { click: locate } }, line('geo')); if (Who.ready) wrap.appendChild(geo);
  function lit() { geo.classList.toggle('in', !!Who.me()); geo.setAttribute('aria-pressed', follow); } function free() { if (follow) { follow = false; lit(); } }
  function person(w) {
    var k = w.where === 'nether' ? 8 : 1, o = { who: w.nick, n: w.nick, x: Math.round(w.x * k), y: k > 1 ? 64 : Math.round(w.y), z: Math.round(w.z * k), rel: w.rel, w: w }, lim = function (v) { return Math.max(-BRINK, Math.min(BRINK, v)); };
    if (w.where === 'end') o.off = 'в Энде'; else if (outside(o)) { o.off = 'за краем карты'; o.pin = { x: lim(o.x), y: 64, z: lim(o.z) }; } return o; // off: на самой карте этого места нет
  }
  function spotted(nick) { return Who.seen().filter(function (w) { return w.nick === nick; })[0]; }
  function self() { return Who.seen().filter(function (w) { return w.rel === 'me'; })[0]; }
  /* Моё место как начало маршрута: только когда человек в игре, в обычном мире и в пределах карты */
  function here() { var w = self(), o = w && w.on && w.where === 'over' ? person(w) : null; if (!o || outside(o)) return null; o.n = 'Моё место'; return o; } function base() { return here() || SP; }
  function tick() {
    var L = Who.seen().filter(function (w) { return w.where !== 'end'; }), now = performance.now();
    L.forEach(function (w) {
      var p = at(person(w)), n = folk[w.nick]; if (!n) { n = folk[w.nick] = map.pin(p, '', 'ic pp ' + w.rel + (w.on ? '' : ' off'), function (v) { var one = v.target.closest('[data-i]'); if (one && n.set[one.dataset.i]) { choose(person(n.set[one.dataset.i].w), 'pin'); return; } if (n.more && !v.target.closest('.ic-n')) { fit(Object.keys(folk).map(function (k) { return folk[k]; }).filter(function (f) { return f.host === n; }).concat([n]).map(function (f) { return f.p; }), 9.6); return; } choose(person(n.w), 'pin'); }); var hd = Who.head(w.nick, 28), gate2 = ico('portal', 16); gate2.className = 'pp-h'; hd.appendChild(gate2); n.e.appendChild(hd); n.e.appendChild(el('span', { className: 'ic-n' }, [el('span', { className: 'pp-a' }), el('span', { className: 'pp-b' })])); n.a = p; }
      else n.a = n.p; n.w = w; n.b = p; n.t = now; n.e.classList.toggle('off', !w.on); n.e.style.opacity = w.old ? Math.max(.12, w.fade) : ''; n.e.querySelector('.pp-a').textContent = (w.rel === 'me' ? w.on ? 'Вы' : 'Вы вышли здесь' : w.nick) + (person(w).pin ? ', за краем' : ''); n.e.classList.toggle('hell', w.where === 'nether'); n.e.title = w.where === 'nether' ? w.nick + ' в Незере, ' + (person(w).pin ? 'место над ним за краем карты' : 'показано место над ним') : '';
    });
    Object.keys(folk).forEach(function (k) { if (!L.some(function (w) { return w.nick === k; })) { map.drop(folk[k]); delete folk[k]; } });
    if (view === 'place' && cur.who) { var W = spotted(cur.who); if (W) { if (person(W).off !== cur.off) { cur = person(W); render(); } else if (live) live(W); } else { if (Who.me()) toast(cur.rel === 'near' ? cur.who + ': больше не видно' : cur.who + ' уже не в игре'); close(); } }
    if (!slide) slide = requestAnimationFrame(walk); map.draw();
  }
  function walk(t) {
    slide = 0; var more = false; Object.keys(folk).forEach(function (k) { var n = folk[k], u = calm.matches ? 1 : Math.max(0, Math.min(1, (t - n.t) / 2000)); n.p = [n.a[0] + (n.b[0] - n.a[0]) * u, n.a[1] + (n.b[1] - n.a[1]) * u]; if (u < 1) more = true; map.put(n); if (follow && n.w.rel === 'me') { map.c = aim(n.p, map.z, opened).slice(); map.draw(); } }); if (row.length > 1) { row.forEach(function (k) { k.s = map.screen(k.n.p); }); fanOut(); } if (more) slide = requestAnimationFrame(walk);
  }
  function locate() {
    if (!Who.me()) { Who.login({ done: locate }); return; } if (talk()) hush(); var w = self(), all = Object.keys(folk).map(function (k) { return folk[k].p; });
    if (!w) { if (!all.length) { toast(Who.down() ? 'Игровой сервер не отвечает. Попробуйте чуть позже.' : Who.me().admin ? 'Сейчас в игре никого нет' : 'Не нашли, где вы вышли из игры'); return; } fit(all, 7); var lost = Who.seen().filter(function (p) { return !folk[p.nick]; }).map(function (p) { return p.nick; }); toast(!lost.length ? 'На карте все, кто в игре' : 'В Энде, на карте его нет: ' + lost.slice(0, 3).join(', ') + (lost.length > 3 ? ' и ещё ' + (lost.length - 3) : '')); return; }
    if (w.where === 'end') { toast('Вы в Энде, на этой карте его нет'); return; }
    var n = folk[w.nick], z = Math.max(8, Math.min(9.6, map.z)); map.fly(aim(n.b, z, opened), z, 900, function () { if (w.on) { follow = true; lit(); } }); if (!w.on) toast('Вас нет в игре. Показываем, где вы вышли'); else if (person(w).off) toast('Вы за краем карты: ' + xz(person(w).x, person(w).z));
  }
  /* Лица в списке играющих: нажали того, кого видно, карта идёт к нему */
  wrap.addEventListener('click', function (e) { var f = e.target.closest('.ol-r, .ch-n'), w = f && spotted(f.dataset.nick); if (w) choose(person(w)); });
  function beatNow() { tick(); if (wish) { wish = false; locate(); } }
  function relog() { free(); lit(); wrap.classList.toggle('all', !!(Who.me() && Who.me().admin)); tick(); } var off = Who.on(relog), beat = Who.watch(beatNow);
  /* Подсказки: по одной, тем, кто на карте впервые. Уходят сами, по крестику или когда нажали то, о чём речь. Что показано, помнит браузер.
     Новая кнопка на карте: добавьте строку, её увидят и те, кто остальное уже знает. Открыто что-то другое: ждём */
  function tips() {
    var LIST = [
      ['chat', '.ch-r', 'u', 'Чат сервера', 'Пишите отсюда: сообщение увидят в игре и в Discord.'],
      ['find', '[data-v=list]', 'r', 'Поиск', 'Найдёт город, постройку или место по координатам.'],
      ['way', '[data-v=route]', 'r', 'Маршрут', 'Покажет, как дойти, доплыть или доехать на метро через Незер.'],
      ['me', '.m5-g', 'l', 'Где я', 'Войдите с ником и паролем из игры. Карта покажет вас, соклановцев и союзников.']
    ], TIME = 9000, known = store('tips'); if (!Array.isArray(known)) known = []; store('tips', known); if (!store('tips')) return; // браузер не запоминает: не надоедаем при каждом заходе
    var todo = LIST.filter(function (s) { return known.indexOf(s[0]) < 0; }), all = todo.length, now = null, card = null, ring = null, bar = null, left = 0, id = 0, wait = 1500; if (!all) return;
    function drop() { if (card) { card.remove(); ring.remove(); card = null; } }
    function done(s) { if (known.indexOf(s[0]) < 0) known.push(s[0]); store('tips', known); todo = todo.filter(function (o) { return o !== s; }); drop(); now = null; if (!todo.length) stop(); }
    function stop() { clearInterval(id); drop(); wrap.removeEventListener('click', hit, true); document.removeEventListener('keydown', esc); offs(); }
    function skip() { LIST.forEach(function (s) { if (known.indexOf(s[0]) < 0) known.push(s[0]); }); store('tips', known); stop(); }
    function hit(e) { todo.slice().forEach(function (s) { if (e.target.closest(s[1])) { wait = 900; done(s); } }); }
    function esc(e) { if (e.key === 'Escape' && card) skip(); }
    function put(s, box) {
      var W = wrap.getBoundingClientRect(); if (s[2] !== 'u') card.style.maxWidth = (s[2] === 'l' ? box.left - W.left : W.right - box.right) - 28 + 'px'; // узкий экран: не наезжаем на саму кнопку
      var w = card.offsetWidth, h = card.offsetHeight, x, y, mid; ring.style.cssText = 'left:' + (box.left - W.left - 4) + 'px;top:' + (box.top - W.top - 4) + 'px;width:' + (box.width + 8) + 'px;height:' + (box.height + 8) + 'px';
      if (s[2] === 'u') { x = box.left - W.left; y = box.top - W.top - h - 16; mid = 26; } else { x = s[2] === 'r' ? box.right - W.left + 16 : box.left - W.left - w - 16; mid = box.top - W.top + box.height / 2; y = Math.max(12, Math.min(W.height - h - 12, mid - 32)); mid = mid - y - 6; }
      card.style.left = Math.max(12, Math.min(W.width - w - 12, x)) + 'px'; card.style.top = y + 'px'; card.style.setProperty('--a', mid + 'px');
    }
    function draw(s) {
      drop(); now = s; left = TIME; bar = el('i', { className: 'tp-t' }); ring = el('div', { className: 'tp-o' });
      card = el('div', { className: 'tp ' + s[2], role: 'status' }, [el('b', {}, s[3]), el('p', {}, s[4]), el('div', { className: 'tp-f' }, [el('span', {}, all > 1 ? all - todo.length + 1 + ' из ' + all : ''), el('button', { type: 'button', className: 'tp-n', on: { click: function () { wait = 0; done(s); if (todo.length) turn(); } } }, todo.length > 1 ? 'Дальше' : 'Понятно')]), el('button', { type: 'button', className: 'tp-x', 'aria-label': 'Закрыть подсказки', title: 'Закрыть подсказки', on: { click: skip } }, line('close')), bar]);
      wrap.appendChild(ring); wrap.appendChild(card);
    }
    function turn() {
      if (view !== 'idle' || talk() || !menu.hidden || document.hidden || document.querySelector('dialog[open]')) { if (card) { drop(); wait = 900; } return; }
      if ((wait -= 200) > 0) return; var s = now || todo.filter(function (o) { var e = wrap.querySelector(o[1]); return e && e.getClientRects().length; })[0]; if (!s) return stop(); var e = wrap.querySelector(s[1]); if (!e || !e.getClientRects().length) { now = null; drop(); return; }
      if (!card) draw(s); put(s, e.getBoundingClientRect()); if (!card.matches(':hover') && !card.contains(document.activeElement)) left -= 200; bar.style.transform = 'scaleX(' + Math.max(0, left / TIME) + ')'; if (left <= 0) { wait = 300; done(s); }
    }
    wrap.addEventListener('click', hit, true); document.addEventListener('keydown', esc); id = setInterval(turn, 200); unhint = stop;
  }
  var unhint = null; function offs() { unhint = null; }
  render(); relog(); loadMine(); open2(location.hash); tips();
  addEventListener('hashchange', function () { if (location.hash !== said) open2(location.hash); }); return function () { if (unhint) unhint(); beat(); off(); cancelAnimationFrame(slide); map.stop(); document.removeEventListener('keydown', esc); document.removeEventListener('pointerdown', away); document.removeEventListener('pointerdown', outer); };
}

/* Настройки карты пишет Overviewer при каждой дорисовке. Не те, что мы знаем (мир вырос, формат сменился): открываем прежнюю карту, она разберётся сама */
var c = window.overviewerConfig, t = c && c.tilesets && c.tilesets[0];
if (!t) { window.tcMapFail(); return; }
if (t.zoomLevels !== 11 || c.CONST.tileSize !== 384 || t.north_direction !== 1) { location.replace('/map?old=1' + location.hash); return; }
CFG.tiles = '/livemap/' + (t.base || '') + t.path; CFG.ext = '.' + (t.imgextension || 'jpg') + (c.map.cacheTag ? '?c=' + c.map.cacheTag : ''); CFG.rendered = t.last_rendertime || Date.now() / 1000;
mapPage(document.getElementById('tc-map')); window.tcMapReady();
})();
