/* Раздел «Сайт» админ-панели: блоки главной страницы, черновик, публикация, история. Подключает admin.php, вызывает admin.js.
   Каждая правка через полсекунды уходит в черновик, и предпросмотр справа показывает настоящую страницу с черновиком (/?preview). */
window.tcAdminSite = function (A) {
	'use strict';
	var el = A.el, btn = A.btn, D = null, main = null, open = null, past = false, wide = 1280, saving = null, wait = 0, dirty = false, lost = false;
	var HINT = { hero: 'Заголовок, описание, адрес сервера', online: 'Число приходит с сервера само', title: 'Заголовок по центру', text: 'Текст и картинка', records: 'Данные приходят с сервера сами', builds: 'Берутся из мест на карте', news: 'Собираются сами каждое утро', join: 'Шаги для компьютера и телефона', note: 'Выделенная строка', faq: 'Раскрываются по нажатию', gallery: 'Фотографии в ряд', count: 'Сам пропадёт, когда время выйдет' };
	var ONE = ['hero', 'online', 'join', 'records', 'builds', 'news']; // такой блок один, его можно спрятать, но не удалить
	var NEW = [['text', 'Текст с картинкой', 'Как «Идея и геймплей»', { h: 'Новый блок', t: 'Нажмите и напишите текст', img: '' }], ['title', 'Заголовок', 'Крупный, по центру', { h: 'Новый заголовок', t: '' }], ['note', 'Важное', 'Выделенная строка', { t: 'Нажмите и напишите, что важно' }], ['faq', 'Вопросы и ответы', 'Раскрываются по нажатию', { h: 'Частые вопросы', q: [['Вопрос', 'Ответ']] }], ['gallery', 'Галерея', 'До 12 фотографий', { h: 'Галерея', g: [] }], ['count', 'Отсчёт', 'До ивента или праздника', { h: 'До начала', to: '' }]];
	function name(b) { return { hero: 'Первый экран', online: 'Сколько играют', news: 'Новости сервера', join: 'Как зайти', note: 'Важное' }[b.type] || b.h || 'Без заголовка'; }
	function fixed(b) { return b.type === 'hero' || b.type === 'online'; }
	function when(t) { return new Date(t * 1000).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }); }

	/* ---------- Предпросмотр ---------- */
	var frame = el('iframe', { title: 'Предпросмотр главной страницы' }), box = el('div', { className: 'fr' }, frame), sizes = [['Компьютер', 1280], ['Телефон', 390]].map(function (s) {
		var b = btn(s[0], function () { wide = s[1]; fit(); }, 'small'); b.dataset.w = s[1]; return b;
	});
	var view = el('section', { className: 'site' }, [el('div', { className: 'pv' }, [el('span', {}, 'Так будет на сайте')].concat(sizes)), box]);
	function fit() {
		sizes.forEach(function (b) { b.setAttribute('aria-pressed', +b.dataset.w === wide); });
		var k = Math.min(1, box.clientWidth / wide); if (!k) return;
		frame.style.width = wide + 'px'; frame.style.height = box.clientHeight / k + 'px'; frame.style.transform = 'scale(' + k + ') translateX(-50%)';
	}
	new ResizeObserver(fit).observe(box);
	function look(id) { if (!frame.contentWindow || !D) return; var types = {}; D.doc.blocks.forEach(function (b) { types[b.id] = b.type; }); frame.contentWindow.postMessage({ tcSite: 'draft', to: id || '', types: types }, location.origin); }
	/* Правка прямо на странице справа (home-preview.js): присылает только «поле такое-то, текст такой-то» и нажатые кнопки блока */
	window.addEventListener('message', function (e) {
		if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data || !D || !main) return; var m = e.data, b = D.doc.blocks.filter(function (x) { return x.id === m.id; })[0];
		if (m.tcEdit === 'hello') return look(); if (m.tcEdit === 'undo') return step(-1); if (m.tcEdit === 'redo') return step(1); if (!b) return;
		if (m.tcEdit === 'open' && open !== b.id) { open = b.id; past = false; draw(); }
		if (m.tcEdit === 'text' && ['h', 't'].concat(b.type === 'join' ? ['a', 'pc', 'ph', 'far', 'go'] : []).indexOf(m.key) >= 0 && typeof m.value === 'string') { b[m.key] = m.value.slice(0, 6000); touch('', true); var f = main.querySelector('[data-key="' + m.key + '"]'); if (f && open === b.id) f.value = b[m.key]; }
		if (m.tcEdit === 'done') { clearTimeout(wait); remember(); save(b.id, true).then(function () { look(b.id); }); }
		if (m.tcEdit === 'act') act(b, m.act);
	});
	function act(b, what) {
		var L = D.doc.blocks, i = L.indexOf(b), one = ONE.indexOf(b.type) >= 0;
		if (what === 'up' && i > 2) L.splice(i - 1, 0, L.splice(i, 1)[0]); else if (what === 'down' && i > 1 && i < L.length - 1) L.splice(i + 1, 0, L.splice(i, 1)[0]);
		else if (what === 'hide' && b.type !== 'hero') { b.show = false; A.toast('Блок спрятан. Вернуть можно слева или кнопкой «Отменить»'); }
		else if (what === 'copy' && !one) { var c = JSON.parse(JSON.stringify(b)); c.id = fresh(); L.splice(i + 1, 0, c); open = c.id; b = c; }
		else if (what === 'del' && !one) { L.splice(i, 1); if (open === b.id) open = null; A.toast('Блок удалён. Вернуть: кнопка «Отменить»'); }
		else if (what === 'add') return choose(i + 1); else return;
		touch(b.id); draw();
	}

	/* ---------- Отмена и возврат ---------- */
	var undo = [], redo = [], last = '';
	function remember() { var s = JSON.stringify(D.doc); if (s === last) return; undo.push(last); if (undo.length > 100) undo.shift(); redo = []; last = s; status(); }
	function begin() { undo = []; redo = []; last = JSON.stringify(D.doc); }
	function step(way) {
		remember(); var from = way < 0 ? undo : redo; if (!from.length) return; (way < 0 ? redo : undo).push(last); last = from.pop(); D.doc = JSON.parse(last);
		if (open && !D.doc.blocks.some(function (b) { return b.id === open; })) open = null; dirty = true; clearTimeout(wait); wait = setTimeout(function () { save(open || ''); }, 200); draw();
	}
	document.addEventListener('keydown', function (e) {
		if (!(e.ctrlKey || e.metaKey) || !main || !D || !document.querySelector('.is-site') || document.querySelector('dialog[open]')) return;
		if (e.code === 'KeyZ') { e.preventDefault(); step(e.shiftKey ? 1 : -1); } else if (e.code === 'KeyY') { e.preventDefault(); step(1); }
	});
	function dialog(title, body, acts) {
		var d = el('dialog', { className: 'dlg' }, [el('h2', {}, title)].concat(body, el('div', { className: 'acts' }, acts.concat(btn('Закрыть', function () { d.close(); })))));
		d.addEventListener('close', function () { d.remove(); }); d.addEventListener('click', function (e) { if (e.target === d) d.close(); }); document.body.appendChild(d); d.showModal(); return d;
	}
	function choose(at) {
		var d = dialog('Что добавить', [el('div', { className: 'tpl' }, NEW.map(function (t) { return el('button', { type: 'button', on: { click: function () { d.close(); add(t, at); } } }, [el('b', {}, t[1]), el('small', {}, t[2])]); }))], []);
	}

	/* ---------- Черновик ---------- */
	function fail(e) { if (e.code === 401) return A.login(e.error); if (e.code === 409) lost = true; status(); A.toast(e.error, true); }
	/* typing: пишут на самой странице, её пока не перерисовываем, это сделает она сама, когда закончат */
	function touch(id, typing) { dirty = true; status(); clearTimeout(wait); wait = setTimeout(function () { remember(); save(id, typing); }, 500); }
	function save(id, typing) {
		clearTimeout(wait);
		if (saving) return saving.then(function () { return save(id, typing); }); // по одному, иначе версии разойдутся
		if (!dirty || lost) return Promise.resolve();
		dirty = false;
		saving = A.api({ do: 'site-save', rev: D.rev, doc: D.doc }).then(function (r) { D.rev = r.rev; D.changed = r.changed; saving = null; status(); if (!typing) look(id); }, function (e) { saving = null; dirty = true; fail(e); });
		return saving;
	}
	window.addEventListener('beforeunload', function (e) { if (dirty || saving) e.preventDefault(); });
	function status() {
		if (!main) return; var s = main.querySelector('.st'), p = main.querySelector('.pub'), r = main.querySelector('.undo'); if (!s) return; main.querySelector('.back').disabled = !undo.length; main.querySelector('.fwd').disabled = !redo.length;
		s.textContent = lost ? 'Черновик изменили в другой вкладке. Обновите страницу.' : dirty || saving ? 'Сохраняем черновик…' : D.next ? 'Выложится само: ' + when(D.next) + (D.changed ? '. То, что поправите сейчас, туда не войдёт.' : '.') : D.changed ? 'Черновик сохранён, на сайте пока прежний вид.' : D.at ? 'На сайте эта версия, с ' + when(D.at) + '.' : 'На сайте эта версия.';
		s.classList.toggle('on', lost || !!D.changed || !!D.next || dirty); p.disabled = lost || !(D.changed || dirty); r.hidden = !D.changed && !dirty;
	}
	/* Сначала дописываем черновик, потом действие */
	function run(b, data, done) {
		b.disabled = true;
		return save().then(function () { if (dirty) throw { error: 'Черновик не сохранился. Попробуйте ещё раз.' }; data.rev = D.rev; return A.api(data); }).then(function (s) { D = s; begin(); lost = false; open = null; past = false; A.toast(done); draw(); look(); }, function (e) { b.disabled = false; fail(e); });
	}
	function foot() {
		return el('div', { className: 'stick' }, [el('p', { className: 'st', role: 'status' }), el('div', { className: 'acts' }, [
			btn('Опубликовать', publish, 'main pub'), btn('Отменить', function () { step(-1); }, 'back'), btn('Вернуть', function () { step(1); }, 'fwd'),
			D.next ? btn('Не выкладывать по времени', function () { run(this, { do: 'site-later', when: '' }, 'Отложенная публикация отменена'); }) : null, btn('История', function () { save(); open = null; past = true; draw(); }),
			btn('Сбросить правки', function () { if (confirm('Бросить черновик и вернуться к тому, что сейчас на сайте?')) run(this, { do: 'site-reset' }, 'Черновик сброшен'); }, 'undo')])]);
	}

	/* ---------- Что изменится: показываем до публикации ---------- */
	function cut(s) { s = String(s || '').replace(/\n+/g, ' '); return s.length > 90 ? s.slice(0, 90) + '…' : s; }
	/* Только изменившаяся середина текста, с парой слов вокруг */
	function part(a, b) { a = a || ''; b = b || ''; var p = 0, q = 0, m = Math.min(a.length, b.length); while (p < m && a[p] === b[p]) p++; while (q < m - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++; p = Math.max(0, a.lastIndexOf(' ', p - 1) + 1); var end = function (s) { var e = s.indexOf(' ', s.length - q); return s.slice(p, e < 0 ? s.length : e); }; return [a ? el('s', {}, cut(end(a))) : null, ' ', b ? el('ins', {}, cut(end(b)) || 'убрано') : el('ins', {}, 'пусто')]; }
	function diff() {
		var out = [], was = {}, now = {}, names = { h: 'заголовок', t: 'текст', ip: 'адрес сервера', a: 'первый шаг', pc: 'шаг для компьютера', ph: 'шаг для телефона', far: 'шаг с другим адресом', go: 'последний шаг', bot: 'ссылка на бота', ru: 'другой адрес', port: 'порт', to: 'время' }, rest = { img: 'другая картинка', kinds: 'другие рекорды', total: 'общие цифры', hide: 'скрытые игроки', ids: 'другие постройки', q: 'другие вопросы', g: 'другие фотографии' };
		D.live.blocks.forEach(function (b) { was[b.id] = b; }); D.doc.blocks.forEach(function (b) { now[b.id] = b; });
		D.doc.blocks.forEach(function (b) {
			var a = was[b.id], n = '«' + name(b) + '»'; if (!a) return out.push([el('ins', {}, 'Добавлен'), ' ' + n]); if (!a.show !== !b.show) out.push([n + (b.show ? ' появится на сайте' : ' пропадёт с сайта')]);
			Object.keys(b).forEach(function (k) { if (JSON.stringify(a[k]) === JSON.stringify(b[k])) return; if (names[k]) out.push([n + ', ' + names[k] + ': '].concat(part(String(a[k] || ''), String(b[k] || '')))); else if (rest[k]) out.push([n + ': ' + rest[k]]); });
		});
		D.live.blocks.forEach(function (b) { if (!now[b.id]) out.push([el('s', {}, 'Удалён'), ' «' + name(b) + '»']); });
		var row = function (L, M) { return L.filter(function (b) { return M[b.id]; }).map(function (b) { return b.id; }).join(); }; if (row(D.live.blocks, now) !== row(D.doc.blocks, was)) out.push(['Другой порядок блоков']);
		if ((D.live.tree !== false) !== (D.doc.tree !== false)) out.push([D.doc.tree === false ? 'Новогодняя ёлка спрятана' : 'Новогодняя ёлка включена']); return out;
	}
	function publish() {
		var list = diff(), at = el('input', { type: 'datetime-local', 'aria-label': 'Когда выложить, время московское' }); if (!list.length) return A.toast('На сайте уже эта версия');
		var d = dialog('Что изменится на сайте', [el('ul', { className: 'chg' }, list.map(function (r) { return el('li', {}, r); })), el('label', {}, ['Или выложить само в нужное время, по Москве', at])], [
			btn('Опубликовать сейчас', function () { d.close(); run(this, { do: 'site-publish' }, 'Опубликовано'); }, 'main'),
			btn('Выложить по времени', function () { if (!at.value) { at.focus(); return A.toast('Выберите день и время', true); } d.close(); run(this, { do: 'site-later', when: at.value }, 'Выложится само в назначенное время'); })]);
	}

	/* ---------- Список блоков ---------- */
	function toggle(on, label, fn) { return el('label', { className: 'sw' }, [el('input', { type: 'checkbox', checked: on, 'aria-label': label, on: { change: function () { fn(this.checked); } } }), el('i')]); }
	/* Перестановка: тянуть за точки или стрелками с клавиатуры. from: сколько первых строк закреплено */
	function sortable(list, items, from, row, moved) {
		function move(a, b) { if (b < from || b >= items.length || a === b) return false; items.splice(b, 0, items.splice(a, 1)[0]); return true; }
		items.forEach(function (it, i) {
			var r = row(it, i), g = btn('⠿', function () {}, 'gr'), y0 = 0, start = false;
			if (i < from) { g.textContent = ''; g.disabled = true; } else {
				g.setAttribute('aria-label', 'Переставить. Стрелки вверх и вниз');
				g.addEventListener('keydown', function (e) {
					var d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0, at = items.indexOf(it); if (!d) return; e.preventDefault();
					if (move(at, at + d)) { moved(); var x = main.querySelectorAll('.gr')[at + d]; if (x) x.focus(); }
				});
				g.addEventListener('pointerdown', function (e) { start = true; y0 = items.indexOf(it); g.setPointerCapture(e.pointerId); r.classList.add('drag'); });
				g.addEventListener('pointermove', function (e) {
					if (!start) return; var rows = Array.prototype.slice.call(list.children), at = items.indexOf(it);
					var to = rows.findIndex(function (x) { var q = x.getBoundingClientRect(); return e.clientY >= q.top && e.clientY < q.bottom; }); if (to < 0 || !move(at, to)) return;
					list.insertBefore(r, to > at ? rows[to].nextSibling : rows[to]); g.setPointerCapture(e.pointerId);
				});
				['pointerup', 'pointercancel'].forEach(function (n) { g.addEventListener(n, function () { if (!start) return; start = false; r.classList.remove('drag'); if (items.indexOf(it) !== y0) moved(); }); });
			}
			r.insertBefore(g, r.firstChild); list.appendChild(r);
		});
		return list;
	}
	function blocks() {
		main.appendChild(el('h1', {}, 'Главная страница'));
		main.appendChild(el('p', { className: 'dim' }, 'Нажмите на текст справа и пишите прямо на странице или выберите блок здесь. Потяните за точки, чтобы переставить. Переключатель прячет блок с сайта.'));
		main.appendChild(sortable(el('div', { className: 'rows' }), D.doc.blocks, 2, function (b) {
			return el('div', { className: 'sb' + (b.show ? '' : ' off') }, [el('button', { type: 'button', className: 'go', on: { click: function () { open = b.id; draw(); look(b.id); } } }, [el('b', {}, name(b)), el('small', {}, HINT[b.type])]),
				b.type === 'hero' ? null : toggle(b.show, 'Показывать «' + name(b) + '»', function (v) { b.show = v; touch(b.id); draw(); })]);
		}, function () { touch(); draw(); }));
		main.appendChild(el('div', { className: 'rows gap' }, [check('Новогодняя ёлка в углу', D.doc.tree !== false, function (v) { if (v) delete D.doc.tree; else D.doc.tree = false; touch(); draw(); }, 'Появляется сама с 1 декабря по 8 января')]));
		main.appendChild(el('div', { className: 'acts gap' }, [btn('Добавить блок', function () { choose(D.doc.blocks.length); }, 'small')]));
	}
	function fresh() { return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
	function add(t, at) {
		var b = Object.assign({ id: fresh(), type: t[0], show: true }, JSON.parse(JSON.stringify(t[3])));
		D.doc.blocks.splice(Math.max(2, at), 0, b); open = b.id; touch(b.id); draw(); var i = main.querySelector('input:not([type=checkbox]), textarea'); if (i) i.select();
	}

	/* ---------- Правка блока ---------- */
	function field(b, key, label, tag, props) {
		return el('label', {}, [label, el(tag, Object.assign({ 'data-key': key, value: b[key] || '', on: { input: function () { b[key] = this.value; if (key === 'h') main.querySelector('h1').textContent = name(b); touch(b.id); } } }, props))]);
	}
	function check(label, on, fn, note) { return el('div', { className: 'sb' + (on ? '' : ' off') }, [el('div', { className: 'go' }, [el('b', {}, label), note ? el('small', {}, note) : null]), toggle(on, label, fn)]); }
	function form(b) {
		main.appendChild(el('div', { className: 'bar' }, [btn('← Все блоки', function () { open = null; draw(); }, 'link')]));
		main.appendChild(el('h1', {}, name(b)));
		var put = function (x) { main.appendChild(x); };
		if (b.type === 'hero') { put(field(b, 'h', 'Заголовок', 'textarea', { rows: 2, maxLength: 80 })); put(field(b, 't', 'Описание', 'textarea', { rows: 7, maxLength: 1200 })); put(field(b, 'ip', 'Адрес сервера на кнопке', 'input', { maxLength: 60, spellcheck: false })); }
		if (b.type === 'online') { put(check('Показывать на сайте', b.show, function (v) { b.show = v; touch(b.id); draw(); })); put(el('p', { className: 'dim' }, 'Строка «Сейчас играют 12 из 50» под кнопкой с адресом. Обновляется раз в полминуты. Если сервер не отвечает, строка пропадает, а не показывает старое число.')); }
		if (b.type === 'news') { put(check('Показывать на сайте', b.show, function (v) { b.show = v; touch(b.id); draw(); })); put(el('p', { className: 'dim' }, 'Новички, редкие достижения, места в рекордах, круглые числа. Если новичков не было или никто не играл, блок сам покажет другое, например одно из мест на карте. Кого не показывать, задаётся в блоке «Рекорды».')); }
		if (b.type === 'join') {
			put(check('Показывать на сайте', b.show, function (v) { b.show = v; touch(b.id); draw(); }));
			[['a', 'Шаг 1: получить доступ'], ['pc', 'Шаг 2 с компьютера'], ['ph', 'Шаг 2 с телефона'], ['far', 'Шаг 2, если не заходит'], ['go', 'Шаг 3: зайти']].forEach(function (x) { put(field(b, x[0], x[1], 'textarea', { rows: 3, maxLength: 400 })); });
			put(field(b, 'bot', 'Ссылка на бота', 'input', { maxLength: 200, spellcheck: false })); put(field(b, 'ru', 'Адрес, если обычный не открывается. Пусто: вкладки «Если не заходит» не будет', 'input', { maxLength: 60, spellcheck: false })); put(field(b, 'port', 'Порт для телефонов', 'input', { inputMode: 'numeric', maxLength: 5 }));
			put(el('p', { className: 'dim' }, 'Обычный адрес берётся из блока «Первый экран». С телефона посетитель сразу видит шаги для телефона, с компьютера для компьютера.'));
		}
		if (b.type === 'note') { put(field(b, 't', 'Текст', 'textarea', { rows: 5, maxLength: 600 })); }
		if (b.type === 'faq') {
			put(field(b, 'h', 'Заголовок', 'input', { maxLength: 90 }));
			b.q.forEach(function (q, i) { put(el('article', { className: 'qa' }, [el('label', {}, ['Вопрос', el('input', { value: q[0], maxLength: 160, on: { input: function () { q[0] = this.value; touch(b.id); } } })]), el('label', {}, ['Ответ', el('textarea', { value: q[1], rows: 3, maxLength: 1500, on: { input: function () { q[1] = this.value; touch(b.id); } } })]), btn('Убрать вопрос', function () { b.q.splice(i, 1); touch(b.id); draw(); }, 'link')])); });
			put(btn('Добавить вопрос', function () { b.q.push(['', '']); touch(b.id); draw(); }, 'small')); put(el('p', { className: 'dim' }, 'На сайте видны только пары, где есть и вопрос, и ответ.'));
		}
		if (b.type === 'gallery') {
			put(field(b, 'h', 'Заголовок', 'input', { maxLength: 90 })); put(el('span', { className: 'cap' }, 'Фотографии, не больше 12'));
			b.g.forEach(function (g, i) { put(picture(g, function (v) { if (v) b.g[i] = v; else b.g.splice(i, 1); touch(b.id); draw(); })); });
			if (b.g.length < 12) put(picture('', function (v) { if (v) b.g.push(v); touch(b.id); draw(); }));
		}
		if (b.type === 'count') { put(field(b, 'h', 'Заголовок', 'input', { maxLength: 90 })); put(field(b, 'to', 'До какого времени, по Москве', 'input', { type: 'datetime-local' })); put(el('p', { className: 'dim' }, 'Когда время выйдет, блок сам пропадёт с сайта.')); }
		if (b.type === 'title') { put(field(b, 'h', 'Заголовок', 'input', { maxLength: 90 })); put(field(b, 't', 'Подпись', 'input', { maxLength: 200 })); }
		if (b.type === 'text') {
			put(field(b, 'h', 'Заголовок', 'input', { maxLength: 90 })); put(field(b, 't', 'Текст', 'textarea', { className: 'big', maxLength: 6000 }));
			put(el('p', { className: 'dim' }, 'Пустая строка отделяет абзац. **Два знака** делают текст жирным, [слово](https://адрес) делает ссылку.'));
			put(el('span', { className: 'cap' }, 'Картинка')); put(picture(b.img, function (v) { b.img = v; touch(b.id); draw(); }));
		}
		if (b.type === 'records') {
			put(field(b, 'h', 'Заголовок', 'input', { maxLength: 90 })); put(el('span', { className: 'cap' }, 'Какие рекорды показывать и в каком порядке'));
			var kinds = b.kinds.concat(Object.keys(D.kinds).filter(function (k) { return b.kinds.indexOf(k) < 0; })), on = {}; b.kinds.forEach(function (k) { on[k] = true; });
			var keep = function () { b.kinds = kinds.filter(function (k) { return on[k]; }); touch(b.id); draw(); };
			put(sortable(el('div', { className: 'rows' }), kinds, 0, function (k) { return check(D.kinds[k], !!on[k], function (v) { on[k] = v; keep(); }); }, keep));
			put(check('Общие цифры внизу', b.total, function (v) { b.total = v; touch(b.id); draw(); }, 'Сколько всего наиграно, добыто и пройдено'));
			put(el('label', {}, ['Скрыть игроков', el('input', { value: b.hide.join(', '), placeholder: 'Ники через запятую', spellcheck: false, on: { input: function () { b.hide = this.value.split(/[\s,;]+/).filter(Boolean); touch(b.id); } } })]));
			put(el('p', { className: 'dim' }, 'Скрытых не будет ни в рекордах, ни в чате на карте. Забаненные скрыты всегда. Данные обновляются раз в сутки' + (D.feed ? ', последние от ' + when(D.feed) : ': сейчас их нет, блок на сайте не виден') + '.'));
		}
		if (b.type === 'builds') {
			put(field(b, 'h', 'Заголовок', 'input', { maxLength: 90 })); put(el('span', { className: 'cap' }, 'Какие места показывать, не больше 12'));
			var all = {}, P = A.state().places; P.forEach(function (p) { all[p.id] = p; });
			var ids = b.ids.filter(function (i) { return all[i]; }), rest = P.filter(function (p) { return ids.indexOf(p.id) < 0; }).sort(function (x, y) { return !!y.img - !!x.img || x.name.localeCompare(y.name, 'ru'); });
			put(sortable(el('div', { className: 'rows' }), ids, 0, function (i) { var p = all[i]; return check(p.name, true, function () { b.ids = ids.filter(function (x) { return x !== i; }); touch(b.id); draw(); }, p.hide ? 'Скрыто с карты, на сайте не видно' : p.img ? '' : 'Нет фото, на сайте не видно'); }, function () { b.ids = ids.slice(); touch(b.id); draw(); }));
			put(el('div', { className: 'rows' }, rest.map(function (p) {
				return p.img ? check(p.name, false, function () { b.ids = ids.concat(p.id).slice(0, 12); touch(b.id); draw(); }) : el('div', { className: 'sb off' }, [el('div', { className: 'go' }, [el('b', {}, p.name), el('small', {}, 'Нет фото')]), btn('Добавить фото', function () { save(); A.openPlace(p); }, 'small')]);
			})));
			put(el('p', { className: 'dim' }, 'Название, описание и фото меняются в разделе «Места».'));
		}
		if (ONE.indexOf(b.type) < 0) put(btn('Копия блока', function () { act(b, 'copy'); }, 'small')), put(btn('Удалить блок', function () { act(b, 'del'); }, 'bad'));
	}
	/* Картинка: загрузить новую или взять из уже загруженных */
	function picture(img, done) {
		var had = (D.pics || []).filter(function (p) { return p !== img; }), url = function (p) { return p[0] === '/' ? p : '/media?f=' + p.replace('.webp', '-s.webp'); };
		return el('div', {}, [A.picture(img, function (v) { if (v && D.pics.indexOf(v) < 0) D.pics.unshift(v); done(v); }), had.length ? btn('Выбрать из загруженных', function () {
			var d = dialog('Уже загруженные картинки', [el('div', { className: 'pks' }, had.map(function (p) { return el('button', { type: 'button', 'aria-label': 'Выбрать картинку', on: { click: function () { d.close(); done(p); } } }, el('img', { src: url(p), alt: '', loading: 'lazy' })); }))], []);
		}, 'link') : null]);
	}
	function history() {
		main.appendChild(el('div', { className: 'bar' }, [btn('← Все блоки', function () { past = false; draw(); }, 'link')])); main.appendChild(el('h1', {}, 'История'));
		main.appendChild(el('p', { className: 'dim' }, 'Возвращённая версия попадёт в черновик. На сайт она уйдёт, только когда нажмёте «Опубликовать».'));
		main.appendChild(el('div', { className: 'line' }, [el('small', {}, D.at ? 'Сейчас на сайте, с ' + when(D.at) : 'Сейчас на сайте'), el('div', {}, D.note || 'Первоначальный вид')]));
		D.history.forEach(function (h) { main.appendChild(el('div', { className: 'line' }, [el('small', {}, h.at ? when(h.at) : 'Самая первая'), el('div', {}, h.note || 'Первоначальный вид'), btn('Вернуть в черновик', function () { run(this, { do: 'site-load', id: h.id }, 'Версия в черновике'); }, 'link')])); });
	}
	function draw() {
		var top = main.scrollTop, same = main.dataset.at === String(open) + past; main.dataset.at = String(open) + past; main.textContent = '';
		var b = open && D.doc.blocks.filter(function (x) { return x.id === open; })[0];
		if (past) history(); else if (b) form(b); else blocks();
		main.appendChild(foot()); status(); main.scrollTop = same ? top : 0;
	}
	return { view: view, draw: function (box) {
		main = box; open = null; past = false; main.dataset.at = '';
		if (!frame.src) frame.src = '/?preview';
		if (D && (dirty || saving)) return draw();
		main.appendChild(el('p', { className: 'dim' }, 'Загружаем…'));
		A.api({ do: 'site' }).then(function (s) { D = s; begin(); lost = false; if (box.contains(main.firstChild) && document.querySelector('.is-site')) draw(); look(); fit(); }, function (e) { if (e.code === 401) return A.login(e.error); main.textContent = ''; main.appendChild(el('p', { className: 'warn' }, e.error)); });
	} };
};
