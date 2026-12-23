/* Игра на карте: кнопка «играют», гаснущие строки общего чата, панель с лицами и историей. Работает внутри окна карты, подключает map.php.
   Вошедший игрок пишет отсюда в общий чат (/me, do: say). Данные: /live. Не загрузилось или сервер молчит: карта работает как раньше, просто без этой кнопки. */
(function () {
	'use strict';
	var SKINS = '/livemap/tc/skins/', FADE = 11000, KEEP = 180, Who = window.tcWho || null, ROOT = window.tcMapRoot || document.body; // новая карта: её окно, прежняя (?old=1): вся страница
	var open = false, seen = 0, first = true, timer = 0;
	function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
	function svg(size, path) { return '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" stroke="currentColor" stroke-width="2.3" aria-hidden="true">' + path + '</svg>'; }
	function people(n) { return n === 0 ? 'Никто не играет' : n + (n % 10 === 1 && n % 100 !== 11 ? ' играет' : ' играют'); }

	var box = el('section', 'ch'), fresh = el('div', 'ch-l'), call = el('button', 'ch-b'), panel = el('div', 'ch-p');
	box.setAttribute('aria-label', 'Игра сейчас'); fresh.setAttribute('aria-hidden', 'true'); call.type = 'button'; call.setAttribute('aria-expanded', 'false');
	var count = el('span'), dot = el('i', 'ch-dot'), art = el('span', 'ch-art'); art.innerHTML = svg(19, '<path d="M4 5h16v11H11l-5 4v-4H4z"/>');
	call.appendChild(dot); call.appendChild(count); call.appendChild(art);
	var head = el('div', 'ch-h'), title = el('b'), close = el('button'), faces = el('div', 'ch-f'), log = el('div', 'ch-m');
	close.type = 'button'; close.setAttribute('aria-label', 'Свернуть чат'); close.innerHTML = svg(22, '<path d="m6 6 12 12M18 6 6 18"/>');
	head.appendChild(el('i', 'ch-dot')); head.appendChild(title); head.appendChild(close); log.tabIndex = 0; log.setAttribute('role', 'log'); log.setAttribute('aria-label', 'Общий чат игры');
	var form = el('form', 'ch-w'), said = el('p', 'ch-e'), mine = []; said.setAttribute('role', 'status'); said.hidden = true;
	[head, faces, log, said, form, el('div', 'ch-i', 'Общий чат игры и Discord. То, что пишут рядом и в личку, здесь не видно.')].forEach(function (x) { panel.appendChild(x); });
	[panel, fresh, call].forEach(function (x) { box.appendChild(x); }); box.hidden = true; ROOT.appendChild(box);
	if (window.L) { L.DomEvent.disableClickPropagation(box); L.DomEvent.disableScrollPropagation(box); }

	function toggle(yes) {
		open = yes; box.classList.toggle('on', yes); ROOT.classList.toggle('ch-open', yes); call.setAttribute('aria-expanded', yes); fresh.textContent = '';
		if (yes) { log.scrollTop = log.scrollHeight; close.focus({ preventScroll: true }); } else call.focus({ preventScroll: true });
		ask();
	}
	call.addEventListener('click', function () { toggle(true); }); close.addEventListener('click', function () { toggle(false); });
	box.addEventListener('keydown', function (e) { if (e.key === 'Escape' && open) { e.stopPropagation(); toggle(false); } });

	/* Поле для сообщения: у вошедшего под игровым ником. Остальным кнопка входа */
	var input = el('input'), send = el('button', 'ch-s'); input.type = 'text'; input.maxLength = 200; input.placeholder = 'Написать в чат игры'; input.setAttribute('aria-label', 'Сообщение в общий чат игры'); input.autocomplete = 'off'; input.enterKeyHint = 'send';
	send.type = 'submit'; send.setAttribute('aria-label', 'Отправить'); send.innerHTML = svg(20, '<path d="M4 12h15M13 5.5 19.5 12 13 18.5"/>');
	function note(t) { said.textContent = t || ''; said.hidden = !t; }
	function writer() {
		var me = Who && Who.me(); form.textContent = ''; form.hidden = !Who || !Who.ready; if (form.hidden) return;
		if (me && me.game) { form.appendChild(input); form.appendChild(send); return; }
		var b = el('button', 'ch-in', me ? 'Войти под игровым ником, чтобы писать' : 'Войти, чтобы писать'); b.type = 'button'; b.addEventListener('click', function () { Who.login({ done: function () { writer(); input.focus(); } }); }); form.appendChild(b);
	}
	form.addEventListener('submit', function (e) {
		e.preventDefault(); var text = input.value.trim(), me = Who.me(); if (!text || send.disabled || !me) return; send.disabled = true; note('');
		fetch('/me', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ do: 'say', text: text }) }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw j; return j; }); }).then(function (j) {
			input.value = ''; var p = line([0, Date.now() / 1000, me.nick, '', j.text], true); p.classList.add('my'); mine.push({ nick: me.nick, text: j.text, p: p }); log.appendChild(p); log.scrollTop = log.scrollHeight; ask(); // видно сразу, настоящая строка придёт с сервера и заменит эту
			setTimeout(function () { p.remove(); mine = mine.filter(function (x) { return x.p !== p; }); }, 30000);
		}, function (j) { note(j && j.error || 'Нет связи с сайтом. Попробуйте ещё раз.'); }).then(function () { send.disabled = false; });
	});
	form.addEventListener('keydown', function (e) { if (e.key !== 'Escape') e.stopPropagation(); }); // буквы не управляют картой
	input.addEventListener('input', function () { if (!said.hidden) note(''); });
	writer(); if (Who) Who.on(writer);

	/* m: [номер, время, ник, клан, текст, вид]. Вид: 0 чат, 1 и 2 событие, 3 улов, 4 Discord */
	function line(m, time) {
		var p = el('p', ['', 'ev', 'ev', 'ev fi', ''][m[5]] || '');
		if (time) { var t = el('time', '', new Date(m[1] * 1000).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })); p.appendChild(t); }
		if (m[5] === 4) { p.appendChild(el('span', 'ch-d', 'Discord')); p.appendChild(document.createTextNode(' ')); }
		p.appendChild(el('b', '', m[2])); p.appendChild(document.createTextNode(' ' + m[4])); return p;
	}
	function show(d) {
		var on = typeof d.online === 'number', chat = Array.isArray(d.chat) ? d.chat : [];
		box.hidden = !on && !chat.length; if (box.hidden) return;
		box.classList.toggle('off', !on);
		title.textContent = on ? people(d.online) : 'Чат игры';
		count.textContent = ''; count.appendChild(el('b', '', on ? people(d.online) : 'Чат игры')); if (on && d.online) count.appendChild(document.createTextNode(' из ' + d.max));
		faces.textContent = ''; faces.hidden = !on || !d.players.length;
		if (on) d.players.forEach(function (p) {
			var f = el('span', 'ch-face'), u = 'url(' + SKINS + encodeURIComponent(p[1]) + ')', a = el('i'), b = el('i'); a.style.backgroundImage = u + ',url(' + SKINS + 'def-wide-steve.png)'; b.style.backgroundImage = u;
			f.title = p[0]; f.setAttribute('role', 'img'); f.setAttribute('aria-label', p[0]); f.appendChild(a); f.appendChild(b); faces.appendChild(f);
		});
		if (on && d.online > d.players.length && d.players.length) faces.appendChild(el('small', '', 'и ещё ' + (d.online - d.players.length)));
		/* Строка пропала (игрока скрыли, событие устарело) или пришла с опозданием: рисуем заново, но место чтения не сдвигаем. Номера начались заново: чат с нуля */
		var ids = chat.map(function (m) { return m[0]; }), last = Math.max.apply(null, ids.concat(0)), top = log.scrollTop, end = log.scrollHeight - top - log.clientHeight < 40, now = Date.now() / 1000;
		if (last < seen) { log.textContent = ''; fresh.textContent = ''; seen = 0; first = true; }
		var news = chat.filter(function (m) { return m[0] > seen; }), old = Array.prototype.filter.call(log.children, function (p) { return p.dataset.i; }), lost = function (p) { return p.dataset.i && ids.indexOf(+p.dataset.i) < 0; };
		Array.prototype.filter.call(fresh.children, lost).forEach(function (p) { p.remove(); });
		mine = mine.filter(function (x) { if (!news.some(function (m) { return x.nick === m[2] && x.text === m[4]; })) return true; x.p.remove(); return false; });
		var late = old.length && news.some(function (m) { return m[1] < +old[old.length - 1].dataset.t; }); if (late || old.some(lost)) { log.textContent = ''; old = []; }
		(old.length ? news : chat).forEach(function (m) { var p = line(m, true); p.dataset.i = m[0]; p.dataset.t = m[1]; if (!first && m[0] > seen) p.classList.add('nu'); log.appendChild(p); });
		mine.forEach(function (x) { log.appendChild(x.p); });
		while (log.children.length > KEEP) log.firstChild.remove();
		if (!chat.length && !log.children.length) log.appendChild(el('p', 'ch-no', 'Сегодня в общем чате пока тихо.'));
		else { var no = log.querySelector('.ch-no'); if (no && chat.length) no.remove(); }
		log.scrollTop = end || first ? log.scrollHeight : top;
		if (!open) news.filter(function (m) { return now - m[1] < 300; }).slice(-4).forEach(function (m) {
			var p = line(m); p.dataset.i = m[0]; p.classList.add('nu'); fresh.appendChild(p); while (fresh.children.length > 4) fresh.firstChild.remove();
			setTimeout(function () { p.classList.add('off'); setTimeout(function () { p.remove(); }, 600); }, FADE);
		});
		seen = last; first = false;
	}
	var misses = 0;
	function ask() {
		clearTimeout(timer); if (document.hidden) return;
		fetch('/live').then(function (r) { if (!r.ok) throw r.status; return r.json(); }).then(function (d) { misses = 0; show(d); }, function () { if (++misses === 3) show({ online: null, chat: [] }); })
			.then(function () { clearTimeout(timer); timer = setTimeout(ask, misses ? Math.min(60000, 5000 * misses * 2) : open ? 4000 : 6000); });
	}
	document.addEventListener('visibilitychange', ask); ask();
})();
