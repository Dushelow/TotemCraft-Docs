/* Интерфейс онлайн-карты TotemCraft. Работает ВНУТРИ окна карты (iframe /livemap/), подключает его map.php.
   Файлы Overviewer не правим: ежедневная дорисовка переписывает их заново. */
(function () {
	'use strict';
	var map = overviewer.map, conf = overviewerConfig.tilesets[0];
	var EMBED = !!window.TC_MAP.embed, ADMIN = !!window.TC_MAP.admin, places = window.TC_MAP.places, site = window.TC_MAP.site, WIKI = 'https://wiki.totemcraft.net';
	var EDGE = 10000, START = { x: 333, z: -777 }, START_ZOOM = -7;
	var KINDS = { start: 'Спавн', city: 'Город', build: 'Постройка', trade: 'Торговля' };
	var FILTERS = [['', 'Все'], ['city', 'Города'], ['build', 'Постройки'], ['trade', 'Торговля']];
	var narrow = window.matchMedia('(max-width: 700px)');
	var filter = '', selected = null, point = null, pointMarker = null, zone = null, hashLock = '', moving = false;
	var form = null, draft = {}, byCoords = false, MINE = 'tcMapMine';
	var listOpen = false;

	var icon = window.tcIcon; // map-icons.js

	/* ---------- Помощники ---------- */
	function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
	function button(cls, text, fn) { var b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
	function ll(x, y, z) { var p = overviewer.util.fromWorldToLatLng(x, y, z, conf); return L.latLng(p); }
	function world(latlng) { return overviewer.util.fromLatLngToWorld(latlng.lat, latlng.lng, conf); }
	function level(z) {
		if (z === 'max') return conf.maxZoom;
		if (z === 'min') return conf.minZoom;
		return Math.max(conf.minZoom, Math.min(conf.maxZoom, conf.maxZoom + parseInt(z, 10)));
	}
	function clamp(v) { return Math.max(-EDGE, Math.min(EDGE, v)); }
	function num(n) { return String(Math.round(n)).replace('-', '−'); }
	function xz(x, z) { return 'X\u00a0' + num(x) + '  Z\u00a0' + num(z); }
	function plain(s) { return s.toLowerCase().replace(/ё/g, 'е'); }
	function blocks(n) {
		var a = n % 10, b = n % 100;
		return n.toLocaleString('ru-RU') + (a === 1 && b !== 11 ? ' блок' : a > 1 && a < 5 && (b < 12 || b > 14) ? ' блока' : ' блоков');
	}
	function way(dx, dz) {
		var side = ['северу', 'северо-востоку', 'востоку', 'юго-востоку', 'югу', 'юго-западу', 'западу', 'северо-западу'];
		return blocks(Math.round(Math.hypot(dx, dz) / 10) * 10) + ' к ' + side[(Math.round(Math.atan2(dx, -dz) / (Math.PI / 4)) + 8) % 8];
	}
	function fromSpawn(x, z, short) {
		var dx = x - START.x, dz = z - START.z;
		return Math.hypot(dx, dz) < 25 ? 'у спавна' : way(dx, dz) + (short ? '' : ' от спавна');
	}
	function copy(btn, text) {
		var old = btn.textContent;
		function done(ok) { btn.textContent = ok ? 'Скопировано' : 'Не вышло'; setTimeout(function () { btn.textContent = old; }, 1500); }
		function byHand() {
			var t = el('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select();
			var ok = false; try { ok = document.execCommand('copy'); } catch (e) {} t.remove(); done(ok);
		}
		if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { done(true); }, byHand); else byHand();
	}

	/* ---------- Панель и кнопки ---------- */
	function svg(path) { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" aria-hidden="true">' + path + '</svg>'; }
	var GLYPH = { search: svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>'), add: svg('<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 6.5v6M9 9.5h6"/>'), close: svg('<path d="m6 6 12 12M18 6 6 18"/>'), aim: svg('<circle cx="12" cy="12" r="6"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>') };
	function glyph(cls, name, title, fn) { var b = button(cls, '', fn); b.innerHTML = GLYPH[name]; b.setAttribute('aria-label', title); if (!cls && name !== 'close') b.setAttribute('data-tip', title); return b; } // крестик понятен без подсказки
	var panel = el('section', 'tc-panel'), top = el('div', 'tc-top'), body = el('div', 'tc-body'), bar = el('div', 'tc-bar');
	panel.setAttribute('aria-label', 'Места на карте');
	var input = el('input'); input.type = 'search'; input.placeholder = 'Место или координаты'; input.autocomplete = 'off'; input.setAttribute('aria-label', 'Найти место или координаты');
	var bSearch = glyph('', 'search', 'Поиск мест', function () { if (listOpen && panel.classList.contains('is-list')) closeList(); else openList(true); });
	var bAdd = glyph('', 'add', 'Добавить своё место', function () { if (form) closeCard(); else showForm(); });
	bar.appendChild(bSearch); if (!EMBED) bar.appendChild(bAdd);
	var bCoords = glyph('', 'aim', 'Перейти по координатам', function () { byCoords = !byCoords; showList(); if (byCoords) { body.firstChild.classList.add('is-new'); body.querySelector('.tc-go input').focus(); } });
	top.appendChild(input); top.appendChild(bCoords);
	top.appendChild(glyph('', 'close', 'Закрыть поиск', closeList));
	panel.appendChild(top); panel.appendChild(body); document.body.appendChild(panel); document.body.appendChild(bar);
	[panel, bar].forEach(function (n) { L.DomEvent.disableClickPropagation(n); L.DomEvent.disableScrollPropagation(n); });

	/* Закрытие: содержимое меняется сразу, поэтому гаснет снимок панели, а не она сама */
	var calm = window.matchMedia('(prefers-reduced-motion: reduce)'), ghost = null;
	function fade() {
		if (ghost || calm.matches || !panel.animate || !panel.classList.contains('is-open')) return;
		var from = panel.querySelector('.tc-card, .tc-list'), g = ghost = panel.cloneNode(true), at = from ? from.scrollTop : 0;
		g.classList.add('tc-ghost'); g.setAttribute('aria-hidden', 'true'); g.inert = true; document.body.appendChild(g);
		if (at) g.querySelector('.tc-card, .tc-list').scrollTop = at;
		g.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: narrow.matches ? 'translateY(16px)' : 'translateX(-10px)' }], { duration: 140, easing: 'ease-in', fill: 'forwards' });
		setTimeout(function () { g.remove(); ghost = null; }, 140);
	}
	function open(yes) { panel.classList.toggle('is-open', yes); document.body.classList.toggle('tc-open', yes); marks(); }
	function marks() {
		var on = panel.classList.contains('is-open');
		bSearch.setAttribute('aria-pressed', on && panel.classList.contains('is-list')); bAdd.setAttribute('aria-pressed', on && !!form);
		document.body.classList.toggle('tc-picking', !!form);
	}
	function openList(focus) {
		if (selected || point || form) { clearExtras(); say(viewHash()); }
		listOpen = true; showList(); open(true); layout();
		if (focus && !narrow.matches) input.focus();
	}
	function closeList() { fade(); listOpen = false; input.value = ''; filter = ''; byCoords = false; showList(); open(false); layout(); }
	/* Один крестик закрывает всё. Поиск рядом, на кнопке с лупой */
	function closeCard() { fade(); clearExtras(); closeList(); say(viewHash()); }
	function head(title, art) {
		var h = el('div', 'tc-card-head'); if (art) h.innerHTML = icon(art, 40);
		h.appendChild(el('h2', '', title)); h.appendChild(glyph('tc-x', 'close', 'Закрыть', closeCard)); return h;
	}
	/* Кабинету: что хозяин нажал на карте */
	function tell(type, data) { if (EMBED) parent.parent.postMessage(Object.assign({ tcCab: type }, data), location.origin); }

	/* Понимает «100 -200», «100 64 -200», «x: 100 z: -200», строку из F3 и то, что копирует F3+C */
	function parseCoords(s) {
		var nether = /the_nether/.test(s), tp = /\btp\b/.test(s);
		s = s.replace(/−/g, '-').replace(/^.*\btp\s+@s\s+/, '').trim();
		if (!/^(?:[xyzхуз]{0,3}\s*[:=]?\s*-?\d{1,6}(?:\.\d+)?(?:[\s,;\/]+|$)){2,5}$/i.test(s)) return null;
		var n = s.match(/-?\d+(?:\.\d+)?/g).map(Number).map(Math.floor);
		if (n.length > 3 && !tp) return null;
		var c = n.length === 2 ? { x: n[0], y: 64, z: n[1] } : { x: n[0], y: Math.max(-64, Math.min(320, n[1])), z: n[2] };
		if (nether) c = { x: c.x * 8, y: 64, z: c.z * 8 };
		return c;
	}
	function outside(c) { return Math.abs(c.x) > EDGE || Math.abs(c.z) > EDGE; }
	function found() {
		var q = plain(input.value.trim());
		return places.filter(function (p) {
			return (!filter || p.kind === filter) && (!q || plain(p.name + ' ' + (p.keys || '') + ' ' + p.text).indexOf(q) >= 0);
		});
	}
	function row(name, sub, art, fn) {
		var b = button('tc-row', '', fn), t = el('span');
		b.innerHTML = icon(art, 30); t.appendChild(el('b', '', name)); t.appendChild(el('small', '', sub)); b.appendChild(t);
		return b;
	}
	function showList() {
		body.textContent = ''; panel.classList.add('is-list'); bCoords.setAttribute('aria-pressed', byCoords); marks();
		if (byCoords) body.appendChild(coordsForm());
		var chips = el('div', 'tc-chips');
		FILTERS.forEach(function (f) {
			var b = button('', f[1], function () { filter = f[0]; showList(); layout(); });
			b.setAttribute('aria-pressed', filter === f[0]); chips.appendChild(b);
		});
		body.appendChild(chips);
		var list = el('div', 'tc-list'), c = parseCoords(input.value), q = plain(input.value.trim()), items = found();
		if (q) items = items.filter(function (p) { return plain(p.name).indexOf(q) >= 0; }).concat(items.filter(function (p) { return plain(p.name).indexOf(q) < 0; })); // сначала совпавшие названия
		if (c) {
			if (outside(c)) list.appendChild(el('div', 'tc-empty', 'На карте только центр мира: до 10 000 блоков в каждую сторону.'));
			else list.appendChild(row('Перейти к ' + xz(c.x, c.z), fromSpawn(c.x, c.z), 'pin', function () { showPoint(c.x, c.z, true, true, c.y); }));
		} else {
			items.forEach(function (p) { list.appendChild(row(p.name, p.reason ? 'Не добавлено' : p.wait ? 'На проверке' : p.kind === 'start' ? 'Здесь появляются новички' : KINDS[p.kind] + ', ' + fromSpawn(p.x, p.z, true), p.icon, function () { if (EMBED) tell('place', { id: p.id }); else select(p, true); })); });
			if (!items.length) list.appendChild(el('div', 'tc-empty', 'Ничего не нашлось. Можно ввести координаты, например: -1628 140'));
			if (!items.length && !EMBED) list.appendChild(row('Добавить своё место', 'Мы проверим, и его увидят все', 'flag', function () { showForm(); }));
		}
		body.appendChild(list);
		var foot = el('div', 'tc-foot'), day = new Date(conf.last_rendertime * 1000);
		foot.appendChild(document.createTextNode('Карта обновлена ' + day.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' }) + '. '));
		body.appendChild(foot);
	}
	function coordsForm() {
		var f = el('form', 'tc-go'), x = el('input'), z = el('input'), b = el('button', 'tc-main', 'Перейти'), err = el('div', 'tc-err');
		[[x, 'X'], [z, 'Z']].forEach(function (i) { i[0].placeholder = i[1]; i[0].setAttribute('aria-label', 'Координата ' + i[1]); i[0].autocomplete = 'off'; f.appendChild(i[0]); });
		err.setAttribute('role', 'alert'); f.appendChild(b); f.appendChild(err);
		f.addEventListener('submit', function (e) {
			e.preventDefault();
			var c = parseCoords(x.value) || parseCoords(x.value + ' ' + z.value);
			if (!c) { err.textContent = 'Впишите два числа, например 100 и -200'; return; }
			if (outside(c)) { err.textContent = 'На карте только до 10 000 блоков от центра'; return; }
			document.activeElement.blur(); showPoint(c.x, c.z, true, true, c.y);
		});
		return f;
	}

	/* ---------- Своё место ---------- */
	function mine() { try { return JSON.parse(localStorage.getItem(MINE)) || []; } catch (e) { return []; } }
	function saveMine(list) { try { localStorage.setItem(MINE, JSON.stringify(list)); } catch (e) {} }
	function forget(id) {
		saveMine(mine().filter(function (p) { return p.id !== id; }));
		places = places.filter(function (p) { if (p.id === id) p.marker.remove(); return p.id !== id; });
	}
	function formAt(c, move) {
		draft.x = Math.round(c.x); draft.y = c.y === undefined ? 64 : c.y; draft.z = Math.round(c.z);
		var at = ll(draft.x, draft.y, draft.z);
		if (pointMarker) pointMarker.remove();
		pointMarker = pin(at, function (w) { if (form) form.pick(w); }); if (move) go(at, Math.max(map.getZoom(), level(-3))); else reveal(at);
	}
	function showForm(c) {
		clearExtras(); body.textContent = ''; panel.classList.remove('is-list');
		if (!draft.kind) { draft.kind = 'build'; draft.icon = 'house'; }
		var f = form = el('form', 'tc-card tc-form'), err = el('div', 'tc-err'), send = el('button', 'tc-main', 'Отправить'), place;
		f.noValidate = true;
		f.appendChild(head('Своё место на карте'));
		function field(label, key, max, tag) {
			var l = el('label', '', label), i = el(tag || 'input'); i.maxLength = max; i.value = draft[key] || ''; i.autocomplete = 'off';
			i.addEventListener('input', function () { draft[key] = i.value; }); l.appendChild(i); f.appendChild(l); return i;
		}
		field('Название', 'name', 40).placeholder = 'Например, Маяк у моря';
		place = field('Координаты X Z', 'at', 90); place.placeholder = 'Нажмите на карту или впишите';
		place.addEventListener('input', function () { var p = parseCoords(place.value); if (p && !outside(p)) formAt(p, true); else { delete draft.x; if (pointMarker) { pointMarker.remove(); pointMarker = null; } } });
		f.pick = function (p) { formAt({ x: p.x, y: p.y === undefined ? 64 : Math.round(p.y), z: p.z }); draft.at = place.value = draft.x + ' ' + draft.z; };

		f.appendChild(el('span', 'tc-cap', 'Что это'));
		var kinds = el('div', 'tc-chips');
		['build', 'city', 'trade'].forEach(function (k) {
			var b = button('', KINDS[k], function () { draft.kind = k; Array.prototype.forEach.call(kinds.children, function (n) { n.setAttribute('aria-pressed', n === b); }); });
			b.setAttribute('aria-pressed', draft.kind === k); kinds.appendChild(b);
		});
		f.appendChild(kinds);
		f.appendChild(el('span', 'tc-cap', 'Значок'));
		f.appendChild(window.tcIconPicker(draft.icon, function (k) { draft.icon = k; }));
		var about = field('Пара слов о месте, можно не писать', 'text', 200, 'textarea'); about.rows = 3;
		if (!draft.nick) try { draft.nick = localStorage.getItem('tcMapNick') || ''; } catch (e) {}
		field('Ваш ник в игре', 'nick', 17).placeholder = 'Как в Minecraft';
		var trap = el('input', 'tc-trap'); trap.tabIndex = -1; trap.autocomplete = 'off'; trap.setAttribute('aria-hidden', 'true'); f.appendChild(trap);
		f.appendChild(el('p', 'tc-note', 'Мы проверим место, и его вместе с координатами увидят все.'));
		err.setAttribute('role', 'alert'); var foot = el('div', 'tc-send'); foot.appendChild(err); foot.appendChild(send); f.appendChild(foot);
		f.addEventListener('submit', function (e) {
			e.preventDefault(); if (send.disabled) return;
			err.textContent = (draft.name || '').trim().length < 3 ? 'Напишите название, хотя бы 3 буквы.' : draft.x === undefined ? 'Нажмите на карту или впишите координаты, например: 100 -200' :
				!/^\.?[A-Za-z0-9_]{3,16}$/.test((draft.nick || '').trim()) ? 'Проверьте ник: латинские буквы, цифры и _.' : '';
			if (err.textContent) return;
			var o = { name: draft.name.trim(), kind: draft.kind, icon: draft.icon, x: draft.x, y: draft.y, z: draft.z, text: (draft.text || '').trim(), nick: draft.nick.trim() };
			send.disabled = true; send.textContent = 'Отправляем…';
			fetch('/map-add.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ site: trap.value }, o)) })
				.then(function (r) { return r.json(); })
				.then(function (r) {
					if (!r.id) throw r;
					try { localStorage.setItem('tcMapNick', o.nick); } catch (e) {}
					var p = { id: r.id, name: o.name, kind: o.kind, icon: o.icon, x: o.x, y: o.y, z: o.z, text: o.text, rank: 0, zoom: -2, wait: true };
					saveMine(mine().concat(p)); draft = {}; places.unshift(addMarker(p));
					if (form === f) { input.value = ''; filter = ''; select(p, false); } else layout();
				})
				.catch(function (r) { err.textContent = r && r.error ? r.error : 'Не отправилось. Проверьте интернет и попробуйте ещё раз.'; send.disabled = false; send.textContent = 'Отправить'; });
		});
		body.appendChild(f); open(true); layout();
		if (c) f.pick(c); else if (draft.x !== undefined) formAt(draft); 
	}
	/* Свои заявки видны только в этом браузере, пока их не проверят */
	function loadMine() {
		var list = mine().filter(function (m) { return !places.some(function (p) { return p.id === m.id; }); });
		saveMine(list); if (!list.length) return;
		list.forEach(function (p) { p.wait = true; places.unshift(addMarker(p)); });
		fetch('/map-add.php?ids=' + list.map(function (p) { return p.id; }).join(',')).then(function (r) { return r.json(); }).then(function (r) {
			list.forEach(function (p) {
				var s = r.places[p.id];
				if (!s) forget(p.id); else if (s.status === 'no') p.reason = s.reason || 'не подошло'; else if (s.status === 'ok') p.wait = false;
			});
			if (!selected && !point && !form) showList(); else if (selected && list.indexOf(selected) >= 0) showCard(selected);
			layout();
		}).catch(function () {});
	}
	function showCard(o) {
		if (EMBED) return; // в админ-панели вместо карточки форма правки
		body.textContent = ''; panel.classList.remove('is-list');
		var card = el('div', 'tc-card'), facts = el('dl', 'tc-facts'), acts = el('div', 'tc-acts');
		card.appendChild(head(o.name, o.icon));
		if (o.reason) card.appendChild(el('p', 'tc-err', 'Не добавлено: ' + o.reason));
		else if (o.wait) card.appendChild(el('p', 'tc-note', 'Отправлено. Пока место видно только вам, после проверки его увидят все.'));
		if (o.text) card.appendChild(el('p', '', o.text));
		[['Координаты', xz(o.x, o.z)], ['В Незере', xz(Math.floor(o.x / 8), Math.floor(o.z / 8))], ['Где это', fromSpawn(o.x, o.z)]].forEach(function (f) {
			facts.appendChild(el('dt', '', f[0])); facts.appendChild(el('dd', '', f[1]));
		});
		if (o.by) { facts.appendChild(el('dt', '', 'От игрока')); facts.appendChild(el('dd', '', o.by)); }
		card.appendChild(facts);
		if (o.wiki) { var a = el('a', 'tc-main', 'Читать в вики'); a.href = WIKI + o.wiki; a.target = '_blank'; a.rel = 'noopener'; acts.appendChild(a); }
		if (o === selected && o.reason) acts.appendChild(button('tc-main', 'Убрать', function () { forget(o.id); closeCard(); }));
		if (o.add) acts.appendChild(button('tc-main', 'Добавить место здесь', o.add));
		if (!o.wait) {
			var url = site + '#' + o.link, phone = navigator.share && window.matchMedia('(hover: none)').matches;
			acts.appendChild(button(o.wiki || o.add ? '' : 'tc-main', phone ? 'Поделиться' : 'Скопировать ссылку', function () { if (phone) navigator.share({ title: o.name, url: url }).catch(function () {}); else copy(this, url); }));
		}
		if (!o.wiki) acts.appendChild(button('', 'Скопировать координаты', function () { copy(this, Math.round(o.x) + ' ' + Math.round(o.z)); }));
		if (ADMIN && o === selected && !o.wait) { var ed = el('a', '', 'Править'); ed.href = '/admin#edit=' + o.id; ed.target = '_top'; acts.appendChild(ed); }
		card.appendChild(acts);
		var close = places.filter(function (p) { return p !== o && !p.wait && Math.hypot(p.x - o.x, p.z - o.z) <= 2500; }).sort(function (a, b) { return Math.hypot(a.x - o.x, a.z - o.z) - Math.hypot(b.x - o.x, b.z - o.z); }).slice(0, 3);
		if (close.length) {
			var near = el('div', 'tc-near'); near.appendChild(el('h3', '', 'Рядом'));
			close.forEach(function (p) { near.appendChild(row(p.name, way(p.x - o.x, p.z - o.z), p.icon, function () { select(p, true); })); });
			card.appendChild(near);
		}
		body.appendChild(card); open(true); card.scrollTop = 0;
	}

	/* ---------- Метки ---------- */
	places.sort(function (a, b) { return a.rank - b.rank; });
	function addMarker(p) {
		p.at = ll(p.x, p.y, p.z);
		var html = '<div class="tc-slot">' + icon(p.icon, 24) + '</div>';
		p.marker = L.marker(p.at, { icon: L.divIcon({ className: 'tc-pin' + (p.wait ? ' is-wait' : '') + (p.hide ? ' is-hide' : ''), html: html, iconSize: [34, 34], iconAnchor: [17, 42] }), riseOnHover: true, keyboard: true });
		p.marker.on('add', function () {
			var e = p.marker.getElement();
			e.setAttribute('aria-label', p.name);
			if (!e.querySelector('.tc-label')) { e.appendChild(el('div', 'tc-label', p.name)); }
		});
		p.marker.on('click', function () {
			if (p.hidden && p.hidden.length && map.getZoom() < conf.maxZoom && selected !== p) {
				var b = L.latLngBounds([p.at].concat(p.hidden.map(function (h) { return h.at; })));
				var pad = padding();
				map.fitBounds(b, { paddingTopLeft: [pad.left + 50, 70], paddingBottomRight: [50, pad.bottom + 60], maxZoom: level(-1) });
			} else if (EMBED) { if (p !== selected) tell('place', { id: p.id }); } // выбирает админ-панель: там может быть несохранённая правка
			else select(p, false);
		});
		p.marker.on('dragend', function () { moved(world(p.marker.getLatLng())); });
		return p;
	}
	/* Метка едет туда, куда её бросили, и остаётся там. Отмена правки возвращает её домой (goHome) */
	function put(p, c) { p.x = c.x; p.y = c.y; p.z = c.z; p.at = ll(c.x, c.y, c.z); p.marker.setLatLng(p.at); }
	function goHome(p) { if (p && p.home) { put(p, p.home); delete p.home; } }
	function shift(c) {
		var p = selected; if (!p.home) p.home = { x: p.x, y: p.y, z: p.z };
		put(p, c); drawZone(p); layout();
	}
	function moved(w) {
		// не сразу: за броском браузер присылает ещё и щелчок
		setTimeout(function () {
			var out = Math.abs(w.x) > EDGE || Math.abs(w.z) > EDGE, c = { x: Math.round(w.x), y: 64, z: Math.round(w.z) };
			if (selected) { if (out) put(selected, selected); else shift(c); } else if (!out) showPoint(c.x, c.z, false);
			if (!out) tell('point', c);
		}, 0);
	}
	places.forEach(addMarker);
	function hits(a, b) { return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]; }
	/* Тесные метки прячем за главной с числом «+3», подписи показываем, только если они не налезают */
	function layout() {
		var shown = found(), kept = [];
		if (selected) { shown = shown.filter(function (p) { return p !== selected; }); shown.unshift(selected); }
		places.forEach(function (p) { if (shown.indexOf(p) < 0) p.marker.remove(); });
		shown.forEach(function (p) {
			p.px = map.latLngToLayerPoint(p.at); p.hidden = [];
			var host = null;
			kept.forEach(function (k) { if (!host && Math.abs(k.px.x - p.px.x) < 42 && Math.abs(k.px.y - p.px.y) < 48) host = k; });
			if (host) { host.hidden.push(p); p.marker.remove(); } else { kept.push(p); p.marker.addTo(map); }
		});
		// ширину подписей меряем один раз и до правок, иначе браузер пересчитывает страницу на каждой метке
		kept.forEach(function (p) { if (!p.wide) p.wide = p.marker.getElement().querySelector('.tc-label').offsetWidth; });
		var boxes = kept.map(function (p) { return [p.px.x - 21, p.px.y - 46, p.px.x + 21, p.px.y - 1]; });
		kept.forEach(function (p) {
			var e = p.marker.getElement(), label = e.querySelector('.tc-label'), w = p.wide / 2 + 3, more = e.querySelector('.tc-more');
			var box = [p.px.x - w, p.px.y, p.px.x + w, p.px.y + 23], busy = boxes.some(function (b) { return hits(b, box); });
			e.classList.toggle('no-label', busy); e.classList.toggle('is-on', p === selected);
			p.marker.setZIndexOffset(p === selected ? 5000 : 0);
			if (!busy) boxes.push(box);
			if (more) more.remove();
			if (p.hidden.length) e.appendChild(el('div', 'tc-more', '+' + p.hidden.length));
			if (EMBED && p.marker.dragging) p.marker.dragging[p === selected ? 'enable' : 'disable']();
		});
	}

	/* ---------- Переходы ---------- */
	function padding() {
		var r = panel.getBoundingClientRect(), on = panel.classList.contains('is-open');
		return narrow.matches ? { left: 0, bottom: on ? r.height + 8 : 60 } : { left: on ? r.right : 0, bottom: 0 };
	}
	function go(latlng, zoom, animate) {
		var pad = padding(), c = map.project(latlng, zoom).add([-pad.left / 2, pad.bottom / 2 - (narrow.matches ? 0 : 10)]);
		moving = true; map.setView(map.unproject(c, zoom), zoom, { animate: animate !== false }); 
	}
	function clearExtras() {
		if (pointMarker) { pointMarker.remove(); pointMarker = null; } if (zone) { zone.remove(); zone = null; }
		goHome(selected); point = null; selected = null; form = null;
	}
	function select(p, fly, animate) {
		clearExtras(); selected = p; p.link = p.id; showCard(p);
		drawZone(p);
		layout(); say('#' + p.id);
		if (fly || !map.getBounds().contains(p.at)) go(p.at, level(p.zoom), animate); else reveal(p.at);
	}
	function drawZone(p) {
		if (zone) { zone.remove(); zone = null; } if (!p.radius) return;
		var ring = []; for (var i = 0; i < 72; i++) ring.push(ll(p.x + p.radius * Math.cos(i * Math.PI / 36), p.y, p.z + p.radius * Math.sin(i * Math.PI / 36)));
		zone = L.polygon(ring, { color: '#f2c14e', weight: 3, dashArray: '9 7', fillOpacity: .13, interactive: false }).addTo(map);
	}
	/* Метку не должна закрывать открывшаяся карточка */
	function reveal(at) {
		var q = map.latLngToContainerPoint(at), pad = padding(), size = map.getSize();
		if (q.x < pad.left + 40 || q.y > size.y - pad.bottom - 30 || q.y < 50 || q.x > size.x - 40) go(at, map.getZoom());
	}
	function pin(at, drag) {
		var m = L.marker(at, { icon: L.divIcon({ className: 'tc-point', html: icon('pin', 32), iconSize: [32, 32], iconAnchor: [16, 32] }), interactive: !!drag, draggable: !!drag, zIndexOffset: 6000 }).addTo(map);
		if (drag) m.on('dragend', function () { var w = world(m.getLatLng()); setTimeout(function () { drag(w); }, 0); });
		return m;
	}
	function showPoint(x, z, fly, animate, y) {
		clearExtras(); x = Math.round(x); z = Math.round(z); point = { x: x, z: z };
		if (y === undefined) y = 64;
		var at = ll(x, y, z);
		pointMarker = pin(at, EMBED && moved);
		showCard({ name: 'Точка на карте', icon: 'pin', x: x, z: z, link: 'point/' + x + '/' + z, add: function () { showForm({ x: x, y: y, z: z }); } });
		layout(); say('#point/' + x + '/' + z);
		if (fly) go(at, level(-2), animate); else reveal(at);
	}
	function viewHash() {
		var p = world(map.getCenter());
		return '#/' + Math.round(p.x) + '/64/' + Math.round(p.z) + '/' + (map.getZoom() === conf.maxZoom ? 'max' : map.getZoom() - conf.maxZoom);
	}
	/* Адрес страницы меняет родительское окно: само оно карту не двигает (см. Online Map.md, «Ловушка») */
	function say(hash) { hashLock = hash; parent.postMessage({ tcMap: 'hash', hash: hash }, location.origin); }
	function route(hash, animate) {
		var m, p;
		try { hash = decodeURIComponent(hash); } catch (e) { hash = ''; }
		if ((m = /^#\/(-?\d{1,6})\/(-?\d{1,4})\/(-?\d{1,6})\/(-\d{1,2}|max|min)(?:\/|$)/.exec(hash))) {
			clearExtras(); showList(); map.setView(ll(clamp(+m[1]), 64, clamp(+m[3])), level(m[4]), { animate: animate }); layout(); return true;
		}
		if ((m = /^#point\/(-?\d{1,5})\/(-?\d{1,5})$/.exec(hash))) { showPoint(clamp(+m[1]), clamp(+m[2]), true, animate); return true; }
		p = places.filter(function (q) { return '#' + q.id === hash; })[0];
		if (p) { select(p, true, animate); return true; }
		return false;
	}

	/* ---------- Управление ---------- */
	/* Куски карты: на телефоне Leaflet ждал, пока отпустят палец, и показывал пустоту. Грузим на ходу и держим запас вокруг */
	map.eachLayer(function (l) { if (l instanceof L.TileLayer) { l.options.updateWhenIdle = false; l.options.keepBuffer = 4; } });
	Array.prototype.forEach.call(document.querySelectorAll('.leaflet-control-zoom'), function (z) { z.remove(); });
	map.eachLayer(function (l) { if (l instanceof L.Marker && l.options.icon && /markers\//.test(l.options.icon.options.iconUrl || '')) l.remove(); });
	L.control.zoom({ position: 'bottomright', zoomInTitle: 'Приблизить', zoomOutTitle: 'Отдалить' }).addTo(map);
	var Home = L.Control.extend({
		options: { position: 'bottomright' },
		onAdd: function () {
			var box = L.DomUtil.create('div', 'leaflet-bar tc-home'), a = L.DomUtil.create('a', '', box);
			a.href = '#'; a.title = 'К спавну'; a.setAttribute('role', 'button'); a.setAttribute('aria-label', 'К спавну');
			a.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 3 2 12h3v8h5v-6h4v6h5v-8h3z"/></svg>';
			L.DomEvent.disableClickPropagation(box);
			L.DomEvent.on(a, 'click', function (e) { L.DomEvent.preventDefault(e); if (selected || point || form) closeCard(); go(ll(300, 66, -690), level(-3)); layout(); });
			return box;
		}
	});
	map.addControl(new Home());

	var coords = el('div', 'tc-coords'); document.body.appendChild(coords);
	var under = el('b'), nether = el('span'), mouse = null; coords.appendChild(under); coords.appendChild(nether);
	/* Мышь шлёт события чаще, чем рисуется экран: пишем координаты раз в кадр */
	map.on('mousemove', function (e) {
		if (!mouse) requestAnimationFrame(function () {
			var p = mouse && world(mouse); mouse = null; if (!p) return;
			var out = Math.abs(p.x) > EDGE || Math.abs(p.z) > EDGE; coords.hidden = out; if (out) return;
			under.textContent = xz(p.x, p.z); nether.textContent = 'Незер ' + xz(Math.floor(p.x / 8), Math.floor(p.z / 8));
		});
		mouse = e.latlng;
	});
	map.on('mouseout', function () { mouse = null; coords.hidden = true; }); coords.hidden = true;

	/* Щелчок мышью показывает координаты точки, на телефоне это долгое нажатие, а касание закрывает карточку */
	var clickTimer = null;
	function pointAt(e) {
		var p = world(e.latlng); if (Math.abs(p.x) > EDGE || Math.abs(p.z) > EDGE) return;
		if (form) form.pick(p); else if (EMBED) moved(p); else showPoint(p.x, p.z, false);
	}
	map.on('click', function (e) {
		clearTimeout(clickTimer);
		var touch = e.originalEvent.pointerType ? e.originalEvent.pointerType === 'touch' : window.matchMedia('(hover: none)').matches;
		clickTimer = setTimeout(function () {
			if (form || EMBED) pointAt(e); // в админ-панели щелчок всегда ставит точку
			else if (selected || point) closeCard(); // мимо карточки или поиска: закрыть, не целясь в крестик
			else if (listOpen) closeList();
			else if (!touch) pointAt(e);
		}, 260);
	});
	map.on('dblclick', function () { clearTimeout(clickTimer); });
	map.on('contextmenu', function (e) { clearTimeout(clickTimer); pointAt(e); });

	map.on('zoomend resize', layout);
	map.on('moveend', function () {
		var c = map.getCenter(), p = world(c);
		if (Math.abs(p.x) > EDGE + 100 || Math.abs(p.z) > EDGE + 100) { map.panTo(ll(clamp(p.x), 64, clamp(p.z))); return; }
		if (moving) { moving = false; return; }
		if (!selected && !point) say(viewHash());
	});

	input.addEventListener('input', function () { showList(); layout(); });
	/* Стрелками по списку, Enter открывает первое */
	panel.addEventListener('keydown', function (e) {
		var rows = Array.prototype.slice.call(body.querySelectorAll('.tc-list .tc-row')), i = rows.indexOf(document.activeElement);
		if (e.key === 'Enter' && e.target === input && rows[0]) { e.preventDefault(); rows[0].click(); }
		else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (e.target === input || i >= 0)) { e.preventDefault(); (rows[i + (e.key === 'ArrowDown' ? 1 : -1)] || input).focus(); }
	});
	document.addEventListener('keydown', function (e) {
		if (e.key === 'Escape') { if (selected || point || form) closeCard(); else if (listOpen) closeList(); }
		else if (e.key === '/' && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) { e.preventDefault(); openList(true); }
	});
	window.addEventListener('message', function (e) {
		if (e.origin !== location.origin || e.source !== parent || !e.data || e.data.tcMap !== 'go' || e.data.hash === hashLock) return;
		route(e.data.hash, true);
	});

	/* Для админ-панели: показать свежие места без перезагрузки карты, подвести к месту или точке */
	if (EMBED) var api = window.tcMap = {
		set: function (list) {
			var id = selected && selected.id;
			places.forEach(function (p) { p.marker.remove(); });
			places = list.map(function (p) { return addMarker(Object.assign({}, p)); }).sort(function (a, b) { return a.rank - b.rank; });
			if (id) { selected = null; places.forEach(function (p) { if (p.id === id) selected = p; }); if (selected) selected.link = id; else clearExtras(); }
			if (panel.classList.contains('is-list')) showList(); layout();
		},
		go: function (id) { places.forEach(function (p) { if (p.id === id) select(p, true); }); },
		point: function (x, z, fly) { showPoint(x, z, fly); },
		move: function (x, z) { if (selected) shift({ x: x, y: 64, z: z }); else showPoint(x, z, false); },
		clear: function () { clearExtras(); layout(); },
		/* Снимок карты вокруг точки для фото места: ждём картинки карты и рисуем их на холст */
		shot: function (x, y, z, done) {
			var W = 1120, H = 630, size = map.getSize(), k = Math.max(W / size.x, H / size.y), n = 0;
			map.setView(ll(x, y, z), conf.maxZoom - 1, { animate: false });
			(function wait() {
				var tiles = Array.prototype.slice.call(document.querySelectorAll('.leaflet-tile-pane img.leaflet-tile'));
				if (n++ < 60 && (n < 4 || !tiles.length || tiles.some(function (t) { return !t.complete; }))) return setTimeout(wait, 150);
				var c = document.createElement('canvas'), g = c.getContext('2d'), o = map.getContainer().getBoundingClientRect(); c.width = W; c.height = H; g.fillStyle = '#1a1a1a'; g.fillRect(0, 0, W, H);
				var dx = (W - size.x * k) / 2, dy = (H - size.y * k) / 2;
				tiles.forEach(function (t) { if (!t.naturalWidth) return; var r = t.getBoundingClientRect(); g.drawImage(t, Math.round(dx + (r.left - o.left) * k), Math.round(dy + (r.top - o.top) * k), Math.ceil(r.width * k), Math.ceil(r.height * k)); });
				done(c);
			})();
		}
	};
	/* Команды панели выполняем от имени самой карты: иначе Overviewer пишет положение в адрес панели, и карта пропадает (Online Map.md, «Ловушка») */
	if (EMBED) Object.keys(api).forEach(function (k) { var f = api[k]; api[k] = function () { var a = arguments; setTimeout(function () { f.apply(null, a); }, 0); }; });

	if (!EMBED) loadMine(); showList(); open(false);
	if (!route(window.TC_MAP.hash || '', false)) { go(ll(START.x, 67, START.z), level(START_ZOOM), false); layout(); }
	parent.postMessage({ tcMap: 'ready' }, location.origin); tell('ready');
})();
