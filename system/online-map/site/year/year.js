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
		/* «Поставлено пластинок: 917», «На лодке: 246 км», «Камнерез: 1 раз» */
		function fact(T, v) { var u = (T[2] || '').split('|'); return T[1] + ': ' + num(v) + (u[0] ? '\u00a0' + (u[2] ? word(v, u[0], u[1], u[2]) : u[0]) : ''); }
		function title() {
			var t = p.t, T = t && D.titles[t[0]]; if (!T) return null;
			return { name: T[0], fact: fact(T, t[3]), note: t[1] ? t[1] + '-е место на сервере' : t[2] >= 75 ? 'За час игры больше, чем у ' + t[2] + '% игроков' : '', place: t[1] ? ', ' + t[1] + '-е место' : '' };
		}
		/* Крупное число и под ним до трёх строк из статистики игрока, без сравнений и шуток */
		function slide(cap, big, text, rows, unit) {
			return function () {
				var out = [el('div', 'cap', cap), el('div', 'big', big)]; if (text) out.push(el('p', '', text));
				if (rows && rows.length) { var ul = el('ul', 'st-l'); rows.forEach(function (r) { var li = el('li'); li.appendChild(el('span', '', r[0] === 'Игрок' ? 'Другие игроки' : r[0])); li.appendChild(el('b', '', num(r[1]) + (unit || ''))); ul.appendChild(li); }); out.push(ul); }
				return out;
			};
		}
		/* Кадра нет, если сказать нечего: новичок увидит три кадра, а не пять нулей */
		function slides() {
			var m = p.m || 0, h = hours(m), T = title(), out = [function () { var f = (p.f || '').split('-'); return [fig(), el('div', 'cap', 'Год на TotemCraft'), el('div', 'big nm', nick), el('p', '', f.length === 3 ? 'На сервере с ' + MONTH[f[1] - 1] + ' ' + f[0] : '')]; }];
			out.push(slide('Время в игре', h >= 2 ? count(h, 'час', 'часа', 'часов') : count(Math.max(1, m), 'минута', 'минуты', 'минут'), p.r && p.r <= 100 ? p.r + '-е место на сервере' : ''));
			if (p.km) out.push(slide('Пройдено', num(p.km) + '\u00a0км', '', p.w, '\u00a0км'));
			if (p.b) out.push(slide('Добыто блоков', num(p.b), '', p.bt));
			if (p.k) out.push(slide('Убито мобов', num(p.k), '', p.kt));
			if (p.d) out.push(slide('Смертей', num(p.d), '', p.db)); else if (h >= 3) out.push(slide('Смертей', 'Ни одной', ''));
			if (p.a) out.push(slide('Достижений получено', num(p.a), p.ar && p.ar[1] <= 300 ? 'Самое редкое: «' + p.ar[0] + '», ' + (p.ar[1] === 1 ? 'больше ни у кого нет' : 'есть у ' + num(p.ar[1]) + (p.ar[1] % 10 === 1 && p.ar[1] % 100 !== 11 ? ' игрока' : ' игроков')) : ''));
			if (T) out.push(function () { var o = [fig(), el('div', 'cap', 'Титул'), el('div', 'big nm', T.name), el('p', '', T.fact)]; if (T.note) o.push(el('p', 'nt', T.note)); return o; });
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
				put('Год на TotemCraft ' + D.year, 540, 100, 44, '#f0c088'); if (r[1]) draw(x, r[1], me.s[1], 540 - 144, 160, 18); put(name, 540, 850, 104, '#fff', 940); if (t) put(t.name + t.place, 540, 915, 46, '#f0c088', 980);
				var h = hours(me.m || 0), rows = [h >= 2 ? [num(h), word(h, 'час', 'часа', 'часов') + ' в игре'] : [num(me.m || 1), word(me.m || 1, 'минута', 'минуты', 'минут') + ' в игре'], [num(me.km || 0), 'км пройдено'], [num(me.b || 0), 'блоков добыто'], [num(me.d || 0), word(me.d || 0, 'смерть', 'смерти', 'смертей')]];
				rows.forEach(function (v, i) { var X = 300 + i % 2 * 480, Y = 1040 + (i > 1 ? 135 : 0); put(v[0], X, Y, 66, '#fff', 440); put(v[1], X, Y + 42, 33, '#d8cbbe'); }); put('totemcraft.net/year', 540, 1310, 36, '#f0c088');
			});
		}
		/* ---------- выбор игрока ---------- */
		var find = el('form', 'yr-q'), inp = el('input'), msg = el('p', 'yr-m'), near = el('div', 'yr-n'), asked = 0, typed = false; // набрал сам: запомним, чужую ссылку нет
		inp.placeholder = 'Ваш ник'; inp.setAttribute('aria-label', 'Ник игрока'); inp.autocomplete = 'off'; inp.spellcheck = false; inp.maxLength = 17; inp.setAttribute('autocapitalize', 'off'); msg.setAttribute('role', 'status');
		function say(t) { msg.textContent = t; }
		function empty(t) { clearTimeout(timer); S = []; bars.textContent = ''; foot.textContent = ''; body.textContent = ''; bg.style.backgroundImage = 'url("' + o.bg(1) + '")'; body.appendChild(el('div', 'yr-e', t)); st.classList.add('none'); }
		function take(r, q) {
			near.textContent = '';
			if (r && r.p && r.p.s) { if (typed) keep(r.nick); typed = false; nick = r.nick; p = r.p; inp.value = nick; say(''); S = slides(); st.classList.remove('none'); bars.textContent = ''; S.forEach(function () { bars.appendChild(el('i')); }); show(0); if (o.address) o.address(nick); return; }
			var n = r && r.near || []; say(n.length ? 'Ника «' + q + '» нет. Есть похожие:' : 'Ника «' + q + '» нет. Проверьте, как он пишется в игре.');
			n.forEach(function (x) { near.appendChild(btn('', x, function () { ask(x); })); });
		}
		function ask(q) { q = q.trim(); if (!q) return inp.focus(); var id = ++asked; say('Ищем…'); o.get(q).then(function (r) { if (id === asked) take(r, q); }, function () { if (id === asked) say('Не получилось загрузить. Попробуйте ещё раз.'); }); }
		find.addEventListener('submit', function (e) { e.preventDefault(); inp.blur(); typed = true; ask(inp.value); }); find.appendChild(inp); var go = el('button', 'yr-b', 'Показать'); go.type = 'submit'; find.appendChild(go);
		/* ---------- год всего сервера ---------- */
		function whole() {
			var T = D.total || {}, out = el('div', 'yr-s'); function big(n) { return n >= 1e6 ? num((n / 1e6).toFixed(1)) + ' млн' : num(n); }
			[[T.people, num(T.people), word(T.people, 'игрок заходил', 'игрока заходили', 'игроков заходили')], [T.hours, num(T.hours), word(T.hours, 'час наигран', 'часа наиграно', 'часов наиграно')],
				[T.mined, big(T.mined), 'блоков добыто'], [T.km, num(T.km) + ' км', 'пройдено'], [T.mobs, big(T.mobs), 'мобов убито'], [T.deaths, num(T.deaths), word(T.deaths, 'смерть', 'смерти', 'смертей')],
				[T.cake, num(T.cake), word(T.cake, 'кусок', 'куска', 'кусков') + ' торта съедено'], [T.slept, num(T.slept), word(T.slept, 'раз', 'раза', 'раз') + ' ложились спать']
			].forEach(function (r) { if (!(r[0] > 0)) return; var e = el('div'); e.appendChild(el('b', '', r[1])); e.appendChild(el('span', '', r[2])); out.appendChild(e); }); return out;
		}
		[bg, bars, body, btn('st-prev', '', function () { if (S.length) show(at - 1); }), btn('st-next', '', function () { if (S.length) show(at + 1); }), foot].forEach(function (e) { st.appendChild(e); });
		st.querySelector('.st-prev').setAttribute('aria-label', 'Назад'); st.querySelector('.st-next').setAttribute('aria-label', 'Дальше');
		/* Держат палец или ушли на другую вкладку: кадр ждёт */
		st.addEventListener('pointerdown', function () { hold(true); }); ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (e) { st.addEventListener(e, function () { hold(false); }); });
		function away() { hold(document.hidden); } document.addEventListener('visibilitychange', away);
		function keys(e) { if (!S.length || /INPUT|TEXTAREA/.test(e.target.tagName)) return; if (e.key === 'ArrowRight') show(at + 1); if (e.key === 'ArrowLeft') show(at - 1); } document.addEventListener('keydown', keys);
		var g = el('div', 'yr-g'), r = el('div', 'yr-o'), f = el('div', 'yr-find'), w = el('div'); f.appendChild(el('h2', '', 'Найти игрока')); f.appendChild(find); f.appendChild(msg); f.appendChild(near); w.appendChild(el('h2', '', 'Весь сервер за год')); w.appendChild(whole());
		if (D.years && D.years.length > 1) { var ys = el('div', 'yr-n'); D.years.slice().reverse().forEach(function (y) { var b = btn('', String(y), function () { location.href = '/year?y=' + y + (nick ? '&nick=' + encodeURIComponent(nick) : ''); }); b.setAttribute('aria-current', y === D.year); ys.appendChild(b); }); f.insertBefore(ys, f.firstChild); }
		if (D.draft) f.appendChild(el('p', 'yr-nx', 'До 28 декабря числа обновляются каждый день.'));
		if (D.soon) { var nx = el('p', 'yr-nx', 'Новые итоги откроются ' + new Date(D.soon * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' }) + '. Пока здесь прошлые.'); f.insertBefore(nx, f.firstChild); }
		r.appendChild(f); r.appendChild(w); g.appendChild(st); g.appendChild(r); root.appendChild(g);
		if (D.me && (D.me.p || D.asked)) take(D.me, D.asked); if (!S.length) empty('Введите свой ник');
		if (!D.asked && known() && !o.wait) ask(known());
		return { take: take, stop: function () { clearTimeout(timer); document.removeEventListener('keydown', keys); document.removeEventListener('visibilitychange', away); } };
	};
	/* Обложка года, как у Spotify: огромные цифры и одна кнопка. Итогов ещё нет (D.year пуст): по нику видно то, что уже посчитано в рекордах, ник запоминаем.
	   Итоги есть: кнопка сворачивает обложку в карточку с кадрами, open(данные игрока, ник, обложка) рисует саму страницу итогов */
	window.tcYearCover = function (root, D, o, open) {
		var ready = !!D.year, h1 = root.querySelector('h1'), name = h1.textContent, fig = null, digits = el('div', 'ys-n', String(D.cover).slice(-2));
		var text = el('div', 'ys-c'), form = el('form', 'yr-q'), inp = el('input'), go = el('button', 'yr-b', ready ? 'Смотреть итоги' : 'Показать'), msg = el('p', 'yr-m', ready ? '' : 'Запомним ник и откроем ваши итоги сразу.'), have = el('div', 'yr-s'), turn = 0;
		h1.textContent = ''; h1.appendChild(el('em', '', 'Итоги ' + D.cover)); h1.appendChild(el('span', '', name)); text.appendChild(h1); digits.setAttribute('aria-hidden', 'true'); root.appendChild(digits);
		text.appendChild(el('p', '', ready ? 'Сколько вы наиграли, прошли и добыли за год, самое редкое достижение и ваш титул.' : D.soon ? 'Уже скоро: сколько вы наиграли, прошли и добыли за год, самое редкое достижение и ваш титул.' : 'Итоги уже считаются. Загляните сюда чуть позже.'));
		/* Игрок со своим скином встаёт рядом с цифрами */
		function stand(skin) { if (fig) { fig.remove(); fig = null; } if (!skin || !/^[\w-]+\.png$/.test(skin[0])) return; var c = fig = el('canvas', 'ys-f'); c.width = 18; c.height = 34; c.setAttribute('aria-hidden', 'true'); image(o.skin(skin[0])).then(function (im) { if (fig !== c) return; draw(c.getContext('2d'), im, skin[1], 1, 1, 1); root.appendChild(c); }, function () {}); }
		inp.placeholder = 'Ваш ник'; inp.setAttribute('aria-label', 'Ник игрока'); inp.autocomplete = 'off'; inp.spellcheck = false; inp.maxLength = 17; inp.setAttribute('autocapitalize', 'off'); go.type = 'submit'; msg.setAttribute('role', 'status'); form.appendChild(inp); form.appendChild(go);
		text.appendChild(form); text.appendChild(msg); if (!ready && D.last) { var a = el('a', 'ys-a', 'Итоги ' + D.last); a.href = '/year?y=' + D.last; text.appendChild(a); } root.appendChild(text); root.appendChild(have);
		var KIND = { hours: ['часов в игре', 'час в игре', 'часа в игре'], mined: ['блоков добыто', 'блок добыт', 'блока добыто'], fly: ['км на элитрах', 'км на элитрах', 'км на элитрах'], fish: ['рыб поймано', 'рыба поймана', 'рыбы поймано'], mobs: ['мобов убито', 'моб убит', 'моба убито'], deaths: ['смертей', 'смерть', 'смерти'] };
		function cell(n, text, note) { var e = el('div'); e.appendChild(el('b', '', n)); e.appendChild(el('span', '', text)); if (note) e.appendChild(el('small', '', note)); have.appendChild(e); }
		function wrong(x, q) { return x.near && x.near.length ? 'Ника «' + q + '» нет. Похожие: ' + x.near.join(', ') + '.' : 'Ника «' + q + '» нет. Проверьте, как он пишется в игре.'; }
		function ask(q, byHand) {
			q = q.trim(); if (!q) return inp.focus(); var id = ++turn; if (byHand || !ready) msg.textContent = 'Ищем…';
			(ready ? o.get(q) : o.now(q)).then(function (x) {
				if (id !== turn) return; if (!x.nick) { msg.textContent = wrong(x, q); return; }
				inp.value = x.nick; if (byHand) keep(x.nick);
				if (ready) { msg.textContent = ''; if (byHand) open(x, q, root); else stand(x.p.s); return; }
				stand(x.skin); msg.textContent = 'Ник запомнили. ' + (Object.keys(x.top || {}).length ? 'А пока ваши числа за всё время.' : 'Чисел в рекордах у вас пока нет.'); have.textContent = '';
				Object.keys(KIND).forEach(function (k) { var v = x.top[k], w = KIND[k]; if (v) cell(num(v[1]), word(v[1], w[1], w[2], w[0]), v[0] <= 100 ? v[0] + '-е место' : ''); }); if (byHand && have.getBoundingClientRect().top > innerHeight - 80) have.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
			}, function () { if (id === turn) msg.textContent = 'Не получилось загрузить. Попробуйте ещё раз.'; });
		}
		form.addEventListener('submit', function (e) { e.preventDefault(); inp.blur(); ask(inp.value, true); });
		var T = D.total || {}; [[T.hours, 'час наигран', 'часа наиграно', 'часов наиграно'], [T.mined, 'блок добыт', 'блока добыто', 'блоков добыто'], [T.km, 'км пройден', 'км пройдено', 'км пройдено'], [T.mobs, 'моб убит', 'моба убито', 'мобов убито']].forEach(function (v) { if (v[0] > 0) cell(num(v[0]), word(v[0], v[1], v[2], v[3]) + ' всеми'); });
		var q = D.asked || known(); if (q) ask(q);
	};
	/* Обложка сжимается в карточку: цифры уходят в её середину, вокруг открывается страница итогов, и карточка начинает первый кадр. done: можно начинать */
	function fold(cover, page, done) {
		document.body.classList.remove('ys-page'); var card = page.querySelector('.st'), was = cover.getBoundingClientRect();
		if (calm || !cover.animate) { cover.remove(); window.scrollTo(0, 0); done(); return; }
		cover.classList.add('go'); cover.style.top = was.top + 'px'; cover.style.height = was.height + 'px'; window.scrollTo(0, 0); var k = card.getBoundingClientRect(); if (k.top > innerHeight * .3) { window.scrollTo(0, k.top - 84); k = card.getBoundingClientRect(); }
		var c = cover.getBoundingClientRect(), n = cover.querySelector('.ys-n'), r = n.getBoundingClientRect(), z = k.width * .8 / r.width, ease = 'cubic-bezier(.7, 0, .2, 1)', all = { duration: 950, easing: ease, fill: 'forwards' };
		[].forEach.call(cover.children, function (e) { if (e !== n) e.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' }); });
		n.animate([{ transform: 'translate(-50%, -50%)', color: '#221d18' }, { color: '#f2c14e', offset: .55 }, { transform: 'translate(-50%, -50%) translate(' + (k.left + k.width / 2 - r.left - r.width / 2) + 'px, ' + (k.top + k.height / 2 - r.top - r.height / 2) + 'px) scale(' + z + ')', color: '#f2c14e' }], all);
		cover.animate([{ clipPath: 'inset(0px 0px 0px 0px round 0px)' }, { clipPath: 'inset(' + (k.top - c.top) + 'px ' + (c.right - k.right) + 'px ' + (c.bottom - k.bottom) + 'px ' + (k.left - c.left) + 'px round 22px)' }], all).onfinish = function () { setTimeout(function () { done(); cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, fill: 'forwards' }).onfinish = function () { cover.remove(); }; }, 180); };
	}
	/* Ник, под которым вошли на сайт или который набирали здесь раньше */
	function known() { var me = window.tcWho && window.tcWho.me(); if (me && me.game) return me.nick; try { return localStorage.getItem('tc-year-nick') || ''; } catch (e) { return ''; } }
	function keep(n) { try { localStorage.setItem('tc-year-nick', n); } catch (e) {} }
	var data = document.getElementById('tc-year-d'), root = document.getElementById('tc-year');
	if (!data || !root) return; var D = JSON.parse(data.textContent); var O = { skin: function (f) { return '/livemap/tc/skins/' + f; }, bg: function (i) { return '/img/year/year-' + i + '.webp'; }, now: function (n) { return fetch('/records?json&nick=' + encodeURIComponent(n)).then(function (r) { if (!r.ok) throw 0; return r.json(); }); } };
	if (!D.year) return window.tcYearCover(root, D, O);
	var last = D.years[D.years.length - 1], q = function (n) { return (D.year === last ? '' : 'y=' + D.year + '&') + 'nick=' + encodeURIComponent(n); };
	O.link = function (n) { return location.origin + '/year?' + q(n); }; O.address = function (n) { history.replaceState(null, '', '/year?' + q(n)); };
	O.get = function (n) { return fetch('/year?json&y=' + D.year + '&nick=' + encodeURIComponent(n)).then(function (r) { if (!r.ok) throw 0; return r.json(); }); };
	if (!D.cover) return window.tcYear(root, D, O);
	window.tcYearCover(root, D, O, function (who, asked, cover) {
		var page = el('main', 'yr-w'); page.appendChild(el('h1', '', 'Год на TotemCraft')); cover.parentNode.insertBefore(page, cover.nextSibling); O.wait = true;
		var y = window.tcYear(page, D, O); fold(cover, page, function () { y.take(who, asked); });
	});
})();
