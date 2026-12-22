/* Админ-панель: заявки на карту, места, объявление, журнал. Страница: admin.php, вход: login.js */
(function () {
	'use strict';
	var app = document.getElementById('app'), S = null, tab = 'queue', edit = null, query = '', frame = null, side = null, main = null, spot = null, only = '', site = null;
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
	function toast(text, bad, undo) {
		var old = document.querySelector('.toast'); if (old) old.remove();
		var t = el('div', { className: 'toast' + (bad ? ' bad' : ''), role: 'status' }, [text, undo ? btn('Отменить', function () { t.remove(); act(this, { do: 'restore', id: undo }, 'Отменено'); }) : null]);
		document.body.appendChild(t); setTimeout(function () { t.remove(); }, bad ? 6000 : undo ? 9000 : 2500);
	}
	var CROSS = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
	function eye(off) { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>' + (off ? '<path d="M4 20 20 4"/>' : '') + '</svg>'; }
	function draw24(path) { return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + path + '</svg>'; }
	var ART = {
		queue: draw24('<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5.5 5h13L21 13v6H3v-6z"/>'), places: draw24('<path d="M12 21s-7-6.2-7-11.500a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
		notice: draw24('<path d="M4 10v4h4l8 5V5L8 10z"/><path d="M19.5 9.500a4 4 0 0 1 0 5"/>'), log: draw24('<path d="M4 12a8 8 0 1 0 2.5-5.800L4 8.5"/><path d="M4 4v4.500h4.500M12 8v4.500l3 2"/>'),
		pages: draw24('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8.5 9v11"/>'),
		me: draw24('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'), site: draw24('<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>'), out: draw24('<path d="M14 4H5v16h9M10 12h11M17.5 8.5 21 12l-3.5 3.5"/>')
	};
	function sign(html, title, fn) { return el('button', { type: 'button', className: 'sign', title: title, 'aria-label': title, html: html, on: { click: fn } }); }
	function api(data) {
		return fetch(location.pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }).then(function (r) {
			return r.json().then(function (j) { if (!r.ok) { j.code = r.status; throw j; } return j; });
		}).catch(function (e) { throw e && e.error ? e : { error: 'Нет связи с сайтом. Попробуйте ещё раз.' }; });
	}
	/* Действие: блокируем кнопку, показываем итог, обновляем экран */
	function act(b, data, done, after) {
		b.disabled = true;
		return api(data).then(function (s) {
			S = s; toast(done, false, ['save', 'delete', 'approve'].indexOf(data.do) >= 0 && s.log[0] ? s.log[0].snap : '');
			if (after) after(); draw(); pushMap();
		}, function (e) {
			b.disabled = false; if (e.code === 401) return login(e.error); toast(e.error, true);
		});
	}

	/* Вход устарел: окно входа поверх панели, несохранённая правка остаётся на месте */
	function login(note) { window.tcLogin({ note: note, done: function (s) { S = s; if (/^#setup=/.test(location.hash)) history.replaceState(null, '', location.pathname); if (frame) toast('Вы снова вошли'); else start(); } }); }

	/* Картинку с устройства ужимаем прямо в браузере: на сервер уходит небольшой файл */
	function squeeze(src, w, h) {
		var k = Math.min(1, 1600 / w), c = document.createElement('canvas'), q = .88, url; c.width = Math.round(w * k); c.height = Math.round(h * k); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
		do { url = c.toDataURL('image/webp', q); if (url.indexOf('data:image/webp') !== 0) url = c.toDataURL('image/jpeg', q); q -= .12; } while (url.length > 900000 && q > .2);
		return api({ do: 'photo', data: url.slice(url.indexOf(',') + 1) }).then(function (r) { return r.img; });
	}
	function mediaUrl(img, thumb) { return !img || img[0] === '/' ? img : '/media?f=' + (thumb ? img.replace('.webp', '-s.webp') : img); }
	/* Поле с картинкой: показать, заменить, убрать. extra: ещё одна кнопка */
	function picture(img, done, extra) {
		var box = el('div', { className: 'pic' }), file = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true });
		function fail(e) { box.classList.remove('busy'); if (e && e.code === 401) login(e.error); else toast(e && e.error || 'Не получилось открыть картинку. Нужен файл JPG, PNG или WebP.', true); }
		function set(p) { box.classList.add('busy'); p.then(function (v) { img = v; done(v); fill(); }).catch(fail); }
		file.addEventListener('change', function () { var f = file.files[0]; file.value = ''; if (f) set(createImageBitmap(f).then(function (b) { return squeeze(b, b.width, b.height); })); });
		function fill() {
			box.className = 'pic'; box.textContent = '';
			box.appendChild(img ? el('img', { src: mediaUrl(img), alt: '' }) : el('div', { className: 'none' }, 'Нет картинки'));
			box.appendChild(el('div', {}, [btn(img ? 'Заменить' : 'Загрузить', function () { file.click(); }, 'small'), extra ? btn(extra[0], function () { set(extra[1]()); }, 'small') : null, img ? btn('Убрать', function () { img = ''; done(''); fill(); }, 'small bad') : null, file]));
		}
		fill(); return box;
	}
	/* Фото места прямо с онлайн-карты */
	function shot() {
		return new Promise(function (ok, no) {
			var x = +edit.f.x.value, y = +edit.f.y.value, z = +edit.f.z.value, w = inner(); if (!w || !w.tcMap || !edit.f.x.value || !edit.f.z.value) return no({ error: 'Сначала укажите точку на карте.' });
			w.tcMap.shot(x, y || 64, z, function (c) { ok(squeeze(c, c.width, c.height)); });
		});
	}

	/* ---------- Карта справа ---------- */
	function inner() { try { return frame.contentWindow.frames[0]; } catch (e) { return null; } }
	function onMap(f) { var w = inner(); if (w && w.tcMap) f(w.tcMap); }
	function small() { return window.innerWidth < 900; }
	function showMap() { frame.parentNode.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
	/* Карта в админ-панели показывает всё: и скрытые места, и заявки, которые ждут */
	function pushMap() {
		setSpot(null);
		onMap(function (m) { m.set(S.places.concat(waiting().map(function (q) { return Object.assign({ rank: 50, zoom: -2, wait: true }, q); }))); if (!edit) m.clear(); });
	}
	function look(o) { onMap(function (m) { if (o.id) m.go(o.id); else if (o.x !== '') m.point(+o.x, +o.z, true); }); }
	function setSpot(p) {
		if (spot) spot.remove(); spot = null; if (!p) return;
		spot = el('div', { className: 'spot' }, [el('span', {}, p.x + ' ' + p.z), btn('Добавить место здесь', function () { openEdit(null, false, p); }, 'main'), sign(CROSS, 'Убрать точку', function () { setSpot(null); onMap(function (m) { m.clear(); }); })]);
		frame.parentNode.appendChild(spot);
	}
	/* Щелчок по метке открывает её правку, щелчок по земле или перетаскивание ставит координаты */
	window.addEventListener('message', function (e) {
		if (e.origin !== location.origin || !frame || !S || e.source !== inner() || !e.data) return;
		var d = e.data;
		if (d.tcCab === 'ready') { pushMap(); if (edit) look(edit.p); }
		if (d.tcCab === 'place') {
			var p = S.places.filter(function (x) { return x.id === d.id; })[0], q = waiting().filter(function (x) { return x.id === d.id; })[0];
			if ((p || q) && !(edit && edit.p.id === d.id)) openEdit(p || q, !p);
		}
		if (d.tcCab === 'point') {
			if (!edit) return setSpot(d);
			['x', 'y', 'z'].forEach(function (k) { edit.f[k].value = d[k]; });
			if (small()) { toast('Точка выбрана: ' + d.x + ' ' + d.z); edit.f.x.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
		}
	});
	/* Несохранённую правку молча не теряем */
	function values() { var o = {}; Object.keys(edit.f).forEach(function (k) { o[k] = edit.f[k].type === 'checkbox' ? edit.f[k].checked : edit.f[k].value; }); o.icon = edit.icon; o.img = edit.img; return o; }
	function dirty() { return !!edit && !!edit.was && JSON.stringify(values()) !== edit.was; }
	function leave() { return !dirty() || confirm('Правка «' + (edit.f.name.value || 'Новое место') + '» не сохранена. Бросить её?'); }
	window.addEventListener('beforeunload', function (e) { if (dirty()) e.preventDefault(); });
	document.addEventListener('keydown', function (e) {
		if (!edit) return;
		if (e.key === 'Escape') closeEdit(); else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); main.querySelector('form').requestSubmit(); }
	});
	function closeEdit() { if (!leave()) return; edit = null; draw(); onMap(function (m) { m.clear(); }); }

	/* ---------- Экран ---------- */
	function start() {
		app.textContent = ''; app.className = 'cab';
		side = el('nav'); main = el('section', { className: 'work' });
		frame = el('iframe', { src: '/map?embed=1', title: 'Карта' });
		site = window.tcAdminSite({ el: el, btn: btn, sign: sign, toast: toast, api: api, picture: picture, login: login, small: small, state: function () { return S; }, openPlace: function (p) { openEdit(p, false); } });
		app.appendChild(el('header', {}, [el('div', { className: 'brand' }, [el('b', {}, 'TotemCraft'), el('small', {}, 'Админ-панель')]), side, el('div', { className: 'exits' }, [
			el('a', { href: '/' }, [el('span', { html: ART.site }), 'Открыть сайт']), btn([el('span', { html: ART.out }), 'Выйти'], function () { if (leave()) out('logout'); })])])); app.appendChild(main); app.appendChild(el('div', { className: 'map' }, frame)); app.appendChild(site.view);
		draw();
		fromHash();
	}
	/* Сюда ведёт кнопка «Править» с общей карты: #edit=место */
	function fromHash() {
		var m = /^#edit=([a-z0-9-]+)$/.exec(location.hash), p = m && S && S.places.filter(function (x) { return x.id === m[1]; })[0];
		if (m) history.replaceState(null, '', location.pathname);
		if (p) openEdit(p, false);
	}
	window.addEventListener('hashchange', fromHash);
	function waiting() { return S.queue.filter(function (q) { return q.status === 'wait'; }); }
	function draw() {
		var n = waiting().length;
		document.title = (n ? '(' + n + ') ' : '') + 'Админ-панель';
		side.textContent = '';
		[['queue', 'Заявки'], ['places', 'Места'], ['pages', 'Сайт'], ['notice', 'Объявление'], ['log', 'Журнал'], ['me', 'Настройки']].forEach(function (t) {
			var b = btn([el('span', { html: ART[t[0]] }), t[1]], function () { if (!leave()) return; tab = t[0]; edit = null; draw(); onMap(function (m) { m.clear(); }); });
			if (t[0] === 'queue' && n) b.appendChild(el('i', {}, String(n)));
			if (tab === t[0]) b.setAttribute('aria-current', 'page');
			side.appendChild(b);
		});
		main.textContent = ''; main.scrollTop = 0; if (small()) window.scrollTo(0, 0);
		app.classList.toggle('is-site', tab === 'pages' && !edit);
		if (edit) return drawEdit();
		({ queue: drawQueue, places: drawPlaces, pages: function () { site.draw(main); }, notice: drawNotice, log: drawLog, me: drawMe })[tab]();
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
					btn('Посмотреть', function () { look(q); if (small()) showMap(); }), btn('Поправить и принять', function () { openEdit(q, true); }),
					btn('Отклонить…', function () { box.hidden = !box.hidden; })]), box]));
		});
		if (old.length) main.appendChild(el('details', {}, [el('summary', {}, 'Решённые: ' + old.length)].concat(old.slice(0, 50).map(function (q) {
			return el('div', { className: 'line' }, [el('b', {}, q.name), ' от ' + q.nick + ': ', q.status === 'ok' ? 'принято' : 'отклонено, ' + (q.reason || '')]);
		}))));
	}
	var ONLY = [['', 'Все', function () { return true; }], ['by', 'От игроков', function (p) { return p.by; }], ['hide', 'Скрытые', function (p) { return p.hide; }], ['bare', 'Без описания', function (p) { return !p.text; }]];
	function drawPlaces() {
		var list = el('div', { className: 'rows' }), tabs = el('div', { className: 'only' });
		function fill() {
			var s = query.toLowerCase(), test = ONLY.filter(function (o) { return o[0] === only; })[0][2]; list.textContent = ''; tabs.textContent = '';
			ONLY.forEach(function (o) { var n = S.places.filter(o[2]).length, b = btn(o[1] + ' ' + n, function () { only = o[0]; fill(); }, 'small'); b.setAttribute('aria-pressed', only === o[0]); tabs.appendChild(b); });
			S.places.slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); }).filter(function (p) { return test(p) && (p.name + ' ' + (p.by || '') + ' ' + (p.keys || '')).toLowerCase().indexOf(s) >= 0; }).forEach(function (p) {
				list.appendChild(el('div', { className: 'row' + (p.hide ? ' off' : '') }, [
					el('button', { type: 'button', className: 'open', on: { click: function () { openEdit(p, false); } } }, [icon(p.icon, 28), el('span', {}, [el('b', {}, p.name), el('small', {}, (p.hide ? 'Скрыто, ' : '') + xyz(p) + (p.by ? ', от ' + p.by : ''))])]),
					sign(eye(p.hide), p.hide ? 'Показать на карте' : 'Скрыть с карты', function () { act(this, { do: 'save', id: p.id, place: Object.assign({}, p, { hide: !p.hide }) }, p.hide ? 'Снова на карте' : 'Скрыто с карты'); })]));
			});
			if (!list.children.length) list.appendChild(el('p', { className: 'dim' }, 'Ничего не нашлось.'));
		}
		main.appendChild(el('div', { className: 'bar' }, [el('h1', {}, 'Места'), btn('Добавить', function () { openEdit(null, false); }, 'main')]));
		main.appendChild(el('p', { className: 'dim' }, 'Нажмите на место в списке или на его метку на карте, чтобы править.'));
		main.appendChild(el('input', { type: 'search', placeholder: 'Название или ник', 'aria-label': 'Найти место', value: query, on: { input: function () { query = this.value; fill(); } } }));
		main.appendChild(tabs); main.appendChild(list); fill();
	}
	function openEdit(p, fromQueue, at) {
		if (!leave()) return;
		setSpot(null); if (edit) onMap(function (m) { m.clear(); });
		edit = { p: Object.assign({ name: '', kind: 'build', icon: 'house', x: at ? at.x : '', y: at ? at.y : 64, z: at ? at.z : '', text: '', wiki: '', by: fromQueue ? p.nick : '', keys: fromQueue ? p.nick : '', rank: 20, zoom: -2 }, p), q: fromQueue, isNew: !p, f: {} };
		if (!fromQueue) tab = 'places';
		draw(); edit.was = JSON.stringify(values()); if (p) look(p); else if (!at) onMap(function (m) { m.clear(); });
		if (!p && !small()) edit.f.name.focus();
	}
	function drawEdit() {
		var p = edit.p, f = edit.f; edit.icon = p.icon; edit.img = p.img || '';
		function field(key, label, props, tag) { f[key] = el(tag || 'input', Object.assign({ value: p[key] === undefined ? '' : String(p[key]) }, props)); return el('label', {}, [label, f[key]]); }
		function select(key, label, opts) { f[key] = el('select', {}, opts.map(function (o) { return el('option', { value: String(o[0]) }, o[1]); })); f[key].value = String(p[key]); if (f[key].selectedIndex < 0) { f[key].appendChild(el('option', { value: String(p[key]) }, 'Как сейчас (' + p[key] + ')')); f[key].value = String(p[key]); } return el('label', {}, [label, f[key]]); }
		var icons = window.tcIconPicker(p.icon, function (k) { edit.icon = k; });
		f.hide = el('input', { type: 'checkbox', checked: !!p.hide });
		var save = el('button', { className: 'main' }, edit.q ? 'Принять' : 'Сохранить');
		var form = el('form', { on: { submit: function (e) {
			e.preventDefault();
			var o = values();
			act(save, edit.q ? { do: 'approve', id: p.id, place: o } : { do: 'save', id: p.id || '', place: o }, edit.q ? 'Место на карте' : 'Сохранено', function () { edit = null; });
		} } }, [
			el('div', { className: 'bar top' }, [el('h1', {}, edit.isNew ? 'Новое место' : p.name), sign(CROSS, 'Закрыть', closeEdit)]),
			field('name', 'Название', { maxLength: 60, required: true }),
			el('div', { className: 'three' }, [field('x', 'X', { inputMode: 'text' }), field('y', 'Y', {}), field('z', 'Z', {})]), el('p', { className: 'dim' }, edit.isNew || edit.q ? 'Нажмите на карту, и координаты подставятся сами.' : 'Перетащите метку на карте или нажмите на новое место.'), btn('Выбрать на карте', showMap, 'phone'),
			select('kind', 'Что это', (p.kind === 'start' ? [['start', 'Спавн']] : []).concat(Object.keys(KINDS).map(function (k) { return [k, KINDS[k]]; }))),
			el('span', { className: 'cap' }, 'Значок'), icons, field('text', 'Описание', { maxLength: 400, rows: 4 }, 'textarea'),
			el('span', { className: 'cap' }, 'Фото для главной страницы'), picture(edit.img, function (v) { edit.img = v; }, ['Снять с карты', shot]),
			field('wiki', 'Страница вики', { placeholder: 'Ссылка, можно не заполнять' }), field('by', 'От какого игрока', { maxLength: 40 }), field('keys', 'Ещё слова для поиска', { maxLength: 200 }),
			el('div', { className: 'two' }, [field('rank', 'Порядок, меньше значит выше', {}), select('zoom', 'Вид при открытии', [[-1, 'Близко'], [-2, 'Обычно'], [-3, 'Далеко'], [-4, 'Очень далеко']])]),
			edit.q ? null : el('label', { className: 'check' }, [f.hide, 'Скрыть с карты']),
			el('div', { className: 'acts stick' }, [save, btn('Отмена', closeEdit), edit.q || edit.isNew ? null : btn('Удалить', function () {
				if (confirm('Удалить «' + p.name + '» с карты? Вернуть можно будет в журнале.')) act(this, { do: 'delete', id: p.id }, 'Удалено', function () { edit = null; });
			}, 'bad')])]);
		main.appendChild(form);
		[f.x, f.z].forEach(function (i) { i.addEventListener('change', function () { if (/^-?\d+$/.test(f.x.value) && /^-?\d+$/.test(f.z.value)) onMap(function (m) { m.move(+f.x.value, +f.z.value); }); }); });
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
	function out(what) { api({ do: what }).then(function () { edit = null; location.href = '/'; }, function (e) { if (e.code === 401) location.href = '/'; else toast(e.error, true); }); }
	function drawMe() {
		var a = el('input', { type: 'password', autocomplete: 'current-password' }), b = el('input', { type: 'password', autocomplete: 'new-password' });
		main.appendChild(el('h1', {}, 'Настройки'));
		main.appendChild(el('p', { className: 'dim' }, 'Открытых входов: ' + S.sessions + '. Вход держится 30 дней.'));
		main.appendChild(el('div', { className: 'acts' }, btn('Выйти на всех устройствах', function () { out('logoutall'); })));
		main.appendChild(el('h2', {}, 'Копия мест и заявок'));
		main.appendChild(el('p', { className: 'dim' }, 'Копии делаются сами каждый день. Этой кнопкой можно забрать свежую себе на компьютер.'));
		main.appendChild(el('div', { className: 'acts gap' }, btn('Скачать копию', function () {
			api({ do: 'export' }).then(function (d) {
				var a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(d, null, 1)], { type: 'application/json' })), download: 'totemcraft-map-' + d.at.slice(0, 10) + '.json' }); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
			}, function (e) { toast(e.error, true); });
		})));
		main.appendChild(el('form', { on: { submit: function (e) { e.preventDefault(); act(this.querySelector('.main'), { do: 'password', old: a.value, password: b.value }, 'Пароль сменён'); } } }, [el('h2', {}, 'Сменить пароль'), el('label', {}, ['Старый', a]), el('label', {}, ['Новый, не короче 10 знаков', b]), el('div', { className: 'acts' }, el('button', { className: 'main' }, 'Сменить'))]));
	}
	/* Новые заявки сами появляются раз в минуту, если ничего не редактируется */
	setInterval(function () {
		if (!S || !frame || edit || tab !== 'queue' || document.hidden || main.contains(document.activeElement)) return;
		api({ do: 'state' }).then(function (s) { var was = waiting().length; S = s; if (waiting().length !== was) { draw(); pushMap(); } }, function () {});
	}, 60000);

	api({ do: 'state' }).then(function (s) { S = s; start(); if (/^#setup=/.test(location.hash)) login(''); }, function (e) { if (e.code === 401) login(''); else app.firstChild.textContent = e.error; });
})();
