/* Атмосфера карты: туман за краем мира, тени облаков на земле, время суток и огни городов.
   Всё привязано к миру и лежит под метками, линиями и кнопками. */
(function () {
  if (!window.DOMMatrix || !window.ResizeObserver || !window.MutationObserver) return;
  var mp = document.querySelector('.tcm > .mp'), base = mp && mp.querySelector('.mp-b'), svg = mp && mp.querySelector('svg.ln');
  if (!base || !svg) return;
  var WORLD = 786432, CX = 393216, CY = 396198, RX = 240000, RY = 120000, calm = matchMedia('(prefers-reduced-motion: reduce)');
  function px(x, y, z) { return [393216 + 12 * (x - z), 396966 + 6 * (x + z) - 12 * y]; }
  function canvas(css) { var c = document.createElement('canvas'); c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;' + css; return c; }
  var back = canvas(''), slab = canvas(''), haze = canvas(''), water = canvas('mix-blend-mode:screen'), sky2 = canvas(''), fall = canvas(''), shade = canvas('mix-blend-mode:multiply'), glow = canvas('mix-blend-mode:screen');
  mp.insertBefore(slab, mp.firstChild); mp.insertBefore(back, slab); mp.insertBefore(water, svg); mp.insertBefore(haze, svg); mp.insertBefore(shade, svg); mp.insertBefore(fall, svg); mp.insertBefore(glow, svg); mp.insertBefore(sky2, svg);
  /* Слои, привязанные к земле, больше экрана на запас PAD: при перетаскивании они просто сдвигаются вместе с картой */
  var ground = [slab, haze, water, shade, fall, glow, sky2], PAD = 0, drawnAt = null, dragAt = -1e4; ground.forEach(function (c) { c.style.willChange = 'transform'; c.style.transformOrigin = '0 0'; });
  /* Сколько движения тянет устройство: 0 всё, 1 без бликов и реже, 2 движется только сама карта. Начинаем с догадки, дальше смотрим на настоящие кадры и запоминаем на сутки */
  var slow = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4 ? 1 : 0;
  try { var kept = JSON.parse(localStorage.getItem('tcAir2') || 'null'); if (kept && Date.now() - kept.at < 864e5) slow = Math.max(slow, kept.slow); } catch (e) {}
  function slower() { slow++; try { localStorage.setItem('tcAir2', JSON.stringify({ slow: slow, at: Date.now() })); } catch (e) {} drawn = lit = ''; }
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
  var dark = cloud([5, 8, 18], .5, .66), strand = cloud([150, 182, 220], .44, .7), mist = cloud([92, 84, 190], .42, .8), ripA = cloud([176, 216, 245], .45, 1, 9), ripB = cloud([255, 255, 255], .55, .7);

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

  var shape = [], clipped = '', place = '', drawn = '', lit = '', turn = 0, painted = 0, hour = 13, wind = 0, raf = 0, last = 0;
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
  SKY.forEach(function (l) { l.e = document.createElement('canvas'); l.e.style.cssText = 'position:absolute;left:0;top:0;will-change:transform'; space.append(l.e); });
  function skyPaint(w, h) {
    if (skySize !== w + '_' + h) { skySize = w + '_' + h; SKY.forEach(function (l) {
      var W = w + l.P, H = h + l.Q, x; l.e.style.width = W + 'px'; l.e.style.height = H + 'px'; x = fit(l.e, W, H, l.D); if (l.img) { x.fillStyle = x.createPattern(l.img, 'repeat'); x.fillRect(0, 0, W, H); } else l.draw(x, W, H); }); }
    var at = Math.round(hour * 30); if (skyHour === at + skySize) return; skyHour = at + skySize;
    for (var i = 0; SPACE[i + 1][0] < hour; i++); var a = SPACE[i], b = SPACE[i + 1], u = (hour - a[0]) / (b[0] - a[0]), x = fit(back, w, h, .25), st = mix(a[3], b[3], u);
    function col(n) { return 'rgb(' + a[n].map(function (v, q) { return Math.round(mix(v, b[n][q], u)); }) + ')'; } var g = x.createLinearGradient(0, 0, w * .4, h); g.addColorStop(0, col(1)); g.addColorStop(1, col(2)); x.fillStyle = g; x.fillRect(0, 0, w, h);
    SKY.forEach(function (l) { l.e.style.opacity = l.star ? l.star * st : l.o; });
  }
  function skyMove(cx, cy, w, h) {
    SKY.forEach(function (l) { var X = (cx - w / 2) * l.f + flow * l.v[0], Y = (cy - h / 2) * l.f + flow * l.v[1]; l.e.style.transform = 'translate3d(' + (((X % l.P) + l.P) % l.P - l.P).toFixed(2) + 'px,' + (((Y % l.Q) + l.Q) % l.Q - l.Q).toFixed(2) + 'px,0)'; });
  }

  /* Летающие острова вокруг мира и облачка над ним. Острова вырезаны из картинок самой карты, поэтому лес и горы на них того же размера, что и в мире. У каждого своя глубина: far меньше единицы дальше мира, больше ближе */
  var flow = 0, isles = [], puffs = [], toned = '';
  function rand(seed) { var s = seed * 7919 + 13; function r() { s = (s * 16807) % 2147483647; return s / 2147483647; } r(); r(); return r; }
  function tileUrl(z, x, y) { var u = ''; for (var n = z - 1; n >= 0; n--) u += '/' + ((x >> n & 1) + 2 * (y >> n & 1)); return window.TC_MAP.tiles + u + window.TC_MAP.ext; }
  /* W: ширина в точках картинки. Верх: кусок карты с неровным берегом, низ: висячая скала тех же цветов, что у мира */
  function isle(img, W, seed) {
    var r = rand(seed), c = document.createElement('canvas'), R = W / 2 - 3, mid = R * .5 + 4, D = W * .5, x, p = [r() * 6, r() * 6, r() * 6, r() * 6], low = [], path = new Path2D(); c.width = W; c.height = Math.ceil(mid * 2 + D + 6); x = c.getContext('2d');
    for (var i = 0; i < 160; i++) { var a = i / 160 * Math.PI * 2, q = R * (.8 + .09 * Math.sin(2 * a + p[0]) + .06 * Math.sin(3 * a + p[1]) + .035 * Math.sin(7 * a + p[2]) + .02 * Math.sin(17 * a + p[3])), X = W / 2 + Math.cos(a) * q, Y = mid + Math.sin(a) * q * .5; path[i ? 'lineTo' : 'moveTo'](X, Y); if (Y >= mid - R * .12) for (var e = Math.floor(X) - 3; e <= X + 3; e++) low[e] = Math.max(low[e] || 0, Y); }
    var big = 0, bn = 0, small = 0, sn = 0; for (i = 0; i < W; i++) {
      if (bn-- <= 0) { big = r(); bn = W / 22 + r() * W / 12; } if (sn-- <= 0) { small = r(); sn = 1 + r() * 3; } if (!low[i]) continue;
      var t = Math.max(0, 1 - Math.abs(i - W / 2) / R), h = D * (.05 + .95 * Math.pow(t, 1.25)) * (.4 + .38 * big + .22 * small), side = (i < W / 2 ? .98 : .8) * (.9 + small * .16), soil = 1 + r() * 2.5 + big * 2, leaf = r() > .86 ? 3 + r() * h * .3 : 0;
      for (var y = 0; y < h; y += 2) { var d = y / D, k = (1 - .75 * Math.min(1, d * 1.25)) * side * (.86 + r() * .28), z = y < leaf ? [70, 106, 40] : y < soil ? [98, 72, 52] : [82, 80, 80]; x.fillStyle = 'rgb(' + z.map(function (v) { return v * k | 0; }) + ')'; x.fillRect(i, low[i] - 1.5 + y, 1, 2.2); }
    }
    x.save(); x.clip(path); x.drawImage(img, (384 - W) / 2, 192 - mid, W, mid * 2, 0, 0, W, mid * 2); x.restore(); return c;
  }
  /* Мягкое облако: тот же узор, что у теней на земле, с плавным краем, сверху светлее */
  function puff(seed) {
    var W = 256, H = 128, c = document.createElement('canvas'), x, r = rand(seed), g = []; c.width = W; c.height = H; x = c.getContext('2d'); var im = x.createImageData(W, H), den = new Float32Array(W * H), lobes = [];
    for (var o = 0; o < 5; o++) { g[o] = []; for (var i = 0; i < 65 * 65; i++) g[o].push(r()); } for (i = 0; i < 4; i++) lobes.push([.3 + r() * .4, .42 + r() * .2, .16 + r() * .14]);
    for (var j = 0; j < H; j++) for (i = 0; i < W; i++) {
      var v = 0, a = .5; for (o = 0; o < 5; o++) { var n = 4 << o, u = i / W * n, w = j / H * n * .7, X = u | 0, Y = w | 0, fx = u - X, fy = w - Y; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); var G = g[o]; v += a * ((G[Y * 65 + X] * (1 - fx) + G[Y * 65 + X + 1] * fx) * (1 - fy) + (G[(Y + 1) * 65 + X] * (1 - fx) + G[(Y + 1) * 65 + X + 1] * fx) * fy); a /= 2; }
      var f = 0; lobes.forEach(function (l) { f = Math.max(f, 1 - Math.hypot(i / W - l[0], (j / H - l[1]) * .62) / l[2] * .62); }); var edge = Math.max(0, Math.min(1, (1 - Math.hypot(i / W * 2 - 1, j / H * 2 - 1)) * 2)); den[j * W + i] = ramp((v - .5) * 1.5 + f * .9 - (1 - edge) * 1.1, .32, .95);
    }
    for (j = 0; j < H; j++) for (i = 0; i < W; i++) { var q = j * W + i, m = den[q], up = j > 5 ? den[q - 6 * W] : 0, s = Math.max(0, Math.min(1, .5 + (m - up) * 1.6 + (.55 - j / H) * .5)); im.data[q * 4] = 196 + 58 * s; im.data[q * 4 + 1] = 208 + 46 * s; im.data[q * 4 + 2] = 230 + 25 * s; im.data[q * 4 + 3] = m * m * (3 - 2 * m) * 235; }
    x.putImageData(im, 0, 0); return c;
  }
  function sprite(o, b, box) { o.base = b; o.e = document.createElement('canvas'); o.e.width = b.width; o.e.height = b.height; o.e.style.cssText = 'position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform'; box.append(o.e); return o; }
  var over = document.createElement('div'); over.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none'; mp.insertBefore(over, svg);
  /* [где от середины мира в долях его ширины и высоты, ширина в точках картинки, глубина] */
  var SPOTS = [[-1.1, -.52, 190, .74], [1.14, -.66, 240, .82], [-.8, 1.02, 300, 1.12], [.88, 1.06, 230, 1.18], [1.3, .3, 130, .62], [-1.34, .34, 150, .68], [.42, 1.68, 140, 1.28], [-.36, 1.8, 180, 1.22], [-.62, -1.14, 110, .52], [.58, -1.22, 150, .58]];
  [[-.75, -.35, .5, 1.1], [.15, -.7, .4, 1.16], [.6, .15, .56, 1.22], [-.2, .55, .44, 1.3], [1, -.35, .36, 1.13]].forEach(function (q, n) { puffs.push(sprite({ q: q, far: q[3], dim: 1 }, puff(n + 21), over)); });
  /* Куски карты для островов ищем сами: где на ней почти одна суша. a: точки всего мира, 256 единиц в точке */
  function findLand(a, w, X0, Y0) {
    var got = [], all = [], z = 4, U = 49152; for (var ty = 0; ty < 16; ty++) for (var tx = 0; tx < 16; tx++) {
      var X = (tx + .5) * U, Y = (ty + .5) * U, wet = 0; if (Math.abs(X - CX) / RX + Math.abs(Y - CY) / RY > .75) continue;
      for (var j = -40; j < 40; j += 4) for (var i = -80; i < 80; i += 4) if (isWater(a, (Math.round((Y - Y0) / 256 + j) * w + Math.round((X - X0) / 256 + i)) * 4)) wet++; all.push([tx, ty, wet]);
    }
    all.sort(function (a, b) { return a[2] - b[2]; }); got = all.slice(0, SPOTS.length);
    got.forEach(function (g, n) { var i = new Image(); i.onload = function () { isles.push(sprite({ q: SPOTS[n], far: SPOTS[n][3], n: n }, isle(i, SPOTS[n][2], n + 3), space)); toned = ''; }; i.src = tileUrl(z, g[0], g[1]); });
  }
  function drift(V, w, h, S) {
    var k = V.k, cx = V.x + CX * k, cy = V.y + CY * k, z = Math.log2(k) + 11, near = 1 - ramp(z, 4.6, 5.6), high = (1 - ramp(z, 2.05, 2.6)) * .75, tone = S.l.map(function (v) { return Math.round(v / 6) * 6; }).join();
    if (tone !== toned) { toned = tone; isles.concat(puffs).forEach(function (o) { var x = o.e.getContext('2d'); x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, o.e.width, o.e.height); x.drawImage(o.base, 0, 0); x.globalCompositeOperation = 'source-atop'; x.globalCompositeOperation = 'multiply'; x.fillStyle = 'rgb(' + tone + ')'; x.fillRect(0, 0, o.e.width, o.e.height); x.globalCompositeOperation = 'destination-in'; x.drawImage(o.base, 0, 0); }); }
    function set(o, X, Y, size, a) { var s = size / o.e.width, hide = a < .01 || X > w || X + size < 0 || Y > h || Y + o.e.height * s < 0; if (o.hide !== hide) { o.hide = hide; o.e.style.display = hide ? 'none' : ''; } if (hide) return; if (o.a !== a) { o.a = a; o.e.style.opacity = a; } o.e.style.transform = 'translate3d(' + X.toFixed(2) + 'px,' + Y.toFixed(2) + 'px,0) scale(' + s.toFixed(4) + ')'; }
    isles.forEach(function (o) { var n = o.n, q = o.q, size = q[2] * 128 * k; set(o, w / 2 + (cx - w / 2) * o.far + q[0] * RX * k - size / 2, h / 2 + (cy - h / 2) * o.far + q[1] * RY * k - size / 2 + Math.sin(flow / (2.6 + n % 4 * .5) + n * 2) * size * .03, size, near); });
    puffs.forEach(function (o, n) { var q = o.q, size = q[2] * RX * k * 1.5, u = (((q[0] + flow * (.0035 + n % 3 * .0012)) + 1.5) % 3 + 3) % 3 - 1.5; set(o, w / 2 + (cx - w / 2) * o.far + u * RX * k - size / 2, h / 2 + (cy - h / 2) * o.far + (q[1] + u * .12 - .25) * RY * k - size / 2, size, slow > 1 && n > 2 ? 0 : +(high * o.dim * ramp(1.5 - Math.abs(u), 0, .3)).toFixed(2)); });
  }
  var comet = document.createElement('div'); comet.style.cssText = 'position:absolute;width:90px;height:2px;opacity:0;background:linear-gradient(90deg,rgba(255,255,255,0),#fff)'; space.append(comet);
  function sun(x, cx, cy, rx, ry) {
    /* Стороны света как на карте: восток справа внизу, запад слева вверху. 6:00 солнце встаёт на востоке, 12:00 над миром, 18:00 садится на западе. Луна напротив */
    [[6, 'rgba(255,196,96,', '#ffd76a', '#fff2b8'], [18, 'rgba(170,196,255,', '#c9d4ea', '#eef3ff']].forEach(function (o) {
      var v = ((hour - o[0] + 24) % 24) / 12 * Math.PI; var up = ramp(Math.sin(v), -.34, .3); up = up * up * (3 - 2 * up); if (up < .004) return; x.globalAlpha = up; var X = cx + Math.cos(v) * rx * 1.22, Y = cy + Math.cos(v) * ry * 1.22 - Math.sin(v) * ry * (1.32 + .5 * Math.cos(v)), q = Math.max(9, Math.min(17, rx / 34)), G = q * 6, e = x.createRadialGradient(X, Y, 0, X, Y, G); e.addColorStop(0, o[1] + '.5)'); e.addColorStop(.4, o[1] + '.14)'); e.addColorStop(1, o[1] + '0)');
      x.fillStyle = e; x.fillRect(X - G, Y - G, G * 2, G * 2); x.fillStyle = o[2]; x.fillRect(X - q, Y - q, q * 2, q * 2); x.fillStyle = o[3]; x.fillRect(X - q * .6, Y - q * .6, q * 1.2, q * 1.2); x.globalAlpha = 1;
    });
  }

  /* Край мира. Единицы те же, что у движка карты. Размеры мира: край отступает на INSET блоков, дно FLOOR, уровень моря SEA_Y. Из них: LOW (низ стены), SEA (вода у края), SIDE (насколько срезаны боковые углы) */
  var INSET = 64, FLOOR = -64, SEA_Y = 62, LOW = 12 * (64 - FLOOR - INSET) - 20, SEA = 12 * (64 - SEA_Y - INSET), SIDE = 24 * (INSET + 8), B = 128, NB = Math.floor(2 * RX / B), wetE = new Uint8Array(NB), wetR = new Float32Array(NB).fill(1e9), tone = new Uint8Array(NB * 3);
  /* По картинке карты узнаём, где у ближнего края вода, и какого она цвета. Чем ближе вид, тем точнее, и найденное запоминается */
  function learn(a, W, H, sc, X0, Y0) {
    var res = 1 / sc, any = false; function at(X, Y) { var i = Math.floor((X - X0) * sc), j = Math.floor((Y - Y0) * sc); return i < 0 || j < 0 || i >= W || j >= H || !a[(j * W + i) * 4 + 3] ? -1 : (j * W + i) * 4; }
    for (var b = 0; b < NB; b++) {
      var X = CX - RX + (b + .5) * B, far = Math.abs(X - CX); if (far > RX - SIDE) continue;
      if (res < wetR[b] * .7) { var q = at(X, CY + RY - far / 2 + SEA - Math.max(60, res)); if (q >= 0) { wetE[b] = isWater(a, q) ? 1 : 0; tone[b * 3] = a[q]; tone[b * 3 + 1] = a[q + 1]; tone[b * 3 + 2] = a[q + 2]; wetR[b] = res; any = true; } }
    } if (any) { was = runs; runs = null; swap = performance.now(); }
  }
  function isWater(a, i) { return a[i + 2] > a[i] + 22 && a[i + 2] > a[i + 1] + 8 && a[i] < 105; }
  var runs = null, was = null, swap = 0; function streams() { if (runs) return runs; runs = [[], []]; [-1, 1].forEach(function (side, n) { var from = -1, sum; for (var u = 0; u <= RX - SIDE; u += B) { var b = Math.floor((RX + side * (u + B / 2)) / B), on = u + B <= RX - SIDE && wetE[b]; if (on && from < 0) { from = u; sum = [0, 0, 0]; } if (on) for (var c = 0; c < 3; c++) sum[c] += tone[b * 3 + c]; if (!on && from >= 0) { var m = (u - from) / B; runs[n].push([from, u, sum.map(function (v) { return v / m; })]); from = -1; } } }); return runs; }

  /* Вода: общая маска всего мира с подложки и точная для видимого места. Новая точная плавно сменяет прежнюю, поэтому блики не гаснут */
  var world0 = null, M = null, old = null, settle = 0, tmp = document.createElement('canvas'), acc = document.createElement('canvas');
  function toMask(x, W, H, sc, X0, Y0, blurry) { var im; try { im = x.getImageData(0, 0, W, H); } catch (e) { return false; } var a = im.data; if (!blurry) learn(a, W, H, sc, X0, Y0); for (var i = 0; i < a.length; i += 4) { var ok = isWater(a, i); a[i] = a[i + 1] = a[i + 2] = 255; a[i + 3] = ok ? 255 : 0; } x.putImageData(im, 0, 0); return true; }
  function whole() {
    var I = [].slice.call(base.querySelectorAll('img')); if (!I.length || I.some(function (i) { return !i.complete || !i.getAttribute('src'); })) return setTimeout(whole, 400);
    var c = document.createElement('canvas'), x; c.width = 2304; c.height = 1536; x = c.getContext('2d', { willReadFrequently: true }); I.forEach(function (i) { if (i.naturalWidth) x.drawImage(i, (parseFloat(i.style.left) - 12.5) / 12.5 * 384, (parseFloat(i.style.top) - 25) / 12.5 * 384, 384, 384); });
    findLand(x.getImageData(0, 0, 2304, 1536).data, 2304, WORLD / 8, WORLD / 4);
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
      function paintTo(im, W, bx, by, p) { for (var j = 0; j < 12; j++) for (var e = 0; e < 12; e++) { var o = ((by * 12 + j) * W + bx * 12 + e) * 4; for (var v = 0; v < 4; v++) im.data[o + v] = p[j * 12 + e][v]; } }
      var sl = block(0); if (!sl) return; var t = document.createElement('canvas'), q = t.getContext('2d'), im;
      /* сланец: только отличие точек от среднего, чтобы под ним были видны крупные пятна породы */
      t.width = t.height = 12; im = q.createImageData(12, 12); paintTo(im, 12, 0, 0, sl.p.map(function (p) { var d = p[0] + p[1] + p[2] - sl.m[0] - sl.m[1] - sl.m[2], w = d > 0 ? 255 : 0; return [w, w, w, Math.min(255, Math.abs(d) / (d > 0 ? 765 - sl.m[0] * 3 : sl.m[0] * 3) * 255)]; })); q.putImageData(im, 0, 0); slate[n] = t;
      tone0[n] = sl.m.map(Math.round); grown++;
    }; i.src = C.tiles + u + C.ext;
  });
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
  /* Одна грань толщи. Начало координат в нижнем углу мира, ось x вдоль края, y вниз */
  function face(x, n, k, a, b, dep) {
    var y0 = (LOW - 40) * k, H = dep + 60 * k; if (b <= a) return; x.fillStyle = 'rgb(' + tone0[n] + ')'; x.fillRect(a, y0, b - a, H);
    function lay(img, sx, sy, dy, power) { if (power < .01) return; var p = x.createPattern(img, 'repeat'); p.setTransform(new DOMMatrix([sx, 0, 0, sy, 0, dy])); x.globalAlpha = power; x.fillStyle = p; x.fillRect(a, y0, b - a, H); x.globalAlpha = 1; }
    var near = ramp(k, .1, .3), T3 = tone0[n].join();
    x.imageSmoothingEnabled = false; octaves(420, k, function (W, f) { lay(rock, W * k / 128, W * k / 128, ROW * k, f * mix(.75, .4, near)); }); octaves(2600, k, function (W, f) { lay(rock, W * k / 128, W * k / 128, ROW * k, f * .55); }); x.imageSmoothingEnabled = true;
    var top = x.createLinearGradient(0, LOW * k, 0, (LOW + 260) * k); top.addColorStop(0, 'rgba(' + T3 + ',1)'); top.addColorStop(1, 'rgba(' + T3 + ',0)'); x.fillStyle = top; x.fillRect(a, y0, b - a, (LOW + 260) * k - y0);
    if (slate[n]) lay(slate[n], k, k, ROW * k, near);
    var g = x.createLinearGradient(0, LOW * k, 0, LOW * k + dep); g.addColorStop(0, 'rgba(8,8,16,0)'); g.addColorStop(.3, 'rgba(8,8,16,.3)'); g.addColorStop(1, 'rgba(8,8,16,.85)');
    /* столбы стоят на разном расстоянии: дальние темнее, тень начинается не сразу под стеной */
    ROOT[n].forEach(function (e, i) { var A = (RX - SIDE) * k * i / COLS, W = (RX - SIDE) * k / COLS, v = Math.abs(Math.sin(i * 12.9898 + n * 4) * 43758.5453) % 1; if (A > b || A + W < a) return; x.fillStyle = 'rgba(6,6,12,' + (v * .34).toFixed(2) + ')'; x.fillRect(A, (LOW + e * RY * (.12 + v * .4)) * k, W + .3, H); });
    x.fillStyle = g; x.fillRect(a, y0, b - a, H);
  }
  function falls(w, h, cx, cy, ry, k, now, light) {
    var D = Math.min(1, window.devicePixelRatio || 1) * (slow ? .4 : .6), x = fit(fall, w, h, D), t = calm.matches || slow > 1 ? 0 : now / 1000, L = RY * .62 * k, S = streams(), X, turn = was ? Math.min(1, (now - swap) / 900) : 1; if (turn === 1) was = null;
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
  var flocks = [], nextBird = 8000, nextStar = 6000;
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
  /* Небо, острова и облачка: только сдвиг готовых картинок, поэтому на каждом кадре */
  function move(S) { var V = mp.view, w = mp.clientWidth, h = mp.clientHeight; if (!V) return; if (space.style.display !== 'none') skyMove(V.x + CX * V.k, V.y + CY * V.k, w, h); drift(V, w, h, S || sky(hour)); }
  /* Облако над меткой тает, чтобы не мешало читать. Места меток берём у движка, браузер ничего не пересчитывает */
  function clear() {
    if (over.style.display === 'none') return; var V = mp.view, sh = V.s === 1 ? new DOMMatrix(svg.style.transform) : { e: 0, f: 0 }, P = [].filter.call(mp.querySelectorAll('.mp-p > *'), function (e) { return e.style.display !== 'none'; }).map(function (e) { return [parseFloat(e.style.left) + sh.e, parseFloat(e.style.top) + sh.f]; });
    puffs.forEach(function (o) { if (o.hide) return; var m = new DOMMatrix(o.e.style.transform), w = o.e.width * m.a, h = o.e.height * m.a, on = P.some(function (p) { return p[0] > m.e - 30 && p[0] < m.e + w + 30 && p[1] > m.f - 5 && p[1] < m.f + h + 60; }); o.dim += ((on ? .22 : 1) - o.dim) * .12; });
  }
  function paint() {
    raf = 0; var V = mp.view, sw = mp.clientWidth, sh = mp.clientHeight; if (!sw || !V) return; pad(); var w = sw + 2 * PAD, h = sh + 2 * PAD;
    var ox = V.x + PAD, oy = V.y + PAD, k = V.k, S = sky(hour);
    if (!k) return; var cx = ox + CX * k, cy = oy + CY * k, rx = RX * k, ry = RY * k, x;
    /* Обрезка простая и всегда одна: бока и низ каменной стены. Дальний край вырезан в самих картинках (put в map-nav.js) */
    var half = RX - SIDE, side = cy + ry - half * k / 2 + LOW * k; var roof = cy - ry - 3000 * k - 50; shape = [[cx - half * k, roof], [cx + half * k, roof], [cx + half * k, side], [cx, cy + ry + LOW * k], [cx - half * k, side]];
    var clip = 'polygon(' + shape.map(function (p) { return ((p[0] - PAD - V.lx) / V.s).toFixed(0) + 'px ' + ((p[1] - PAD - V.ly) / V.s).toFixed(0) + 'px'; }).join(',') + ')'; if (clip !== clipped) { clipped = clip; layers.forEach(function (l) { l.style.clipPath = clip; }); }
    function outline(x) { x.beginPath(); (corner ? shape.slice(0, 2).concat(low[1].slice().reverse(), low[0]) : shape).forEach(function (p, i) { if (i) x.lineTo(p[0], p[1]); else x.moveTo(p[0], p[1]); }); x.closePath(); }
    var corner = [[0, 0], [w, 0], [0, h], [w, h]].some(function (p) { return Math.abs(p[0] - cx) / rx + Math.abs(p[1] - cy) / ry > .985; });

    var now = performance.now(), key = [ox, oy, k, w, h].join(), moved = key !== place; if (moved) { place = key; clearTimeout(settle); settle = setTimeout(findWater, 450); }
    drawnAt = [V.x, V.y, k, sw, sh]; ground.forEach(function (c) { c.style.transform = 'translate3d(0,0,0)'; });
    space.style.display = slab.style.display = corner ? '' : 'none'; if (corner) { skyPaint(sw, sh); if (!calm.matches && now > nextStar && !slow) { nextStar = now + 14000 + Math.random() * 20000; comet.style.left = Math.random() * sw + 'px'; comet.style.top = Math.random() * sh * .5 + 'px'; comet.animate([{ transform: 'rotate(23deg) translateX(0)', opacity: 0 }, { opacity: .8, offset: .5 }, { transform: 'rotate(23deg) translateX(280px)', opacity: 0 }], 900); } }
    over.style.display = Math.log2(k) + 11 < 2.6 ? '' : 'none'; if (++turn % 2) clear(); move(S);
    /* Толща мира. Перерисовывается, только когда сдвинулась карта или солнце */
    var dep = ry * .5, len = half * k, N = COLS, low = [[], []], skin = key + Math.round(hour * 60) + '_' + grown;
    [-1, 1].forEach(function (z, n) { for (var i = 0; i < N; i++) { var e = LOW * k + ry * ROOT[n][i]; [i, i + 1].forEach(function (q) { low[n].push([cx + z * len * q / N, cy + ry - len * q / N / 2 + e]); }); } });
    if (corner && skin !== drawn) {
      drawn = skin; x = fit(slab, w, h, 1); sun(x, cx, cy, rx, ry);
      low.forEach(function (P, n) { var z = n ? 1 : -1, y = cy + ry + (LOW - 40) * k; x.save(); x.beginPath(); x.moveTo(cx, y); P.forEach(function (p) { x.lineTo(p[0], p[1]); }); x.lineTo(cx + z * len, y - len / 2); x.closePath(); x.clip(); x.transform(z, -.5, 0, 1, cx, cy + ry); face(x, n, k, Math.max(0, n ? -cx : cx - w), Math.min(len, n ? w - cx : cx), dep); x.restore(); });
    }
    fall.style.display = corner ? '' : 'none'; if (corner && (moved || slow !== 1 || turn % 2)) falls(w, h, cx, cy, ry, k, now, S.l);
    /* Блики на воде */
    var rip = !calm.matches && !slow; water.style.display = rip ? '' : 'none'; if (rip) ripples(w, h, ox, oy, k, now, S.f > .5 ? .08 : .1);

    /* Тени облаков: размытые, хватает четверти точек. На самом слабом устройстве стоят */
    x = fit(haze, w, h, .25); x.save(); outline(x); if (corner) { x.clip(); x.beginPath(); x.moveTo(cx, cy - ry + 700 * k); x.lineTo(cx + rx, cy + 700 * k); x.lineTo(cx + rx, h + 9); x.lineTo(cx - rx, h + 9); x.lineTo(cx - rx, cy + 700 * k); x.closePath(); } x.clip(); var zoom = Math.log2(k) + 11; pattern(x, dark, ox, oy, k, w, h, 300000, S.s * (1 - ramp(zoom, 4.6, 6.4)), wind, wind * .5); pattern(x, dark, ox, oy, k, w, h, 21000, S.s * .8 * ramp(zoom, 5.6, 7.2), wind * 1.6, wind * .8);
    x.restore();
    /* Цвет света и огни стоят на месте: рисуем, только когда сдвинулась карта, прошло время или догрузился край */
    var plain = S.l.every(function (v) { return v > 253; }), rims = corner ? [].filter.call(mp.querySelectorAll('.mp-l img[data-rim]'), function (i) { return i.complete && i.naturalWidth; }) : [], glows = key + Math.round(hour * 30) + '_' + rims.length;
    shade.style.display = plain ? 'none' : ''; glow.style.display = S.f > .02 ? '' : 'none'; if (glows !== lit) { lit = glows; if (!plain) light(); }
    function light() {
    x = fit(shade, w, h, .5); x.save(); outline(x); x.clip(); x.fillStyle = 'rgb(' + S.l + ')'; x.fillRect(0, 0, w, h);
    var y = S.f > .02 ? fit(glow, w, h, 1) : null;
    if (S.f > .02) lamps.forEach(function (l) {
      var X = ox + l.p[0] * k, Y = oy + l.p[1] * k, R = Math.max(l.city ? 62 : 26, (l.city ? 110 : 45) * 12 * k); if (X < -R || Y < -R || X > w + R || Y > h + R) return;
      x.globalCompositeOperation = 'lighter'; x.globalAlpha = S.f * .85; x.drawImage(spot, X - R * 1.25, Y - R * .75, R * 2.5, R * 1.5);
      y.globalCompositeOperation = 'lighter'; y.globalAlpha = S.f * Math.max(.12, Math.min(.5, 34 / R)); y.drawImage(spot, X - R, Y - R * .6, R * 2, R * 1.2);
      var e = Math.min(9, Math.max(3, R / 22)); l.d.forEach(function (d) { y.globalAlpha = S.f * d[2] * .8; y.drawImage(spot, X + d[0] * R * .85 - e, Y + d[1] * R - e, e * 2, e * 2); });
    });
    x.restore();
    if (corner) { /* у дальнего края свет ложится на деревья и горы, но не на космос за ними */
      var box = mp.getBoundingClientRect(), m = fit(tmp, w, h, .5), any = false; rims.forEach(function (i) { var q = i.getBoundingClientRect(); if (q.right < box.left || q.left > box.right || q.bottom < box.top || q.top > box.bottom) return; any = true; m.drawImage(i, q.left - box.left + PAD, q.top - box.top + PAD, q.width, q.height); });
      var far = 1000 * k; x.save(); x.beginPath(); x.moveTo(cx - rx, -9); x.lineTo(cx + rx, -9); x.lineTo(cx + rx, cy + far); x.lineTo(cx, cy - ry + far); x.lineTo(cx - rx, cy + far); x.closePath(); x.clip(); if (any) { x.globalCompositeOperation = 'destination-in'; x.drawImage(tmp, 0, 0, tmp.width * 2, tmp.height * 2); } else x.clearRect(0, 0, w, h); x.restore();
    }
    }
    var fly = !calm.matches && !slow && Math.log2(k) + 11 > 6.2; sky2.style.display = fly ? '' : 'none'; if (fly) birds(fit(sky2, w, h, Math.min(2, window.devicePixelRatio || 1)), S, now, ox, oy, k, w, h);
    painted = now;
  }
  function ask() { if (!raf) raf = requestAnimationFrame(paint); }
  /* Карта сдвинулась: пока хватает запаса, двигаем готовые слои. Сменился масштаб или запас кончился: рисуем сразу */
  mp.onview = function () {
    var V = mp.view, d = drawnAt, w = mp.clientWidth, h = mp.clientHeight; if (!d || d[3] !== w || d[4] !== h) return paint();
    var s = V.k / d[2], q = s === 1 ? window.devicePixelRatio || 1 : 1e3, X, Y, full = function (o, n) { return o <= 1 && o + s * (n + 2 * PAD) >= n - 1; }; X = V.x + PAD - s * (d[0] + PAD); Y = V.y + PAD - s * (d[1] + PAD);
    if (s < .7 || s > 1.45 || !full(X - PAD, w) || !full(Y - PAD, h)) return paint();
    dragAt = performance.now(); var t = 'translate3d(' + Math.round(X * q) / q + 'px,' + Math.round(Y * q) / q + 'px,0)' + (s === 1 ? '' : ' scale(' + s + ')'); ground.forEach(function (c) { c.style.transform = t; }); move();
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
  /* Не успевает: сразу убираем лишнее движение. Кадры считаем, только пока человек смотрит на вкладку: фоновую браузер сам притормаживает. Снижаем после двух плохих замеров подряд */
  var seen = 0, late = 0, prev = 0, bad = 0;
  (function tick(t) {
    requestAnimationFrame(tick); if (document.hidden || !t) { prev = 0; return; } if (!document.hasFocus() || t - prev > 250) { prev = seen = late = bad = 0; }
    if (prev) { seen++; if (t - prev > 38) late++; if (seen >= 45) { bad = late > 15 && t > 6000 ? bad + 1 : 0; if (bad > 1 && slow < 2) { bad = 0; slower(); } seen = late = 0; } } prev = t;
    var busy = t - dragAt < 150; if (t - last < (calm.matches || slow > 1 ? 1000 : busy ? (slow ? 120 : 64) : slow ? 50 : 32)) return; var d = Math.min(1000, t - last); last = t; sync(d); clock(); if (!calm.matches && slow < 2) { wind += d / 170000; flow += d / 1000; } if (performance.now() - painted > 20) paint();
  })(0);
})();
