/* Окно входа поверх любой страницы сайта и админ-панели.
   Открывают: кнопка «Вход» (data-login), адрес ?login, ссылка для нового пароля (#setup=...) и админ-панель, когда вход устарел.
   window.tcLogin({ note: текст, done: функция(данные) }): без done после входа открывается админ-панель. */
(function () {
	'use strict';
	var box = null;
	function el(tag, props, kids) { var e = Object.assign(document.createElement(tag), props); (kids || []).forEach(function (k) { if (k) e.append(k); }); return e; }
	window.tcLogin = function (o) {
		o = o || {}; if (box) return;
		var hash = location.hash, key = (/^#setup=([0-9a-f]{48})$/.exec(hash) || [])[1];
		var pass = el('input', { type: 'password', required: true, autocomplete: key ? 'new-password' : 'current-password' }), again = key && el('input', { type: 'password', required: true, autocomplete: 'new-password' });
		var err = el('p', { className: 'tc-login-err', textContent: o.note || '' }), go = el('button', { className: 'tc-login-go', textContent: key ? 'Сохранить и войти' : 'Войти' });
		var x = el('button', { type: 'button', className: 'tc-login-x', innerHTML: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>' });
		x.setAttribute('aria-label', 'Закрыть'); err.setAttribute('role', 'alert');
		var form = el('form', {}, [
			el('div', { className: 'tc-login-head' }, [el('h2', { id: 'tc-login-title', textContent: key ? 'Придумайте пароль' : 'Вход' }), x]),
			key && el('p', { textContent: 'Не короче 10 знаков. Лучше такой, какого нет на других сайтах.' }),
			el('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'totemcraft', hidden: true }), // для менеджера паролей
			el('label', {}, ['Пароль', pass]), again && el('label', {}, ['Ещё раз', again]), err, go]);
		box = el('dialog', { className: 'tc-login' }, [form]); box.setAttribute('aria-labelledby', 'tc-login-title');
		box.addEventListener('close', function () { box.remove(); box = null; });
		box.addEventListener('mousedown', function (e) { if (e.target === box) { var r = box.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) box.close(); } });
		x.addEventListener('click', function () { box.close(); });
		form.addEventListener('submit', function (e) {
			e.preventDefault(); err.textContent = '';
			if (key && pass.value.length < 10) { err.textContent = 'Пароль: не короче 10 знаков.'; return; }
			if (key && pass.value !== again.value) { err.textContent = 'Пароли не совпали.'; return; }
			go.disabled = true;
			fetch('/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(key ? { do: 'setup', key: key, password: pass.value } : { do: 'login', password: pass.value }) })
				.then(function (r) { return r.json().then(function (j) { if (!r.ok) throw j; return j; }); })
				.then(function (state) {
					if (o.done) { box.close(); o.done(state); }
					else if (location.pathname === '/map') location.reload(); // с карты не уводим: там появится «Править»
					else location.href = '/admin' + (key ? '' : hash);
				})
				.catch(function (j) { go.disabled = false; err.textContent = j && j.error || 'Нет связи с сайтом. Попробуйте ещё раз.'; pass.select(); });
		});
		document.body.append(box); box.showModal(); pass.focus();
	};
	document.addEventListener('click', function (e) {
		var a = e.target.closest && e.target.closest('[data-login]');
		if (a && !e.ctrlKey && !e.metaKey) { e.preventDefault(); window.tcLogin(); }
	});
	if (/[?&]login\b/.test(location.search)) { history.replaceState(null, '', location.pathname + location.hash); window.tcLogin(); }
})();
