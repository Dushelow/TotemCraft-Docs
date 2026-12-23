/* Итоги года: листалка, поиск игрока, картинка для друзей. Страницу и числа отдаёт year.php.
   tcYear(блок, данные, {get(ник) -> обещание, skin(файл), bg(номер), link(ник)}) */
(function () {
	'use strict';
	var STEP = 6000, BG = 9, calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
	function btn(cls, text, fn) { var b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
	function num(n) { var s = String(n).split('.'); return s[0].replace(/\B(?=(\d{3})+$)/g, '\u00a0') + (s[1] ? ',' + s[1] : ''); }
	function word(n, a, b, c) { if (n % 1) return b; var x = n % 100, y = n % 10; return x > 10 && x < 20 ? c : y === 1 ? a : y > 1 && y < 5 ? b : c; }
	function count(n, a, b, c) { return num(n) + '\u00a0' + word(n, a, b, c); }
	var MONTH = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
	function low(s) { return s.charAt(0).toLowerCase() + s.slice(1); }
	function image(src) { return new Promise(function (ok, no) { var im = new Image(); im.onload = function () { ok(im); }; im.onerror = no; im.src = src; }); }
	/* Игрок спереди, 16 на 32 точки, со вторым слоем. k: точек холста на точку скина */
	function draw(x, im, slim, X, Y, k) {
		var a = slim ? 3 : 4, old = im.height * 2 === im.width; x.imageSmoothingEnabled = false;
		function d(sx, sy, w, h, dx, dy, flip) { x.save(); x.translate(X + dx * k, Y + dy * k); if (flip) { x.translate(w * k, 0); x.scale(-1, 1); } x.drawImage(im, sx, sy, w, h, 0, 0, w * k, h * k); x.restore(); }
		d(8, 8, 8, 8, 4, 0); d(20, 20, 8, 12, 4, 8); d(44, 20, a, 12, 4 - a, 8); d(4, 20, 4, 12, 4, 20);
		if (old) { d(44, 20, a, 12, 12, 8, true); d(4, 20, 4, 12, 8, 20, true); }
		else { d(36, 52, a, 12, 12, 8); d(20, 52, 4, 12, 8, 20); d(20, 36, 8, 12, 4, 8); d(44, 36, a, 12, 4 - a, 8); d(52, 52, a, 12, 12, 8); d(4, 36, 4, 12, 4, 20); d(4, 52, 4, 12, 8, 20); }
		d(40, 8, 8, 8, 4, 0);
	}
	function hours(m) { return Math.floor(m / 60); }

	window.tcYear = function (root, D, o) {
		var st = el('div', 'st'), bg = el('div', 'st-bg'), bars = el('div', 'st-t'), body = el('div', 'st-c'), foot = el('div', 'st-f'), nick = '', p = null, S = [], at = 0, timer = 0, left = 0, began = 0, stopped = false;
		body.setAttribute('aria-live', 'polite');
		function skin() { return image(o.skin(p.s[0])).catch(function () { return image(o.skin('def-wide-steve.png')); }); }
		function fig() { var c = el('canvas', 'fig'), slim = p.s[1]; c.width = 18; c.height = 34; c.setAttribute('aria-hidden', 'true'); skin().then(function (im) { draw(c.getContext('2d'), im, slim, 1, 1, 1); }, function () { c.remove(); }); return c; }
		function title() {
			var t = p.t, T = t && D.titles[t[0]]; if (!T) return ['Путник', 'Год только начинается, титул найдётся.', ''];
			return [T[0], T[1].charAt(0).toUpperCase() + T[1].slice(1) + ': ' + num(t[3]) + '. ' + (t[1] ? t[1] + '-е место на сервере.' : t[2] >= 75 ? 'За час игры делает это чаще, чем ' + t[2] + '% игроков.' : 'Любимое занятие года.'), t[1] ? ', ' + t[1] + '-е место' : ''];
		}
		function slide(cap, big, text) { return function () { return [el('div', 'cap', cap), el('div', 'big', big), el('p', '', text)]; }; }
		/* Кадра нет, если сказать нечего: новичок увидит три кадра, а не пять нулей */
		function slides() {
			var m = p.m || 0, h = hours(m), days = Math.round(h / 24), out = [function () { var f = (p.f || '').split('-'); return [fig(), el('div', 'cap', 'Год на TotemCraft'), el('div', 'big nm', nick), el('p', '', f.length === 3 ? 'С нами с ' + MONTH[f[1] - 1] + ' ' + f[0] : 'С нами')]; }];
			out.push(slide('Время в игре', h >= 2 ? count(h, 'час', 'часа', 'часов') : count(Math.max(1, m), 'минута', 'минуты', 'минут'), (days > 1 ? 'Это ' + count(days, 'сутки', 'суток', 'суток') + ' без сна. ' : '') + (p.r && p.r <= 100 ? p.r + '-е место на сервере.' : h < 3 ? 'Самое интересное впереди.' : '')));
			if (p.km) { var mar = Math.round(p.km / 42.195); out.push(slide('Дорога', num(p.km) + '\u00a0км', 'Пешком, на лодках, верхом и по воздуху. ' + (mar > 1 ? 'Это ' + count(mar, 'марафон', 'марафона', 'марафонов') + ' подряд.' : 'До первого марафона рукой подать.') + (p.fl ? ' На элитрах: ' + num(p.fl) + ' км.' : ''))); }
			if (p.b) { var ev = +(p.b / 8849).toFixed(1); out.push(slide('Добыто блоков', num(p.b), (ev >= 2 ? 'Столб из них выше Эвереста в ' + num(ev) + ' ' + word(ev, 'раз', 'раза', 'раз') + '. ' : '') + (p.bt ? 'Чаще всего: ' + low(p.bt[0]) + ', ' + num(p.bt[1]) + '.' : ''))); }
			if (p.d) out.push(slide('Смерти', count(p.d, 'раз', 'раза', 'раз'), p.db ? 'Главный обидчик: ' + (p.db[0] === 'Игрок' ? 'другие игроки' : low(p.db[0])) + ', счёт ' + num(p.db[1]) + '.' : 'Всё сами, без чужой помощи.')); else if (h >= 3) out.push(slide('Смерти', 'Ни одной', 'За целый год. Так вообще бывает?'));
			if (p.k) out.push(slide('Побеждено мобов', num(p.k), (p.kt ? 'Чаще всего: ' + low(p.kt[0]) + ', ' + num(p.kt[1]) + '.' : '')));
			if (p.a) out.push(slide('Достижений за год', num(p.a), (p.ar && p.ar[1] <= 300 ? 'Самое редкое: «' + p.ar[0] + '», на сервере ' + (p.ar[1] === 1 ? 'больше ни у кого.' : 'оно есть у ' + num(p.ar[1]) + ' ' + (p.ar[1] % 10 === 1 && p.ar[1] % 100 !== 11 ? 'игрока.' : 'игроков.')) : '')));
			out.push(function () { var t = title(); return [fig(), el('div', 'cap', 'Титул года'), el('div', 'big nm', t[0]), el('p', '', t[1])]; });
			out.push(function () { var c = el('canvas', 'card'); c.width = 1080; c.height = 1350; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Картинка с итогами года ' + nick); paint(c); return [c]; });
			return out;
		}
		function run(ms) { clearTimeout(timer); left = ms; began = Date.now(); if (at < S.length - 1 && !calm && !stopped) timer = setTimeout(function () { show(at + 1); }, ms); }
		function hold(on) { if (on === stopped || !S.length) return; stopped = on; st.classList.toggle('hold', on); if (on) { clearTimeout(timer); left -= Date.now() - began; } else run(Math.max(600, left)); }
		function show(i) {
			at = Math.max(0, Math.min(S.length - 1, i)); bg.style.backgroundImage = 'url("' + o.bg(at % BG + 1) + '")'; if (at + 1 < S.length) new Image().src = o.bg((at + 1) % BG + 1);
			[].forEach.call(bars.children, function (b, j) { b.className = j < at ? 'done' : ''; if (j === at) { void b.offsetWidth; b.className = 'go'; } });
			body.textContent = ''; S[at]().forEach(function (e) { body.appendChild(e); }); foot.textContent = '';
			if (at === S.length - 1) { foot.appendChild(btn('yr-b', 'Скачать', save)); foot.appendChild(btn('yr-b', 'Поделиться', share)); foot.appendChild(btn('yr-b', 'Сначала', function () { show(0); })); }
			run(STEP);
		}
		function file() { return new Promise(function (ok) { body.querySelector('canvas').toBlob(ok, 'image/png'); }); }
		function save() { file().then(function (b) { var a = el('a'); a.href = URL.createObjectURL(b); a.download = 'totemcraft-' + D.year + '-' + nick + '.png'; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 9000); say('Картинка сохранена.'); }); }
		/* Телефон: окно «Поделиться» сразу с картинкой. Компьютер: ссылка в буфер */
		function share() {
			var url = o.link(nick);
			file().then(function (b) {
				var f = new File([b], 'totemcraft-' + D.year + '.png', { type: 'image/png' }), d = { files: [f], text: 'Мой год на TotemCraft: ' + url };
				if (navigator.canShare && navigator.canShare(d) && window.matchMedia('(pointer: coarse)').matches) return navigator.share(d).catch(function () { });
				if (!navigator.clipboard) return say('Ссылка: ' + url);
				return navigator.clipboard.writeText(url).then(function () { say('Ссылка скопирована.'); }, function () { say('Ссылка: ' + url); });
			});
		}
		function paint(c) {
			var x = c.getContext('2d'), me = p, name = nick, font = document.fonts ? document.fonts.load('40px Roboto-Bold').catch(function () { }) : null; x.fillStyle = '#17110d'; x.fillRect(0, 0, 1080, 1350);
			Promise.all([image(o.bg(6)).catch(function () { return null; }), skin().catch(function () { return null; }), font]).then(function (r) {
				var im = r[0], g = x.createLinearGradient(0, 0, 0, 1350), t = title(); if (me !== p) return;
				if (im) { var k = Math.max(1080 / im.width, 1350 / im.height); x.drawImage(im, (1080 - im.width * k) / 2, (1350 - im.height * k) / 2, im.width * k, im.height * k); }
				g.addColorStop(0, 'rgba(15,9,5,.55)'); g.addColorStop(.45, 'rgba(15,9,5,.35)'); g.addColorStop(.72, 'rgba(15,9,5,.94)'); x.fillStyle = g; x.fillRect(0, 0, 1080, 1350); x.textAlign = 'center';
				function put(s, X, Y, size, col, max) { do { x.font = size + 'px Roboto-Bold, Arial, sans-serif'; size -= 2; } while (max && x.measureText(s).width > max && size > 20); x.fillStyle = col; x.fillText(s, X, Y); }
				put('Год на TotemCraft ' + D.year, 540, 100, 44, '#f0c088'); if (r[1]) draw(x, r[1], me.s[1], 540 - 144, 160, 18); put(name, 540, 850, 104, '#fff', 940); put(t[0] + t[2], 540, 915, 46, '#f0c088', 980);
				var h = hours(me.m || 0), rows = [h >= 2 ? [num(h), word(h, 'час', 'часа', 'часов') + ' в игре'] : [num(me.m || 1), word(me.m || 1, 'минута', 'минуты', 'минут') + ' в игре'], [num(me.km || 0), 'км пройдено'], [num(me.b || 0), 'блоков добыто'], [num(me.d || 0), word(me.d || 0, 'смерть', 'смерти', 'смертей')]];
				rows.forEach(function (v, i) { var X = 300 + i % 2 * 480, Y = 1040 + (i > 1 ? 135 : 0); put(v[0], X, Y, 66, '#fff', 440); put(v[1], X, Y + 42, 33, '#d8cbbe'); }); put('totemcraft.net/year', 540, 1310, 36, '#f0c088');
			});
		}
		/* ---------- выбор игрока ---------- */
		var find = el('form', 'yr-q'), inp = el('input'), msg = el('p', 'yr-m'), near = el('div', 'yr-n'), asked = 0;
		inp.placeholder = 'Ваш ник'; inp.setAttribute('aria-label', 'Ник игрока'); inp.autocomplete = 'off'; inp.spellcheck = false; inp.maxLength = 17; inp.setAttribute('autocapitalize', 'off'); msg.setAttribute('role', 'status');
		function say(t) { msg.textContent = t; }
		function empty(t) { clearTimeout(timer); S = []; bars.textContent = ''; foot.textContent = ''; body.textContent = ''; bg.style.backgroundImage = 'url("' + o.bg(1) + '")'; body.appendChild(el('div', 'yr-e', t)); st.classList.add('none'); }
		function take(r, q) {
			near.textContent = '';
			if (r && r.p && r.p.s) { nick = r.nick; p = r.p; inp.value = nick; say(''); S = slides(); st.classList.remove('none'); bars.textContent = ''; S.forEach(function () { bars.appendChild(el('i')); }); show(0); if (o.address) o.address(nick); return; }
			var n = r && r.near || []; say(n.length ? 'Ника «' + q + '» нет. Может быть, это он:' : 'Ника «' + q + '» за этот год не нашли. Проверьте буквы, ник пишется как в игре.');
			n.forEach(function (x) { near.appendChild(btn('', x, function () { ask(x); })); });
		}
		function ask(q) { q = q.trim(); if (!q) return inp.focus(); var id = ++asked; say('Ищем…'); o.get(q).then(function (r) { if (id === asked) take(r, q); }, function () { if (id === asked) say('Не получилось загрузить. Попробуйте ещё раз.'); }); }
		find.addEventListener('submit', function (e) { e.preventDefault(); inp.blur(); ask(inp.value); }); find.appendChild(inp); var go = el('button', 'yr-b', 'Показать'); go.type = 'submit'; find.appendChild(go);
		/* ---------- год всего сервера ---------- */
		function whole() {
			var T = D.total || {}, d = Math.floor((T.hours || 0) / 24), y = Math.floor(d / 365), eq = Math.round((T.km || 0) / 40075), out = el('div', 'yr-s');
			[[T.people, num(T.people), word(T.people, 'человек играл', 'человека играли', 'человек играли') + ' в этом году'], [d, y ? count(y, 'год', 'года', 'лет') : count(d, 'день', 'дня', 'дней'), (y ? 'и ' + count(d % 365, 'день', 'дня', 'дней') + ' ' : '') + 'подряд: столько наиграли все вместе'],
				[T.mined, T.mined >= 1e6 ? num((T.mined / 1e6).toFixed(1)) + ' млн' : num(T.mined), 'блоков добыто'], [T.km, num(T.km) + ' км', eq > 0 ? 'пройдено, примерно ' + count(eq, 'экватор', 'экватора', 'экваторов') : 'пройдено'],
				[T.deaths, num(T.deaths), word(T.deaths, 'смерть', 'смерти', 'смертей') + ' на всех'], [T.cake, num(T.cake), word(T.cake, 'кусок', 'куска', 'кусков') + ' торта съедено'], [T.slept, num(T.slept), word(T.slept, 'раз', 'раза', 'раз') + ' ложились спать'], [T.bell, num(T.bell), word(T.bell, 'раз', 'раза', 'раз') + ' звонили в колокол']
			].forEach(function (r) { if (!(r[0] > 0)) return; var e = el('div'); e.appendChild(el('b', '', r[1])); e.appendChild(el('span', '', r[2])); out.appendChild(e); }); return out;
		}
		[bg, bars, body, btn('st-prev', '', function () { if (S.length) show(at - 1); }), btn('st-next', '', function () { if (S.length) show(at + 1); }), foot].forEach(function (e) { st.appendChild(e); });
		st.querySelector('.st-prev').setAttribute('aria-label', 'Назад'); st.querySelector('.st-next').setAttribute('aria-label', 'Дальше');
		/* Держат палец или ушли на другую вкладку: кадр ждёт */
		st.addEventListener('pointerdown', function () { hold(true); }); ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (e) { st.addEventListener(e, function () { hold(false); }); });
		function away() { hold(document.hidden); } document.addEventListener('visibilitychange', away);
		function keys(e) { if (!S.length || /INPUT|TEXTAREA/.test(e.target.tagName)) return; if (e.key === 'ArrowRight') show(at + 1); if (e.key === 'ArrowLeft') show(at - 1); } document.addEventListener('keydown', keys);
		var g = el('div', 'yr-g'), r = el('div', 'yr-o'), f = el('div', 'yr-find'), w = el('div'); f.appendChild(el('h2', '', 'Чей год показать')); f.appendChild(find); f.appendChild(msg); f.appendChild(near); w.appendChild(el('h2', '', 'Год всего сервера')); w.appendChild(whole());
		if (D.years && D.years.length > 1) { var ys = el('div', 'yr-n'); D.years.slice().reverse().forEach(function (y) { var b = btn('', String(y), function () { location.href = '/year?y=' + y + (nick ? '&nick=' + encodeURIComponent(nick) : ''); }); b.setAttribute('aria-current', y === D.year); ys.appendChild(b); }); f.insertBefore(ys, f.firstChild); }
		r.appendChild(f); r.appendChild(w); g.appendChild(st); g.appendChild(r); root.appendChild(g);
		if (D.me && (D.me.p || D.asked)) take(D.me, D.asked); if (!S.length) empty('Введите ник, и здесь появится ваш год');
		return function () { clearTimeout(timer); document.removeEventListener('keydown', keys); document.removeEventListener('visibilitychange', away); };
	};
	/* До итогов: сколько ждать. Дошло до нуля: перезагрузка покажет готовое */
	window.tcCount = function (box, to) {
		function tick() { var s = Math.max(0, Math.floor(to - Date.now() / 1000)), v = [[Math.floor(s / 86400), 'день', 'дня', 'дней'], [Math.floor(s / 3600) % 24, 'час', 'часа', 'часов'], [Math.floor(s / 60) % 60, 'минута', 'минуты', 'минут']]; box.textContent = ''; if (!s) return clearInterval(id); v.forEach(function (x) { var e = el('div'); e.appendChild(el('b', '', x[0])); e.appendChild(el('span', '', word(x[0], x[1], x[2], x[3]))); box.appendChild(e); }); }
		var id = setInterval(tick, 20000); tick(); return function () { clearInterval(id); };
	};
	window.tcYearSoon = function (root, to) {
		var b = el('div', 'yr-0'), u = el('ul'); b.appendChild(el('p', '', to ? 'Итоги года появятся здесь 28 декабря утром. Введёте ник и увидите свой год:' : 'Итоги года появляются здесь каждый год 28 декабря, в день рождения сервера. Что в них будет:'));
		['сколько часов и километров набралось', 'что добывали и на кого охотились', 'самое редкое достижение', 'титул года и картинка для друзей'].forEach(function (t) { u.appendChild(el('li', '', t)); }); b.appendChild(u); root.appendChild(b);
	};
	var data = document.getElementById('tc-year-d'), root = document.getElementById('tc-year'), band = document.querySelector('.yb[data-to]'); if (band) window.tcCount(band.querySelector('.yb-t'), +band.dataset.to);
	if (!data || !root) return; var D = JSON.parse(data.textContent); if (!D.year) return window.tcYearSoon(root, D.soon);
	var last = D.years[D.years.length - 1], q = function (n) { return (D.year === last ? '' : 'y=' + D.year + '&') + 'nick=' + encodeURIComponent(n); };
	window.tcYear(root, D, { skin: function (f) { return '/livemap/tc/skins/' + f; }, bg: function (i) { return '/img/year/year-' + i + '.webp'; }, link: function (n) { return location.origin + '/year?' + q(n); }, address: function (n) { history.replaceState(null, '', '/year?' + q(n)); },
		get: function (n) { return fetch('/year?json&y=' + D.year + '&nick=' + encodeURIComponent(n)).then(function (r) { if (!r.ok) throw 0; return r.json(); }); } });
})();
