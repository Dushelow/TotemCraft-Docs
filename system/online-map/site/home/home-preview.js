/* Предпросмотр главной внутри админ-панели (/?preview). После каждой правки забирает страницу с черновиком и меняет блоки на месте, без мигания.
   Текст правят прямо здесь: нажали на него, пишут, админ-панель (admin-site.js) получает каждое изменение и сохраняет черновик. */
(function () {
	'use strict';
	if (parent === window) return;
	var going = null, to = '', edit = null, late = false, types = {}, ONE = ['hero', 'online', 'join', 'records', 'builds', 'news'];
	function tell(m) { parent.postMessage(m, location.origin); }
	function show(id) {
		var x = id && document.querySelector('[data-b="' + CSS.escape(id) + '"]'); if (!x) return;
		var r = x.getBoundingClientRect(); if (r.top < 60 || r.top > innerHeight * .6) scrollTo({ top: Math.max(0, r.top + scrollY - 100), behavior: 'smooth' });
	}
	function load() {
		if (edit && document.activeElement !== edit) stop(); // курсор уже ушёл, а событие об этом не пришло
		if (edit) { late = true; return; } // пишут: страницу не трогаем, обновим, когда закончат
		if (going) { going = 'again'; return; } going = 'now';
		fetch(location.href, { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (t) {
			if (edit) { late = true; return; } var d = new DOMParser().parseFromString(t, 'text/html'), open = (document.querySelector('.jn') || { dataset: {} }).dataset.now;
			['#tc-blocks', '.landing-tx1-heading', '.landing-tx2-heading'].forEach(function (s) { var a = document.querySelector(s), b = d.querySelector(s); if (a && b && a.innerHTML !== b.innerHTML) { a.innerHTML = b.innerHTML; if (s === '#tc-blocks') { var j = document.querySelector('.jn'); if (j && open) j.dataset.now = open; window.tcHome(); } } });
			var tree = 'script[data-img="/img/ny/"]'; if (!document.querySelector(tree) !== !d.querySelector(tree)) return location.reload(); // ёлку включили или выключили
			bar.hidden = true; window.tcOnline(); show(to); to = '';
		}).catch(function () {}).then(function () { var again = going === 'again'; going = null; if (again) load(); });
	}
	window.addEventListener('message', function (e) { if (e.origin !== location.origin || e.source !== parent || !e.data || e.data.tcSite !== 'draft') return; types = e.data.types || types; to = e.data.to; load(); });

	/* ---------- Правка на месте ---------- */
	function start(x) {
		var b = x.closest('[data-b]'); if (!b || edit === x) return; if (edit) stop(); edit = x; tell({ tcEdit: 'open', id: b.dataset.b });
		x.textContent = x.dataset.raw; x.contentEditable = 'plaintext-only'; if (x.contentEditable !== 'plaintext-only') x.contentEditable = 'true'; x.classList.add('tc-ed'); x.focus();
	}
	function stop() { var x = edit; if (!x) return; edit = null; x.removeAttribute('contenteditable'); x.classList.remove('tc-ed'); late = false; tell({ tcEdit: 'done', id: x.closest('[data-b]').dataset.b }); } // админ-панель допишет черновик и попросит обновиться
	document.addEventListener('input', function (e) { if (e.target !== edit) return; var v = edit.innerText.replace(/\u00a0/g, ' ').replace(/\n$/, ''); edit.dataset.raw = v; tell({ tcEdit: 'text', id: edit.closest('[data-b]').dataset.b, key: edit.dataset.k, value: v }); });
	document.addEventListener('focusout', function (e) { if (e.target === edit) stop(); }); window.addEventListener('blur', function () { stop(); });
	document.addEventListener('mousedown', function (e) { if (edit && !edit.contains(e.target)) stop(); }, true);
	document.addEventListener('keydown', function (e) {
		if (e.key === 'Escape' && edit) edit.blur(); if (!(e.ctrlKey || e.metaKey) || edit) return; // внутри текста отменяет сам браузер
		if (e.code === 'KeyZ') { e.preventDefault(); tell({ tcEdit: e.shiftKey ? 'redo' : 'undo' }); } else if (e.code === 'KeyY') { e.preventDefault(); tell({ tcEdit: 'redo' }); }
	});
	document.addEventListener('click', function (e) {
		var x = e.target.closest('[data-k]'), b = e.target.closest('[data-b]'); if (e.target.closest('a')) e.preventDefault(); // ссылки в предпросмотре не уводят со страницы
		if (bar.contains(e.target)) return; if (x) return start(x); if (b && !e.target.closest('button, summary')) tell({ tcEdit: 'open', id: b.dataset.b });
	}, true);

	/* ---------- Кнопки блока под мышью ---------- */
	var bar = document.createElement('div'), at = ''; bar.className = 'tc-bar'; bar.hidden = true;
	[['up', 'Выше'], ['down', 'Ниже'], ['hide', 'Спрятать'], ['copy', 'Копия'], ['del', 'Удалить'], ['add', 'Добавить блок ниже']].forEach(function (a) { var b = document.createElement('button'); b.type = 'button'; b.dataset.a = a[0]; b.textContent = a[1]; b.addEventListener('click', function () { bar.hidden = true; tell({ tcEdit: 'act', id: at, act: a[0] }); }); bar.appendChild(b); });
	document.body.appendChild(bar);
	document.addEventListener('mouseover', function (e) {
		if (bar.contains(e.target)) return; if (edit && document.activeElement !== edit) stop(); if (edit) return; var b = e.target.closest('#tc-blocks [data-b]'); if (!b) { bar.hidden = true; return; }
		at = b.dataset.b; var r = b.getBoundingClientRect(), one = ONE.indexOf(types[at]) >= 0; bar.querySelector('[data-a=copy]').hidden = bar.querySelector('[data-a=del]').hidden = one; bar.hidden = false; bar.style.top = Math.max(r.top, 76) + scrollY + 4 + 'px'; bar.style.right = Math.max(8, document.documentElement.clientWidth - r.right) + 'px';
	});
	var css = document.createElement('style'); css.textContent = '[data-k]{cursor:text;border-radius:4px}[data-k]:hover{outline:2px dashed #c68642;outline-offset:4px}.tc-ed,.tc-ed:hover{outline:2px solid #c68642;outline-offset:4px;white-space:pre-wrap}[data-k]:empty{min-width:120px;min-height:1.4em}.tc-bar{position:absolute;z-index:50;display:flex;gap:2px;padding:4px;border-radius:8px;background:#1b1c1e;box-shadow:0 4px 18px rgba(0,0,0,.35)}.tc-bar[hidden],.tc-bar [hidden]{display:none}.tc-bar button{padding:6px 10px;border:0;border-radius:5px;background:none;color:#f3f1ea;font:13px/18px Roboto-Regular,Arial,sans-serif;cursor:pointer}.tc-bar button:hover{background:#34363a;color:#f2c14e}'; document.head.appendChild(css);
	tell({ tcEdit: 'hello', id: '' });
})();
