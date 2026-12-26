/* Атмосфера карты: туман за краем мира, тени облаков на земле, время суток и огни городов.
   Всё привязано к миру и лежит под метками, линиями и кнопками. */
(function () {
  if (!window.DOMMatrix || !window.ResizeObserver || !window.MutationObserver) return;
  var mp = document.querySelector('.tcm > .mp'), base = mp && mp.querySelector('.mp-b'), svg = mp && mp.querySelector('svg.ln');
  if (!base || !svg) return;
  var WORLD = 786432, CX = 393216, CY = 396198, RX = 240000, RY = 120000, calm = matchMedia('(prefers-reduced-motion: reduce)');
  function px(x, y, z) { return [393216 + 12 * (x - z), 396966 + 6 * (x + z) - 12 * y]; }
  function canvas(css) { var c = document.createElement('canvas'); c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;' + css; return c; }
  var back = canvas(''), slab = canvas(''), ghost = canvas('display:none'), haze = canvas(''), water = canvas('mix-blend-mode:screen'), sky2 = canvas(''), fall = canvas(''), shade = canvas('mix-blend-mode:multiply'), living = canvas('opacity:0;transition:opacity 1s'), glow = document.createElement('div'); glow.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none';
  mp.insertBefore(ghost, mp.firstChild); mp.insertBefore(slab, ghost); mp.insertBefore(back, slab); mp.insertBefore(water, svg); mp.insertBefore(haze, svg); mp.insertBefore(shade, svg); mp.insertBefore(living, svg); mp.insertBefore(fall, svg); mp.insertBefore(glow, svg); mp.insertBefore(sky2, svg);
  /* Слои, привязанные к земле, больше экрана на запас PAD: при перетаскивании они просто сдвигаются вместе с картой */
  var ground = [slab, ghost, haze, water, shade, living, fall, sky2], PAD = 0, drawnAt = null, dragAt = -1e4, zoomAt = -1e4; ground.forEach(function (c) { c.style.willChange = 'transform'; c.style.transformOrigin = '0 0'; });
  /* Сколько движения тянет устройство: 0 всё, 1 без бликов и реже, 2 движется только сама карта. Начинаем с догадки, дальше смотрим на настоящие кадры и запоминаем на сутки */
  var slow = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4 ? 1 : 0;
  try { var kept = JSON.parse(localStorage.getItem('tcAir2') || 'null'); if (kept && Date.now() - kept.at < 864e5) slow = Math.max(slow, kept.slow); } catch (e) {}
  /* Браузер без видеокарты: всё рисует процессор, и дороже всего слои во весь экран, особенно со смешением цвета. Там без бликов и теней облаков, а цвет суток ложится простой краской */
  var bare = (function () { try { var g = document.createElement('canvas').getContext('webgl', { failIfMajorPerformanceCaveat: true }), e = g && g.getExtension('WEBGL_lose_context'); if (e) e.loseContext(); return !g; } catch (x) { return true; } })(); if (bare) slow = 2;
  var tint = document.createElement('div'); tint.style.cssText = 'position:absolute;inset:0;pointer-events:none;display:none'; if (bare) mp.insertBefore(tint, shade);
  function paintOf(c) { var a = Math.max(.001, 1 - (c[0] + c[1] + c[2]) / 765); return 'rgba(' + c.map(function (v) { return Math.round(Math.max(0, 115 * (v / 255 - 1 + a) / a)); }) + ',' + a.toFixed(3) + ')'; }
  function level(n, keep) { slow = n; drawn = lit = ''; if (keep) try { localStorage.setItem('tcAir2', JSON.stringify({ slow: n, at: Date.now() })); } catch (e) {} }
  function pad(zoom) { var w = mp.view.w, v = Math.round(zoom ? Math.max(w, mp.view.h) * .22 : Math.min(160, w * .12)); if (v === PAD) return; PAD = v; ground.forEach(function (c) { c.style.left = c.style.top = -v + 'px'; c.style.width = c.style.height = 'calc(100% + ' + 2 * v + 'px)'; }); }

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
  var dark = cloud([10, 16, 34], .47, .68), dusk = cloud([8, 9, 20], .42, .74), lit0 = cloud([226, 216, 204], .46, .78), strand = cloud([150, 182, 220], .44, .7), mist = cloud([92, 84, 190], .42, .8), ripA = cloud([176, 216, 245], .45, 1, 9), ripB = cloud([255, 255, 255], .55, .7);

  /* Время суток: цвет света на земле, сила теней, огни, цвет тумана за краем */
  var DAY = [
    { t: 0, l: [86, 104, 172], s: .22, f: 1 },
    { t: 4.6, l: [92, 108, 172], s: .22, f: 1 },
    { t: 6.3, l: [255, 206, 176], s: .4, f: .3 },
    { t: 8.5, l: [255, 255, 255], s: .55, f: 0 },
    { t: 16, l: [255, 255, 255], s: .55, f: 0 },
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

  var shape = [], place = '', drawn = '', baseAt = null, fade = null, lvl = null, lit = '', turn = 0, painted = 0, hour = 13, wind = 0, raf = 0, last = 0, soft = null; /* soft: масштаб с задержкой. Узоры выбирают размер по нему, поэтому после приближения перетекают, а не сменяются рывком */
  /* Огни места: готовая картинка, её только двигает и растягивает видеокарта. Размер верный в каждом кадре, ничего не раздувается и не догоняет масштаб. Обычное наложение, без сложения света: соседние огни не сливаются в белое пятно */
  lamps.forEach(function (l) {
    var c = document.createElement('canvas'), x, W = 128; c.width = 256; c.height = 154; x = c.getContext('2d'); x.globalAlpha = .45; x.drawImage(spot, 0, 0, 256, 154); x.globalCompositeOperation = 'lighter';
    l.d.forEach(function (d) { var e = 4 + 2 * d[2]; x.globalAlpha = d[2] * .75; x.drawImage(spot, W + d[0] * W * .85 - e, 77 + d[1] * W - e, e * 2, e * 2); });
    c.style.cssText = 'position:absolute;left:0;top:0;display:none;transform-origin:0 0;will-change:transform'; glow.append(c); l.c = c; l.on = false;
  });
  function lights(V, w, h, power) {
    var on = power > .02; if (on !== glow.on) { glow.on = on; glow.style.display = on ? '' : 'none'; } if (!on) return; var o = power.toFixed(2); if (glow.o !== o) glow.style.opacity = glow.o = o;
    lamps.forEach(function (l) {
      var X = V.x + l.p[0] * V.k, Y = V.y + l.p[1] * V.k, R = Math.max(l.city ? 62 : 26, (l.city ? 110 : 45) * 12 * V.k), see = X > -R && Y > -R && X < w + R && Y < h + R; if (see !== l.on) { l.on = see; l.c.style.display = see ? '' : 'none'; } if (!see) return;
      l.c.style.transform = 'translate3d(' + (X - R).toFixed(1) + 'px,' + (Y - R * .6).toFixed(1) + 'px,0) scale(' + (R / 128).toFixed(4) + ')'; var a = (1 - .65 * ramp(R, 70, 420)).toFixed(2); if (l.a !== a) l.c.style.opacity = l.a = a;
    });
  }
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
  /* Каждый слой рисуется один раз с запасом в свой период, дальше видеокарта только двигает его: у каждого своя скорость */
  var SKY = [ { P: 1700, Q: 850, D: .125, f: .06, v: [5, 1.5], o: .3, draw: function (x, w, h) { pattern(x, mist, 0, 0, 1, w, h, 1700, 1, 0, 0); } }, { P: 1040, Q: 520, D: .125, f: .096, v: [-4, 2], o: .2, draw: function (x, w, h) { pattern(x, mist, 0, 0, 1, w, h, 1040, 1, 0, 0); } },
    { P: 512, Q: 512, D: 1, f: .06, v: [2, .6], star: .75, img: farStars }, { P: 512, Q: 512, D: 1, f: .132, v: [5, 1.5], star: 1, img: nearStars } ], skySize = '', skyHour = '', space = document.createElement('div');
  space.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none'; mp.insertBefore(space, slab); space.append(back);
  SKY.forEach(function (l) { l.e = document.createElement('canvas'); l.e.style.cssText = 'position:absolute;left:0;top:0;will-change:transform'; if (!bare) space.append(l.e); });
  function skyPaint(w, h) {
    if (bare) skySize = w + '_' + h; else if (skySize !== w + '_' + h) { skySize = w + '_' + h; SKY.forEach(function (l) {
      var W = w + l.P, H = h + l.Q, x; l.e.style.width = W + 'px'; l.e.style.height = H + 'px'; x = fit(l.e, W, H, l.D); if (l.img) { x.fillStyle = x.createPattern(l.img, 'repeat'); x.fillRect(0, 0, W, H); } else l.draw(x, W, H); }); }
    var at = Math.round(hour * (bare ? 3 : 30)); if (skyHour === at + skySize) return; skyHour = at + skySize;
    for (var i = 0; SPACE[i + 1][0] < hour; i++); var a = SPACE[i], b = SPACE[i + 1], u = (hour - a[0]) / (b[0] - a[0]), x = fit(back, w, h, bare ? 1 : .25), st = mix(a[3], b[3], u);
    function col(n) { return 'rgb(' + a[n].map(function (v, q) { return Math.round(mix(v, b[n][q], u)); }) + ')'; } var g = x.createLinearGradient(0, 0, w * .4, h); g.addColorStop(0, col(1)); g.addColorStop(1, col(2)); x.fillStyle = g; x.fillRect(0, 0, w, h);
    SKY.forEach(function (l) { var o = l.star ? l.star * st : l.o; if (!bare) l.e.style.opacity = o; else if (l.img) { x.globalAlpha = o; x.fillStyle = x.createPattern(l.img, 'repeat'); x.fillRect(0, 0, w, h); x.globalAlpha = 1; } else pattern(x, mist, 0, 0, 1, w, h, l.P, o, 0, 0); });
  }
  function skyMove(cx, cy, w, h) {
    if (bare) return; /* небо одной картинкой, стоит на месте */
    SKY.forEach(function (l) { var X = (cx - w / 2) * l.f + flow * l.v[0], Y = (cy - h / 2) * l.f + flow * l.v[1]; l.e.style.transform = 'translate3d(' + (((X % l.P) + l.P) % l.P - l.P).toFixed(2) + 'px,' + (((Y % l.Q) + l.Q) % l.Q - l.Q).toFixed(2) + 'px,0)'; });
  }

  /* Облака над миром, как в стратегиях: два слоя шума едут навстречу, третий, крупный, решает, где вообще есть облака. Поэтому они мелкие, рваные, сами собираются и тают. Тень на земле из того же узора.
     Поле маленькое (FW на FH точек), считается несколько раз в секунду, на экран его растягивает и двигает видеокарта. far: глубина, больше единицы ближе мира */
  var flow = 0, sail = 0, FW = 512, FH = 256, FAR = 1.1, WIDE = 2.6, puffAt = -1e4, puffKey = '', level0 = 0;
  function rand(seed) { var s = seed * 7919 + 13; function r() { s = (s * 16807) % 2147483647; return s / 2147483647; } r(); r(); return r; }
  function tile(cells, steps, seed) { /* бесшовный шум 256 на 256, от 0 до 1 */
    var N = 256, out = new Float32Array(N * N), r = rand(seed), amp = 1, lo = 9, hi = -9; for (var o = 0; o < steps; o++, amp *= .55) { var n = cells << o, g = []; for (var i = 0; i < n * n; i++) g.push(r());
      for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) { var u = x / N * n, w = y / N * n, X = u | 0, Y = w | 0, fx = u - X, fy = w - Y, X1 = (X + 1) % n, Y1 = (Y + 1) % n; fx *= fx * (3 - 2 * fx); fy *= fy * (3 - 2 * fy); out[y * N + x] += amp * ((g[Y * n + X] * (1 - fx) + g[Y * n + X1] * fx) * (1 - fy) + (g[Y1 * n + X] * (1 - fx) + g[Y1 * n + X1] * fx) * fy); } }
    out.forEach(function (v) { if (v < lo) lo = v; if (v > hi) hi = v; }); return out.map(function (v) { return (v - lo) / (hi - lo); });
  }
  var over = document.createElement('canvas'); over.width = FW; over.height = FH; over.style.cssText = 'position:absolute;left:0;top:0;opacity:0;transform-origin:0 0;pointer-events:none;will-change:transform,opacity;transition:opacity .7s ease-out'; mp.insertBefore(over, svg);
  var ink = document.createElement('canvas'), holes = document.createElement('canvas'), noiseA = null, noiseB, noiseC, field, rim, sheet; ink.width = holes.width = FW / 4; ink.height = holes.height = FH / 4;
  var part = 0, PARTS = 8; function weather(S, V, w, h) {
    if (!noiseA) { noiseA = tile(9, 5, 3); noiseB = tile(7, 5, 11); noiseC = tile(4, 2, 23); field = new Float32Array(FW * FH); rim = new Float32Array(FW * FH); sheet = over.getContext('2d').createImageData(FW, FH);
      for (var j = 0; j < FH; j++) for (var i = 0; i < FW; i++) rim[j * FW + i] = 1 - ramp((Math.abs(i / FW * 2 - 1) + Math.abs(j / FH * 2 - 1)) * WIDE / 2, .95, 1.25); }
    function ride(step, sx) { var a = new Int16Array(FW), b = new Int16Array(FW), f = new Float32Array(FW); for (var i = 0; i < FW; i++) { var p = ((i * step + sx) % 256 + 256) % 256, q = p | 0; a[i] = q; b[i] = q + 1 & 255; f[i] = p - q; } return [a, b, f]; }
    function row(j, step, sy) { return (Math.floor(j * step + sy) % 256 + 256) % 256 * 256; }
    var A = ride(2.375, -sail * .45), B = ride(2.875, sail * .16 + 90), C = ride(1.3125, -sail * .2 + 40), Aa = A[0], Ab = A[1], Af = A[2], Ba = B[0], Bb = B[1], Bf = B[2], Ca = C[0], Cb = C[1], Cf = C[2], o = 0;
    var from = part * FH / PARTS, to = from + FH / PARTS; o = from * FW; for (var j = from; j < to; j++) { var ra = row(j, 4, 0), rb = row(j, 4.625, 50), rc = row(j, 2.375, 20); for (var i = 0; i < FW; i++, o++) { var a = noiseA[ra + Aa[i]], b = noiseB[rb + Ba[i]], c = noiseC[rc + Ca[i]]; a += (noiseA[ra + Ab[i]] - a) * Af[i]; b += (noiseB[rb + Bb[i]] - b) * Bf[i]; c += (noiseC[rc + Cb[i]] - c) * Cf[i]; field[o] = a * .5 + b * .4 + c * .45; } }
    if (++part < PARTS) return; part = 0;
    /* порог берём из самого поля: облаками занята десятая часть неба, не больше */
    if (!level0) { var pick = []; for (o = 0; o < field.length; o += 37) pick.push(field[o]); pick.sort(function (a, b) { return a - b; }); level0 = pick[Math.floor(pick.length * .9)]; }
    var d = sheet.data, l = S.l, R = l[0] / 255, G = l[1] / 255, U = l[2] / 255; for (o = 0; o < field.length; o++) {
      var m = (field[o] - level0) / .15 * rim[o]; if (m <= 0) { d[o * 4 + 3] = 0; continue; } if (m > 1) m = 1; var up = o > 4 * FW ? field[o - 4 * FW - 2] : 0, v = .7 + (field[o] - up) * 3.2; if (v < 0) v = 0; else if (v > 1) v = 1;
      d[o * 4] = (170 + 85 * v) * R; d[o * 4 + 1] = (184 + 70 * v) * G; d[o * 4 + 2] = (212 + 42 * v) * U; d[o * 4 + 3] = 235 * m * m * (3 - 2 * m);
    }
    var x = over.getContext('2d'); x.globalCompositeOperation = 'source-over'; x.putImageData(sheet, 0, 0); var y = ink.getContext('2d'); y.globalCompositeOperation = 'copy'; y.drawImage(over, 0, 0, ink.width, ink.height); y.globalCompositeOperation = 'source-in'; y.fillStyle = 'rgb(10,16,34)'; y.fillRect(0, 0, ink.width, ink.height);
    /* над метками облака бледнеют, постепенно */
    var z = holes.getContext('2d'), q = holes.width / (WIDE * RX * V.k), P = spotOn(V, w, h), sh = V.s === 1 ? new DOMMatrix(svg.style.transform) : { e: 0, f: 0 }; z.globalCompositeOperation = 'destination-out'; z.globalAlpha = .2; z.fillRect(0, 0, holes.width, holes.height); z.globalCompositeOperation = 'source-over'; z.globalAlpha = .17;
    [].forEach.call(mp.querySelectorAll('.mp-p > *'), function (e) { if (e.style.display === 'none' || !e.xy) return; var X = (e.xy[0] + sh.e - P[0]) * q, Y = (e.xy[1] + sh.f - P[1]) * q; z.drawImage(blot, X - 75 * q, Y - 60 * q, 150 * q, 110 * q); });
    x.globalCompositeOperation = 'destination-out'; x.drawImage(holes, 0, 0, FW, FH); x.globalCompositeOperation = 'source-over';
  }
  var blot = (function () { var c = document.createElement('canvas'), x, g; c.width = c.height = 64; x = c.getContext('2d'); g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, '#000'); g.addColorStop(.5, 'rgba(0,0,0,.8)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return c; })();
  function spotOn(V, w, h) { var k = V.k; return [w / 2 + (V.x + CX * k - w / 2) * FAR - WIDE * RX * k / 2, h / 2 + (V.y + CY * k - h / 2) * FAR - WIDE * RY * k / 2 - .06 * RY * k]; }
  function drift(V, w, h, S) {
    /* Приближаем: облака растворяются постепенно, вместе с масштабом, а не в один миг */
    var k = V.k, high = ((1 - ramp(Math.log2(k) + 11, 2, 3.4)) * .85).toFixed(2), now = performance.now(); if (live || bare) high = '0.00'; if (over.high !== high) { over.high = high; over.style.opacity = high; over.gone = +high ? 0 : now + 900; }
    if (over.gone !== undefined && over.gone && now > over.gone) return;
    var P = spotOn(V, w, h); over.style.transform = 'translate3d(' + P[0].toFixed(2) + 'px,' + P[1].toFixed(2) + 'px,0) scale(' + (WIDE * RX * k / FW).toFixed(5) + ')';
    if (+high && (part || now - puffAt > (slow ? 600 : 320)) && now - Math.max(dragAt, zoomAt) > 200) { if (!part) { var tone = S.l.join(); if (puffKey && (slow > 1 || calm.matches) && tone === puffKey) return; puffKey = tone; if (slow < 2 && !calm.matches) sail += Math.min(.8, (now - puffAt) / 1000); puffAt = now; } do weather(S, V, w, h); while (part && !level0); }
  }
  function inky(x, cx, cy, k, power) { if (power < .01 || !noiseA) return; x.globalAlpha = power; x.imageSmoothingEnabled = true; x.drawImage(ink, cx - WIDE * RX * k / 2 + .035 * RX * k, cy - WIDE * RY * k / 2 + .07 * RY * k, WIDE * RX * k, WIDE * RY * k); x.globalAlpha = 1; }
  var comet = document.createElement('div'); comet.style.cssText = 'position:absolute;width:90px;height:2px;opacity:0;background:linear-gradient(90deg,rgba(255,255,255,0),#fff)'; space.append(comet);
  /* Солнце и луна: две готовые картинки, их только двигает видеокарта. Стороны света как на карте: восток справа внизу, запад слева вверху. 6:00 солнце встаёт на востоке, 12:00 над миром, 18:00 садится на западе. Луна напротив */
  var orbs = [[6, 'rgba(255,196,96,', '#ffd76a', '#fff2b8'], [18, 'rgba(170,196,255,', '#c9d4ea', '#eef3ff']].map(function (o) {
    var c = document.createElement('canvas'), x, g; c.width = c.height = 192; x = c.getContext('2d'); g = x.createRadialGradient(96, 96, 0, 96, 96, 96); g.addColorStop(0, o[1] + '.5)'); g.addColorStop(.4, o[1] + '.14)'); g.addColorStop(1, o[1] + '0)'); x.fillStyle = g; x.fillRect(0, 0, 192, 192); x.fillStyle = o[2]; x.fillRect(80, 80, 32, 32); x.fillStyle = o[3]; x.fillRect(86.4, 86.4, 19.2, 19.2);
    c.style.cssText = 'position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform'; space.append(c); return { c: c, h: o[0] };
  });
  function sun(cx, cy, rx, ry) { orbs.forEach(function (o) {
    var v = ((hour - o.h + 24) % 24) / 12 * Math.PI, up = ramp(Math.sin(v), -.34, .3), G = rx / 34 * 6; up *= up * (3 - 2 * up); o.c.style.opacity = up.toFixed(3); if (up < .004) return;
    o.c.style.transform = 'translate3d(' + (cx + Math.cos(v) * rx * 1.22 - G).toFixed(2) + 'px,' + (cy + Math.cos(v) * ry * 1.22 - Math.sin(v) * ry * (1.32 + .5 * Math.cos(v)) - G).toFixed(2) + 'px,0) scale(' + (G / 96).toFixed(4) + ')'; }); }

  /* Край мира. Единицы те же, что у движка карты. Размеры мира: край отступает на INSET блоков, дно FLOOR, уровень моря SEA_Y. Из них: LOW (низ стены), SEA (вода у края), SIDE (насколько срезаны боковые углы) */
  var INSET = 64, FLOOR = -64, SEA_Y = 62, LOW = 12 * (64 - FLOOR - INSET) - 20, SEA = 12 * (64 - SEA_Y - INSET), SIDE = 24 * (INSET + 8), B = 128, NB = Math.floor(2 * RX / B), wetE = new Uint8Array(NB), tone = new Uint8Array(NB * 3);
  /* Где у ближнего края вода и какого она цвета: узнаём один раз по картинкам среднего масштаба, поэтому водопады не меняются, пока человек приближает карту */
  var asked = false; function shore() {
    var C = window.TC_MAP; if (asked || !C || !C.tiles) return; asked = true; var Z = 4, res = Math.pow(2, 11 - Z), side = 384 * res, need = {}, left = 0;
    for (var b = 0; b < NB; b++) { var X = CX - RX + (b + .5) * B, far = Math.abs(X - CX), Y = CY + RY - far / 2 + SEA - res; if (far > RX - SIDE) continue; var id = Math.floor(X / side) + '_' + Math.floor(Y / side); (need[id] = need[id] || []).push([b, X, Y]); }
    function ready() { if (--left) return; was = runs || [[], []]; runs = null; swap = performance.now(); }
    Object.keys(need).forEach(function (id) {
      var q = id.split('_'), u = '', i = new Image(); left++; for (var z = Z - 1; z >= 0; z--) u += '/' + ((q[0] >> z & 1) + 2 * (q[1] >> z & 1));
      i.onerror = ready; i.onload = function () {
        var c = document.createElement('canvas'), x, a; c.width = c.height = 384; x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0); a = x.getImageData(0, 0, 384, 384).data;
        need[id].forEach(function (p) { var o = (Math.floor(p[2] / res - q[1] * 384) * 384 + Math.floor(p[1] / res - q[0] * 384)) * 4; if (!a[o + 3]) return; wetE[p[0]] = isWater(a, o) ? 1 : 0; for (var v = 0; v < 3; v++) tone[p[0] * 3 + v] = a[o + v]; }); ready();
      }; i.src = C.tiles + u + C.ext;
    });
  }
  function isWater(a, i) { return a[i + 2] > a[i] + 22 && a[i + 2] > a[i + 1] + 8 && a[i] < 105; }
  var runs = null, was = null, swap = 0; function streams() { if (runs) return runs; runs = [[], []]; [-1, 1].forEach(function (side, n) { var from = -1, sum; for (var u = 0; u <= RX - SIDE; u += B) { var b = Math.floor((RX + side * (u + B / 2)) / B), on = u + B <= RX - SIDE && wetE[b]; if (on && from < 0) { from = u; sum = [0, 0, 0]; } if (on) for (var c = 0; c < 3; c++) sum[c] += tone[b * 3 + c]; if (!on && from >= 0) { var m = (u - from) / B; runs[n].push([from, u, sum.map(function (v) { return v / m; })]); from = -1; } } }); return runs; }

  /* Вода: общая маска всего мира с подложки и точная для видимого места. Новая точная плавно сменяет прежнюю, поэтому блики не гаснут */
  var world0 = null, M = null, old = null, settle = 0, tmp = document.createElement('canvas'), acc = document.createElement('canvas');
  /* Разбор картинки стоит до десяти миллисекунд на слабом процессоре, а их на экране десятки: берём по одной, когда браузер свободен и карта стоит. Маску храним на самой картинке */
  var WET = 128, dry = [], drying = false, hunt = 0, idle = window.requestIdleCallback ? function (f) { requestIdleCallback(f, { timeout: 500 }); } : function (f) { setTimeout(f, 30); };
  function mask(i) {
    var c = document.createElement('canvas'), x, im, a, o; c.width = c.height = WET; x = c.getContext('2d', { willReadFrequently: true }); try { x.drawImage(i, 0, 0, WET, WET); im = x.getImageData(0, 0, WET, WET); } catch (e) { return; }
    a = im.data; for (o = 0; o < a.length; o += 4) { var ok = isWater(a, o); a[o] = a[o + 1] = a[o + 2] = 255; a[o + 3] = ok ? 255 : 0; } x.putImageData(im, 0, 0); i.wet = c;
  }
  function dryNext() {
    if (!dry.length) { drying = false; return; } drying = true; if (performance.now() - Math.max(dragAt, zoomAt) < 250) return setTimeout(dryNext, 120);
    idle(function () { var d = dry[0], i = d.list.shift(); if (i && i.isConnected && !i.wet) mask(i); if (!d.list.length) { dry.shift(); d.done(); } dryNext(); });
  }
  function soak(list, done) { list = list.filter(function (i) { return !i.wet && i.naturalWidth; }); if (!list.length) return done(); dry.push({ list: list, done: done }); if (!drying) dryNext(); }
  function whole() {
    if (slow) return; var I = [].slice.call(base.querySelectorAll('img')); if (!I.length || I.some(function (i) { return !i.complete || !i.getAttribute('src'); })) return setTimeout(whole, 400);
    soak(I, function () { var c = document.createElement('canvas'), x; c.width = 6 * WET; c.height = 4 * WET; x = c.getContext('2d'); I.forEach(function (i) { if (i.wet) x.drawImage(i.wet, (parseFloat(i.style.left) - 12.5) / 12.5 * WET, (parseFloat(i.style.top) - 25) / 12.5 * WET); }); world0 = { c: c, x: WORLD / 8, y: WORLD / 4, w: 2304 * 256, h: 1536 * 256 }; });
  } whole();
  function findWater() {
    if (slow || !past || calm.matches) return; var V = mp.view, w = V.w, h = V.h, k = V.k, d = Math.min(.5, 520 / Math.max(w, h)), X0 = -V.x / k, Y0 = -V.y / k, late = false, my = ++hunt, list = [];
    [].forEach.call(mp.querySelectorAll('.mp-l img'), function (i) {
      if (!i.at) return; var S = 384 * Math.pow(2, 11 - i.at[0]), a = i.at[1] * S - X0, b = i.at[2] * S - Y0; if (a * k > w || b * k > h || a + S < 0 || b + S < 0) return;
      if (!i.complete || !i.getAttribute('src')) late = true; else if (i.naturalWidth) list.push([i, a * k * d, b * k * d, S * k * d]);
    });
    if (late) { settle = setTimeout(findWater, 500); return; } list.sort(function (a, b) { return a[0].at[0] - b[0].at[0]; });
    soak(list.map(function (l) { return l[0]; }), function () {
      if (my !== hunt) return; var c = document.createElement('canvas'), x; c.width = Math.ceil(w * d); c.height = Math.ceil(h * d); x = c.getContext('2d');
      list.forEach(function (l) { if (!l[0].wet) return; x.clearRect(l[1], l[2], l[3], l[3]); x.drawImage(l[0].wet, l[1], l[2], l[3] + .5, l[3] + .5); }); old = M; M = { c: c, x: X0, y: Y0, w: c.width / d / k, h: c.height / d / k, t: performance.now() };
    });
  }
  /* Узоры закреплены за миром: у каждого свой постоянный размер, рисунок растёт вместе с землёй и живёт четыре ступени масштаба, плавно проступая и тая. Поэтому формы не подменяются */
  function octaves(size, k, fn) { var lv = Math.log2(size) - soft + 11, n = 2 * Math.floor(lv / 2), f = Math.cos((lv - n) * Math.PI / 4); f *= f; fn(Math.pow(2, n), f); fn(Math.pow(2, n + 2), 1 - f); }
  /* Размер, постоянный на экране. Сразу после зума он ещё растянут вместе с картой и плавно возвращается к своему */
  function onScreen(px, k) { return px * k / Math.pow(2, soft - 11); }
  function ripples(w, h, ox, oy, k, now, power) {
    var D = .5, x = fit(water, w, h, D), tm = now / 1000, X, Y;
    function lay(m, u) { if (!m || u <= 0) return; var a = ox + m.x * k, b = oy + m.y * k, W = m.w * k, H = m.h * k; if (u < 1) { x.globalCompositeOperation = 'destination-out'; x.globalAlpha = u; x.fillRect(a, b, W, H); x.globalCompositeOperation = 'lighter'; } else { x.clearRect(a, b, W, H); x.globalCompositeOperation = 'source-over'; } x.globalAlpha = u; x.drawImage(m.c, a, b, W, H); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; }
    lay(world0, 1); lay(old, 1); if (M) { var u = Math.min(1, (now - M.t) / 900); lay(M, u); if (u === 1) old = null; }
    Y = fit(acc, w, h, D); octaves(130, k, function (W, f) { X = fit(tmp, w, h, D); pattern(X, ripA, ox, oy, k, w, h, W, 1, tm / 46, tm / 60); pattern(X, ripB, ox, oy, k, w, h, W * .73, 1, -tm / 38, tm / 52, 'destination-in'); Y.globalCompositeOperation = 'lighter'; Y.globalAlpha = f; Y.drawImage(tmp, 0, 0, tmp.width / D, tmp.height / D); });
    x.globalCompositeOperation = 'source-in'; x.globalAlpha = power; x.drawImage(acc, 0, 0, acc.width / D, acc.height / D);
  }

  /* Водопады: где у ближнего края вода, она льётся с мира вниз и растворяется в космосе */
  var T = document.createElement('canvas');
  /* Толща под миром продолжает стену с картинок тем же сланцем и цветом: они сняты с её нижних рядов на самом крупном масштабе, отдельно для левой и правой грани.
     На стене (tc_edge.py) ряды блоков идут вниз от ROW, считая от нижнего угла мира на высоте 64 */
  var ROW = 762, slate = [null, null], tone0 = [[50, 50, 50], [44, 44, 44]], grown = 0;
  [0, 1].forEach(function (n) {
    var C = window.TC_MAP, bottom = CY + RY + ROW - 6, tx = CX / 384 - 1 + n, ty = Math.floor((bottom - 60) / 384), u = '', i = new Image(); if (!C || !C.tiles) return;
    for (var z = 10; z >= 0; z--) u += '/' + ((tx >> z & 1) + 2 * (ty >> z & 1));
    i.onload = function () {
      var c = document.createElement('canvas'), x; c.width = c.height = 384; x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0); var a = x.getImageData(0, 0, 384, 384).data;
      function block(up) { /* среднее по нескольким одинаковым блокам ряда: так уходит шум сжатия */
        var P = [], m = [0, 0, 0]; for (var j = 0; j < 12; j++) for (var e = 0; e < 12; e++) {
          var sum = [0, 0, 0], k = 0; for (var b = 1; b < 12; b++) { var sx = n ? e : 11 - e, X = n ? 12 * b + sx : 372 - 12 * b + sx, Y = bottom - 12 * up - 6 * b + (n ? 6 - (sx >> 1) : sx >> 1) + j - ty * 384; if (Y < 0 || Y > 383) continue; k++; for (var v = 0; v < 3; v++) sum[v] += a[(Y * 384 + X) * 4 + v]; }
          if (!k) return null; P.push(sum.map(function (v, q) { m[q] += v / k / 144; return v / k; }));
        } return { p: P, m: m };
      }
      var sl = block(0); if (!sl) return; slate[n] = sl.p; wall[n] = null;
      tone0[n] = sl.m.map(Math.round); grown++; (window.requestIdleCallback || setTimeout)(function () { cliff(n); }); /* узор готовим заранее, пока карта стоит: иначе рывок при первом зуме */
    }; i.src = C.tiles + u + C.ext;
  });
  /* Порода под стеной вблизи: тот же сланец, те же уступы и тени, что рисует стену в tc_edge.py (bumps и ledge). Узор повторяется через CELLS блоков. Возвращаем и уменьшенные копии: издалека мелкие блоки иначе рябят */
  var CELLS = 96, wall = [null, null]; function cliff(n) {
    if (wall[n] || !slate[n]) return wall[n]; var N = CELLS, q = [], f = [], sum = 0, W = N * 12, c = document.createElement('canvas'), x, im, o = 0;
    function hash(a, b) { var h = Math.imul(a, 374761393) + Math.imul(b, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) & 65535) / 65536; }
    function cloud(a, b, m) { a = a / N * m; b = b / N * m; var X = Math.floor(a), Y = Math.floor(b), u = a - X, v = b - Y; u *= u * (3 - 2 * u); v *= v * (3 - 2 * v); function g(i, j) { return hash((i % m + m) % m + m * 7919, (j % m + m) % m + n * 97); } return (g(X, Y) * (1 - u) + g(X + 1, Y) * u) * (1 - v) + (g(X, Y + 1) * (1 - u) + g(X + 1, Y + 1) * u) * v; }
    for (var j = 0; j < N; j++) for (var i = 0; i < N; i++) q.push(Math.floor((.45 * cloud(i + 12 * Math.sin(j / N * 6.2832), j, 3) + .3 * cloud(i - 7 * Math.sin(j / N * 6.2832 + 1), j + 6 * Math.sin(i / N * 6.2832), 4) + .17 * cloud(i, j, 14) + .08 * cloud(i, j, 32)) * 15));
    for (j = 0; j < N; j++) for (i = 0; i < N; i++) { var a = q[j * N + i], up = q[(j + N - 1) % N * N + i], le = q[j * N + (i + (n ? N - 1 : 1)) % N], m = (1 + .035 * (a - 7)) * (le > a ? .86 : le < a ? 1.07 : 1) * (1 + (hash(i, j + 500) - .5) * .1), z = up < a ? [3, 1.3, 1.04] : up > a ? [5, .62, .8] : [0, 1, 1]; f.push([z[0], m * z[1], m * z[2]]); sum += (z[0] * z[1] + (12 - z[0]) * z[2]) / 12 * m; }
    sum = sum / N / N; c.width = c.height = W; x = c.getContext('2d'); im = x.createImageData(W, W);
    for (var Y = 0; Y < W; Y++) for (var X = 0; X < W; X++, o += 4) { var t = f[(Y / 12 | 0) * N + (X / 12 | 0)], s = Y % 12, p = slate[n][s * 12 + X % 12], l = (s < t[0] ? t[1] : t[2]) / sum; im.data[o] = p[0] * l; im.data[o + 1] = p[1] * l; im.data[o + 2] = p[2] * l; im.data[o + 3] = 255; }
    x.putImageData(im, 0, 0); var all = [c]; while (all.length < 8) { var d = document.createElement('canvas'), e = all[all.length - 1]; d.width = d.height = e.width / 2; d.getContext('2d').drawImage(e, 0, 0, d.width, d.width); all.push(d); } return wall[n] = all;
  }
  /* Рисунок породы для вида издалека: те же уступы, что на стене. Кромка светлая, под ней тень */
  var rock = (function () {
    var N = 128, c = document.createElement('canvas'), x, r = rand(71), g = [], q = []; c.width = c.height = N; x = c.getContext('2d'); var im = x.createImageData(N, N);
    [8, 16, 32, 64].forEach(function (n) { var a = []; for (var i = 0; i < n * n; i++) a.push(r()); g.push([n, a]); });
    for (var j = 0; j < N; j++) for (var i = 0; i < N; i++) { var v = 0; g.forEach(function (o, l) { var n = o[0], u = i / N * n, w = j / N * n, X = u | 0, Y = w | 0, fx = u - X, fy = w - Y, X1 = (X + 1) % n, Y1 = (Y + 1) % n, A = o[1]; v += [.4, .3, .2, .1][l] * ((A[Y * n + X] * (1 - fx) + A[Y * n + X1] * fx) * (1 - fy) + (A[Y1 * n + X] * (1 - fx) + A[Y1 * n + X1] * fx) * fy); }); q.push(Math.floor(v * 15)); }
    for (j = 0; j < N; j++) for (i = 0; i < N; i++) { var a = q[j * N + i], up = q[(j + N - 1) % N * N + i], le = q[j * N + (i + N - 1) % N], v = (a - 7) * .05 + (up < a ? .3 : up > a ? -.5 : 0) + (le > a ? -.16 : le < a ? .08 : 0) + (r() - .5) * .14, p = (j * N + i) * 4; v = Math.max(-1, Math.min(1, v)); im.data[p] = im.data[p + 1] = im.data[p + 2] = v > 0 ? 255 : 0; im.data[p + 3] = Math.abs(v) * (v > 0 ? 70 : 190); }
    x.putImageData(im, 0, 0); return c;
  })();
  /* Низ мира как у летающего острова: к середине глубже, висит столбами разной длины. Глубина в долях RY */
  var COLS = 72, ROOT = [5, 9].map(function (seed) { var r = rand(seed), a = [], big = 0, left = 0, mid = 0, m = 0; for (var i = 0; i < COLS; i++) { if (left-- <= 0) { big = r(); left = 3 + r() * 6 | 0; } if (m-- <= 0) { mid = r(); m = r() * 3 | 0; } var u = 1 - i / COLS; a.push(Math.max(.012, (.05 + .47 * Math.pow(u, 1.5)) * (.42 + .36 * big + .26 * mid) * Math.min(1, u * 9) + (i < 3 ? .05 * (3 - i) : 0))); } return a; });
  /* Светотень подложки размытая: рисуем её один раз на положение карты, на маленькой картинке */
  var VEIL = .2, veils = [0, 1].map(function () { return { c: document.createElement('canvas') }; });
  function veil(n, k, a, b, dep, y0, H, T3, main) {
    var F = veils[n], m = main.getTransform(), mark = [place, T3, main.canvas.width].join(), x, g; if (F.mark === mark) return F.c; F.mark = mark; F.c.width = Math.ceil(main.canvas.width * VEIL); F.c.height = Math.ceil(main.canvas.height * VEIL);
    x = F.c.getContext('2d'); x.setTransform(m.a * VEIL, m.b * VEIL, m.c * VEIL, m.d * VEIL, m.e * VEIL, m.f * VEIL); a -= 12; b += 12;
    g = x.createLinearGradient(0, LOW * k, 0, LOW * k + dep); g.addColorStop(0, 'rgba(150,146,150,0)'); g.addColorStop(.12, 'rgba(150,146,150,.36)'); g.addColorStop(.5, 'rgba(132,130,146,.32)'); g.addColorStop(1, 'rgba(100,104,136,.2)'); x.fillStyle = g; x.fillRect(a, y0, b - a, H);
    /* мягкие пятна света и тени, у самой стены их нет */
    x.save(); x.beginPath(); x.rect(a, LOW * k, b - a, H); x.clip(); [[dusk, 52000, .42, 9000], [lit0, 74000, .13, 31000], [dusk, 13000, .3, 4000], [lit0, 17000, .1, 12000]].forEach(function (z) { var S = z[1] * k / 256, p = x.createPattern(z[0], 'repeat'); p.setTransform(new DOMMatrix([S, 0, 0, S * .8, z[3] * k * (n + 1), LOW * k])); x.globalAlpha = z[2]; x.fillStyle = p; x.fillRect(a, y0, b - a, H); }); x.restore(); x.globalAlpha = 1;
    g = x.createLinearGradient(0, LOW * k, 0, LOW * k + 2600 * k); g.addColorStop(0, 'rgba(' + T3 + ',.75)'); g.addColorStop(1, 'rgba(' + T3 + ',0)'); x.fillStyle = g; x.globalAlpha = .4; x.fillRect(a, y0, b - a, H); x.globalAlpha = 1;
    g = x.createLinearGradient(0, LOW * k, 0, LOW * k + dep); g.addColorStop(0, 'rgba(10,10,22,0)'); g.addColorStop(.3, 'rgba(10,10,22,.08)'); g.addColorStop(1, 'rgba(10,10,22,.5)');
    x.fillStyle = g; x.fillRect(a, y0, b - a, H); return F.c;
  }
  /* Одна грань толщи. Начало координат в нижнем углу мира, ось x вдоль края, y вниз */
  function face(x, n, k, a, b, dep) {
    var y0 = (LOW - 40) * k, H = dep + 60 * k; if (b <= a) return; x.fillStyle = 'rgb(' + tone0[n] + ')'; x.fillRect(a, y0, b - a, H);
    function lay(img, sx, sy, dy, power) { if (power < .01) return; var p = x.createPattern(img, 'repeat'); p.setTransform(new DOMMatrix([sx, 0, 0, sy, 0, dy])); x.globalAlpha = power; x.fillStyle = p; x.fillRect(a, y0, b - a, H); x.globalAlpha = 1; }
    /* near: видны блоки, close: крупные пятна уступов уже не нужны. Подложка начинается тем же цветом и узором, что низ стены, и ниже светлеет: у неё своя светотень */
    var near = ramp(lvl, 3.6, 5.2), close = ramp(lvl, 6, 7.5), T3 = tone0[n].join();
    var own = near > 0 && cliff(n); if (own) { var lv = Math.min(own.length - 1, Math.max(0, Math.floor(-Math.log2(k)))), z = k * (1 << lv); lay(own[lv], z, z, ROW * k, near); }
    [[12288, .5], [65536, .6]].forEach(function (z) { var c = z[0] * k / 128; x.imageSmoothingEnabled = c < 1; lay(rock, c, c, ROW * k, z[1] * ramp(Math.log2(c), -2, 0) * (1 - close)); }); x.imageSmoothingEnabled = true;
    /* столбы стоят на разном расстоянии: дальние темнее, тень начинается не сразу под стеной */
    ROOT[n].forEach(function (e, i) { var A = (RX - SIDE) * k * i / COLS, W = (RX - SIDE) * k / COLS, v = Math.abs(Math.sin(i * 12.9898 + n * 4) * 43758.5453) % 1; if (A > b || A + W < a) return; x.fillStyle = 'rgba(6,6,12,' + (v * .3).toFixed(2) + ')'; x.fillRect(A, (LOW + e * RY * (.12 + v * .4)) * k, W + .3, H); });
    var F = veil(n, k, a, b, dep, y0, H, T3, x); x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(F, 0, 0, F.width / VEIL, F.height / VEIL); x.restore();
  }
  var flood = [0, 1].map(function () { return { c: document.createElement('canvas') }; });
  function falls(w, h, cx, cy, ry, k, now, light) {
    var D = Math.min(1, window.devicePixelRatio || 1) * (slow ? .35 : .5), x = fit(fall, w, h, D), t = calm.matches || slow > 1 ? 0 : now / 1000, L = RY * .62 * k, S = streams(), X, turn = was ? Math.min(1, (now - swap) / 900) : 1; if (turn === 1) was = null;
    function same(q, l) { return l.some(function (z) { return Math.abs(z[0] - q[0]) < 1 && Math.abs(z[1] - q[1]) < 1; }); }
    if (was) S = [0, 1].map(function (n) { return S[n].map(function (q) { return same(q, was[n]) ? q : [q[0], q[1], q[2], turn]; }).concat(was[n].filter(function (q) { return !same(q, S[n]); }).map(function (q) { return [q[0], q[1], q[2], 1 - turn]; })); });
    [-1, 1].forEach(function (side, n) {
      var a = side < 0 ? cx - w : -cx, b = side < 0 ? cx : w - cx, any = false; if (b < 0) return; x.save(); x.setTransform(D * side, -.5 * D, 0, D, cx * D, (cy + ry + SEA * k) * D); function rgba(c, o) { return 'rgba(' + c.map(function (v, i) { return Math.round(v * light[i] / 255); }) + ',' + o + ')'; }
      /* Струи: начинаются прозрачными ещё на воде, её же цветом, поэтому море перетекает через край без ступеньки */
      var lip = Math.max(onScreen(3, k), 260 * k), list = S[n].filter(function (q) { return (q[1] - q[0]) * k > .3 && q[1] * k > a && q[0] * k < b; }); if (!list.length) return x.restore();
      a = Math.max(0, a - 2); b += 2; var y1 = Math.min(L, b / 2 + h + 900), F = flood[n], mark = [place, fall.width, light, turn, Math.round(lip * 2), swap].join(); T.width = fall.width; T.height = fall.height;
      if (F.mark !== mark) { F.mark = mark; F.c.width = fall.width; F.c.height = fall.height; X = F.c.getContext('2d'); X.setTransform(D * side, -.5 * D, 0, D, cx * D, (cy + ry + SEA * k) * D);
      list.forEach(function (q) { var c = q[2], up = [c[0] * 1.12 + 6, c[1] * 1.18 + 10, c[2] * 1.12 + 10], u0 = Math.max(q[0] * k, a), u1 = Math.min(q[1] * k, b), g = X.createLinearGradient(0, -lip, 0, L), z = lip / (L + lip); g.addColorStop(0, rgba(c, 0)); g.addColorStop(z, rgba(c, .8)); g.addColorStop(Math.min(.2, z * 2.2), rgba(c, .92)); g.addColorStop(.4, rgba(up, .6)); g.addColorStop(1, rgba(up, 0)); X.globalAlpha = (q[3] === undefined ? 1 : q[3]) * ramp((q[1] - q[0]) * k, .3, 1.5); X.fillStyle = g; X.fillRect(u0, -lip, u1 - u0, L + lip); }); X.globalAlpha = 1;
      /* Мягкие бока у широких струй */
      X.globalCompositeOperation = 'destination-out'; X.globalAlpha = 1; S[n].forEach(function (q) { var u0 = q[0] * k, u1 = q[1] * k, e = Math.min(900 * k, (u1 - u0) * .28); if (e < .3 || u1 < a || u0 > b) return; [[u0, 1], [u1, -1]].forEach(function (z) { var o = X.createLinearGradient(z[0], 0, z[0] + e * z[1], 0); o.addColorStop(0, 'rgba(0,0,0,.95)'); o.addColorStop(1, 'rgba(0,0,0,0)'); X.fillStyle = o; X.fillRect(Math.min(z[0], z[0] + e * z[1]), -lip, e, y1 + lip); }); }); }
      X = T.getContext('2d'); X.drawImage(F.c, 0, 0); X.setTransform(D * side, -.5 * D, 0, D, cx * D, (cy + ry + SEA * k) * D); var u0 = Math.max(a, list[0][0] * k), u1 = Math.min(b, list[list.length - 1][1] * k);
      octaves(70, k, function (W, f) { if (f < .02) return; [[1, 5, 34, .42, 'source-atop'], [1.3, 6, 42, .4, 'destination-out']].forEach(function (z) { var P = W * k * z[0], Q = P * z[1], p = X.createPattern(strand, 'repeat'); p.setTransform(new DOMMatrix([P / 256, 0, 0, Q / 256, 0, t * z[2] / (70 * z[0] * z[1]) % 1 * Q])); X.globalCompositeOperation = z[4]; X.globalAlpha = f * z[3] * (z[4] === 'source-atop' ? .3 + .7 * light[1] / 255 : 1); X.fillStyle = p; X.fillRect(u0, -lip, u1 - u0, y1 + lip); }); });
      x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(T, 0, 0); x.restore();
    });
  }

  /* Птицы: одна-две стаи над видимой частью карты, привязаны к земле, с тенью. Только когда светло */
  var flocks = [], nextBird = 8000, nextStar = 6000;
  function birds(x, S, t, ox, oy, k, w, h) {
    var near = ramp(Math.log2(k) + 11, 6.2, 6.8); if (near > .5 && S.f < .5 && t > nextBird && !flocks.length) { var R = Math.random() < .5 ? 1 : -1, n = 2 + Math.random() * 3 | 0; flocks.push({ x: (w * (R > 0 ? .1 + Math.random() * .45 : .45 + Math.random() * .45) - ox) / k, y: (h * (.15 + Math.random() * .6) - oy) / k, k: k, t: t, r: R, v: 52 + Math.random() * 16, n: n, a: (Math.random() - .5) * .5 }); nextBird = t + 45000 + Math.random() * 45000; }
    flocks = flocks.filter(function (f) {
      var u = (t - f.t) / 1000 * f.v / f.k, X = ox + (f.x + u * f.r) * k, Y = oy + (f.y + u * f.a) * k; var age = (t - f.t) / 1000; if (age > 6 || Math.abs(Math.log2(k / f.k)) > 1.5) return false;
      var inside = 1 - Math.abs(ox + CX * k - X) / (RX * k) - Math.abs(oy + CY * k - Y) / (RY * k); x.globalAlpha = near * ramp(inside, .02, .06) * ramp(age, 0, .8) * (1 - ramp(age, 4.8, 6)) * (1 - ramp(Math.abs(Math.log2(k / f.k)), .3, 1.2)) * .85; if (x.globalAlpha > .01) for (var i = 0; i < f.n; i++) {
        var row = (i + 1) >> 1, side = i % 2 ? 1 : -1, bx = X - f.r * row * 7 + Math.sin(t / 900 + i) * 2, by = Y + side * row * 4.5 + Math.cos(t / 1100 + i * 2) * 2, c = Math.sin(t / 120 + i * 1.7) * 1.5;
        [['rgba(10,14,30,.25)', 6, 14], ['#f4f2ea', 0, 0]].forEach(function (z) { x.strokeStyle = z[0]; x.lineWidth = 1.1; x.beginPath(); x.moveTo(bx + z[1] - 2.7, by + z[2] - c); x.lineTo(bx + z[1], by + z[2]); x.lineTo(bx + z[1] + 2.7, by + z[2] - c); x.stroke(); });
      } return true;
    });
  }
  /* Небо и облачка: только сдвиг готовых картинок, поэтому на каждом кадре */
  function move(S) { var V = mp.view; if (!V) return; var w = V.w, h = V.h; if (space.style.display !== 'none') { skyMove(V.x + CX * V.k, V.y + CY * V.k, w, h); sun(V.x + CX * V.k, V.y + CY * V.k, RX * V.k, RY * V.k); } S = S || sky(hour); drift(V, w, h, S); lights(V, w, h, S.f * (past + (1 - past) * (1 - ramp(soft, 5, 7)) * .8)); }
  /* Картинки карты обрезаны по краю мира ещё при загрузке (put в map-nav.js): обрезать слой на каждом кадре дорого */
  function edge(cx, cy, w, h, k) { return [[0, 0], [w, 0], [0, h], [w, h]].some(function (p) { return Math.abs(p[0] - cx) / RX / k + Math.abs(p[1] - cy) / RY / k > .985; }); }
  /* Живая карта (map-world.js): рисует землю, воду, свет, погоду и облака вместо бликов, теней, огней и облаков отсюда. live: она уже на экране, past: сколько от прежнего вида осталось (уходит плавно).
     Включается, когда на сервере есть данные мира. Не вышло: всё остаётся как без неё */
  var world = null, live = false, past = 1, lived = 0; living.style.display = 'none';
  if (window.tcWorld && window.createImageBitmap) fetch('/livemap/world/world.json').then(function (r) { if (!r.ok) throw r.status; return r.json(); }).then(function (j) { living.style.display = ''; world = window.tcWorld(mp, living, j, function () { world = null; live = false; past = 1; living.style.display = 'none'; lit = ''; }); if (!world) living.style.display = 'none'; }).catch(function () {});
  function alive(V, w, h, sw, sh, moved, now) {
    if (!world) return; world.draw({ x: V.x + PAD, y: V.y + PAD, k: V.k, w: w, h: h, sw: sw, sh: sh, pad: PAD, lvl: soft, hour: hour, wx: day && day.w || 0, t: flow, moved: moved, slow: slow, calm: calm.matches });
    if (world && world.ready && !live) { live = true; lived = now; living.style.opacity = 1; } if (live && past) { past = Math.max(0, 1 - (now - lived) / 1200); if (!past) lit = ''; }
  }
  function ease(d) { if (!mp.view) return; var z = Math.log2(mp.view.k) + 11; if (soft === null || Math.abs(z - soft) < .01) soft = z; else soft += (z - soft) * (1 - Math.exp(-d / 450)); }
  function paint() {
    raf = 0; var V = mp.view; if (!V || !V.w) return; var sw = V.w, sh = V.h; if (soft === null) ease(0); pad(V.zoom); var w = sw + 2 * PAD, h = sh + 2 * PAD;
    var ox = V.x + PAD, oy = V.y + PAD, k = V.k, S = sky(hour);
    if (!k) return; var cx = ox + CX * k, cy = oy + CY * k, rx = RX * k, ry = RY * k, x;
    /* Обрезка простая и всегда одна: бока и низ каменной стены. Дальний край вырезан в самих картинках (put в map-nav.js) */
    var half = RX - SIDE, side = cy + ry - half * k / 2 + LOW * k; var roof = cy - ry - 3000 * k - 50; shape = [[cx - half * k, roof], [cx + half * k, roof], [cx + half * k, side], [cx, cy + ry + LOW * k], [cx - half * k, side]];
    function outline(x) { x.beginPath(); (corner ? shape.slice(0, 2).concat(low[1].slice().reverse(), low[0]) : shape).forEach(function (p, i) { if (i) x.lineTo(p[0], p[1]); else x.moveTo(p[0], p[1]); }); x.closePath(); }
    var corner = edge(cx, cy, w, h, k);

    var now = performance.now(), key = [ox, oy, k, w, h].join(), moved = key !== place; if (moved) { place = key; clearTimeout(settle); settle = setTimeout(findWater, 450); }
    drawnAt = [V.x, V.y, k, sw, sh]; ground.forEach(function (c) { c.style.transform = 'translate3d(0,0,0)'; });
    space.style.display = slab.style.display = corner ? '' : 'none'; if (!corner) { ghost.style.display = 'none'; baseAt = null; } if (corner) { skyPaint(sw, sh); if (!calm.matches && now > nextStar && !slow) { nextStar = now + 14000 + Math.random() * 20000; comet.style.left = Math.random() * sw + 'px'; comet.style.top = Math.random() * sh * .5 + 'px'; comet.animate([{ transform: 'rotate(23deg) translateX(0)', opacity: 0 }, { opacity: .8, offset: .5 }, { transform: 'rotate(23deg) translateX(280px)', opacity: 0 }], 900); } }
    turn++; alive(V, w, h, sw, sh, moved, now); move(S);
    /* Толща мира. Перерисовывается, только когда сдвинулась карта или солнце */
    var dep = ry * .5, len = half * k, N = COLS, low = [[], []], skin; if (!V.zoom || lvl === null) lvl = Math.log2(k) + 11; skin = key + grown + '_' + lvl; /* пока масштаб едет, рисунок прежний */
    [-1, 1].forEach(function (z, n) { for (var i = 0; i < N; i++) { var e = LOW * k + ry * ROOT[n][i]; [i, i + 1].forEach(function (q) { low[n].push([cx + z * len * q / N, cy + ry - len * q / N / 2 + e]); }); } });
    if (corner && skin !== drawn) {
      /* После зума и после загрузки породы прежний рисунок тает поверх нового за четверть секунды: низ становится чётким вместе со стеной. Рисуем один раз, растворяет видеокарта */
      var B = baseAt, s = B ? k / B[2] : 1; if (B && drawn && slow < 2 && !V.zoom && (B[6] !== lvl || B[5] !== grown)) {
        x = fit(ghost, w, h, slow ? .5 : 1); x.drawImage(slab, ox - B[0] * s, oy - B[1] * s, B[3] * s, B[4] * s); ghost.style.display = ''; if (fade) fade.cancel();
        fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' }); fade.onfinish = function () { ghost.style.display = 'none'; };
      } else ghost.style.display = 'none';
      drawn = skin; baseAt = [ox, oy, k, w, h, grown, lvl]; x = fit(slab, w, h, 1);
      low.forEach(function (P, n) { var z = n ? 1 : -1, y = cy + ry + (LOW - 40) * k; x.save(); x.beginPath(); x.moveTo(cx + (n ? 0 : 1.5), y); if (!n) x.lineTo(cx + 1.5, P[0][1]); P.forEach(function (p) { x.lineTo(p[0], p[1]); }); x.lineTo(cx + z * len, y - len / 2); x.closePath(); x.clip(); x.transform(z, -.5, 0, 1, cx, cy + ry); face(x, n, k, Math.max(n ? 0 : -2, n ? -cx : cx - w), Math.min(len, n ? w - cx : cx), dep); x.restore(); });
    }
    fall.style.display = corner ? '' : 'none'; if (corner) shore(); if (corner && (moved || slow !== 1 || turn % 2)) falls(w, h, cx, cy, ry, k, now, S.l);
    /* Блики на воде */
    var rip = !calm.matches && !slow && past; water.style.display = rip ? '' : 'none'; if (rip && (moved || turn % 2)) ripples(w, h, ox, oy, k, now, S.f > .5 ? .08 : .1);

    /* Тени облаков: размытые, хватает четверти точек. На самом слабом устройстве стоят */
    haze.style.display = past && !bare ? '' : 'none'; if (past && !bare && (moved || !(turn % 4) || Math.abs(soft - Math.log2(k) - 11) > .01)) shadows(); function shadows() {
    x = fit(haze, w, h, .25); x.save(); outline(x); if (corner) { x.clip(); x.beginPath(); x.moveTo(cx, cy - ry + 700 * k); x.lineTo(cx + rx, cy + 700 * k); x.lineTo(cx + rx, h + 9); x.lineTo(cx - rx, h + 9); x.lineTo(cx - rx, cy + 700 * k); x.closePath(); } x.clip(); var power = S.s * .6, far = 1 - ramp(soft, 2, 3.4); /* один узор на всех масштабах, закреплён за землёй. Издали к нему добавляются тени самих облаков и тают вместе с ними */
    inky(x, cx, cy, k, power * far); pattern(x, dark, ox, oy, k, w, h, 70000, power * (1 - .5 * far), wind * .3, wind * .18);
    x.restore(); }
    /* Цвет света и огни стоят на месте: рисуем, только когда сдвинулась карта, прошло время или догрузился край */
    var plain = S.l.every(function (v) { return v > 253; }), /* с живой картой огни мест видны издалека, вблизи их сменяют настоящие лампы */ lampy = S.f > .02 && past > .01, rims = corner ? [].filter.call(mp.querySelectorAll('.mp-l img[data-rim]'), function (i) { return i.complete && i.naturalWidth; }) : [], glows = key + Math.round(hour * 30) + '_' + rims.length + (lampy ? '_' + Math.round(past * 20) : '');
    shade.style.display = plain || bare || !past && !corner ? 'none' : ''; if (bare) { tint.style.display = !plain && past ? '' : 'none'; if (!plain) tint.style.background = paintOf(S.l); } if (glows !== lit) { lit = glows; if (!plain && !bare) light(); }
    function light() {
    x = fit(shade, w, h, .5); x.save(); outline(x); x.clip(); x.fillStyle = 'rgb(' + S.l + ')'; x.fillRect(0, 0, w, h);
    /* земля у огней светлее. Пятно закреплено за миром и растёт вместе с картой, поэтому при зуме перерисовывать его не нужно */
    if (lampy) { x.globalCompositeOperation = 'lighter'; x.globalAlpha = S.f * .85 * past; lamps.forEach(function (l) { var X = ox + l.p[0] * k, Y = oy + l.p[1] * k, R = (l.city ? 140 : 60) * 12 * k; if (R > 2 && X > -R && Y > -R && X < w + R && Y < h + R) x.drawImage(spot, X - R, Y - R * .6, R * 2, R * 1.2); }); }
    x.restore();
    if (corner) { /* у дальнего края свет ложится на деревья и горы, но не на космос за ними */
      /* место картинки считаем сами: спрашивать браузер значит заставить его пересчитать страницу */
      var m = fit(tmp, w, h, .5), any = false; rims.forEach(function (i) { var D = 384 * Math.pow(2, 11 - i.at[0]) * k, X = ox + i.at[1] * D, Y = oy + i.at[2] * D; if (X > w || Y > h || X + D < 0 || Y + D < 0) return; any = true; m.drawImage(i, X, Y, D, D); });
      var far = 1000 * k; x.save(); x.beginPath(); x.moveTo(cx - rx, -9); x.lineTo(cx + rx, -9); x.lineTo(cx + rx, cy + far); x.lineTo(cx, cy - ry + far); x.lineTo(cx - rx, cy + far); x.closePath(); x.clip(); if (any) { x.globalCompositeOperation = 'destination-in'; x.drawImage(tmp, 0, 0, tmp.width * 2, tmp.height * 2); } else x.clearRect(0, 0, w, h); x.restore();
    }
    }
    var fly = !calm.matches && !slow && Math.log2(k) + 11 > 6.2; var flying = fly && (flocks.length || now > nextBird); sky2.style.display = flying ? '' : 'none'; if (flying) birds(fit(sky2, w, h, Math.min(2, window.devicePixelRatio || 1)), S, now, ox, oy, k, w, h);
    painted = now;
  }
  function ask() { if (!raf) raf = requestAnimationFrame(paint); }
  /* Карта сдвинулась: пока хватает запаса, двигаем готовые слои. Сменился масштаб или запас кончился: рисуем сразу */
  mp.onview = function () {
    var V = mp.view, d = drawnAt, w = V.w, h = V.h; if (!d || d[3] !== w || d[4] !== h) return paint();
    var s = V.k / d[2], q = s === 1 ? window.devicePixelRatio || 1 : 1e3, X, Y, full = function (o, n) { return o <= 1 && o + s * (n + 2 * PAD) >= n - 1; }; X = V.x + PAD - s * (d[0] + PAD); Y = V.y + PAD - s * (d[1] + PAD);
    if ((s !== 1 && !V.zoom && V.s === 1) || s < .7 || s > 1.45 || !full(X - PAD, w) || !full(Y - PAD, h)) return paint();
    dragAt = performance.now(); if (s !== 1) zoomAt = dragAt; var t = 'translate3d(' + Math.round(X * q) / q + 'px,' + Math.round(Y * q) / q + 'px,0)' + (s === 1 ? '' : ' scale(' + s + ')'); ground.forEach(function (c) { if (c.style.display !== 'none') c.style.transform = t; }); move(); /* спрятанные слои не трогаем: при показе их всё равно рисуют заново */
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
  /* Не успевает: сразу убираем лишнее движение. Кадры считаем, только пока человек смотрит на вкладку: фоновую браузер сам притормаживает. Снижаем после двух плохих замеров подряд и проверяем себя: если быстрее не стало, дело не в карте, и движение возвращаем */
  var seen = 0, late = 0, prev = 0, bad = 0, sum = 0, trial = null, done = false;
  (function tick(t) {
    requestAnimationFrame(tick); if (document.hidden || !t) { prev = 0; return; } if (!document.hasFocus() || t - prev > 250) { prev = seen = late = bad = sum = 0; }
    if (prev) { seen++; sum += t - prev; if (t - prev > 38) late++; if (seen >= 45) { bad = late > 15 && t > 6000 ? bad + 1 : 0; var avg = sum / seen; if (trial) { if (++trial.n > 1) { if (avg > trial.avg * .8) { level(trial.slow); done = true; } else level(slow, true); trial = null; bad = 0; } } else if (bad > 1 && live && world.worse()) bad = 0; else if (bad > 1 && slow < 2 && !done) { trial = { slow: slow, avg: avg, n: 0 }; bad = 0; level(slow + 1); } seen = late = sum = 0; } } prev = t;
    var busy = t - dragAt < 150; if (t - last < ((calm.matches || slow > 1) && mp.view && soft !== null && Math.abs(Math.log2(mp.view.k) + 11 - soft) < .02 ? 1000 : busy ? (slow ? 120 : 64) : slow ? 50 : 32)) return; var d = Math.min(1000, t - last); last = t; sync(d); clock(); if (busy && !live) return; /* карту тянут: рисунок едет вместе с ней, перерисовывать его незачем */ if (!calm.matches && slow < 2) { wind += d / 170000; flow += d / 1000; } if (performance.now() - painted > 20 && performance.now() - zoomAt > 160) { ease(d); paint(); }
  })(0);
})();
