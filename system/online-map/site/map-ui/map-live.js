/* Игра на карте: поле «Написать в чат» с онлайном под ним, над ним последние строки, по нажатию чат раскрывается вверх, поле остаётся на месте. Работает внутри окна карты, подключает map.php.
   Вошедший игрок пишет отсюда в общий чат (/me, do: say). Данные: /live. Не загрузилось или сервер молчит: карта работает как раньше, просто без чата. */
(function () {
	'use strict';
	var SKINS = '/livemap/tc/skins/', FADE = 11000, KEEP = 180, SHOWN = 3, Who = window.tcWho || null, ROOT = window.tcMapRoot || document.body; // новая карта: её окно, прежняя (?old=1): вся страница
	var open = false, seen = 0, first = true, timer = 0, all = [], phone = matchMedia('(max-width: 860px)'), calm = matchMedia('(prefers-reduced-motion: reduce)'), fold = null;
	function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
	function svg(size, path) { return '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" stroke="currentColor" stroke-width="2.3" aria-hidden="true">' + path + '</svg>'; }
	var DS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"/></svg>';
	function people(n) { return n === 0 ? 'Никто не играет' : n + (n % 10 === 1 && n % 100 !== 11 ? ' играет' : ' играют'); }

	var box = el('section', 'ch'), fresh = el('div', 'ch-l'), call = el('button', 'ch-b'), panel = el('div', 'ch-p');
	box.setAttribute('aria-label', 'Игра сейчас'); fresh.setAttribute('aria-hidden', 'true'); call.type = 'button'; call.setAttribute('aria-expanded', 'false');
	var count = el('span', 'ch-c'); var up = el('span', 'ch-u'); up.innerHTML = svg(16, '<path d="m6 15 6-6 6 6"/>'); [el('i', 'ch-dot'), count, up].forEach(function (x) { call.appendChild(x); });
	var head = el('div', 'ch-h'), title = el('b', '', 'Чат'), close = el('button'), faces = el('div', 'ch-f'), log = el('div', 'ch-m');
	close.type = 'button'; close.setAttribute('aria-label', 'Свернуть чат'); close.innerHTML = svg(22, '<path d="m6 6 12 12M18 6 6 18"/>');
	head.appendChild(title); head.appendChild(close); log.tabIndex = 0; log.setAttribute('role', 'log'); log.setAttribute('aria-label', 'Общий чат игры');
	var form = el('form', 'ch-w'), bar = el('div', 'ch-r'), said = el('p', 'ch-e'), mine = []; said.setAttribute('role', 'status'); said.hidden = true;
	bar.appendChild(form); bar.appendChild(call); var hint = el('p', 'ch-i', 'Общий чат игры и Discord. То, что пишут рядом и в личку, здесь не видно.'); [head, faces, log, said, bar].forEach(function (x) { panel.appendChild(x); });
	[fresh, panel].forEach(function (x) { box.appendChild(x); }); box.hidden = true; ROOT.appendChild(box);
	if (window.L) { L.DomEvent.disableClickPropagation(box); L.DomEvent.disableScrollPropagation(box); }

	/* Телефон: онлайн отдельной плашкой слева сверху, по нажатию кто играет. На компьютере её нет, там онлайн под полем */
	var top2 = el('section', 'ol'), chip = el('button', 'ol-b'), chipText = el('b'), who = el('div', 'ol-w'); chip.type = 'button'; top2.hidden = who.hidden = true; top2.setAttribute('aria-label', 'Кто играет'); chip.setAttribute('aria-expanded', 'false');
	var arrow = el('span', 'ch-u'); arrow.innerHTML = svg(15, '<path d="m6 9 6 6 6-6"/>'); [el('i', 'ch-dot'), chipText, arrow].forEach(function (x) { chip.appendChild(x); }); top2.appendChild(chip); top2.appendChild(who); ROOT.appendChild(top2);
	function list(yes) { who.hidden = !yes; chip.setAttribute('aria-expanded', yes); }
	chip.addEventListener('click', function () { if (chip.disabled) return; list(who.hidden); }); who.addEventListener('click', function () { list(false); });
	document.addEventListener('pointerdown', function (e) { if (!top2.contains(e.target)) list(false); }); top2.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !who.hidden) { e.stopPropagation(); list(false); chip.focus(); } });
	function face(p) {
		var f = el('span', 'ch-face'), u = 'url(' + SKINS + encodeURIComponent(p[1]) + ')', a = el('i'), b = el('i'); a.style.backgroundImage = u + ',url(' + SKINS + 'def-wide-steve.png)'; b.style.backgroundImage = u;
		f.title = p[0]; f.setAttribute('role', 'img'); f.setAttribute('aria-label', p[0]); f.appendChild(a); f.appendChild(b); return f;
	}
	function online(on, d) {
		top2.hidden = !on; top2.classList.toggle('zero', !d.online); if (!on) return; chipText.textContent = people(d.online); chip.disabled = !d.players.length; if (chip.disabled) list(false);
		var at = who.scrollTop; who.textContent = ''; d.players.forEach(function (p) { var r = el('div', 'ol-r'), f = face(p); f.setAttribute('aria-hidden', 'true'); r.dataset.nick = p[0]; r.appendChild(f); r.appendChild(el('span', '', p[0])); who.appendChild(r); });
		if (d.online > d.players.length && d.players.length) who.appendChild(el('small', '', 'и ещё ' + (d.online - d.players.length))); who.scrollTop = at;
	}
	/* Раскрытие и сворачивание: край чата плавно едет вверх или вниз, поле внизу не шевелится */
	function slide(low, up) {
		if (calm.matches || !panel.animate) return null; var shut = 'inset(' + Math.max(0, panel.offsetHeight - low) + 'px -1px -1px -1px round 6px)', wide = 'inset(-24px -24px -24px -24px round 6px)', k = [{ clipPath: shut }, { clipPath: wide }], o = { duration: up ? 280 : 220, easing: 'cubic-bezier(.22,.8,.3,1)', fill: up ? 'none' : 'forwards' };
		var run = [panel.animate(up ? k : k.reverse(), o)].concat([head, faces, log].map(function (e) { var f = [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }]; return e.animate(up ? f : f.reverse(), { duration: o.duration, easing: 'ease-out', fill: o.fill }); }));
		if (up) return true; /* доехали: снимаем обрезку вместе с раскрытым видом, иначе она спрячет и поле */
		fold = { end: function () { fold = null; run.forEach(function (x) { x.onfinish = null; x.cancel(); }); } }; run[0].onfinish = function () { box.classList.remove('on'); fold.end(); recall(); }; return true;
	}
	function toggle(yes, typing) {
		if (open === yes) return; open = yes; var low = bar.offsetHeight + 4; if (fold) { fold.end(); } ROOT.classList.toggle('ch-open', yes);
		if (yes) { box.classList.add('on'); slide(low, true); } else { if (!slide(low, false)) { box.classList.remove('on'); recall(); } } call.setAttribute('aria-expanded', yes); fresh.textContent = '';
		if (yes) { log.scrollTop = log.scrollHeight; if (!typing) close.focus({ preventScroll: true }); } else { input.blur(); if (box.contains(document.activeElement)) call.focus({ preventScroll: true }); note(''); }
		ask();
	}
	/* Нажали мимо или ушли с чата клавишей: сворачиваем, набранное остаётся в поле. Кнопки карты слева и окно входа сами знают, что делать с чатом */
	function aside(t) { return open && t && t.closest && !box.contains(t) && !t.closest('.tc-login, dialog, .m3-n'); }
	document.addEventListener('pointerdown', function (e) { if (aside(e.target)) { ROOT.tcShut = Date.now(); toggle(false); } }, true);
	box.addEventListener('focusout', function (e) { if (aside(e.relatedTarget)) toggle(false); });
	call.addEventListener('click', function () { toggle(!open); }); close.addEventListener('click', function () { toggle(false); });
	box.addEventListener('keydown', function (e) { if (e.key === 'Escape' && open) { e.stopPropagation(); toggle(false); } });

	/* Поле видно всем. Вошедший сразу печатает, остальным по нажатию вход, после него можно писать */
	var input = el('input'), send = el('button', 'ch-s'); input.type = 'text'; input.maxLength = 200; input.placeholder = 'Написать в чат игры…'; input.setAttribute('aria-label', 'Сообщение в общий чат игры'); input.autocomplete = 'off'; input.enterKeyHint = 'send';
	send.type = 'submit'; send.setAttribute('aria-label', 'Отправить'); send.innerHTML = svg(20, '<path d="M4 12h15M13 5.5 19.5 12 13 18.5"/>');
	function note(t) { said.textContent = t || ''; said.hidden = !t; }
	function writer() {
		var me = Who && Who.me(); form.hidden = !Who || !Who.ready; input.readOnly = !(me && me.game);
		input.title = !input.readOnly ? '' : me ? 'Войдите под игровым ником, чтобы писать' : 'Войдите, чтобы писать';
	}
	var bubble = el('span', 'ch-q'); bubble.innerHTML = svg(20, '<path d="M4 5h16v11H11l-5 4v-4H4z"/>'); form.appendChild(bubble); form.appendChild(input); form.appendChild(send);
	function enter() { toggle(true, true); Who.login({ note: Who.me() ? 'Чтобы писать в чат, войдите под игровым ником.' : '', done: function () { writer(); input.focus(); } }); }
	input.addEventListener('focus', function () { if (!input.readOnly) toggle(true, true); });
	input.addEventListener('click', function () { if (input.readOnly) enter(); else toggle(true, true); });
	input.addEventListener('keydown', function (e) { if (input.readOnly && e.key.length === 1 && !e.ctrlKey && !e.metaKey) { e.preventDefault(); enter(); } });
	form.addEventListener('submit', function (e) {
		e.preventDefault(); if (input.readOnly) { enter(); return; } if (!input.value.trim()) { input.focus(); return; } var text = input.value.trim(), me = Who.me(); if (!text || send.disabled || !me) return; send.disabled = true; note('');
		fetch('/me', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ do: 'say', text: text }) }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw j; return j; }); }).then(function (j) {
			input.value = ''; var p = line([0, Date.now() / 1000, me.nick, '', j.text], true); p.classList.add('my'); mine.push({ nick: me.nick, text: j.text, p: p }); log.appendChild(p); tidy(); log.scrollTop = log.scrollHeight; ask(); // видно сразу, настоящая строка придёт с сервера и заменит эту
			setTimeout(function () { p.remove(); mine = mine.filter(function (x) { return x.p !== p; }); }, 30000);
		}, function (j) { note(j && j.error || 'Нет связи с сайтом. Попробуйте ещё раз.'); }).then(function () { send.disabled = false; });
	});
	form.addEventListener('keydown', function (e) { if (e.key !== 'Escape') e.stopPropagation(); }); // буквы не управляют картой
	input.addEventListener('input', function () { if (!said.hidden) note(''); });
	writer(); if (Who) Who.on(writer);

	/* m: [номер, время, ник, клан, текст, вид]. Вид: 0 чат, 1 и 2 событие, 3 улов, 4 Discord */
	function line(m, time) {
		var p = el('p', ['', 'ev', 'ev', 'ev fi', ''][m[5]] || '');
		if (time) { var t = el('time', '', new Date(m[1] * 1000).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })); p.appendChild(t); p.title = t.textContent; p.dataset.t = m[1]; }
		if (m[5] === 4) { p.classList.add('ds'); var d = el('span', 'ch-d'); d.innerHTML = DS; d.title = 'Из Discord'; d.setAttribute('role', 'img'); d.setAttribute('aria-label', 'Из Discord'); p.appendChild(d); }
		p.appendChild(el('b', '', m[2])); p.appendChild(document.createTextNode(' ' + m[4])); return p;
	}
	/* Время не у каждой строки, а там, где разговор прервался; у остальных по наведению */
	function tidy() {
		var was = 0; Array.prototype.forEach.call(log.children, function (p) { var t = +p.dataset.t; if (!t) return; p.classList.toggle('gap', t - was > 300); was = t; });
		if (log.firstChild !== hint) log.insertBefore(hint, log.firstChild);
	}
	function show(d) {
		var on = typeof d.online === 'number', chat = Array.isArray(d.chat) ? d.chat : [];
		all = chat; box.hidden = !on && !chat.length; ROOT.classList.toggle('ch-has', !box.hidden); online(on, d); if (box.hidden) return;
		box.classList.toggle('off', !on);
		count.textContent = ''; count.appendChild(el('b', '', on ? people(d.online) : 'Открыть чат')); if (on && d.online) count.appendChild(document.createTextNode(' из ' + d.max));
		faces.textContent = ''; faces.hidden = !on || !d.players.length;
		if (on) d.players.forEach(function (p) { faces.appendChild(face(p)); });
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
		hint.remove(); while (log.children.length > KEEP) log.firstChild.remove();
		if (!chat.length && !log.children.length) log.appendChild(el('p', 'ch-no', 'Сегодня в общем чате пока тихо.'));
		else { var no = log.querySelector('.ch-no'); if (no && chat.length) no.remove(); }
		tidy(); log.scrollTop = end || first ? log.scrollHeight : top;
		if (!open) { if (first) { if (!phone.matches) peek(); } else { var now2 = news.filter(function (m) { return now - m[1] < 300; }).slice(-SHOWN); if (now2.length) put(now2); } if (first || news.length) quiet(FADE); }
		seen = last; first = false;
	}
	/* Свёрнутый чат. Новая строка мягко встаёт снизу, прежние плавно поднимаются. Стало тихо: строки гаснут сверху вниз, карта чистая.
	   Навели на поле: последние строки возвращаются и ждут, пока не уйдут с него */
	var EASE = 'cubic-bezier(.22,.8,.3,1)', hush = 0, until = 0, over = false;
	function move(e, frames, ms, wait) { return calm.matches || !e.animate ? null : e.animate(frames, { duration: ms, delay: wait || 0, easing: EASE, fill: 'backwards' }); }
	function put(list) {
		var kids = Array.prototype.slice.call(fresh.children), was = kids.map(function (p) { return p.getBoundingClientRect().top; });
		list.forEach(function (m, i) { var p = line(m); p.dataset.i = m[0]; fresh.appendChild(p); move(p, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], 420, i * 110); });
		kids.forEach(function (p, i) { var d = was[i] - p.getBoundingClientRect().top; if (d) move(p, [{ transform: 'translateY(' + d + 'px)' }, { transform: 'none' }], 420); });
		var live = Array.prototype.filter.call(fresh.children, function (p) { return !p.gone; }); live.slice(0, Math.max(0, live.length - SHOWN)).forEach(function (p) { leave(p, 0); });
	}
	function leave(p, wait) {
		if (p.gone) return; p.gone = true; var a = move(p, [{ opacity: 1 }, { opacity: 0 }], 900, wait); if (!a) { p.remove(); return; }
		a.effect.updateTiming({ fill: 'both', easing: 'ease-in-out' }); a.onfinish = function () { p.remove(); };
	}
	function quiet(ms) { until = Math.max(until, Date.now() + ms); ms = until - Date.now(); clearTimeout(hush); hush = setTimeout(function () { if (over || open) return; Array.prototype.filter.call(fresh.children, function (p) { return !p.gone; }).forEach(function (p, i) { leave(p, i * 180); }); }, ms); }
	/* Чат закрыли: последние строки остаются на виду, как после новой */
	function recall() { if (open) return; peek(); quiet(FADE); }
	function peek() { if (open) return; var live = Array.prototype.filter.call(fresh.children, function (p) { return !p.gone; }); if (live.length) return; fresh.textContent = ''; put(all.slice(-SHOWN)); }
	box.addEventListener('pointerenter', function (e) { if (e.pointerType !== 'mouse') return; over = true; clearTimeout(hush); if (!fold) peek(); });
	box.addEventListener('pointerleave', function () { over = false; quiet(2500); });
	var misses = 0;
	function ask() {
		clearTimeout(timer); if (document.hidden) return;
		fetch('/live').then(function (r) { if (!r.ok) throw r.status; return r.json(); }).then(function (d) { misses = 0; show(d); }, function () { if (++misses === 3) show({ online: null, chat: [] }); })
			.then(function () { clearTimeout(timer); timer = setTimeout(ask, misses ? Math.min(60000, 5000 * misses * 2) : open ? 4000 : 6000); });
	}
	document.addEventListener('visibilitychange', ask); ask();
})();
