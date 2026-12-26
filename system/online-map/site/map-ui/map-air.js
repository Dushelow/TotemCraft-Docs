/* Атмосфера карты: туман за краем мира, тени облаков на земле, время суток и огни городов.
   Всё привязано к миру и лежит под метками, линиями и кнопками. */
(function () {
  if (!window.DOMMatrix || !window.ResizeObserver || !window.MutationObserver) return;
  var mp = document.querySelector('.tcm > .mp'), base = mp && mp.querySelector('.mp-b'), svg = mp && mp.querySelector('svg.ln');
  if (!base || !svg) return;
  var WORLD = 786432, CX = 393216, CY = 396198, RX = 240000, RY = 120000, calm = matchMedia('(prefers-reduced-motion: reduce)');
  function px(x, y, z) { return [393216 + 12 * (x - z), 396966 + 6 * (x + z) - 12 * y]; }
  function canvas(css) { var c = document.createElement('canvas'); c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;' + css; return c; }
  var back = canvas(''), slab = canvas(''), water = canvas('mix-blend-mode:screen'), sky2 = canvas(''), fall = canvas(''), shade = canvas('mix-blend-mode:multiply'), glow = canvas('mix-blend-mode:screen');
  mp.insertBefore(slab, mp.firstChild); mp.insertBefore(back, slab); mp.insertBefore(water, svg); mp.insertBefore(shade, svg); mp.insertBefore(fall, svg); mp.insertBefore(glow, svg); mp.insertBefore(sky2, svg);
  /* Слои, привязанные к земле, больше экрана на запас PAD: при перетаскивании они просто сдвигаются вместе с картой */
  var ground = [slab, water, shade, fall, glow, sky2], PAD = 0, drawnAt = null, dragAt = -1e4; ground.forEach(function (c) { c.style.willChange = 'transform'; });
  function pad() { var w = mp.clientWidth, v = Math.round(Math.min(96, w * .12)); if (v === PAD) return; PAD = v; ground.forEach(function (c) { c.style.left = c.style.top = -v + 'px'; c.style.width = c.style.height = 'calc(100% + ' + 2 * v + 'px)'; }); }
  var layers = [].slice.call(mp.querySelectorAll('.mp-l'));

  /* Бесшовный узор облаков: белый цвет, меняется только прозрачность */
  function cloud(rgb, lo, hi, thin) {
    var N = 256, c = document.createElement('canvas'), x, i, j, o; c.width = c.height = N; x = c.getContext('2d'); var im = x.createImageData(N, N), g = [], s = 11;
    function rnd() { s = (s * 16807) % 2147483647; return s / 2147483647; }
    for (o = 0; o < 5; o++) { g[o] = []; for (i = 0; i < 1 << 2 * (o + 2); i++) g[o].push(rnd()); }
    for (j = 0; j < N; j++) for (i = 0; i < N; i++) {
      var v = 0, a = .5; for (o = 0; o < 5; o++) { var n = 4 << o, u = i / N * n, w = j / N * n, X = u | 0, Y = w | 0, fx = u - X, fy = w - Y; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); var X1 = (X + 1) % n, Y1 = (Y + 1) % n, G = g[o]; v += a * ((G[Y * n + X] * (1 - fx) + G[Y * n + X1] * fx) * (1 - fy) + (G[Y1 * n + X] * (1 - fx) + G[Y1 * n + X1] * fx) * fy); a /= 2; }
      if (thin) v = 1 - Math.abs(v - .48) * thin;
      v = Math.max(0, Math.min(1, (v - lo) / (hi - lo))); v = v * v * (3 - 2 * v); var k = (j * N + i) * 4; im.data[k] = rgb[0]; im.data[k + 1] = rgb[1]; im.data[k + 2] = rgb[2]; im.data[k + 3] = v * 255;
    }
    x.putImageData(im, 0, 0); return c;
  }
  var dark = cloud([38, 48, 82], .5, .66), strand = cloud([150, 182, 220], .44, .7), mist = cloud([92, 84, 190], .42, .8), ripA = cloud([176, 216, 245], .45, 1, 9), ripB = cloud([255, 255, 255], .55, .7);

  /* Время суток: цвет света на земле, сила теней, огни, цвет тумана за краем */
  var DAY = [
    { t: 0, l: [86, 104, 172], s: .22, f: 1 },
    { t: 4.6, l: [92, 108, 172], s: .22, f: 1 },
    { t: 6.3, l: [255, 206, 176], s: .4, f: .3 },
    { t: 8.5, l: [255, 250, 238], s: .55, f: 0 },
    { t: 16, l: [255, 250, 236], s: .55, f: 0 },
    { t: 18.6, l: [255, 176, 122], s: .42, f: .45 },
    { t: 20.4, l: [120, 112, 176], s: .28, f: .95 },
    { t: 22, l: [86, 104, 172], s: .22, f: 1 }, { t: 24, l: [86, 104, 172], s: .22, f: 1 }];
  function mix(a, b, u) { return a + (b - a) * u; }
  function sky(h) { for (var i = 0; DAY[i + 1].t < h; i++); var a = DAY[i], b = DAY[i + 1], u = (h - a.t) / (b.t - a.t), m3 = function (p, q) { return p.map(function (v, k) { return Math.round(mix(v, q[k], u)); }); }; return { l: m3(a.l, b.l), s: mix(a.s, b.s, u), f: mix(a.f, b.f, u) }; }

  /* Огни: только места, которые уже есть на карте. У городов россыпь окон */
  var lamps = []; ((window.TC_MAP || {}).places || []).forEach(function (p, n) {
    if (p.hide || p.wait) return; var city = p.kind === 'city' || p.kind === 'start', s = 7 + n * 131, d = []; function r() { s = (s * 16807) % 2147483647; return s / 2147483647; } r(); r();
    for (var i = 0; i < (city ? 34 : 9); i++) { var a = r() * 6.283, q = Math.pow(r(), .8); d.push([Math.cos(a) * q, Math.sin(a) * q * .5, .5 + r() * .5]); }
    lamps.push({ p: px(p.x, p.y || 64, p.z), city: city, d: d });
  });
  var spot = document.createElement('canvas'); spot.width = spot.height = 128; (function (x) { var g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,206,130,1)'); g.addColorStop(.35, 'rgba(255,180,95,.5)'); g.addColorStop(1, 'rgba(255,150,60,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); })(spot.getContext('2d'));

  var shape = [], clipped = '', place = '', painted = 0, odd = 0, hour = 13, wind = 0, raf = 0, last = 0;
  function fit(c, w, h, d) { w = Math.ceil(w * d); h = Math.ceil(h * d); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } var x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, w, h); x.setTransform(d, 0, 0, d, 0, 0); return x; }
  /* Узор одним куском, без стыков: размер в единицах мира, поэтому при приближении он растёт вместе с землёй */
  function pattern(x, img, ox, oy, k, w, h, W, power, dx, dy, op) {
    if (power < .01) return; var s = W * k / 256, p = x.createPattern(img, 'repeat'), P = W * k;
    p.setTransform(new DOMMatrix([s, 0, 0, s / 2, (ox + dx * P) % P, (oy + dy * P / 2) % (P / 2)])); x.globalCompositeOperation = op || 'source-over'; x.globalAlpha = power; x.fillStyle = p; x.fillRect(0, 0, w, h); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  }
  function ramp(v, a, b) { return Math.max(0, Math.min(1, (v - a) / (b - a))); }

  /* Космос: цвет по времени суток, туманность и два слоя звёзд плывут с разной скоростью, солнце и луна обходят мир */
  var SPACE = [[0, [9, 11, 28], [16, 12, 38], 1], [4.8, [12, 13, 34], [26, 17, 46], 1], [6.4, [30, 26, 62], [84, 44, 70], .7], [9, [16, 32, 66], [24, 50, 88], .5], [15.5, [16, 32, 66], [24, 50, 88], .5], [18.5, [36, 22, 56], [96, 42, 48], .7], [20.6, [16, 14, 40], [34, 18, 50], 1], [24, [9, 11, 28], [16, 12, 38], 1]];
  function starTile(n, seed, big) {
    var c = document.createElement('canvas'), x, s = seed, i; c.width = c.height = 512; x = c.getContext('2d'); function r() { s = (s * 16807) % 2147483647; return s / 2147483647; } r(); r();
    for (i = 0; i < n; i++) { var b = r(), R = big * (.7 + b * b), X = 6 + r() * 500, Y = 6 + r() * 500, g = x.createRadialGradient(X, Y, 0, X, Y, R * 2); g.addColorStop(0, ['#fff', '#cfe0ff', '#ffe6c4'][i % 3]); g.addColorStop(1, 'rgba(255,255,255,0)'); x.globalAlpha = .3 + b * .7; x.fillStyle = g; x.fillRect(X - R * 2, Y - R * 2, R * 4, R * 4); } return c;
  }
  var farStars = starTile(120, 77, .8), nearStars = starTile(26, 991, 1.3);
  function starLayer(x, img, dx, dy, a, w, h) { var p = x.createPattern(img, 'repeat'); p.setTransform(new DOMMatrix([1, 0, 0, 1, dx % 512, dy % 512])); x.globalAlpha = a; x.fillStyle = p; x.fillRect(0, 0, w, h); x.globalAlpha = 1; }
  function space(x, w, h, cx, cy, rx, ry, now) {
    for (var i = 0; SPACE[i + 1][0] < hour; i++); var a = SPACE[i], b = SPACE[i + 1], u = (hour - a[0]) / (b[0] - a[0]), t = calm.matches ? 0 : now / 1000;
    function col(n) { return 'rgb(' + a[n].map(function (v, q) { return Math.round(mix(v, b[n][q], u)); }) + ')'; } var g = x.createLinearGradient(0, 0, w * .4, h); g.addColorStop(0, col(1)); g.addColorStop(1, col(2)); x.fillStyle = g; x.fillRect(0, 0, w, h);
    var mx = (cx - w / 2) * .06, my = (cy - h / 2) * .06, st = mix(a[3], b[3], u);
    pattern(x, mist, 0, 0, 1, w, h, 1700, .3, (mx + t * 5) / 1700, (my + t * 1.5) / 850); pattern(x, mist, 0, 0, 1, w, h, 1040, .2, (mx * 1.6 - t * 4) / 1040, (my * 1.6 + t * 2) / 520, 'lighter');
    starLayer(x, farStars, mx + t * 2, my + t * .6, st * .75, w, h); starLayer(x, nearStars, mx * 2.2 + t * 5, my * 2.2 + t * 1.5, st, w, h);
  }
  function sun(x, cx, cy, rx, ry) {
    /* 6:00 солнце встаёт слева, 12:00 над миром, 18:00 садится справа. Луна напротив */
    [[6, 'rgba(255,196,96,', '#ffd76a', '#fff2b8'], [18, 'rgba(170,196,255,', '#c9d4ea', '#eef3ff']].forEach(function (o) {
      var v = ((hour - o[0] + 24) % 24) / 12 * Math.PI; var up = ramp(Math.sin(v), -.34, .3); up = up * up * (3 - 2 * up); if (up < .004) return; x.globalAlpha = up; var X = cx - Math.cos(v) * rx * 1.02, Y = cy - Math.sin(v) * ry * 1.14, q = Math.max(9, Math.min(17, rx / 34)), G = q * 6, e = x.createRadialGradient(X, Y, 0, X, Y, G); e.addColorStop(0, o[1] + '.5)'); e.addColorStop(.4, o[1] + '.14)'); e.addColorStop(1, o[1] + '0)');
      x.fillStyle = e; x.fillRect(X - G, Y - G, G * 2, G * 2); x.fillStyle = o[2]; x.fillRect(X - q, Y - q, q * 2, q * 2); x.fillStyle = o[3]; x.fillRect(X - q * .6, Y - q * .6, q * 1.2, q * 1.2); x.globalAlpha = 1;
    });
  }

  /* Край мира. Единицы те же, что у движка карты. Размеры мира: край отступает на INSET блоков, дно FLOOR, уровень моря SEA_Y. Из них: LOW (низ стены), SEA (вода у края), SIDE (насколько срезаны боковые углы) */
  var INSET = 64, FLOOR = -64, SEA_Y = 62, LOW = 12 * (64 - FLOOR - INSET) - 20, SEA = 12 * (64 - SEA_Y - INSET), SIDE = 24 * (INSET + 8), B = 128, NB = Math.floor(2 * RX / B), wetE = new Uint8Array(NB), wetR = new Float32Array(NB).fill(1e9), tone = new Uint8Array(NB * 3), wall = [[48, 48, 50], [42, 42, 44]], wallR = [1e9, 1e9];
  /* По картинке карты узнаём, где у ближнего края вода, и какого она цвета. Чем ближе вид, тем точнее, и найденное запоминается */
  function learn(a, W, H, sc, X0, Y0) {
    var res = 1 / sc, any = false, low = [[0, 0, 0, 0], [0, 0, 0, 0]]; function at(X, Y) { var i = Math.floor((X - X0) * sc), j = Math.floor((Y - Y0) * sc); return i < 0 || j < 0 || i >= W || j >= H || !a[(j * W + i) * 4 + 3] ? -1 : (j * W + i) * 4; }
    for (var b = 0; b < NB; b++) {
      var X = CX - RX + (b + .5) * B, far = Math.abs(X - CX); if (far > RX - SIDE) continue;
      if (res < wetR[b] * .7) { var q = at(X, CY + RY - far / 2 + SEA - Math.max(60, res)); if (q >= 0) { wetE[b] = isWater(a, q) ? 1 : 0; tone[b * 3] = a[q]; tone[b * 3 + 1] = a[q + 1]; tone[b * 3 + 2] = a[q + 2]; wetR[b] = res; any = true; } }
      var e = at(X, CY + RY - far / 2 + LOW - Math.max(30, res * 1.2)), z = low[X < CX ? 0 : 1]; if (e >= 0) { z[3]++; for (var n = 0; n < 3; n++) z[n] += a[e + n]; }
    } low.forEach(function (z, i) { if (z[3] > 12 && res < wallR[i] * .7) { wall[i] = [z[0] / z[3], z[1] / z[3], z[2] / z[3]]; wallR[i] = res; } }); if (any) { was = runs; runs = null; swap = performance.now(); }
  }
  function isWater(a, i) { return a[i + 2] > a[i] + 22 && a[i + 2] > a[i + 1] + 8 && a[i] < 105; }
  var runs = null, was = null, swap = 0; function streams() { if (runs) return runs; runs = [[], []]; [-1, 1].forEach(function (side, n) { var from = -1, sum; for (var u = 0; u <= RX - SIDE; u += B) { var b = Math.floor((RX + side * (u + B / 2)) / B), on = u + B <= RX - SIDE && wetE[b]; if (on && from < 0) { from = u; sum = [0, 0, 0]; } if (on) for (var c = 0; c < 3; c++) sum[c] += tone[b * 3 + c]; if (!on && from >= 0) { var m = (u - from) / B; runs[n].push([from, u, sum.map(function (v) { return v / m; })]); from = -1; } } }); return runs; }

  /* Вода: общая маска всего мира с подложки и точная для видимого места. Новая точная плавно сменяет прежнюю, поэтому блики не гаснут */
  var world0 = null, M = null, old = null, settle = 0, tmp = document.createElement('canvas'), acc = document.createElement('canvas');
  function toMask(x, W, H, sc, X0, Y0, blurry) { var im; try { im = x.getImageData(0, 0, W, H); } catch (e) { return false; } var a = im.data; if (!blurry) learn(a, W, H, sc, X0, Y0); for (var i = 0; i < a.length; i += 4) { var ok = isWater(a, i); a[i] = a[i + 1] = a[i + 2] = 255; a[i + 3] = ok ? 255 : 0; } x.putImageData(im, 0, 0); return true; }
  function whole() {
    var I = [].slice.call(base.querySelectorAll('img')); if (!I.length || I.some(function (i) { return !i.complete || !i.getAttribute('src'); })) return setTimeout(whole, 400);
    var c = document.createElement('canvas'), x; c.width = 2304; c.height = 1536; x = c.getContext('2d', { willReadFrequently: true }); I.forEach(function (i) { if (i.naturalWidth) x.drawImage(i, (parseFloat(i.style.left) - 12.5) / 12.5 * 384, (parseFloat(i.style.top) - 25) / 12.5 * 384, 384, 384); });
    if (toMask(x, 2304, 1536, 1 / 256, WORLD / 8, WORLD / 4)) world0 = { c: c, x: WORLD / 8, y: WORLD / 4, w: 2304 * 256, h: 1536 * 256 };
  } whole();
  function findWater() {
    var w = mp.clientWidth, h = mp.clientHeight, d = Math.min(.5, 520 / Math.max(w, h)), box = mp.getBoundingClientRect(), c = document.createElement('canvas'), late = false, x; c.width = Math.ceil(w * d); c.height = Math.ceil(h * d); x = c.getContext('2d', { willReadFrequently: true });
    [].slice.call(mp.querySelectorAll('.mp-l img')).sort(function (a, b) { return (+a.style.zIndex || 0) - (+b.style.zIndex || 0); }).forEach(function (i) { if (!i.complete || !i.getAttribute('src')) { late = true; return; } if (!i.naturalWidth) return; var r = i.getBoundingClientRect(); if (r.right < box.left || r.bottom < box.top || r.left > box.right || r.top > box.bottom) return; x.drawImage(i, (r.left - box.left) * d, (r.top - box.top) * d, r.width * d + .5, r.height * d + .5); });
    var k = mp.view.k, X0 = -mp.view.x / k, Y0 = -mp.view.y / k; if (late) settle = setTimeout(findWater, 500);
    if (toMask(x, c.width, c.height, d * k, X0, Y0, late)) { old = M; M = { c: c, x: X0, y: Y0, w: c.width / d / k, h: c.height / d / k, t: performance.now() }; }
  }
  /* Два соседних размера узора плавно перетекают друг в друга, пока меняется масштаб */
  function octaves(size, k, fn) { var lv = Math.log2(size / k), n = Math.floor(lv), f = lv - n; fn(Math.pow(2, n), 1 - f); fn(Math.pow(2, n + 1), f); }
  function ripples(w, h, ox, oy, k, now, power) {
    var D = .5, x = fit(water, w, h, D), tm = now / 1000, X, Y;
    function lay(m, u) { if (!m || u <= 0) return; var a = ox + m.x * k, b = oy + m.y * k, W = m.w * k, H = m.h * k; if (u < 1) { x.globalCompositeOperation = 'destination-out'; x.globalAlpha = u; x.fillRect(a, b, W, H); x.globalCompositeOperation = 'lighter'; } else { x.clearRect(a, b, W, H); x.globalCompositeOperation = 'source-over'; } x.globalAlpha = u; x.drawImage(m.c, a, b, W, H); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; }
    lay(world0, 1); lay(old, 1); if (M) { var u = Math.min(1, (now - M.t) / 900); lay(M, u); if (u === 1) old = null; }
    Y = fit(acc, w, h, D); octaves(130, k, function (W, f) { X = fit(tmp, w, h, D); pattern(X, ripA, ox, oy, k, w, h, W, 1, tm / 46, tm / 60); pattern(X, ripB, ox, oy, k, w, h, W * .73, 1, -tm / 38, tm / 52, 'destination-in'); Y.globalCompositeOperation = 'lighter'; Y.globalAlpha = f; Y.drawImage(tmp, 0, 0, tmp.width / D, tmp.height / D); });
    x.globalCompositeOperation = 'source-in'; x.globalAlpha = power; x.drawImage(acc, 0, 0, acc.width / D, acc.height / D);
  }

  /* Водопады: где у ближнего края вода, она льётся с мира вниз и растворяется в космосе */
  var T = document.createElement('canvas');
/* Толща под миром: начинается ровно тем цветом, которым кончается стена на картинках (он снят с них), и медленно темнеет */
  function stone(side, v) { var a = wall[side < 0 ? 0 : 1], q = [a, [a[0] * .8, a[1] * .77, a[2] * .82], [24, 22, 31]], i = v < .4 ? 0 : 1, u = v < .4 ? v / .4 : (v - .4) / .6; return q[i].map(function (c, n) { return mix(c, q[i + 1][n], u); }); }
  function falls(w, h, cx, cy, ry, k, now, light) {
    var D = Math.min(1, window.devicePixelRatio || 1) * .6, x = fit(fall, w, h, D), t = calm.matches ? 0 : now / 1000, L = RY * .62 * k, S = streams(), X, turn = was ? Math.min(1, (now - swap) / 900) : 1; if (turn === 1) was = null;
    function same(q, l) { return l.some(function (z) { return Math.abs(z[0] - q[0]) < 1 && Math.abs(z[1] - q[1]) < 1; }); }
    if (was) S = [0, 1].map(function (n) { return S[n].map(function (q) { return same(q, was[n]) ? q : [q[0], q[1], q[2], turn]; }).concat(was[n].filter(function (q) { return !same(q, S[n]); }).map(function (q) { return [q[0], q[1], q[2], 1 - turn]; })); });
    [-1, 1].forEach(function (side, n) {
      var a = side < 0 ? cx - w : -cx, b = side < 0 ? cx : w - cx, any = false; if (b < 0) return; x.save(); x.setTransform(D * side, -.5 * D, 0, D, cx * D, (cy + ry + SEA * k) * D); function rgba(c, o) { return 'rgba(' + c.map(function (v, i) { return Math.round(v * light[i] / 255); }) + ',' + o + ')'; }
      /* Струи: начинаются прозрачными ещё на воде, её же цветом, поэтому море перетекает через край без ступеньки */
      var lip = Math.max(5, Math.min(40, 260 * k)), list = S[n].filter(function (q) { return (q[1] - q[0]) * k > .6 && q[1] * k > a && q[0] * k < b; }); if (!list.length) return x.restore();
      T.width = fall.width; T.height = fall.height; X = T.getContext('2d'); X.setTransform(D * side, -.5 * D, 0, D, cx * D, (cy + ry + SEA * k) * D); a = Math.max(0, a - 2); b += 2;
      list.forEach(function (q) { var c = q[2], up = [c[0] * 1.12 + 6, c[1] * 1.18 + 10, c[2] * 1.12 + 10], u0 = Math.max(q[0] * k, a), u1 = Math.min(q[1] * k, b), g = X.createLinearGradient(0, -lip, 0, L), z = lip / (L + lip); g.addColorStop(0, rgba(c, 0)); g.addColorStop(z, rgba(c, .8)); g.addColorStop(Math.min(.2, z * 2.2), rgba(c, .92)); g.addColorStop(.4, rgba(up, .6)); g.addColorStop(1, rgba(up, 0)); X.globalAlpha = q[3] === undefined ? 1 : q[3]; X.fillStyle = g; X.fillRect(u0, -lip, u1 - u0, L + lip); }); X.globalAlpha = 1;
      var y1 = Math.min(L, b / 2 + h + 900);
      octaves(70, k, function (W, f) { [[1, 5, 34, .34, 'source-atop'], [1.7, 7, 52, .22, 'source-atop'], [1.3, 6, 42, .4, 'destination-out']].forEach(function (z) { var P = W * k * z[0], Q = P * z[1], p = X.createPattern(strand, 'repeat'); p.setTransform(new DOMMatrix([P / 256, 0, 0, Q / 256, 0, t * z[2] % Q])); X.globalCompositeOperation = z[4]; X.globalAlpha = f * z[3] * (z[4] === 'source-atop' ? .3 + .7 * light[1] / 255 : 1); X.fillStyle = p; X.fillRect(a, -lip, b - a, y1 + lip); }); });
      /* Мягкие бока у широких струй */
      X.globalCompositeOperation = 'destination-out'; X.globalAlpha = 1; S[n].forEach(function (q) { var u0 = q[0] * k, u1 = q[1] * k, e = Math.min(22, (u1 - u0) * .28); if (u1 - u0 < 8 || u1 < a || u0 > b) return; [[u0, 1], [u1, -1]].forEach(function (z) { var o = X.createLinearGradient(z[0], 0, z[0] + e * z[1], 0); o.addColorStop(0, 'rgba(0,0,0,.95)'); o.addColorStop(1, 'rgba(0,0,0,0)'); X.fillStyle = o; X.fillRect(Math.min(z[0], z[0] + e * z[1]), -lip, e, y1 + lip); }); });
      x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(T, 0, 0); x.restore();
    });
  }

  /* Птицы: одна-две стаи над видимой частью карты, привязаны к земле, с тенью. Только когда светло */
  var flocks = [], nextBird = 8000, star = null, nextStar = 6000;
  function birds(x, S, t, ox, oy, k, w, h) {
    var near = ramp(Math.log2(k) + 11, 6.2, 6.8); if (near > .5 && S.f < .5 && t > nextBird && !flocks.length) { var R = Math.random() < .5 ? 1 : -1, n = 2 + Math.random() * 3 | 0; flocks.push({ x: (w * (R > 0 ? .1 + Math.random() * .45 : .45 + Math.random() * .45) - ox) / k, y: (h * (.15 + Math.random() * .6) - oy) / k, k: k, t: t, r: R, v: 52 + Math.random() * 16, n: n, a: (Math.random() - .5) * .5 }); nextBird = t + 45000 + Math.random() * 45000; }
    flocks = flocks.filter(function (f) {
      var u = (t - f.t) / 1000 * f.v / f.k, X = ox + (f.x + u * f.r) * k, Y = oy + (f.y + u * f.a) * k; var age = (t - f.t) / 1000; if (age > 6 || Math.abs(Math.log2(k / f.k)) > 1.5) return false;
      var inside = 1 - Math.abs(ox + CX * k - X) / (RX * k) - Math.abs(oy + CY * k - Y) / (RY * k); x.globalAlpha = near * ramp(inside, .02, .06) * ramp(age, 0, .8) * (1 - ramp(age, 4.8, 6)) * .85; if (x.globalAlpha > .01) for (var i = 0; i < f.n; i++) {
        var row = (i + 1) >> 1, side = i % 2 ? 1 : -1, bx = X - f.r * row * 7 + Math.sin(t / 900 + i) * 2, by = Y + side * row * 4.5 + Math.cos(t / 1100 + i * 2) * 2, c = Math.sin(t / 120 + i * 1.7) * 1.5;
        [['rgba(10,14,30,.25)', 6, 14], ['#f4f2ea', 0, 0]].forEach(function (z) { x.strokeStyle = z[0]; x.lineWidth = 1.1; x.beginPath(); x.moveTo(bx + z[1] - 2.7, by + z[2] - c); x.lineTo(bx + z[1], by + z[2]); x.lineTo(bx + z[1] + 2.7, by + z[2] - c); x.stroke(); });
      } return true;
    });
  }
  function paint() {
    raf = 0; var V = mp.view, sw = mp.clientWidth, sh = mp.clientHeight; if (!sw || !V) return; pad(); var w = sw + 2 * PAD, h = sh + 2 * PAD;
    var ox = V.x + PAD, oy = V.y + PAD, k = V.k, S = sky(hour);
    if (!k) return; var cx = ox + CX * k, cy = oy + CY * k, rx = RX * k, ry = RY * k, x;
    /* Обрезка простая и всегда одна: бока и низ каменной стены. Дальний край вырезан в самих картинках (put в map-nav.js) */
    var half = RX - SIDE, side = cy + ry - half * k / 2 + LOW * k; var roof = cy - ry - 3000 * k - 50; shape = [[cx - half * k, roof], [cx + half * k, roof], [cx + half * k, side], [cx, cy + ry + LOW * k], [cx - half * k, side]];
    var clip = 'polygon(' + shape.map(function (p) { return (p[0] - PAD - V.lx).toFixed(0) + 'px ' + (p[1] - PAD - V.ly).toFixed(0) + 'px'; }).join(',') + ')'; if (clip !== clipped) { clipped = clip; layers.forEach(function (l) { l.style.clipPath = clip; }); }
    function outline(x) { x.beginPath(); shape.forEach(function (p, i) { if (i) x.lineTo(p[0], p[1]); else x.moveTo(p[0], p[1]); }); x.closePath(); }
    var corner = [[0, 0], [w, 0], [0, h], [w, h]].some(function (p) { return Math.abs(p[0] - cx) / rx + Math.abs(p[1] - cy) / ry > .985; });

    var now = performance.now(), key = [ox, oy, k, w, h].join(), moved = key !== place; if (moved) { place = key; clearTimeout(settle); settle = setTimeout(findWater, 450); }
    drawnAt = [V.x, V.y, k, sw, sh]; ground.forEach(function (c) { c.style.transform = 'translate3d(0,0,0)'; });
    back.style.display = slab.style.display = corner ? '' : 'none';
    if (corner && (moved || (odd = !odd))) {
      x = fit(back, sw, sh, 1); space(x, sw, sh, cx - PAD, cy - PAD, rx, ry, now);
      /* Падающая звезда изредка */
      if (!calm.matches) { if (!star && now > nextStar) { star = { t: now, x: Math.random() * sw, y: Math.random() * sh * .5 }; nextStar = now + 14000 + Math.random() * 20000; } if (star) { var u = (now - star.t) / 900; if (u > 1) star = null; else { var sx = star.x + u * 260, sy = star.y + u * 110, gr = x.createLinearGradient(sx, sy, sx - 90, sy - 38); gr.addColorStop(0, 'rgba(255,255,255,' + .8 * Math.sin(u * 3.14) + ')'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.strokeStyle = gr; x.lineWidth = 1.5; x.beginPath(); x.moveTo(sx, sy); x.lineTo(sx - 90, sy - 38); x.stroke(); } } }
      x = fit(slab, w, h, 1); sun(x, cx, cy, rx, ry);
      /* Толща мира: продолжает каменную стену с картинок без шва. Свет слева, правая грань темнее */
      var L = S.l.map(function (v) { return v / 255; }), dep = ry * .2;
      [[-1], [1]].forEach(function (z) {
        x.save(); x.setTransform(z[0], -.5, 0, 1, cx, cy + ry + (LOW - 40) * k); var N = 26, len = (RX - SIDE) * k; x.beginPath(); x.moveTo(0, 0);
        for (var i = 0; i < N; i++) { var e = dep * (.62 + .38 * Math.abs(Math.sin(i * 2.3 + z[0]) * Math.cos(i * .9))) * Math.min(1, (1 - i / N) * 6 + .02); x.lineTo(len * i / N, e); x.lineTo(len * (i + 1) / N, e); } x.lineTo(len, 0); x.closePath();
        var g = x.createLinearGradient(0, 0, 0, dep); [0, .4, 1].forEach(function (v) { g.addColorStop(v, 'rgb(' + stone(z[0], v).map(function (c, n) { return Math.round(c * L[n]); }) + ')'); }); x.fillStyle = g; x.fill(); x.restore();
      });
    }
    fall.style.display = corner ? '' : 'none'; if (corner) falls(w, h, cx, cy, ry, k, now, S.l);
    /* Блики на воде */
    var rip = !calm.matches && !slow; water.style.display = rip ? '' : 'none'; if (rip) ripples(w, h, ox, oy, k, now, S.f > .5 ? .08 : .1);

    x = fit(shade, w, h, .5); x.save(); outline(x); x.clip(); x.fillStyle = 'rgb(' + S.l + ')'; x.fillRect(0, 0, w, h); var zoom = Math.log2(k) + 11; pattern(x, dark, ox, oy, k, w, h, 300000, S.s * (1 - ramp(zoom, 4.6, 6.4)), wind, wind * .5); pattern(x, dark, ox, oy, k, w, h, 21000, S.s * .8 * ramp(zoom, 5.6, 7.2), wind * 1.6, wind * .8);
    var y = S.f > .02 ? fit(glow, w, h, 1) : null;
    if (S.f > .02) lamps.forEach(function (l) {
      var X = ox + l.p[0] * k, Y = oy + l.p[1] * k, R = Math.max(l.city ? 62 : 26, (l.city ? 110 : 45) * 12 * k); if (X < -R || Y < -R || X > w + R || Y > h + R) return;
      x.globalCompositeOperation = 'lighter'; x.globalAlpha = S.f * .85; x.drawImage(spot, X - R * 1.25, Y - R * .75, R * 2.5, R * 1.5);
      y.globalCompositeOperation = 'lighter'; y.globalAlpha = S.f * Math.max(.12, Math.min(.5, 34 / R)); y.drawImage(spot, X - R, Y - R * .6, R * 2, R * 1.2);
      var e = Math.min(9, Math.max(3, R / 22)); l.d.forEach(function (d) { y.globalAlpha = S.f * d[2] * .8; y.drawImage(spot, X + d[0] * R * .85 - e, Y + d[1] * R - e, e * 2, e * 2); });
    });
    x.restore();
    if (corner) { /* у дальнего края свет ложится на деревья и горы, но не на космос за ними */
      var box = mp.getBoundingClientRect(), m = fit(tmp, w, h, .5), any = false; [].forEach.call(mp.querySelectorAll('.mp-l img[data-rim]'), function (i) { var q = i.getBoundingClientRect(); if (!i.complete || !i.naturalWidth || q.right < box.left || q.left > box.right || q.bottom < box.top || q.top > box.bottom) return; any = true; m.drawImage(i, q.left - box.left + PAD, q.top - box.top + PAD, q.width, q.height); });
      var far = 1000 * k; x.save(); x.beginPath(); x.moveTo(cx - rx, -9); x.lineTo(cx + rx, -9); x.lineTo(cx + rx, cy + far); x.lineTo(cx, cy - ry + far); x.lineTo(cx - rx, cy + far); x.closePath(); x.clip(); if (any) { x.globalCompositeOperation = 'destination-in'; x.drawImage(tmp, 0, 0, tmp.width * 2, tmp.height * 2); } else x.clearRect(0, 0, w, h); x.restore();
    }
    glow.style.display = S.f > .02 ? '' : 'none'; var fly = !calm.matches && Math.log2(k) + 11 > 6.2; sky2.style.display = fly ? '' : 'none'; if (fly) birds(fit(sky2, w, h, Math.min(2, window.devicePixelRatio || 1)), S, now, ox, oy, k, w, h);
    painted = now;
  }
  function ask() { if (!raf) raf = requestAnimationFrame(paint); }
  /* Карта сдвинулась: пока хватает запаса, двигаем готовые слои. Сменился масштаб или запас кончился: рисуем сразу */
  mp.onview = function () {
    var V = mp.view, d = drawnAt; if (!d || d[2] !== V.k || d[3] !== mp.clientWidth || d[4] !== mp.clientHeight || Math.abs(V.x - d[0]) > PAD - 2 || Math.abs(V.y - d[1]) > PAD - 2) return paint();
    var q = window.devicePixelRatio || 1, t = 'translate3d(' + Math.round((V.x - d[0]) * q) / q + 'px,' + Math.round((V.y - d[1]) * q) / q + 'px,0)'; dragAt = performance.now(); ground.forEach(function (c) { c.style.transform = t; });
  }; if (mp.view) paint(); new ResizeObserver(ask).observe(mp);

  /* Часы: игровое время и время устройства, слева от стрелки севера. Игровое приходит с сервера вместе с чатом (/live), между ответами идёт само */
  var ck = document.createElement('div'), north = document.querySelector('.m3-r'), shown = ''; ck.className = 'air-c';
  ck.innerHTML = '<span title="Время в игре" hidden><svg width="18" height="18" viewBox="0 0 18 18"></svg><b></b><small>в игре</small></span><span title="Время на вашем устройстве"><b></b><small>у вас</small></span>'; north.parentNode.append(ck);
  var day = null, known = false; function sync(d) {
    if (window.tcDay && window.tcDay !== day) { day = window.tcDay; day.at = performance.now(); }
    if (!day) return; var goal = (day.t / 1000 + 6 + (day.run ? (performance.now() - day.at) / 50000 : 0)) % 24, off = (goal - hour + 36) % 24 - 12;
    if (!known) { known = true; hour = goal; ck.firstChild.hidden = false; } else hour = (hour + off * Math.min(1, d / 700) + 24) % 24;
  }
  function two(v) { return ('0' + v).slice(-2); }
  function clock() { var m = Math.floor(hour * 60 / 5) * 5, a = two(m / 60 | 0) + ':' + two(m % 60), D = new Date(), r = two(D.getHours()) + ':' + two(D.getMinutes()); if (a + r === shown) return; shown = a + r; var b = ck.querySelectorAll('b'); b[0].textContent = a; b[1].textContent = r; ck.querySelector('svg').innerHTML = hour >= 5.5 && hour < 18.8 ? '<path fill="#f2c14e" d="M5 5h8v8H5zM8 0h2v3H8zM8 15h2v3H8zM0 8h3v2H0zM15 8h3v2h-3z"/>' : '<path fill="#cfd8ee" d="M6 2h5v2H9v2H8v5h1v2h2v1h4v1h-2v1H6v-1H4v-2H3V6h1V4h2z"/>'; }
  /* Слабое устройство: если браузер не успевает, сначала убираем блики, потом почти останавливаем движение */
  var slow = 0, seen = 0, late = 0, prev = 0;
  (function tick(t) {
    requestAnimationFrame(tick); if (document.hidden) { prev = 0; return; }
    if (prev) { seen++; if (t - prev > 45) late++; if (seen >= 90) { if (late > 45 && slow < 2) slow++; seen = late = 0; } } prev = t;
    if (t - last < (calm.matches || slow > 1 ? 1000 : t - dragAt < 150 ? 64 : 32)) return; var d = Math.min(1000, t - last); last = t; sync(d); clock(); if (!calm.matches) wind += d / 170000; if (performance.now() - painted > 20) paint();
  })(0);
})();
