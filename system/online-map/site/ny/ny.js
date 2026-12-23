/* Новогодняя ёлка в углу: сколько дней до Нового года, огни, подарки, тотем, который выглядывает и машет, и салют по нажатию.
   Живёт сама с 1 декабря по 8 января (конец каникул), год нигде не вписан. Считаем по часам посетителя: Новый год у каждого свой.
   Ёлку можно перетащить в любое место, браузер его запомнит. Пока на неё не смотрят, она полупрозрачная.
   Подключает ny-store.php, выключается в админ-панели. Картинки рисует draw/draw.mjs.
   tcTree({img: файл -> адрес, now: () => время, at: куда, free: что нельзя закрывать}) рисует ёлку и возвращает функцию, которая её убирает, или null, если не сезон. */
(function () {
	'use strict';
	var FROM = 1, TO = 8, DAY = 864e5, KEY = 'tc-tree', SPOT = 'tc-tree-at', HEAD = 76, GAP = 8; // HEAD: выше этого шапка сайта
	function el(tag, cls, kids) { var e = document.createElement(tag); if (cls) e.className = cls; (kids || []).forEach(function (k) { e.appendChild(k); }); return e; }
	function word(n, a, b, c) { var x = n % 100, y = n % 10; return x > 10 && x < 20 ? c : y === 1 ? a : y > 1 && y < 5 ? b : c; }
	function two(n) { return (n < 10 ? '0' : '') + n; }
	/* [год, крупно, мелко] или null, если не сезон */
	function say(t) {
		var d = new Date(t), y = d.getFullYear(), m = d.getMonth(), left;
		if (m === 0 && d.getDate() <= TO) return [y, String(y), 'С Новым годом!'];
		if (m !== 11 || d.getDate() < FROM) return null;
		left = new Date(y + 1, 0, 1) - t; var n = Math.floor(left / DAY), s = Math.floor(left / 1000);
		return [y + 1, n ? n + ' ' + word(n, 'день', 'дня', 'дней') : two(Math.floor(s / 3600)) + ':' + two(Math.floor(s / 60) % 60) + ':' + two(s % 60), 'до Нового года'];
	}
	var draft = /[?&]preview\b/.test(location.search); // предпросмотр в админ-панели: крестик там ничего не запоминает
	function memory(key, v) { if (draft) return null; try { if (v === undefined) return localStorage.getItem(key); if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, v); } catch (e) {} return null; }
	/* Место ёлки: доли свободного экрана по ширине и высоте. null - обычный угол */
	function saved() { var p = (memory(SPOT) || '').split(' ').map(Number); return p.length === 2 && p[0] >= 0 && p[0] <= 1 && p[1] >= 0 && p[1] <= 1 ? p : null; }
	/* Салют из квадратных искр: шар, звезда и крипер, как в игре. Холст живёт, только пока есть что рисовать */
	var HUES = ['#e0313a', '#f29a1e', '#2f7de1', '#8b3fd6', '#e640b4', '#2fa84f'], CREEPER = ['##..##', '##..##', '..##..', '.####.', '.####.', '.#..#.'];
	function shape(kind) {
		var v = [], i, a, r;
		if (kind === 1) for (i = 0; i < 100; i++) { a = i / 50 * 10 % 10; r = 1.55 - (1 - Math.abs(a % 2 - 1) * .55); a = a * Math.PI / 5 - Math.PI / 2; if (i >= 50) r *= .62; v.push([Math.cos(a) * r, Math.sin(a) * r, i >= 50]); }
		else if (kind === 2) CREEPER.forEach(function (row, y) { row.split('').forEach(function (c, x) { if (c === '#') [[0, 0], [.5, 0], [0, .5], [.5, .5]].forEach(function (d) { v.push([(x + d[0] - 2.75) / 3, (y + d[1] - 2.75) / 3, false]); }); }); });
		else for (i = 0; i < 110; i++) { a = i * 2.4; r = Math.sqrt((i + .5) / 110) * (.94 + i % 3 * .05); v.push([Math.cos(a) * r, Math.sin(a) * r, r < .55]); }
		return v;
	}
	function fireworks(box) {
		var cv = null, g, W, H, list = [], raf = 0, turn = 0;
		function draw(t) {
			raf = 0; g.clearRect(0, 0, W, H); list = list.filter(function (r) { return t < r.at + 1900; });
			list.forEach(function (r) {
				var k = (t - r.at) / 420, i, p; if (k < 0) return; g.fillStyle = r.hue;
				function dot(x, y, w, alpha) { g.globalAlpha = alpha; g.fillRect(Math.round(x - w / 2), Math.round(y - w / 2), w, w); }
				if (k < 1) { for (i = 0; i < 9; i++) { p = 1 - Math.pow(1 - Math.max(0, k - i * .035), 2); dot(r.x0 + (r.x - r.x0) * p, r.y0 + (r.y - r.y0) * p, i ? 4 : 6, 1 - i * .1); } return; }
				var s = (t - r.at - 420) / 1000;
				r.v.forEach(function (q, n) {
					var life = 1.05 + n % 5 * .1, w = n % 3 ? 5 : 6, fade; if (s > life) return; fade = 1 - Math.pow(s / life, 3); if (s > .6 && n % 4 === 0) fade *= .5 + .5 * Math.sin(s * 40 + n); // под конец мерцает
					g.fillStyle = q[2] ? r.mix : r.hue;
					for (i = 2; i >= 0; i--) { p = Math.max(0, s - i * .045); var far = r.size * (1 - Math.exp(-3.4 * p)); dot(r.x + q[0] * far, r.y + q[1] * far + 34 * p * p, w - i, fade * (1 - i * .36)); } // след
				});
			});
			g.globalAlpha = 1; if (list.length) raf = requestAnimationFrame(draw); else { cv.remove(); cv = null; }
		}
		/* Холст держится у ёлки, но не вылезает за экран, ракеты летят из неё */
		function fire() {
			if (list.length > 14) return; var now = performance.now(), b = box.getBoundingClientRect(), left, top, x0, y0, far;
			if (!cv) { cv = el('canvas', 'ny-f'); box.insertBefore(cv, box.firstChild); W = cv.clientWidth; H = cv.clientHeight; var d = Math.min(2, window.devicePixelRatio || 1); cv.width = W * d; cv.height = H * d; g = cv.getContext('2d'); g.scale(d, d); }
			left = Math.max(0, Math.min(innerWidth - W, b.left + b.width / 2 < innerWidth / 2 ? b.left - 16 : b.right + 16 - W)); top = Math.max(0, Math.min(innerHeight - H, b.bottom - 60 - H));
			cv.style.left = left - b.left + 'px'; cv.style.top = top - b.top + 'px'; x0 = b.left + b.width / 2 - left; y0 = Math.min(H, b.top + b.height * .4 - top); far = x0 < W / 2;
			[[.3, .4], [.66, .17], [.17, .7]].forEach(function (p, i) { turn++; list.push({ at: now + i * 170, x0: x0, y0: y0, x: W * ((far ? 1 - p[0] : p[0]) + Math.random() * .08 - .04), y: H * (p[1] + Math.random() * .08 - .04), size: W * (i ? .16 : .21), hue: turn % 3 === 2 ? '#2fa84f' : HUES[turn % HUES.length], mix: i % 2 ? '#ffb52e' : HUES[(turn + 3) % HUES.length], v: shape(turn % 3) }); });
			if (!raf) raf = requestAnimationFrame(draw);
		}
		fire.stop = function () { cancelAnimationFrame(raf); list = []; }; return fire;
	}
	window.tcTree = function (o) {
		var now = o.now || Date.now, first = say(now()); if (!first || memory(KEY) === String(first[0])) return null;
		function pic(name, cls) { var i = el('img', cls); i.src = o.img(name); i.alt = ''; i.draggable = false; return i; }
		var big = el('b'), small = el('span'), hand = pic('ny-hand.webp', 'ny-h'), totem = el('div', 'ny-m', [hand, pic('ny-totem.webp')]), hit = el('button', 'ny-b'), off = el('button', 'ny-x'), last = '', hide;
		var tree = el('div', 'ny-t', [pic('ny-tree.webp')].concat([1, 2, 3].map(function (n) { return pic('ny-light-' + n + '.webp', 'ny-l l' + n); })));
		var box = el('aside', 'ny', [totem, tree, hit, el('p', 'ny-d', [big, small]), off]);
		box.setAttribute('aria-label', 'Новогодняя ёлка'); hit.type = off.type = 'button'; hit.setAttribute('aria-label', 'Запустить салют'); off.setAttribute('aria-label', 'Убрать ёлку'); off.title = 'Убрать ёлку'; off.textContent = '×'; hit.title = 'Можно перетащить';
		var fire = fireworks(box), calm = window.matchMedia('(prefers-reduced-motion: reduce)');
		function party() { if (calm.matches) return; fire(); tree.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.1, 1.07)', offset: .35 }, { transform: 'scale(.97)', offset: .7 }, { transform: 'scale(1)' }], { duration: 480, easing: 'ease-out' }); }
		function wave(ms) { box.classList.add('on'); clearTimeout(hide); hide = setTimeout(function () { box.classList.remove('on'); }, ms); }
		/* Где стоять. Кнопки первого экрана и раздела «Как зайти» ёлка не закрывает: встаёт на ближайшее свободное место выше или ниже */
		var wait = 0, spot = saved(), drag = null, root = document.documentElement;
		function home() { return [box.offsetLeft, box.offsetTop]; }
		function room() { return [Math.max(1, innerWidth - box.offsetWidth - GAP * 2), Math.max(1, innerHeight - box.offsetHeight - HEAD - GAP)]; }
		function put(x, y) {
			var h = home(), m = innerWidth - x - box.offsetWidth, under = m < 72 && y + box.offsetHeight > innerHeight - 72;
			box.style.transform = x === h[0] && y === h[1] ? '' : 'translate(' + Math.round(x - h[0]) + 'px,' + Math.round(y - h[1]) + 'px)';
			box.classList.toggle('rt', x < box.offsetWidth * .7); // слева места нет, тотем выходит вправо
			root.classList.toggle('tc-tree', under); if (under) root.style.setProperty('--ny-up', Math.round(innerHeight - y + 12) + 'px'); // кнопка «Наверх» встаёт над ёлкой
		}
		function stand() {
			wait = 0; if (drag && drag.on || !box.offsetWidth) return; // пока несут или на низком экране ёлки нет
			var p = home(), q = room(), w = box.offsetWidth, h = box.offsetHeight;
			if (spot) p = [GAP + spot[0] * q[0], HEAD + spot[1] * q[1]];
			var busy = [].map.call(document.querySelectorAll(o.free || '.copy-ip-button, .tc-how, .jn button, .jn a'), function (e) { return e.getBoundingClientRect(); }).filter(function (b) { return b.width && b.right > p[0] - 16 && b.left < p[0] + w + 16 && b.bottom > 0 && b.top < innerHeight; });
			function clear(y) { return y >= HEAD && y + h <= innerHeight && !busy.some(function (b) { return b.top < y + h && b.bottom > y; }); }
			if (!clear(p[1]) && busy.length) { var want = p[1], near = busy.reduce(function (l, b) { return l.concat(b.top - h - 6, b.bottom + 6); }, []).filter(clear).sort(function (a, b) { return Math.abs(a - want) - Math.abs(b - want); }); if (near.length) p[1] = near[0]; }
			box.classList.toggle('no', !clear(p[1]) && busy.length > 0); // места нет совсем: гаснет, пока кнопки не проедут
			put(p[0], p[1]);
		}
		function moved() { if (!wait) wait = requestAnimationFrame(stand); }
		function stop() { removeEventListener('scroll', moved); removeEventListener('resize', moved); removeEventListener('load', moved); cancelAnimationFrame(wait); clearInterval(timer); clearTimeout(hide); fire.stop(); box.remove(); root.classList.remove('tc-tree'); }
		/* Перетаскивание мышью и пальцем. Короткое нажатие остаётся нажатием */
		box.addEventListener('pointerdown', function (e) {
			if (e.button || drag || e.target === off) return; var r = box.getBoundingClientRect(); drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, on: false }; e.target.setPointerCapture(e.pointerId);
		});
		box.addEventListener('pointermove', function (e) {
			if (!drag || e.pointerId !== drag.id) return; if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
			var q = room(); drag.on = true; box.classList.add('go'); spot = [Math.max(0, Math.min(1, (e.clientX - drag.dx - GAP) / q[0])), Math.max(0, Math.min(1, (e.clientY - drag.dy - HEAD) / q[1]))]; put(GAP + spot[0] * q[0], HEAD + spot[1] * q[1]);
		});
		function drop(e) {
			if (!drag || e.pointerId !== drag.id) return; var was = drag.on; drag = null; if (!was) return;
			box.classList.remove('go'); var h = home(), r = box.getBoundingClientRect(); if (Math.hypot(r.left - h[0], r.top - h[1]) < 48) spot = null; // рядом со своим углом встаёт точно в него
			memory(SPOT, spot && spot.map(function (n) { return n.toFixed(4); }).join(' ')); stand(); if (e.pointerType !== 'mouse') wave(1500);
			box.addEventListener('click', quiet, true); setTimeout(function () { box.removeEventListener('click', quiet, true); }, 0);
		}
		function quiet(e) { e.stopPropagation(); e.preventDefault(); }
		box.addEventListener('pointerup', drop); box.addEventListener('pointercancel', drop);
		function tick() {
			var s = say(now()); if (!s) return stop(); moved(); if (s[1] + s[2] === last) return; // moved: страница могла сдвинуться сама, без прокрутки
			if (last && s[2] !== small.textContent) { wave(8000); [0, 1000, 2000].forEach(function (ms) { setTimeout(party, ms); }); } // пробило двенадцать
			last = s[1] + s[2]; big.textContent = s[1]; small.textContent = s[2];
		}
		var timer = setInterval(tick, 1000); tick();
		function mouse(e) { return e.pointerType === 'mouse'; }
		box.addEventListener('pointerover', function (e) { if (mouse(e)) { clearTimeout(hide); box.classList.add('on'); } });
		box.addEventListener('pointerout', function (e) { if (mouse(e) && !box.contains(e.relatedTarget)) wave(250); });
		[hit, totem].forEach(function (x) { x.addEventListener('click', function (e) { party(); if (e.pointerType !== 'mouse') wave(3500); }); });
		off.addEventListener('click', function () { memory(KEY, String(say(now())[0])); stop(); });
		(o.at || document.body).appendChild(box); box.style.transition = 'none'; stand(); box.getBoundingClientRect(); box.style.transition = ''; // сразу на своём месте, без переезда из угла
		addEventListener('scroll', moved, { passive: true }); addEventListener('resize', moved); addEventListener('load', moved); return stop;
	};
	window.tcTree.say = say;
	var me = document.currentScript, dir = me && me.dataset.img; if (dir) window.tcTree({ img: function (f) { return dir + f + '?v=' + me.dataset.v; } });
})();
