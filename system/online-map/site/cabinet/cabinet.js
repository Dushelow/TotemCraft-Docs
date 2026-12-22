/* Кабинет владельца: заявки на карту, места, объявление, журнал. Страница: cabinet.php */
(function () {
	'use strict';
	var app = document.getElementById('app'), S = null, tab = 'queue', edit = null, query = '', frame = null, side = null, main = null, lastHash = '';
	var KINDS = { build: 'Постройка', city: 'Город', trade: 'Торговля' };
	var REASONS = ['На этом месте нет постройки', 'Это чужая база', 'Неподходящее название или описание', 'Такое место уже есть на карте'];

	function el(tag, props, kids) {
		var e = document.createElement(tag);
		Object.keys(props || {}).forEach(function (k) {
			var v = props[k];
			if (k === 'on') Object.keys(v).forEach(function (n) { e.addEventListener(n, v[n]); });
			else if (k === 'html') e.innerHTML = v; // только свои рисунки
			else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
		});
		[].concat(kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== '') e.appendChild(typeof c === 'object' ? c : document.createTextNode(c)); });
		return e;
	}
	function btn(text, fn, cls) { return el('button', { type: 'button', className: cls || '', on: { click: fn } }, text); }
	function icon(name, size) { return el('span', { className: 'ico', html: window.tcIcon(name, size || 32) }); }
	function msk(s) { return new Date(s.replace(' ', 'T') + 'Z').toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }); }
	function xyz(p) { return p.x + ' ' + p.y + ' ' + p.z; }
	function toast(text, bad) {
		var old = document.querySelector('.toast'); if (old) old.remove();
		var t = el('div', { className: 'toast' + (bad ? ' bad' : ''), role: 'status' }, text); document.body.appendChild(t); setTimeout(function () { t.remove(); }, bad ? 6000 : 2500);
	}
	function api(data) {
		return fetch(location.pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }).then(function (r) {
			return r.json().then(function (j) { if (!r.ok) { j.code = r.status; throw j; } return j; });
		}).catch(function (e) { throw e && e.error ? e : { error: 'Нет связи с сайтом. Попробуйте ещё раз.' }; });
	}
	/* Действие: блокируем кнопку, показываем итог, обновляем экран */
	function act(b, data, done, after) {
		b.disabled = true;
		return api(data).then(function (s) { var was = JSON.stringify(S.places); S = s; toast(done); if (after) after(); draw(); if (JSON.stringify(s.places) !== was) reloadMap(); }, function (e) {
			b.disabled = false; if (e.code === 401) return login(e.error); toast(e.error, true);
		});
	}

	/* ---------- Вход ---------- */
	function login(note) {
		var key = (/^#setup=([0-9a-f]{48})$/.exec(location.hash) || [])[1];
		frame = null; document.title = 'Кабинет';
		var pass = el('input', { type: 'password', autocomplete: key ? 'new-password' : 'current-password', required: true }), again = el('input', { type: 'password', autocomplete: 'new-password' });
		var err = el('p', { className: 'err', role: 'alert' }, note || ''), send = el('button', { className: 'main' }, key ? 'Сохранить и войти' : 'Войти');
		var user = el('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'totemcraft', hidden: true });
		var f = el('form', { className: 'login', on: { submit: function (e) {
			e.preventDefault(); err.textContent = '';
			if (key && pass.value.length < 10) { err.textContent = 'Пароль: не короче 10 знаков.'; return; }
			if (key && pass.value !== again.value) { err.textContent = 'Пароли не совпали.'; return; }
			send.disabled = true;
			api(key ? { do: 'setup', key: key, password: pass.value } : { do: 'login', password: pass.value }).then(function (s) {
				history.replaceState(null, '', location.pathname); S = s; start();
			}, function (x) { send.disabled = false; err.textContent = x.error; });
		} } }, [el('h1', {}, key ? 'Придумайте пароль' : 'Кабинет'), key ? el('p', {}, 'Не короче 10 знаков. Лучше такой, какого нет на других сайтах.') : null, user,
			el('label', {}, ['Пароль', pass]), key ? el('label', {}, ['Ещё раз', again]) : null, err, send]);
		app.className = ''; app.textContent = ''; app.appendChild(f); pass.focus();
	}

	/* ---------- Карта справа ---------- */
	function inner() { try { return frame.contentWindow; } catch (e) { return null; } }
	function small() { return window.innerWidth < 900; }
	function showMap() { frame.parentNode.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
	function goMap(hash) { var w = inner(); if (!w) return; lastHash = hash; w.location.hash = hash; }
	function reloadMap() { if (frame) { var w = inner(); if (w) w.location.reload(); } }
	/* Щелчок по карте меняет её адрес на #point/x/z: так форма узнаёт координаты */
	setInterval(function () {
		if (!frame || !edit) return;
		var w = inner(), h = ''; try { h = w.location.hash; } catch (e) {}
		if (h === lastHash) return; lastHash = h;
		var m = /^#point\/(-?\d+)\/(-?\d+)$/.exec(h);
		if (m) { edit.f.x.value = m[1]; edit.f.z.value = m[2]; edit.f.y.value = 64; if (small()) { toast('Точка выбрана: ' + m[1] + ' ' + m[2]); edit.f.x.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }
	}, 300);

	/* ---------- Экран ---------- */
	function start() {
		app.textContent = ''; app.className = 'cab';
		side = el('nav'); main = el('section', { className: 'work' });
		frame = el('iframe', { src: '/map?embed=1', title: 'Карта' });
		app.appendChild(el('header', {}, [el('a', { href: '/', className: 'home', title: 'На сайт' }, 'Кабинет TotemCraft'), side])); app.appendChild(main); app.appendChild(el('div', { className: 'map' }, frame));
		draw();
	}
	function waiting() { return S.queue.filter(function (q) { return q.status === 'wait'; }); }
	function draw() {
		var n = waiting().length;
		document.title = (n ? '(' + n + ') ' : '') + 'Кабинет';
		side.textContent = '';
		[['queue', 'Заявки'], ['places', 'Места'], ['notice', 'Объявление'], ['log', 'Журнал'], ['me', 'Вход']].forEach(function (t) {
			var b = btn(t[1], function () { tab = t[0]; edit = null; draw(); });
			if (t[0] === 'queue' && n) b.appendChild(el('i', {}, String(n)));
			if (tab === t[0]) b.setAttribute('aria-current', 'page');
			side.appendChild(b);
		});
		main.textContent = ''; main.scrollTop = 0; if (small()) window.scrollTo(0, 0);
		if (edit) return drawEdit();
		({ queue: drawQueue, places: drawPlaces, notice: drawNotice, log: drawLog, me: drawMe })[tab]();
	}
	function near(q) {
		var best = null, d = 200;
		S.places.forEach(function (p) { var r = Math.hypot(p.x - q.x, p.z - q.z); if (r < d) { d = r; best = p; } });
		return best ? 'Рядом уже есть «' + best.name + '», ' + Math.round(d) + ' блоков' : '';
	}
	function drawQueue() {
		var list = waiting(), old = S.queue.filter(function (q) { return q.status !== 'wait'; });
		main.appendChild(el('h1', {}, 'Заявки на карту'));
		if (!list.length) main.appendChild(el('p', { className: 'dim' }, 'Новых заявок нет. Когда игрок пришлёт место, оно появится здесь.'));
		list.forEach(function (q) {
			var why = el('input', { type: 'text', maxLength: 200, placeholder: 'Причина, её увидит игрок' }), box = el('div', { className: 'why', hidden: true });
			REASONS.forEach(function (r) { box.appendChild(btn(r, function () { why.value = r; }, 'small')); });
			box.appendChild(why); box.appendChild(btn('Отклонить', function () { if (!why.value.trim()) { why.focus(); return toast('Выберите или напишите причину', true); } act(this, { do: 'reject', id: q.id, reason: why.value }, 'Отклонено'); }, 'bad'));
			main.appendChild(el('article', {}, [
				el('div', { className: 'head' }, [icon(q.icon, 36), el('div', {}, [el('h2', {}, q.name), el('small', {}, KINDS[q.kind] + ', ник ' + q.nick + ', ' + msk(q.at))])]),
				q.text ? el('p', {}, q.text) : null, el('p', { className: 'dim' }, xyz(q)), near(q) ? el('p', { className: 'warn' }, near(q)) : null,
				el('div', { className: 'acts' }, [btn('Принять', function () { act(this, { do: 'approve', id: q.id }, 'Место на карте'); }, 'main'),
					btn('Посмотреть', function () { goMap('#point/' + q.x + '/' + q.z); if (small()) showMap(); }), btn('Поправить и принять', function () { openEdit(q, true); }),
					btn('Отклонить…', function () { box.hidden = !box.hidden; })]), box]));
		});
		if (old.length) main.appendChild(el('details', {}, [el('summary', {}, 'Решённые: ' + old.length)].concat(old.slice(0, 50).map(function (q) {
			return el('div', { className: 'line' }, [el('b', {}, q.name), ' от ' + q.nick + ': ', q.status === 'ok' ? 'принято' : 'отклонено, ' + (q.reason || '')]);
		}))));
	}
	function drawPlaces() {
		var list = el('div', { className: 'rows' });
		function fill() {
			var s = query.toLowerCase(); list.textContent = '';
			S.places.slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); }).filter(function (p) { return (p.name + ' ' + (p.by || '') + ' ' + (p.keys || '')).toLowerCase().indexOf(s) >= 0; }).forEach(function (p) {
				list.appendChild(el('button', { type: 'button', className: 'row', on: { click: function () { openEdit(p, false); } } }, [icon(p.icon, 28), el('span', {}, [el('b', {}, p.name), el('small', {}, (p.hide ? 'Скрыто, ' : '') + xyz(p) + (p.by ? ', от ' + p.by : ''))])]));
			});
			if (!list.children.length) list.appendChild(el('p', { className: 'dim' }, 'Ничего не нашлось.'));
		}
		main.appendChild(el('div', { className: 'bar' }, [el('h1', {}, 'Места: ' + S.places.length), btn('+ Добавить', function () { openEdit(null, false); }, 'main')]));
		main.appendChild(el('input', { type: 'search', placeholder: 'Название или ник', 'aria-label': 'Найти место', value: query, on: { input: function () { query = this.value; fill(); } } }));
		main.appendChild(list); fill();
	}
	function openEdit(p, fromQueue) { edit = { p: Object.assign({ name: '', kind: 'build', icon: 'house', x: '', y: 64, z: '', text: '', wiki: '', by: fromQueue ? p.nick : '', keys: fromQueue ? p.nick : '', rank: 20, zoom: -2 }, p), q: fromQueue, isNew: !p, f: {} }; draw(); if (p) goMap(fromQueue || p.hide ? '#point/' + p.x + '/' + p.z : '#' + p.id); }
	function drawEdit() {
		var p = edit.p, f = edit.f, pick = p.icon, back = function () { edit = null; draw(); };
		function field(key, label, props, tag) { f[key] = el(tag || 'input', Object.assign({ value: p[key] === undefined ? '' : String(p[key]) }, props)); return el('label', {}, [label, f[key]]); }
		function select(key, label, opts) { f[key] = el('select', {}, opts.map(function (o) { return el('option', { value: String(o[0]) }, o[1]); })); f[key].value = String(p[key]); if (f[key].selectedIndex < 0) { f[key].appendChild(el('option', { value: String(p[key]) }, 'Как сейчас (' + p[key] + ')')); f[key].value = String(p[key]); } return el('label', {}, [label, f[key]]); }
		var icons = el('div', { className: 'icons' }), names = Object.assign(p.icon === 'ship' ? { ship: 'Корабль' } : {}, window.tcIconNames);
		Object.keys(names).forEach(function (k) {
			var b = el('button', { type: 'button', title: names[k], 'aria-label': names[k], html: window.tcIcon(k, 24), on: { click: function () { pick = k; Array.prototype.forEach.call(icons.children, function (c) { c.setAttribute('aria-pressed', c === b); }); } } });
			b.setAttribute('aria-pressed', k === pick); icons.appendChild(b);
		});
		var hide = el('input', { type: 'checkbox', checked: !!p.hide }), save = el('button', { className: 'main' }, edit.q ? 'Принять' : 'Сохранить');
		var form = el('form', { on: { submit: function (e) {
			e.preventDefault();
			var o = { icon: pick, hide: hide.checked }; Object.keys(f).forEach(function (k) { o[k] = f[k].value; });
			act(save, edit.q ? { do: 'approve', id: p.id, place: o } : { do: 'save', id: p.id || '', place: o }, edit.q ? 'Место на карте' : 'Сохранено', function () { edit = null; });
		} } }, [
			btn('← Назад', back, 'link'), el('h1', {}, edit.isNew ? 'Новое место' : p.name),
			field('name', 'Название', { maxLength: 60, required: true }),
			el('div', { className: 'three' }, [field('x', 'X', { inputMode: 'text' }), field('y', 'Y', {}), field('z', 'Z', {})]), el('p', { className: 'dim' }, 'Можно нажать на карту: X и Z подставятся сами.'), btn('Выбрать на карте', showMap, 'phone'),
			select('kind', 'Что это', (p.kind === 'start' ? [['start', 'Спавн']] : []).concat(Object.keys(KINDS).map(function (k) { return [k, KINDS[k]]; }))),
			el('span', { className: 'cap' }, 'Значок'), icons, field('text', 'Описание', { maxLength: 400, rows: 4 }, 'textarea'),
			field('wiki', 'Страница вики', { placeholder: 'Ссылка, можно не заполнять' }), field('by', 'От какого игрока', { maxLength: 40 }), field('keys', 'Ещё слова для поиска', { maxLength: 200 }),
			el('div', { className: 'two' }, [field('rank', 'Порядок, меньше значит выше', {}), select('zoom', 'Вид при открытии', [[-1, 'Близко'], [-2, 'Обычно'], [-3, 'Далеко'], [-4, 'Очень далеко']])]),
			edit.q ? null : el('label', { className: 'check' }, [hide, 'Скрыть с карты']),
			el('div', { className: 'acts stick' }, [save, btn('Отмена', back), edit.q || edit.isNew ? null : btn('Удалить', function () {
				if (confirm('Удалить «' + p.name + '» с карты? Вернуть можно будет в журнале.')) act(this, { do: 'delete', id: p.id }, 'Удалено', function () { edit = null; });
			}, 'bad')])]);
		main.appendChild(form);
	}
	function drawNotice() {
		var n = S.notice, on = n.text && (!n.until || n.until > S.now);
		var text = el('textarea', { rows: 3, maxLength: 200, value: on ? n.text : '', placeholder: 'Например: сегодня в 20:00 перезапуск на 10 минут' });
		var kind = el('select', {}, [el('option', { value: 'info' }, 'Обычное, жёлтое'), el('option', { value: 'warn' }, 'Срочное, красное')]); kind.value = on ? n.kind : 'info';
		var hours = el('select', {}, [[0, 'Пока не сниму'], [3, '3 часа'], [24, 'Сутки'], [72, '3 дня'], [168, 'Неделя']].map(function (h) { return el('option', { value: String(h[0]) }, h[1]); }));
		main.appendChild(el('h1', {}, 'Объявление на сайте'));
		main.appendChild(el('p', { className: 'dim' }, on ? 'Сейчас показано' + (n.until ? ' до ' + msk(new Date(n.until * 1000).toISOString().slice(0, 16)) : '') + '.' : 'Сейчас объявления нет. Полоса появится под шапкой на главной и на карте.'));
		main.appendChild(el('form', { on: { submit: function (e) { e.preventDefault(); if (!text.value.trim()) return toast('Напишите текст', true); act(this.querySelector('.main'), { do: 'notice', text: text.value, kind: kind.value, hours: +hours.value }, 'Объявление на сайте'); } } }, [
			el('label', {}, ['Текст', text]), el('div', { className: 'two' }, [el('label', {}, ['Вид', kind]), el('label', {}, ['Показывать', hours])]),
			el('div', { className: 'acts' }, [el('button', { className: 'main' }, 'Показать'), on ? btn('Снять', function () { act(this, { do: 'notice', text: '' }, 'Снято'); }, 'bad') : null])]));
	}
	function drawLog() {
		main.appendChild(el('h1', {}, 'Журнал'));
		if (!S.log.length) main.appendChild(el('p', { className: 'dim' }, 'Пока пусто.'));
		S.log.forEach(function (l) {
			main.appendChild(el('div', { className: 'line' }, [el('small', {}, msk(l.at) + ', ' + l.who), el('div', {}, l.what), l.snap ? btn('Вернуть карту к виду до этого', function () {
				if (confirm('Вернуть все места, какими они были до этой правки? Более поздние правки мест тоже отменятся. Это действие тоже попадёт в журнал.')) act(this, { do: 'restore', id: l.snap }, 'Возвращено');
			}, 'link') : null]));
		});
	}
	function drawMe() {
		var a = el('input', { type: 'password', autocomplete: 'current-password' }), b = el('input', { type: 'password', autocomplete: 'new-password' });
		function out(what) { return function () { api({ do: what }).then(function () { login('Вы вышли.'); }, function (e) { toast(e.error, true); }); }; }
		main.appendChild(el('h1', {}, 'Вход'));
		main.appendChild(el('p', { className: 'dim' }, 'Открытых входов: ' + S.sessions + '. Вход держится 30 дней.'));
		main.appendChild(el('div', { className: 'acts' }, [btn('Выйти', out('logout')), btn('Выйти на всех устройствах', out('logoutall'))]));
		main.appendChild(el('form', { on: { submit: function (e) { e.preventDefault(); act(this.querySelector('.main'), { do: 'password', old: a.value, password: b.value }, 'Пароль сменён'); } } }, [el('h2', {}, 'Сменить пароль'), el('label', {}, ['Старый', a]), el('label', {}, ['Новый, не короче 10 знаков', b]), el('div', { className: 'acts' }, el('button', { className: 'main' }, 'Сменить'))]));
	}
	/* Новые заявки сами появляются раз в минуту, если ничего не редактируется */
	setInterval(function () {
		if (!S || !frame || edit || tab !== 'queue' || document.hidden || main.contains(document.activeElement)) return;
		api({ do: 'state' }).then(function (s) { var was = waiting().length; S = s; if (waiting().length !== was) draw(); }, function () {});
	}, 60000);

	if (/^#setup=/.test(location.hash)) login(); else api({ do: 'state' }).then(function (s) { S = s; start(); }, function (e) { login(e.code === 401 ? '' : e.error); });
})();
