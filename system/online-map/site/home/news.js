/* Новости сервера. Что показать, уже решил игровой сервер (tc_news.py), здесь только вид и даты.
   tcNews(блок, выпуск, {places, skin(файл), now}) рисует блок и возвращает true, или false, если показать нечего.
   Дату каждой новости сверяем с сегодняшней: расчёт опоздал на два дня, значит «21 декабря», а не «вчера».
   Место на карте при каждом заходе следующее. Оно есть, даже когда игровой сервер молчит. */
(function () {
	'use strict';
	var MONTHS = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' '), OLD = 14, DAY = 864e5;
	function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
	/* Номер дня по Москве: по ней живут журнал и статистика, где бы ни был посетитель */
	function today(now) { return Math.floor((now + 3 * 36e5) / DAY); }
	function day(d) { var t = /^\d{4}-\d\d-\d\d$/.test(d || '') ? Date.parse(d + 'T00:00:00Z') : NaN; return isNaN(t) ? null : t / DAY; }
	function when(n, now) { var d = new Date(n * DAY), y = new Date(now + 3 * 36e5).getUTCFullYear(); return today(now) - n === 1 ? 'вчера' : today(now) === n ? 'сегодня' : d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + (d.getUTCFullYear() === y ? '' : ' ' + d.getUTCFullYear()); }
	function good(i) { return i && typeof i.x === 'string' && i.x !== ''; }
	function skin(i, o) { return i.n && i.s && /^[\w-]+\.png$/.test(i.s[0]) ? o.skin(i.s[0]) : ''; }
	function face(src) { var f = el('div', 'nw-f'); [0, 1].forEach(function () { var a = el('i'); if (src) a.style.backgroundImage = 'url("' + src + '")'; f.appendChild(a); }); return f; }
	/* Игрок спереди, 16 на 32 точки, со вторым слоем */
	function figure(src, slim) {
		var c = el('canvas', 'nw-p'), im = new Image(); c.width = 16; c.height = 32; c.setAttribute('aria-hidden', 'true');
		im.onload = function () {
			var x = c.getContext('2d'), a = slim ? 3 : 4, old = im.height * 2 === im.width; x.imageSmoothingEnabled = false;
			function put(sx, sy, w, h, dx, dy, flip) { if (flip) { x.save(); x.translate(dx + w, dy); x.scale(-1, 1); x.drawImage(im, sx, sy, w, h, 0, 0, w, h); x.restore(); } else x.drawImage(im, sx, sy, w, h, dx, dy, w, h); }
			put(8, 8, 8, 8, 4, 0); put(20, 20, 8, 12, 4, 8); put(44, 20, a, 12, 4 - a, 8); put(4, 20, 4, 12, 4, 20);
			if (old) { put(44, 20, a, 12, 12, 8, true); put(4, 20, 4, 12, 8, 20, true); }
			else { put(36, 52, a, 12, 12, 8); put(20, 52, 4, 12, 8, 20); put(20, 36, 8, 12, 4, 8); put(44, 36, a, 12, 4 - a, 8); put(52, 52, a, 12, 12, 8); put(4, 36, 4, 12, 4, 20); put(4, 52, 4, 12, 8, 20); }
			put(40, 8, 8, 8, 4, 0);
		};
		im.src = src; return c;
	}
	/* Какое место показать: при первом заходе по дате, дальше по очереди. Память браузера закрыта: по дате */
	function next(n, T) { try { var v = parseInt(localStorage.getItem('tc-place'), 10); v = (isNaN(v) ? T : v + 1) % n; localStorage.setItem('tc-place', v); return v; } catch (e) { return T % n; } }
	window.tcNews = function (box, data, o) {
		var now = o.now || Date.now(), T = today(now), lead = data && good(data.lead) ? data.lead : null, rows = data && Array.isArray(data.rows) ? data.rows.filter(good) : [];
		function fresh(i) { if (!i.d) return true; var n = day(i.d); return n !== null && n <= T && T - n <= OLD; }
		rows = rows.filter(fresh); if (lead && !fresh(lead)) lead = null; if (!lead) lead = rows.shift() || null;
		var P = (o.places || []).filter(function (p) { return p && p.name && p.text && p.id !== 'spawn' && !p.hide; }), place = P.length ? P[next(P.length, T)] : null;
		box.textContent = ''; if (!lead && !place) return false;
		var all = (lead ? [lead] : []).concat(rows), dated = all.filter(function (i) { return i.d; }), y = dated.filter(function (i) { return T - day(i.d) === 1; });
		/* «Вчера» в заголовке, только если вчерашнее почти всё, иначе честные даты у каждой строки */
		var only = y.length >= 3 && y.length === dated.length;
		box.appendChild(el('h2', '', only ? 'Вчера на сервере' : 'Новости сервера'));
		var g = el('div', 'nw-g'), list = el('ul', 'nw-l');
		function card(label, name, text, pic, link) {
			var c = el('div', 'nw-c' + (pic ? '' : ' wide')), t = el('div', 'nw-t'); if (pic) c.appendChild(pic);
			t.appendChild(el('small', '', label)); if (name) t.appendChild(el('b', '', name)); t.appendChild(el('p', name ? '' : 'nw-b', text)); if (link) t.appendChild(link); c.appendChild(t); return c;
		}
		function map(p) { var a = el('a', 'nw-a', 'Показать на карте'); a.href = '/map#' + encodeURIComponent(p.id); return a; }
		function up(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
		if (lead) { var src = skin(lead, o); g.appendChild(card(lead.h + (lead.d && !only ? ', ' + when(day(lead.d), now) : ''), lead.n || '', up(lead.x), src ? figure(src, !!lead.s[1]) : null)); }
		else { g.appendChild(card('Место на карте', place.name, place.text, null, map(place))); place = null; }
		rows.forEach(function (i) {
			var li = el('li'), p = el('p'), d = [i.h, !i.d ? '' : only ? i.t : when(day(i.d), now)].filter(Boolean).join(', ');
			li.appendChild(i.n ? face(skin(i, o)) : el('div', 'nw-f no')); if (d) p.appendChild(el('small', '', d)); if (i.n) p.appendChild(el('b', '', i.n)); p.appendChild(document.createTextNode(i.n ? (i.k === 'death' ? ' ' : ' - ') + i.x : up(i.x))); li.appendChild(p); list.appendChild(li);
		});
		if (place) { var li = el('li'), p = el('p'); li.appendChild(el('div', 'nw-f no')); p.appendChild(el('small', '', 'Место на карте')); p.appendChild(el('b', '', place.name + '. ')); p.appendChild(document.createTextNode(place.text + ' ')); p.appendChild(map(place)); li.appendChild(p); list.appendChild(li); }
		if (list.children.length) g.appendChild(list); else g.className += ' one';
		box.appendChild(g); return true;
	};
})();
