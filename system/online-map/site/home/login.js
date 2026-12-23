/* Вход и меню вошедшего на всех страницах сайта, а ещё список людей для «Где я» на карте.
   Игрок входит по нику и паролю с сервера (/me), владелец сайта по логину admin и паролю админ-панели (/admin).
   Открывают окно: кнопка «Вход» (data-login), адрес ?login, ссылка для нового пароля (#setup=...), кнопка «Где я» и админ-панель, когда вход устарел.
   window.tcLogin({ note: текст, done: функция }): без done после входа владельцу открывается админ-панель, игрок остаётся, где был. */
(function () {
	'use strict';
	var box = null, slot = document.querySelector('[data-acc]'), rows = document.querySelector('[data-acc-rows]'), PANEL = location.pathname === '/admin';
	var game = !!slot && slot.dataset.game === '1', me = null, list = [], down = false, subs = [], skins = {};
	var USER = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg>';
	try { me = slot && JSON.parse(slot.dataset.acc); } catch (e) {}
	function el(tag, props, kids) { var e = Object.assign(document.createElement(tag), props); (kids || []).forEach(function (k) { if (k) e.append(k); }); return e; }
	function post(url, data) { return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw j; return j; }); }); }

	/* ---------- Окно входа ---------- */
	window.tcLogin = function (o) {
		o = o || {}; if (box) return;
		var hash = location.hash, key = (/^#setup=([0-9a-f]{48})$/.exec(hash) || [])[1], only = key || PANEL || !game; // only: здесь входит только владелец сайта
		function eye(off) { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>' + (off ? '<path d="M4 20 20 4"/>' : '') + '</svg>'; }
		function secret(fresh) { return el('input', { type: 'password', name: 'password', required: true, autocomplete: fresh ? 'new-password' : 'current-password' }); }
		var nick = el('input', { type: 'text', name: 'username', autocomplete: 'username', required: true, maxLength: 20, spellcheck: false, hidden: !!only }); if (only) nick.value = 'totemcraft'; // для менеджера паролей
		nick.setAttribute('autocapitalize', 'none');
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
			el('p', { className: 'tc-login-sub', textContent: key ? 'Не короче 10 знаков. Лучше такой, какого нет на других сайтах.' : only ? 'Для администрации сервера' : 'Ник и пароль, как на сервере' }),
			only ? nick : el('label', {}, ['Ник', nick]),
			el('label', {}, ['Пароль', pass]), show, caps, again && el('label', {}, ['Пароль ещё раз', again]), err, go,
			!key && el('details', {}, [el('summary', { textContent: 'Забыли пароль?' }), el('p', { textContent: only ? 'Новый пароль задают по одноразовой ссылке. Её делает владелец сервера, по почте она не приходит.' : 'Напишите в Telegram-бот или создайте тему на форуме Discord, поможем сбросить.' })])]);
		box = el('dialog', { className: 'tc-login' }, [form]); box.setAttribute('aria-labelledby', 'tc-login-title');
		box.addEventListener('close', function () { box.remove(); box = null; });
		box.addEventListener('mousedown', function (e) { if (e.target === box) { var r = box.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) box.close(); } });
		x.addEventListener('click', function () { box.close(); });
		form.addEventListener('submit', function (e) {
			e.preventDefault(); err.textContent = '';
			if (key && pass.value.length < 10) { err.textContent = 'Пароль: не короче 10 знаков.'; return; }
			if (key && pass.value !== again.value) { err.textContent = 'Пароли не совпали.'; return; }
			var owner = only || /^(admin|totemcraft)$/i.test(nick.value.trim()); go.disabled = true; go.textContent = 'Входим…';
			(owner ? post('/admin', key ? { do: 'setup', key: key, password: pass.value } : { do: 'login', password: pass.value }) : post('/me', { do: 'login', nick: nick.value.trim(), password: pass.value }).then(poll))
				.then(function (state) {
					if (!owner) { if (box) box.close(); if (o.done) o.done(); }
					else if (PANEL && o.done) { box.close(); o.done(state); }
					else if (location.pathname === '/map') { if (o.done) history.replaceState(null, '', '/map#me'); location.reload(); } // с карты не уводим: там появится «Править»
					else location.href = '/admin' + (key ? '' : hash);
				})
				.catch(function (j) { go.disabled = false; go.textContent = title; err.textContent = j && j.error || 'Нет связи с сайтом. Попробуйте ещё раз.'; pass.select(); });
		});
		document.body.append(box); box.showModal(); (only ? pass : nick).focus();
	};
	document.addEventListener('click', function (e) {
		var a = e.target.closest && e.target.closest('[data-login]');
		if (a && !e.ctrlKey && !e.metaKey) { e.preventDefault(); window.tcLogin(); }
		if (e.target.closest && e.target.closest('[data-logout]')) { e.preventDefault(); logout(); }
	});
	function logout() {
		Promise.all([!me || me.game ? post('/me', { do: 'logout' }) : 0, !me || me.panel ? post('/admin', { do: 'logout' }).catch(function (j) { if (!j || !j.error) throw j; }) : 0]) // вход уже устарел: это тоже «вышли»
			.then(function () { location.reload(); }).catch(function () { alert('Не получилось выйти. Проверьте интернет и попробуйте ещё раз.'); });
	}

	/* ---------- Лицо и меню вошедшего ---------- */
	function head(nick, size) {
		var f = skins[nick], h = el('span', { className: 'hd' + (f ? '' : ' no') }, f ? [el('i'), el('i')] : [el('i', { innerHTML: USER })]); h.style.setProperty('--k', (size || 26) + 'px');
		if (f) Array.prototype.forEach.call(h.children, function (i) { i.style.backgroundImage = 'url(/livemap/tc/skins/' + f + ')'; }); return h;
	}
	function wear(p) { if (p && /^[\w-]+\.png$/.test(p.skin || '')) skins[p.nick] = p.skin; }
	function draw() {
		if (!slot || !me) return; var where = me.admin ? 'Игроки на карте' : 'Показать на карте', acts = [game && ['/map#me', where], me.panel && ['/admin', 'Админ-панель'], ['', 'Выйти']].filter(Boolean);
		slot.textContent = ''; var acc = el('details', { className: 'tc-acc' }, [el('summary', { className: 'menu-btn-login', title: me.nick }, [head(me.nick, 30)]),
			el('div', { className: 'tc-acc-menu' }, [el('p', {}, [el('b', { textContent: me.nick }), me.clan && el('small', { textContent: 'клан ' + me.clan })])].concat(acts.map(function (a) { return a[0] ? el('a', { href: a[0], rel: 'nofollow', textContent: a[1] }) : el('button', { type: 'button', textContent: a[1] }); })))]);
		acc.firstChild.setAttribute('aria-label', me.nick + ', меню'); acc.querySelector('button').dataset.logout = ''; slot.append(acc);
		acc.addEventListener('click', function (e) { if (e.target.closest('a')) acc.open = false; });
		if (!rows) return; rows.textContent = '';
		acts.forEach(function (a) { var r = el('a', { href: a[0] || '/', rel: 'nofollow' }, [el('div', { className: 'mobile-menu-btn-icon' }), el('div', { className: 'mobile-menu-btn-select' }, [el('span', { textContent: a[0] ? a[1] : a[1] + ' (' + me.nick + ')' })])]); if (!a[0]) r.dataset.logout = ''; rows.append(r); });
	}
	/* Меню закрывается щелчком мимо и Esc */
	document.addEventListener('click', function (e) { var a = slot && slot.querySelector('details'); if (a && !a.contains(e.target)) a.open = false; });
	window.addEventListener('blur', function () { var a = slot && slot.querySelector('details'); if (a) a.open = false; }); // щелчок ушёл в окно карты
	document.addEventListener('keydown', function (e) { var a = slot && slot.querySelector('details'); if (e.key === 'Escape' && a && a.open) { a.open = false; a.firstElementChild.focus(); } });

	/* ---------- Где я: кого видно вошедшему ---------- */
	function word(n, a, b, c) { var d = n % 10, h = n % 100; return n + ' ' + (d === 1 && h !== 11 ? a : d > 1 && d < 5 && (h < 12 || h > 14) ? b : c); }
	function ago(at) {
		var m = Math.max(0, Math.round((Date.now() / 1000 - at) / 60)), h = Math.round(m / 60), d = Math.round(h / 24);
		return m < 2 ? 'только что' : m < 60 ? word(m, 'минуту', 'минуты', 'минут') + ' назад' : h < 24 ? word(h, 'час', 'часа', 'часов') + ' назад' : d < 30 ? word(d, 'день', 'дня', 'дней') + ' назад' : new Date(at * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
	}
	function id(m) { return m ? [m.nick, m.clan, m.admin, m.panel].join() : ''; }
	function poll() {
		return fetch('/me', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw r; return r.json(); }).then(function (r) {
			var was = id(me); down = !!r.me && !r.seen; me = r.me; if (!me) list = []; else if (r.seen) list = r.seen; wear(me); list.forEach(function (p) { wear(p); if (!p.on) p.ago = ago(p.at); });
			if (id(me) !== was) { if (!me) { location.reload(); return !down; } draw(); subs.slice().forEach(function (f) { f(); }); } return !down;
		});
	}
	window.tcWho = {
		ready: game, me: function () { return me; }, seen: function () { return list; }, down: function () { return down; }, head: head, login: window.tcLogin,
		on: function (f) { subs.push(f); return function () { subs.splice(subs.indexOf(f), 1); }; },
		/* Пока страница на экране и человек вошёл: раз в 2 секунды. Сервер молчит: раз в 10 */
		watch: function (f) {
			var timer = 0, off = false;
			function go() { clearTimeout(timer); if (off) return; if (!me || document.hidden) { timer = setTimeout(go, 1000); return; } poll().catch(function () { down = true; return false; }).then(function (ok) { f(); if (!off) timer = setTimeout(go, ok ? 2000 : 10000); }); }
			go(); return function () { off = true; clearTimeout(timer); };
		}
	};
	wear(me); draw();
	if (/[?&]login\b/.test(location.search)) { history.replaceState(null, '', location.pathname + location.hash); if (!me || !me.panel) window.tcLogin(); }
})();
