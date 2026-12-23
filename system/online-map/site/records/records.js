/* Страница рекордов: место по нику, месяцы, необычные рекорды, достижения, кланы, общий путь. Числа готовые (data/tc_top.py), в тексте их нет */
(function () {
	'use strict';
	var D = JSON.parse(document.getElementById('tc-top-d').textContent), root = document.getElementById('tc-top'), SK = '/livemap/tc/skins/', NO = 'def-wide-steve.png';
	var MON = 'январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь'.split(' '), OF = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
	var UNIT = { hours: ['час', 'часа', 'часов'], mined: ['блок', 'блока', 'блоков'], fly: ['км', 'км', 'км'], fish: ['рыба', 'рыбы', 'рыб'], mobs: ['моб', 'моба', 'мобов'], deaths: ['раз', 'раза', 'раз'] };
	function el(tag, cls, kids) { var e = document.createElement(tag); if (cls) e.className = cls; [].concat(kids === undefined || kids === null ? [] : kids).forEach(function (c) { if (c !== null) e.appendChild(typeof c === 'object' ? c : document.createTextNode(c)); }); return e; }
	function num(n) { var s = String(n).split('.'); return s[0].replace(/\B(?=(\d{3})+$)/g, '\u00a0') + (s[1] ? ',' + s[1] : ''); }
	function word(n, f) { var a = n % 100, b = n % 10; return a > 10 && a < 20 ? f[2] : b === 1 ? f[0] : b > 1 && b < 5 ? f[1] : f[2]; }
	function many(n, f) { return num(n) + '\u00a0' + word(n, f); }
	function day(s) { return +s.slice(8) + ' ' + OF[+s.slice(5, 7) - 1] + ' ' + s.slice(0, 4); }
	function month(id) { var y = +id.slice(0, 4), m = MON[+id.slice(5) - 1]; return m[0].toUpperCase() + m.slice(1) + (y === new Date().getFullYear() ? '' : ' ' + y); }
	function skin(n) { var s = D && D.skins[n]; return s && /^[\w-]+\.png$/.test(s[0]) ? s : [NO, false]; }
	function face(file) { var u = 'url(' + SK + file + ')', f = el('div', 'rc-f', [el('i'), el('i')]); f.children[0].style.backgroundImage = u + ',url(' + SK + NO + ')'; f.children[1].style.backgroundImage = u; return f; }
	/* Игрок спереди, 16 на 32 точки, со вторым слоем */
	function draw(x, im, slim, X, Y, k) {
		var a = slim ? 3 : 4, old = im.height * 2 === im.width; x.imageSmoothingEnabled = false;
		function d(sx, sy, w, h, dx, dy, flip) { x.save(); x.translate(X + dx * k, Y + dy * k); if (flip) { x.translate(w * k, 0); x.scale(-1, 1); } x.drawImage(im, sx, sy, w, h, 0, 0, w * k, h * k); x.restore(); }
		d(8, 8, 8, 8, 4, 0); d(20, 20, 8, 12, 4, 8); d(44, 20, a, 12, 4 - a, 8); d(4, 20, 4, 12, 4, 20);
		if (old) { d(44, 20, a, 12, 12, 8, true); d(4, 20, 4, 12, 8, 20, true); }
		else { d(36, 52, a, 12, 12, 8); d(20, 52, 4, 12, 8, 20); d(20, 36, 8, 12, 4, 8); d(44, 36, a, 12, 4 - a, 8); d(52, 52, a, 12, 12, 8); d(4, 36, 4, 12, 4, 20); d(4, 52, 4, 12, 8, 20); }
		d(40, 8, 8, 8, 4, 0);
	}
	function picture(file, fn) { var im = new Image(); im.onload = function () { fn(im); }; im.onerror = function () { if (file !== NO) picture(NO, fn); }; im.src = SK + file; }
	function figure(n) { var c = el('canvas'), s = skin(n); c.width = 18; c.height = 34; c.setAttribute('aria-hidden', 'true'); picture(s[0], function (im) { draw(c.getContext('2d'), im, s[1], 1, 1, 1); }); return el('div', 'rk-p', c); }
	function head(h, note, right) { return el('div', 'rk-h', [el('div', '', [el('h2', '', h), note ? el('p', '', note) : null]), right || null]); }

	/* ---------- Найти себя ---------- */
	var rc = document.querySelector('.rc'), slot = rc && rc.querySelector('.rk-me');
	if (slot) (function () {
		var box = el('input'), form = el('form', '', box), out = el('div', 'rk-you'), got = null, turn = 0; box.type = 'search'; box.placeholder = 'Найти себя по нику'; box.setAttribute('aria-label', 'Найти себя по нику'); box.maxLength = 17; box.spellcheck = false; box.autocomplete = 'off'; out.setAttribute('aria-live', 'polite');
		slot.appendChild(form); slot.appendChild(out); var wait = 0;
		function show() {
			out.textContent = ''; [].forEach.call(rc.querySelectorAll('.rc-l li'), function (li) { li.classList.toggle('me', !!got && !!got.nick && li.querySelector('b').textContent === got.nick); }); if (!got) return;
			if (got.error) { out.appendChild(el('p', '', got.error)); return; }
			if (!got.nick) {
				out.appendChild(el('p', '', got.near.length ? 'Такого ника нет. Похожие:' : 'Такого ника нет. Проверьте, как он пишется в игре.'));
				got.near.forEach(function (n) { var b = el('button', 'rk-n', n); b.type = 'button'; b.addEventListener('click', function () { box.value = n; ask(); }); out.appendChild(b); }); return;
			}
			var k = rc.dataset.kind, r = got.top[k], U = UNIT[k]; out.appendChild(face(got.skin && /^[\w-]+\.png$/.test(got.skin[0]) ? got.skin[0] : NO));
			out.appendChild(el('p', '', !r ? 'У ' + got.nick + ' здесь пока ничего нет.' : [el('b', '', r[0] + '-е место'), ', ' + many(r[1], U) + (r[2] ? '. Выше ' + r[2] + ', до ' + (r[0] - 1) + '-го места не хватает ' + num(r[3] - r[1] || 1) + '.' : '.')]));
		}
		function ask() {
			clearTimeout(wait); var q = box.value.trim(), t = ++turn; if (q.length < 2) { got = null; return show(); }
			fetch('/records?json&nick=' + encodeURIComponent(q)).then(function (r) { return r.json(); }).catch(function () { return { error: 'Не получилось спросить сервер. Попробуйте ещё раз.' }; }).then(function (r) { if (t === turn) { got = r; show(); } });
		}
		box.addEventListener('input', function () { clearTimeout(wait); wait = setTimeout(ask, 350); }); form.addEventListener('submit', function (e) { e.preventDefault(); ask(); }); rc.addEventListener('tc-kind', show);
		var me = window.tcWho && window.tcWho.me(), asked = new URLSearchParams(location.search).get('nick'); if (asked || me && me.nick) { box.value = (asked || me.nick).slice(0, 17); ask(); } // вошедшему сразу его место
	})();
	if (!D) return;

	/* ---------- Месяцы ---------- */
	if (D.months.length) (function () {
		var hold = el('div', 'rk-c'), note = el('p'), tabs = el('div', 'rc-t'); tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', 'Месяц');
		function pick(i) {
			var m = D.months[i], n = +m.id.slice(5) % 12; [].forEach.call(tabs.children, function (b, j) { b.setAttribute('aria-pressed', i === j); });
			note.textContent = m.closed ? 'Месяц закрыт, цифры больше не меняются' : 'Месяц идёт, итоги 1 ' + OF[n]; hold.textContent = '';
			m.cards.forEach(function (c) {
				var t = c.top; if (!t.length) return; var ol = el('ol', '', t.slice(1).map(function (r) { return el('li', '', [el('span', '', r[0]), el('i', '', num(r[1]))]); })); ol.start = 2;
				hold.appendChild(el('article', '', [figure(t[0][0]), el('div', '', [el('small', '', c.name), el('b', '', t[0][0]), el('strong', '', many(t[0][1], c.unit)), ol])]));
			});
		}
		D.months.forEach(function (m, i) { var b = el('button', '', month(m.id)); b.type = 'button'; b.addEventListener('click', function () { pick(i); }); tabs.appendChild(b); });
		var h = head('Лучшие за месяц', '', tabs); h.firstChild.appendChild(note); root.appendChild(h); root.appendChild(hold); pick(0);
	})();

	/* ---------- Необычные рекорды ---------- */
	if (D.odd.length) (function () {
		var od = el('div', 'rk-o'), from = 0, n = Math.min(6, D.odd.length), more = el('button', 'rk-b', 'Показать другие'); more.type = 'button';
		function show() { od.textContent = ''; for (var i = 0; i < n; i++) { var o = D.odd[(from + i) % D.odd.length], u = o[2].split('|'); od.appendChild(el('div', '', [figure(o[3]), el('b', '', o[0]), el('em', '', o[3]), el('small', '', o[1] + ': ' + num(o[4]) + (u[0] ? '\u00a0' + (u[2] ? word(o[4], u) : u[0]) : ''))])); } }
		more.addEventListener('click', function () { from = (from + n) % D.odd.length; show(); }); show();
		root.appendChild(head('Необычные рекорды', 'За всё время, не больше одного на игрока', D.odd.length > n ? more : null)); root.appendChild(od);
	})();

	/* ---------- Достижения ---------- */
	var A = D.adv; if (A.have) {
		root.appendChild(head('Достижения', 'На сервере получено ' + A.have + ' из ' + A.all));
		var what = function (r) { return el('div', '', [el('b', '', r.t), el('p', '', r.d)]); };
		root.appendChild(el('div', 'rk-a', [
			el('div', '', [el('h3', '', 'Самые редкие'), el('ul', '', A.rare.map(function (r) { return el('li', '', [what(r), el('span', '', [many(r.n, ['игрок', 'игрока', 'игроков']), el('small', '', (r.who ? (r.n > 1 ? 'раньше всех ' : '') + r.who + ', ' : '') + day(r.at))])]); }))]),
			el('div', '', [el('h3', '', 'Больше всего достижений'), el('ul', 'p', A.most.map(function (p) { return el('li', '', [face(skin(p[0])[0]), el('b', '', p[0]), el('span', '', p[1] + ' из ' + A.all)]); })), A.none.length ? el('h3', '', 'Ещё никто не получил') : null, el('ul', '', A.none.slice(0, 4).map(function (r) { return el('li', '', what(r)); }))])]));
	}

	/* ---------- Кланы ---------- */
	if (D.clans && D.clans.rows && D.clans.rows.length) {
		root.appendChild(head('Кланы за месяц', month(D.clans.month) + ', все участники клана вместе'));
		root.appendChild(el('div', 'rk-k', el('table', '', [el('thead', '', el('tr', '', ['Клан', 'Часов', 'Поставлено блоков', 'Убито мобов'].map(function (x) { return el('th', '', x); }))), el('tbody', '', D.clans.rows.map(function (c) { return el('tr', '', c.map(function (x, i) { return el('td', '', i ? num(x) : x); })); }))])));
	}

	/* ---------- Общий путь: Земля, Луна и игрок на дуге. Туда по верхней дуге, обратно по нижней, после первой высадки на Луне стоит флаг ---------- */
	if (D.km > 0) (function () {
		var MOON = 384400, km = D.km, leg = Math.floor(km / MOON), back = leg % 2 === 1, t = km % MOON / MOON, left = (leg + 1) * MOON - km, days = D.rate > 0 ? left / D.rate : 1e9, when = new Date(D.at * 1000 + Math.min(days, 36500) * 864e5);
		var s = ['зимой', 'зимой', 'весной', 'весной', 'весной', 'летом', 'летом', 'летом', 'осенью', 'осенью', 'осенью', 'зимой'][when.getMonth()] + ' ' + (when.getMonth() === 11 ? when.getFullYear() + 1 : when.getFullYear()), round = Math.floor(km / 40075);
		var c = el('canvas'), box = el('div', 'moon', [c, el('div', '', [el('b', '', back ? 'Возвращаемся с Луны' : leg ? 'Снова идём до Луны' : 'Идём до Луны'), el('p', '', 'Все игроки вместе прошли ' + num(km) + ' км'), leg ? el('p', '', 'До Луны уже дошли' + (leg > 1 ? ' и вернулись' : '')) : round ? el('p', '', 'Это ' + many(round, ['раз', 'раза', 'раз']) + ' вокруг Земли') : null]), el('div', 'r', [el('b', '', Math.floor(t * 100) + '% пути'), el('p', '', 'осталось ' + num(left) + ' км' + (days < 3650 ? ', ' + (back ? 'вернёмся ' : 'будем там ') + s : ''))])]), hero = null;
		root.appendChild(box);
		function sky() {
			var w = box.clientWidth, h = box.clientHeight; if (!w) return; c.width = w; c.height = h; var x = c.getContext('2d'), r = function (i) { var v = Math.sin(i * 99.7) * 43758.5; return v - Math.floor(v); };
			for (var i = 0; i < 90; i++) { x.fillStyle = 'rgba(255,255,255,' + (.15 + r(i) * .6) + ')'; x.fillRect(Math.floor(r(i + 200) * w / 3) * 3, Math.floor(r(i + 500) * h / 3) * 3, 3, 3); }
			function ball(cx, cy, R, f) { for (var a = -R; a <= R; a++) for (var b = -R; b <= R; b++) if (a * a + b * b <= R * R + R * .6) { x.fillStyle = f(a, b); x.fillRect(cx + a * 7, cy + b * 7, 7, 7); } }
			var y = w < 600 ? h - 135 : h * .62, L = 80, Q = w - 90, S = L + 58, E = Q - 48;
			ball(L, y, 5, function (a, b) { var n = Math.sin(a * 1.1 + 1) + Math.cos(b * 1.3 + a * .5); return n > .55 ? '#5d9c3e' : n > .3 ? '#d8c98a' : '#3b6bc4'; }); ball(Q, y - 22, 4, function (a, b) { return r(a * 13 + b * 7 + 90) > .7 ? '#a9a9b2' : '#d6d6dc'; });
			function Y(u, low) { return y - 22 * u + Math.sin(Math.PI * u) * (low ? 30 : -26); }
			function arc(low, from, to) { for (var u = 0; u <= 1; u += 9 / (E - S)) { x.fillStyle = u >= from && u <= to ? '#f2c14e' : 'rgba(255,255,255,.28)'; x.fillRect(Math.round(S + (E - S) * u), Math.round(Y(u, low)), 4, 4); } }
			arc(false, 0, back ? 1 : t); if (back) arc(true, 1 - t, 1); if (leg) { x.fillStyle = '#efe9dc'; x.fillRect(Q, y - 84, 3, 34); x.fillStyle = '#c8483d'; x.fillRect(Q + 3, y - 84, 20, 13); }
			var u = back ? 1 - t : t; if (hero) draw(x, hero, D.who && D.who[3], S + (E - S) * u - 16, Y(u, back) - 66, 2);
		}
		new ResizeObserver(sky).observe(box); picture(D.who && /^[\w-]+\.png$/.test(D.who[2]) ? D.who[2] : NO, function (im) { hero = im; sky(); });
	})();
})();
