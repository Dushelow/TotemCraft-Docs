/* Раздел «Сайт» админ-панели: блоки главной страницы, черновик, публикация, история. Подключает admin.php, вызывает admin.js.
   Каждая правка через полсекунды уходит в черновик, и предпросмотр справа показывает настоящую страницу с черновиком (/?preview). */
window.tcAdminSite = function (A) {
	'use strict';
	var el = A.el, btn = A.btn, D = null, main = null, open = null, past = false, wide = 1280, saving = null, wait = 0, dirty = false, lost = false;
	var HINT = { hero: 'Заголовок, описание, адрес сервера', online: 'Число приходит с сервера само', title: 'Заголовок по центру', text: 'Текст и картинка', records: 'Данные приходят с сервера сами', builds: 'Берутся из мест на карте', news: 'Собираются сами каждое утро' };
	function name(b) { return { hero: 'Первый экран', online: 'Сколько играют', news: 'Новости сервера' }[b.type] || b.h || 'Без заголовка'; }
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
	function look(id) { if (frame.contentWindow) frame.contentWindow.postMessage({ tcSite: 'draft', to: id || '' }, location.origin); }

	/* ---------- Черновик ---------- */
	function fail(e) { if (e.code === 401) return A.login(e.error); if (e.code === 409) lost = true; status(); A.toast(e.error, true); }
	function touch(id) { dirty = true; status(); clearTimeout(wait); wait = setTimeout(function () { save(id); }, 500); }
	function save(id) {
		clearTimeout(wait);
		if (saving) return saving.then(function () { return save(id); }); // по одному, иначе версии разойдутся
		if (!dirty || lost) return Promise.resolve();
		dirty = false;
		saving = A.api({ do: 'site-save', rev: D.rev, doc: D.doc }).then(function (r) { D.rev = r.rev; D.changed = r.changed; saving = null; status(); look(id); }, function (e) { saving = null; dirty = true; fail(e); });
		return saving;
	}
	window.addEventListener('beforeunload', function (e) { if (dirty || saving) e.preventDefault(); });
	function status() {
		if (!main) return; var s = main.querySelector('.st'), p = main.querySelector('.pub'), r = main.querySelector('.undo'); if (!s) return;
		s.textContent = lost ? 'Черновик изменили в другой вкладке. Обновите страницу.' : dirty || saving ? 'Сохраняем черновик…' : D.changed ? 'Черновик сохранён, на сайте пока прежний вид.' : D.at ? 'На сайте эта версия, с ' + when(D.at) + '.' : 'На сайте эта версия.';
		s.classList.toggle('on', lost || !!D.changed || dirty); p.disabled = lost || !(D.changed || dirty); r.hidden = !D.changed && !dirty;
	}
	/* Сначала дописываем черновик, потом действие */
	function run(b, data, done) {
		b.disabled = true;
		return save().then(function () { if (dirty) throw { error: 'Черновик не сохранился. Попробуйте ещё раз.' }; data.rev = D.rev; return A.api(data); }).then(function (s) { D = s; lost = false; open = null; past = false; A.toast(done); draw(); look(); }, function (e) { b.disabled = false; fail(e); });
	}
	function foot() {
		return el('div', { className: 'stick' }, [el('p', { className: 'st', role: 'status' }), el('div', { className: 'acts' }, [
			btn('Опубликовать', function () { run(this, { do: 'site-publish' }, 'Опубликовано'); }, 'main pub'), btn('История', function () { save(); open = null; past = true; draw(); }),
			btn('Сбросить правки', function () { if (confirm('Бросить черновик и вернуться к тому, что сейчас на сайте?')) run(this, { do: 'site-reset' }, 'Черновик сброшен'); }, 'undo')])]);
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
		main.appendChild(el('p', { className: 'dim' }, 'Нажмите на блок, чтобы править. Потяните за точки, чтобы переставить. Переключатель прячет блок с сайта.'));
		main.appendChild(sortable(el('div', { className: 'rows' }), D.doc.blocks, 2, function (b) {
			return el('div', { className: 'sb' + (b.show ? '' : ' off') }, [el('button', { type: 'button', className: 'go', on: { click: function () { open = b.id; draw(); look(b.id); } } }, [el('b', {}, name(b)), el('small', {}, HINT[b.type])]),
				b.type === 'hero' ? null : toggle(b.show, 'Показывать «' + name(b) + '»', function (v) { b.show = v; touch(b.id); draw(); })]);
		}, function () { touch(); draw(); }));
		main.appendChild(el('div', { className: 'rows gap' }, [check('Новогодняя ёлка в углу', D.doc.tree !== false, function (v) { if (v) delete D.doc.tree; else D.doc.tree = false; touch(); draw(); }, 'Появляется сама с 1 декабря по 8 января')]));
		main.appendChild(el('div', { className: 'acts gap' }, [btn('Добавить текст с картинкой', function () { add('text'); }, 'small'), btn('Добавить заголовок', function () { add('title'); }, 'small')]));
	}
	function add(type) {
		var b = { id: 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), type: type, show: true, h: type === 'text' ? 'Новый блок' : 'Новый заголовок', t: '' }; if (type === 'text') b.img = '';
		D.doc.blocks.push(b); open = b.id; touch(b.id); draw(); var i = main.querySelector('input'); if (i) i.select();
	}

	/* ---------- Правка блока ---------- */
	function field(b, key, label, tag, props) {
		return el('label', {}, [label, el(tag, Object.assign({ value: b[key] || '', on: { input: function () { b[key] = this.value; if (key === 'h') main.querySelector('h1').textContent = name(b); touch(b.id); } } }, props))]);
	}
	function check(label, on, fn, note) { return el('div', { className: 'sb' + (on ? '' : ' off') }, [el('div', { className: 'go' }, [el('b', {}, label), note ? el('small', {}, note) : null]), toggle(on, label, fn)]); }
	function form(b) {
		main.appendChild(el('div', { className: 'bar' }, [btn('← Все блоки', function () { open = null; draw(); }, 'link')]));
		main.appendChild(el('h1', {}, name(b)));
		var put = function (x) { main.appendChild(x); };
		if (b.type === 'hero') { put(field(b, 'h', 'Заголовок', 'textarea', { rows: 2, maxLength: 80 })); put(field(b, 't', 'Описание', 'textarea', { rows: 7, maxLength: 1200 })); put(field(b, 'ip', 'Адрес сервера на кнопке', 'input', { maxLength: 60, spellcheck: false })); }
		if (b.type === 'online') { put(check('Показывать на сайте', b.show, function (v) { b.show = v; touch(b.id); draw(); })); put(el('p', { className: 'dim' }, 'Строка «Сейчас играют 12 из 50» под кнопкой с адресом. Обновляется раз в полминуты. Если сервер не отвечает, строка пропадает, а не показывает старое число.')); }
		if (b.type === 'news') { put(check('Показывать на сайте', b.show, function (v) { b.show = v; touch(b.id); draw(); })); put(el('p', { className: 'dim' }, 'Новички, редкие достижения, места в рекордах, круглые числа. Если новичков не было или никто не играл, блок сам покажет другое, например одно из мест на карте. Кого не показывать, задаётся в блоке «Рекорды».')); }
		if (b.type === 'title') { put(field(b, 'h', 'Заголовок', 'input', { maxLength: 90 })); put(field(b, 't', 'Подпись', 'input', { maxLength: 200 })); }
		if (b.type === 'text') {
			put(field(b, 'h', 'Заголовок', 'input', { maxLength: 90 })); put(field(b, 't', 'Текст', 'textarea', { className: 'big', maxLength: 6000 }));
			put(el('p', { className: 'dim' }, 'Пустая строка отделяет абзац. **Два знака** делают текст жирным, [слово](https://адрес) делает ссылку.'));
			put(el('span', { className: 'cap' }, 'Картинка')); put(A.picture(b.img, function (v) { b.img = v; touch(b.id); }));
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
		if (['title', 'text'].indexOf(b.type) >= 0) put(btn('Удалить блок', function () { if (!confirm('Удалить «' + name(b) + '»? До публикации он останется на сайте, потом его можно вернуть из истории.')) return; D.doc.blocks.splice(D.doc.blocks.indexOf(b), 1); open = null; touch(); draw(); }, 'bad'));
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
		A.api({ do: 'site' }).then(function (s) { D = s; lost = false; if (box.contains(main.firstChild) && document.querySelector('.is-site')) draw(); look(); fit(); }, function (e) { if (e.code === 401) return A.login(e.error); main.textContent = ''; main.appendChild(el('p', { className: 'warn' }, e.error)); });
	} };
};
