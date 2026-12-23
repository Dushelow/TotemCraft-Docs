/* Игра на карте: кнопка «играют», гаснущие строки общего чата, панель с лицами и историей. Работает внутри окна карты, подключает map.php.
   Данные: /live. Не загрузилось или сервер молчит: карта работает как раньше, просто без этой кнопки. */
(function () {
	'use strict';
	var SKINS = '/livemap/tc/skins/', FADE = 11000, KEEP = 60, ROOT = window.tcMapRoot || document.body; // новая карта: её окно, прежняя (?old=1): вся страница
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
	[head, faces, log, el('div', 'ch-i', 'Только общий чат. То, что пишут рядом и в личку, здесь не видно.')].forEach(function (x) { panel.appendChild(x); });
	[panel, fresh, call].forEach(function (x) { box.appendChild(x); }); box.hidden = true; ROOT.appendChild(box);
	if (window.L) { L.DomEvent.disableClickPropagation(box); L.DomEvent.disableScrollPropagation(box); }

	function toggle(yes) {
		open = yes; box.classList.toggle('on', yes); ROOT.classList.toggle('ch-open', yes); call.setAttribute('aria-expanded', yes); fresh.textContent = '';
		if (yes) { log.scrollTop = log.scrollHeight; close.focus({ preventScroll: true }); } else call.focus({ preventScroll: true });
		ask();
	}
	call.addEventListener('click', function () { toggle(true); }); close.addEventListener('click', function () { toggle(false); });
	box.addEventListener('keydown', function (e) { if (e.key === 'Escape' && open) { e.stopPropagation(); toggle(false); } });

	/* m: [номер, время, ник, клан, текст, событие] */
	function line(m, time) {
		var p = el('p', m[5] ? 'ev' : '');
		if (time) { var t = el('time', '', new Date(m[1] * 1000).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })); p.appendChild(t); }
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
		/* сообщения убрали (игрока забанили или скрыли) либо номера начались заново: рисуем чат с нуля */
		var ids = chat.map(function (m) { return m[0]; }), last = ids.length ? ids[ids.length - 1] : 0, gone = Array.prototype.some.call(log.children, function (p) { return p.dataset.i && +p.dataset.i >= (ids[0] || 0) && ids.indexOf(+p.dataset.i) < 0; });
		if (last < seen || gone) { log.textContent = ''; fresh.textContent = ''; seen = 0; first = true; }
		var end = log.scrollHeight - log.scrollTop - log.clientHeight < 40, now = Date.now() / 1000, news = chat.filter(function (m) { return m[0] > seen; });
		news.forEach(function (m) { var p = line(m, true); p.dataset.i = m[0]; if (!first) p.classList.add('nu'); log.appendChild(p); });
		while (log.children.length > KEEP) log.firstChild.remove();
		if (!chat.length && !log.children.length) log.appendChild(el('p', 'ch-no', 'Сегодня в общем чате пока тихо.'));
		else { var no = log.querySelector('.ch-no'); if (no && chat.length) no.remove(); }
		if (end || first) log.scrollTop = log.scrollHeight;
		if (!open) news.filter(function (m) { return !first || now - m[1] < 300; }).slice(-4).forEach(function (m) {
			var p = line(m); p.classList.add('nu'); fresh.appendChild(p); while (fresh.children.length > 4) fresh.firstChild.remove();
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
