/* Окно входа и меню вошедшего поверх любой страницы сайта и админ-панели.
   Открывают: кнопка «Вход» (data-login), адрес ?login, ссылка для нового пароля (#setup=...) и админ-панель, когда вход устарел.
   window.tcLogin({ note: текст, done: функция(данные) }): без done после входа открывается админ-панель. */
(function () {
	'use strict';
	var box = null;
	function el(tag, props, kids) { var e = Object.assign(document.createElement(tag), props); (kids || []).forEach(function (k) { if (k) e.append(k); }); return e; }
	window.tcLogin = function (o) {
		o = o || {}; if (box) return;
		var hash = location.hash, key = (/^#setup=([0-9a-f]{48})$/.exec(hash) || [])[1];
		function eye(off) { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>' + (off ? '<path d="M4 20 20 4"/>' : '') + '</svg>'; }
		function secret(fresh) { return el('input', { type: 'password', required: true, autocomplete: fresh ? 'new-password' : 'current-password' }); }
		var pass = secret(key), again = key && secret(true), show = el('button', { type: 'button', className: 'tc-login-eye', innerHTML: eye(false) });
		function reveal(on) { [pass, again].forEach(function (i) { if (i) i.type = on ? 'text' : 'password'; }); show.innerHTML = eye(on); show.setAttribute('aria-label', on ? 'Скрыть пароль' : 'Показать пароль'); }
		reveal(false); show.addEventListener('click', function () { reveal(pass.type === 'password'); pass.focus(); });
		var err = el('p', { className: 'tc-login-err', textContent: o.note || '' }), caps = el('p', { className: 'tc-login-caps', textContent: 'Включён Caps Lock', hidden: true });
		var title = key ? 'Сохранить и войти' : 'Войти', go = el('button', { className: 'tc-login-go', textContent: title });
		function capsOn(e) { if (e.getModifierState) caps.hidden = !e.getModifierState('CapsLock'); }
		pass.addEventListener('keydown', capsOn); pass.addEventListener('keyup', capsOn);
		var x = el('button', { type: 'button', className: 'tc-login-x', innerHTML: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>' });
		x.setAttribute('aria-label', 'Закрыть'); err.setAttribute('role', 'alert');
		var form = el('form', {}, [x,
			el('div', { className: 'tc-login-logo' }),
			el('h2', { id: 'tc-login-title', textContent: key ? 'Новый пароль' : 'Вход в TotemCraft' }),
			el('p', { className: 'tc-login-sub', textContent: key ? 'Не короче 10 знаков. Лучше такой, какого нет на других сайтах.' : 'Для администрации сервера' }),
			el('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'totemcraft', hidden: true }), // для менеджера паролей
			el('label', {}, ['Пароль', pass]), show, caps, again && el('label', {}, ['Пароль ещё раз', again]), err, go,
			!key && el('details', {}, [el('summary', { textContent: 'Забыли пароль?' }), el('p', { textContent: 'Новый пароль задают по одноразовой ссылке. Её делает владелец сервера, по почте она не приходит.' })])]);
		box = el('dialog', { className: 'tc-login' }, [form]); box.setAttribute('aria-labelledby', 'tc-login-title');
		box.addEventListener('close', function () { box.remove(); box = null; });
		box.addEventListener('mousedown', function (e) { if (e.target === box) { var r = box.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) box.close(); } });
		x.addEventListener('click', function () { box.close(); });
		form.addEventListener('submit', function (e) {
			e.preventDefault(); err.textContent = '';
			if (key && pass.value.length < 10) { err.textContent = 'Пароль: не короче 10 знаков.'; return; }
			if (key && pass.value !== again.value) { err.textContent = 'Пароли не совпали.'; return; }
			go.disabled = true; go.textContent = 'Входим…';
			fetch('/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(key ? { do: 'setup', key: key, password: pass.value } : { do: 'login', password: pass.value }) })
				.then(function (r) { return r.json().then(function (j) { if (!r.ok) throw j; return j; }); })
				.then(function (state) {
					if (o.done) { box.close(); o.done(state); }
					else if (location.pathname === '/map') location.reload(); // с карты не уводим: там появится «Править»
					else location.href = '/admin' + (key ? '' : hash);
				})
				.catch(function (j) { go.disabled = false; go.textContent = title; err.textContent = j && j.error || 'Нет связи с сайтом. Попробуйте ещё раз.'; pass.select(); });
		});
		document.body.append(box); box.showModal(); pass.focus();
	};
	document.addEventListener('click', function (e) {
		var a = e.target.closest && e.target.closest('[data-login]');
		if (a && !e.ctrlKey && !e.metaKey) { e.preventDefault(); window.tcLogin(); }
		if (e.target.closest && e.target.closest('[data-logout]')) { e.preventDefault(); logout(); }
	});
	function logout() {
		fetch('/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"do":"logout"}' }).then(function (r) {
			if (r.ok || r.status === 401) location.reload(); else throw r;
		}).catch(function () { alert('Не получилось выйти. Проверьте интернет и попробуйте ещё раз.'); });
	}
	/* Меню вошедшего: открывается щелчком, закрывается щелчком мимо и Esc */
	var acc = document.querySelector('.tc-acc');
	if (acc) {
		document.addEventListener('click', function (e) { if (!acc.contains(e.target)) acc.open = false; });
		window.addEventListener('blur', function () { acc.open = false; }); // щелчок ушёл в окно карты
		acc.addEventListener('keydown', function (e) { if (e.key === 'Escape') { acc.open = false; acc.firstElementChild.focus(); } });
	}
	if (/[?&]login\b/.test(location.search)) { history.replaceState(null, '', location.pathname + location.hash); window.tcLogin(); }
})();
