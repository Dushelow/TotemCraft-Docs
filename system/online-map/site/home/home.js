/* Главная: «Сейчас играют», рекорды с пьедесталом, постройки. Данные кладёт в страницу home-blocks.php, онлайн отдаёт /live */
(function () {
	'use strict';
	var PODIUM = document.currentScript.dataset.podium, TC = '/livemap/tc/', calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	var BLOCKS = { gold_block: TC + 'blocks/gold_block.png', iron_block: TC + 'blocks/iron_block.png', copper_block: TC + 'blocks/copper_block.png', skin: TC + 'skins/def-wide-steve.png' };
	var podium = null, watch = [], timer = 0, last = null;
	function all(s, box) { return Array.prototype.slice.call((box || document).querySelectorAll(s)); }
	function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
	function num(n) { return String(n).replace(/\B(?=(\d{3})+$)/g, '\u00a0'); }
	function word(n, f) { var a = n % 100, b = n % 10; return a > 10 && a < 20 ? f[3] : b === 1 ? f[1] : b > 1 && b < 5 ? f[2] : f[3]; }
	/* Один раз, когда блок подойдёт к экрану */
	function near(box, margin, fn) {
		var o = new IntersectionObserver(function (e) { if (!e[e.length - 1].isIntersecting) return; o.disconnect(); fn(); }, { rootMargin: margin }); o.observe(box); watch.push(o);
	}

	/* ---------- Сейчас играют ---------- */
	function online(d) {
		last = d;
		all('.tc-online').forEach(function (box) {
			box.classList.toggle('is-on', !!d); box.textContent = ''; if (!d) return;
			box.appendChild(el('i')); box.appendChild(el('span', '', d.online ? (d.online % 10 === 1 && d.online % 100 !== 11 ? 'Сейчас играет ' : 'Сейчас играют ') + d.online + ' из ' + d.max : 'Сейчас никто не играет'));
		});
	}
	function ask() {
		clearTimeout(timer); if (document.hidden || !document.querySelector('.tc-online')) return;
		fetch('/live?n').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) { online(d && typeof d.online === 'number' ? d : null); }, function () { online(null); })
			.then(function () { clearTimeout(timer); timer = setTimeout(ask, 30000); });
	}
	document.addEventListener('visibilitychange', ask);

	/* ---------- Рекорды ---------- */
	function face(src) {
		var f = el('div', 'rc-f'), u = 'url(' + TC + 'skins/' + src + '),url(' + BLOCKS.skin + ')', a = el('i'), b = el('i');
		a.style.backgroundImage = u; b.style.backgroundImage = u.split('),url')[0] + ')'; f.appendChild(a); f.appendChild(b); return f;
	}
	function records(box) {
		var D = JSON.parse(box.querySelector('.rc-d').textContent), tabs = all('.rc-t button', box), stage = box.querySelector('.rc-s'), list = box.querySelector('.rc-l'), tags = all('.rc-tag', box), nums = all('.rc-v div', box), now = 0;
		function draw(i, focus) {
			now = i; var unit = D[i][0], rows = D[i][1];
			tabs.forEach(function (t, j) { t.setAttribute('aria-selected', i === j); t.tabIndex = i === j ? 0 : -1; });
			box.querySelector('.rc-g').setAttribute('aria-labelledby', 'rc-' + i);
			var t = tabs[i], bar = t.parentNode; bar.scrollTo({ left: t.offsetLeft - (bar.clientWidth - t.offsetWidth) / 2, behavior: calm ? 'auto' : 'smooth' }); if (focus) t.focus({ preventScroll: true });
			tags.forEach(function (e, j) { e.hidden = !rows[j]; e.textContent = rows[j] ? rows[j][0] : ''; });
			nums.forEach(function (e, j) { e.textContent = ''; if (rows[j]) { e.appendChild(el('b', '', num(rows[j][1]))); e.appendChild(document.createTextNode(word(rows[j][1], unit))); } });
			list.textContent = '';
			rows.forEach(function (r, j) { var li = el('li', j < 3 ? 'm' + (j + 1) : ''); li.appendChild(el('em', '', j + 1)); li.appendChild(face(r[2])); li.appendChild(el('b', '', r[0])); li.appendChild(el('span', '', num(r[1]) + '\u00a0' + word(r[1], unit))); list.appendChild(li); });
			box.dataset.kind = tabs[i].dataset.kind; box.dispatchEvent(new CustomEvent('tc-kind')); // страница рекордов показывает место вошедшего
			if (podium) podium.show(rows.slice(0, 3).map(function (r) { return [TC + 'skins/' + r[2], !!r[3]]; }));
		}
		tabs.forEach(function (t, i) {
			t.addEventListener('click', function () { if (i !== now) draw(i); });
			t.addEventListener('keydown', function (e) { var d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); draw((i + d + tabs.length) % tabs.length, true); } });
		});
		draw(0);
		function flat() { box.querySelector('.rc-g').classList.add('no3d'); }
		near(stage, '500px', function () {
			function start() { if (!stage.isConnected) return; podium = window.tcPodium(stage, stage.querySelector('canvas'), BLOCKS); if (podium) draw(now); else flat(); }
			if (window.tcPodium) return start();
			var s = el('script'); s.src = PODIUM; s.onload = start; s.onerror = flat; document.head.appendChild(s);
		});
		var sum = all('[data-n]', box);
		if (sum.length && !calm) near(sum[0], '-40px', function () {
			var t0 = 0; requestAnimationFrame(function step(t) { t0 = t0 || t; var p = 1 - Math.pow(1 - Math.min(1, (t - t0) / 1100), 3); sum.forEach(function (x) { x.textContent = num(Math.round(x.dataset.n * p)); }); if (p < 1) requestAnimationFrame(step); });
		});
	}

	/* ---------- Постройки ---------- */
	function builds(box) {
		var rows = all('.bl-l button', box), pics = all('.bl-s img', box), text = box.querySelector('.bl-c');
		function load(i) { var p = pics[i]; if (p && p.dataset.src) { p.loading = 'eager'; p.src = p.dataset.src; p.removeAttribute('data-src'); } }
		rows.forEach(function (b, i) {
			b.addEventListener('pointerenter', function () { load(i); });
			b.addEventListener('click', function () {
				load(i); rows.forEach(function (x, j) { x.setAttribute('aria-pressed', i === j); });
				text.querySelector('b').textContent = b.textContent; text.querySelector('p').textContent = b.dataset.t; text.querySelector('.bl-b').href = b.dataset.l;
				function show() { if (b.getAttribute('aria-pressed') === 'true') pics.forEach(function (x, j) { x.classList.toggle('on', i === j); }); }
				if (pics[i].decode) pics[i].decode().then(show, show); else show(); // без белой вспышки: сначала картинка готова, потом смена
			});
		});
	}

	/* ---------- Как зайти: какой случай открыт сразу, решают стили по устройству ---------- */
	function join(box) {
		all('.jn-t button', box).forEach(function (b, i, tabs) {
			function mark() { var k = box.dataset.now || (window.matchMedia('(hover: none) and (pointer: coarse), (max-width: 700px)').matches ? 'ph' : 'pc'); tabs.forEach(function (x) { x.setAttribute('aria-pressed', x.dataset.j === k); }); }
			b.addEventListener('click', function () { box.dataset.now = b.dataset.j; mark(); }); if (!i) mark();
		});
	}
	/* ---------- Отсчёт ---------- */
	function count(box) {
		var g = box.querySelector('.tt-g'), W = [['день', 'дня', 'дней'], ['час', 'часа', 'часов'], ['минута', 'минуты', 'минут']];
		(function tick() {
			if (!box.isConnected) return; var s = Math.max(0, Math.floor(box.dataset.to - Date.now() / 1000)), v = [Math.floor(s / 86400), Math.floor(s % 86400 / 3600), Math.floor(s % 3600 / 60)];
			if (!s && !box.querySelector('[data-k]')) return box.remove(); g.textContent = '';
			v.forEach(function (n, i) { var d = el('div'); d.appendChild(el('b', '', n)); d.appendChild(el('span', '', word(n, [''].concat(W[i])))); g.appendChild(d); }); setTimeout(tick, 5000);
		})();
	}

	/* ---------- Новости ---------- */
	function news(box) { var d = box.querySelector('.nw-d'); if (d && window.tcNews) { d = JSON.parse(d.textContent); if (!window.tcNews(box, d, { places: d.places, skin: function (f) { return TC + 'skins/' + f; } })) box.remove(); } }

	/* Предпросмотр (home-preview.js) зовёт это снова после каждой правки */
	window.tcHome = function () {
		if (podium) podium.stop(); podium = null; watch.forEach(function (o) { o.disconnect(); }); watch = [];
		all('.rc').forEach(records); all('.bl').forEach(builds); all('.nw').forEach(news); all('.jn').forEach(join); all('.tt').forEach(count);
	};
	window.tcOnline = function () { if (last) online(last); ask(); };
	window.tcHome(); window.tcOnline();
})();
