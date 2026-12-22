/* Интерфейс онлайн-карты TotemCraft. Работает ВНУТРИ окна карты (iframe /livemap/), подключает его map.php.
   Файлы Overviewer не правим: ежедневная дорисовка переписывает их заново. */
(function () {
	'use strict';
	var map = overviewer.map, conf = overviewerConfig.tilesets[0];
	var places = window.TC_MAP.places, site = window.TC_MAP.site, WIKI = 'https://wiki.totemcraft.net';
	var EDGE = 10000, START = { x: 333, z: -777 }, START_ZOOM = -7;
	var KINDS = { start: 'Спавн', city: 'Город', build: 'Постройка', trade: 'Торговля' };
	var FILTERS = [['', 'Все'], ['city', 'Города'], ['build', 'Постройки'], ['trade', 'Торговля']];
	var narrow = window.matchMedia('(max-width: 700px)');
	var filter = '', selected = null, point = null, pointMarker = null, zone = null, hashLock = '', moving = false;

	/* ---------- Значки: рисунки по клеткам ---------- */
	var COLORS = { w: '#ece9e0', g: '#9b9da0', d: '#5a5d63', b: '#9a6533', n: '#5f3c1c', y: '#f2c14e', o: '#cf8a24', r: '#c8483d', e: '#45c872', E: '#23814a', p: '#f4adc8', P: '#d9779f', v: '#a75be8', V: '#5d2b95', k: '#17181a', s: '#5aa0e6', S: '#2f6cab' };
	var ART = {
		ship: ['....b.....', '..wwbww...', '.wwwbwww..', '.wwwbwwww.', '.wwwbwwww.', '....b.....', 'nbbbbbbbbn', '.nbbbbbbn.', '..nnnnnn..', 'ss.ss.ss.s'],
		house: ['....rr....', '...rrrr...', '..rrrrrr..', '.rrrrrrrr.', 'rrwwwwwwrr', '..wswwsw..', '..wwwwww..', '..wwnnww..', '..wwnnww..', '..wwnnww..'],
		portal: ['.kkkkkkkk.', '.kvvVvvVk.', '.kvVvvVvk.', '.kVvvVvvk.', '.kvvVvvVk.', '.kvVvvVvk.', '.kVvvVvvk.', '.kvvVvvVk.', '.kvVvvVvk.', '.kkkkkkkk.'],
		swords: ['w........w', 'ww......ww', '.ww....ww.', '..ww..ww..', '...wwww...', '....ww....', 'y..wwww..y', '.yww..wwy.', '..yy..yy..', '.b.y..y.b.'],
		church: ['....y.....', '...yyy....', '....y.....', '...ddd....', '..ddddd...', '..wwwww...', '..wswwnnnn', '..wwwnnnnn', '..wnwwwsww', '..wnwwwwww'],
		castle: ['w.w....w.w', 'www....www', 'wkw....wkw', 'www.ww.www', 'wwwwwwwwww', 'gwwwwwwwwg', 'gwwwnnwwwg', 'gwwnnnnwwg', 'gwwnnnnwwg', 'gwwnnnnwwg'],
		clock: ['....dd....', '...dddd...', '..dddddd..', '..gggggg..', '..gwwkwg..', '..gwkkwg..', '..gwwwwg..', '..gggggg..', '..ggnngg..', '..ggnngg..'],
		wheat: ['.y..y..y..', 'yoyyoyyoy.', '.y..y..y..', 'yoyyoyyoy.', '.y..y..y..', '.e..e..e..', '.ee.ee.ee.', '.e..e..e..', 'bbbbbbbbbb', 'nnnnnnnnnn'],
		fish: ['..........', '...SSSS..s', '..ssssss.s', '.sssssssss', 'sksssssss.', 'ssssssssss', '.wwwwsss.s', '..wwww...s', '..........'],
		emerald: ['...eeee...', '..eewweE..', '.eewweeeE.', '.eeweeeeE.', '.eeeeeeeE.', '.eeeeeeEE.', '.eeeeeeEE.', '..eeeeEE..', '...EEEE...'],
		gold: ['..........', '..yyyyyy..', '.yywwyyyo.', '.ywyyyyyoo', 'yyyyyyyyoo', 'yyyyyyyyoo', 'oooooooooo', '.ooooooooo', '..........'],
		cherry: ['..pp..pp..', '.pppppppp.', '.ppPppPpp.', '..ppyypp..', 'pppyyyyppp', 'ppPyyyyPpp', '.pppyyppp.', '..pPppPp..', '.pppppppp.', '..pp..pp..'],
		torii: ['rrrrrrrrrr', '.rrrrrrrr.', '..k....k..', '.rrrrrrrr.', '..r....r..', '..r....r..', '..r....r..', '..r....r..', '..r....r..', '.kk....kk.'],
		statue: ['....gg....', '....gg....', 'w..gggg..w', 'ww.gggg.ww', 'wwwggggwww', '.wwggggww.', '...gggg...', '...gggg...', '..dddddd..', '.dddddddd.'],
		island: ['..ee.ee...', '.eeEeEee..', '.e.Enn.e..', '....nn....', '....nn....', '...ynn....', '..yyyyyy..', '.yyyyyyyy.', 'ssyyyyyyss', '.ssssssss.'],
		snow: ['...oooo...', '..oookoo..', '..okookk..', '...wwww...', '...wwww...', '.n.wwww.n.', '..nwwwwn..', '..wwwwww..', '..wwwwww..', '..wwwwww..'],
		book: ['..........', '.rrrr.rrrr', '.rwwwrwwwr', '.rwgwrwgwr', '.rwwwrwwwr', '.rwgwrwgwr', '.rwwwrwwwr', '.rwwwrwwwr', '.rrrrrrrrr', '..........'],
		fire: ['....r.....', '....rr....', '..r.rrr...', '..rrror...', '.rrroorr..', '.rrooorr..', '.rrooyor..', '.rroyyor..', '..rryyrr..', '...rrrr...'],
		pit: ['..gggggg..', '.gddddddg.', 'gddkkkkddg', 'gdkkkkkkdg', 'gdkkkkkkdg', 'gdkkkkkkdg', 'gdkkkkkkdg', 'gddkkkkddg', '.gddddddg.', '..gggggg..'],
		pin: ['..rrrrrr..', '.rrrrrrrr.', '.rrwwwwrr.', '.rrwwwwrr.', '.rrwwwwrr.', '.rrrrrrrr.', '..rrrrrr..', '...rrrr...', '....rr....', '....rr....']
	};
	function icon(name, size) {
		var rows = ART[name] || ART.house, out = '';
		rows.forEach(function (row, y) {
			for (var x = 0; x < row.length; x++) {
				var c = row[x], n = 1;
				if (c === '.') continue;
				while (row[x + n] === c) n++;
				out += '<rect x="' + x + '" y="' + y + '" width="' + n + '" height="1" fill="' + COLORS[c] + '"/>';
				x += n - 1;
			}
		});
		return '<svg width="' + size + '" height="' + size + '" viewBox="0 ' + (rows.length - 10) / 2 + ' 10 10" shape-rendering="crispEdges" aria-hidden="true">' + out + '</svg>';
	}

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
	function fromSpawn(x, z, short) {
		var dx = x - START.x, dz = z - START.z, d = Math.round(Math.sqrt(dx * dx + dz * dz) / 10) * 10;
		if (d < 30) return 'у спавна';
		var side = ['северу', 'северо-востоку', 'востоку', 'юго-востоку', 'югу', 'юго-западу', 'западу', 'северо-западу'];
		return blocks(d) + ' к ' + side[(Math.round(Math.atan2(dx, -dz) / (Math.PI / 4)) + 8) % 8] + (short ? '' : ' от спавна');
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

	/* ---------- Панель ---------- */
	var panel = el('section', 'tc-panel'), top = el('div', 'tc-top'), body = el('div', 'tc-body');
	panel.setAttribute('aria-label', 'Места на карте');
	var input = el('input'); input.type = 'search'; input.placeholder = 'Место или координаты'; input.autocomplete = 'off'; input.setAttribute('aria-label', 'Найти место или координаты');
	var toggle = button('', '', function () { open(!panel.classList.contains('is-open')); });
	toggle.innerHTML = '<svg class="tc-arrow" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.5" d="m5 9 7 7 7-7"/></svg>';
	top.appendChild(input); top.appendChild(toggle); panel.appendChild(top); panel.appendChild(body); document.body.appendChild(panel);
	L.DomEvent.disableClickPropagation(panel); L.DomEvent.disableScrollPropagation(panel);

	function open(yes) {
		panel.classList.toggle('is-open', yes); document.body.classList.toggle('tc-open', yes);
		toggle.setAttribute('aria-expanded', yes); toggle.setAttribute('aria-label', yes ? 'Свернуть список' : 'Показать список');
	}
	function parseCoords(s) {
		var m = s.replace(/−/g, '-').match(/^[\sxх:=]*(-?\d{1,6})[\s,;/]+(?:[yу:=\s]*(-?\d{1,4})[\s,;/]+)?[zз:=\s]*(-?\d{1,6})\s*$/i);
		return m ? { x: +m[1], z: +m[3] } : null;
	}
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
		body.textContent = '';
		var chips = el('div', 'tc-chips');
		FILTERS.forEach(function (f) {
			var b = button('', f[1], function () { filter = f[0]; showList(); layout(); });
			b.setAttribute('aria-pressed', filter === f[0]); chips.appendChild(b);
		});
		body.appendChild(chips);
		var list = el('div', 'tc-list'), c = parseCoords(input.value), items = found();
		if (c) {
			if (Math.abs(c.x) > EDGE || Math.abs(c.z) > EDGE) list.appendChild(el('div', 'tc-empty', 'На карте только центр мира: до 10 000 блоков в каждую сторону.'));
			else list.appendChild(row('Перейти к ' + xz(c.x, c.z), fromSpawn(c.x, c.z), 'pin', function () { showPoint(c.x, c.z, true); }));
		} else {
			items.forEach(function (p) { list.appendChild(row(p.name, p.kind === 'start' ? 'Здесь появляются новички' : KINDS[p.kind] + ', ' + fromSpawn(p.x, p.z, true), p.icon, function () { select(p, true); })); });
			if (!items.length) list.appendChild(el('div', 'tc-empty', 'Ничего не нашлось. Можно ввести координаты, например: -1628 140'));
		}
		body.appendChild(list);
		var foot = el('div', 'tc-foot'), day = new Date(conf.last_rendertime * 1000);
		foot.appendChild(document.createTextNode('Карта обновлена ' + day.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' }) + '. '));
		var a = el('a', '', 'Добавить своё место'); a.href = WIKI + '/locations/how-to-create'; a.target = '_blank'; a.rel = 'noopener'; foot.appendChild(a);
		body.appendChild(foot);
	}
	function showCard(o) {
		body.textContent = '';
		var card = el('div', 'tc-card'), head = el('div', 'tc-card-head'), facts = el('dl', 'tc-facts'), acts = el('div', 'tc-acts');
		card.appendChild(button('tc-back', '← Все места', function () { deselect(); open(true); }));
		head.innerHTML = icon(o.icon, 40); head.appendChild(el('h2', '', o.name)); card.appendChild(head);
		if (o.text) card.appendChild(el('p', '', o.text));
		[['Координаты', xz(o.x, o.z)], ['В Незере', xz(Math.floor(o.x / 8), Math.floor(o.z / 8))], ['Где это', fromSpawn(o.x, o.z)]].forEach(function (f) {
			facts.appendChild(el('dt', '', f[0])); facts.appendChild(el('dd', '', f[1]));
		});
		card.appendChild(facts);
		if (o.wiki) { var a = el('a', 'tc-main', 'Читать в вики'); a.href = WIKI + o.wiki; a.target = '_blank'; a.rel = 'noopener'; acts.appendChild(a); }
		acts.appendChild(button(o.wiki ? '' : 'tc-main', 'Скопировать ссылку', function () { copy(this, site + '#' + o.link); }));
		if (!o.wiki) acts.appendChild(button('', 'Скопировать координаты', function () { copy(this, Math.round(o.x) + ' ' + Math.round(o.z)); }));
		card.appendChild(acts); body.appendChild(card); open(true); card.scrollTop = 0;
	}

	/* ---------- Метки ---------- */
	places.sort(function (a, b) { return a.rank - b.rank; });
	places.forEach(function (p) {
		p.at = ll(p.x, p.y, p.z);
		var html = '<div class="tc-slot">' + icon(p.icon, 24) + '</div>';
		p.marker = L.marker(p.at, { icon: L.divIcon({ className: 'tc-pin', html: html, iconSize: [34, 34], iconAnchor: [17, 42] }), riseOnHover: true, keyboard: true });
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
			} else select(p, false);
		});
	});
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
		var boxes = kept.map(function (p) { return [p.px.x - 21, p.px.y - 46, p.px.x + 21, p.px.y - 1]; });
		kept.forEach(function (p) {
			var e = p.marker.getElement(), label = e.querySelector('.tc-label'), w = label.offsetWidth / 2 + 3, more = e.querySelector('.tc-more');
			var box = [p.px.x - w, p.px.y, p.px.x + w, p.px.y + 23], busy = boxes.some(function (b) { return hits(b, box); });
			e.classList.toggle('no-label', busy); e.classList.toggle('is-on', p === selected);
			p.marker.setZIndexOffset(p === selected ? 5000 : 0);
			if (!busy) boxes.push(box);
			if (more) more.remove();
			if (p.hidden.length) e.appendChild(el('div', 'tc-more', '+' + p.hidden.length));
		});
	}

	/* ---------- Переходы ---------- */
	function padding() {
		var r = panel.getBoundingClientRect(), on = panel.classList.contains('is-open');
		return narrow.matches ? { left: 0, bottom: on ? r.height + 8 : 60 } : { left: on ? r.width + 12 : 0, bottom: 0 };
	}
	function go(latlng, zoom, animate) {
		var pad = padding(), c = map.project(latlng, zoom).add([-pad.left / 2, pad.bottom / 2 - (narrow.matches ? 0 : 10)]);
		moving = true; map.setView(map.unproject(c, zoom), zoom, { animate: animate !== false }); 
	}
	function clearExtras() {
		if (pointMarker) { pointMarker.remove(); pointMarker = null; } if (zone) { zone.remove(); zone = null; }
		point = null; selected = null;
	}
	function select(p, fly, animate) {
		clearExtras(); selected = p; p.link = p.id; showCard(p);
		if (p.radius) {
			var ring = []; for (var i = 0; i < 72; i++) ring.push(ll(p.x + p.radius * Math.cos(i * Math.PI / 36), p.y, p.z + p.radius * Math.sin(i * Math.PI / 36)));
			zone = L.polygon(ring, { color: '#f2c14e', weight: 3, dashArray: '9 7', fillOpacity: .13, interactive: false }).addTo(map);
		}
		layout(); say('#' + p.id);
		if (fly || !map.getBounds().contains(p.at)) go(p.at, level(p.zoom), animate); else reveal(p.at);
	}
	/* Метку не должна закрывать открывшаяся карточка */
	function reveal(at) {
		var q = map.latLngToContainerPoint(at), pad = padding(), size = map.getSize();
		if (q.x < pad.left + 40 || q.y > size.y - pad.bottom - 30 || q.y < 50 || q.x > size.x - 40) go(at, map.getZoom());
	}
	function showPoint(x, z, fly, animate) {
		clearExtras(); x = Math.round(x); z = Math.round(z); point = { x: x, z: z };
		var at = ll(x, 64, z);
		pointMarker = L.marker(at, { icon: L.divIcon({ className: 'tc-point', html: icon('pin', 32), iconSize: [32, 32], iconAnchor: [16, 32] }), interactive: false, zIndexOffset: 6000 }).addTo(map);
		showCard({ name: 'Точка на карте', icon: 'pin', x: x, z: z, link: 'point/' + x + '/' + z });
		layout(); say('#point/' + x + '/' + z);
		if (fly) go(at, level(-2), animate); else reveal(at);
	}
	function deselect() { clearExtras(); showList(); layout(); say(viewHash()); }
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
			L.DomEvent.on(a, 'click', function (e) { L.DomEvent.preventDefault(e); clearExtras(); showList(); go(ll(300, 66, -690), level(-3)); layout(); });
			return box;
		}
	});
	map.addControl(new Home());

	var coords = el('div', 'tc-coords'); document.body.appendChild(coords);
	map.on('mousemove', function (e) {
		var p = world(e.latlng);
		if (Math.abs(p.x) > EDGE || Math.abs(p.z) > EDGE) { coords.textContent = ''; return; }
		coords.textContent = xz(p.x, p.z);
		coords.appendChild(el('span', '', 'Незер ' + xz(Math.floor(p.x / 8), Math.floor(p.z / 8))));
	});
	map.on('mouseout', function () { coords.textContent = ''; });

	/* Щелчок мышью показывает координаты точки, на телефоне это долгое нажатие, а касание закрывает карточку */
	var clickTimer = null;
	function pointAt(e) { var p = world(e.latlng); if (Math.abs(p.x) <= EDGE && Math.abs(p.z) <= EDGE) showPoint(p.x, p.z, false); }
	map.on('click', function (e) {
		clearTimeout(clickTimer);
		var touch = e.originalEvent.pointerType ? e.originalEvent.pointerType === 'touch' : window.matchMedia('(hover: none)').matches;
		clickTimer = setTimeout(function () {
			if (selected || point) { deselect(); if (narrow.matches) open(false); }
			else if (narrow.matches && panel.classList.contains('is-open')) open(false);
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

	input.addEventListener('focus', function () { if (selected || point) deselect(); open(true); });
	input.addEventListener('input', function () { clearExtras(); showList(); layout(); open(true); });
	input.addEventListener('keydown', function (e) {
		if (e.key === 'Enter') { var first = body.querySelector('.tc-row'); if (first) { first.click(); input.blur(); } }
	});
	document.addEventListener('keydown', function (e) {
		if (e.key !== 'Escape') return;
		if (selected || point) deselect(); else if (input.value) { input.value = ''; showList(); layout(); }
	});
	window.addEventListener('message', function (e) {
		if (e.origin !== location.origin || e.source !== parent || !e.data || e.data.tcMap !== 'go' || e.data.hash === hashLock) return;
		route(e.data.hash, true);
	});

	showList(); open(!narrow.matches);
	if (!route(window.TC_MAP.hash || '', false)) { go(ll(START.x, 67, START.z), level(START_ZOOM), false); layout(); }
	parent.postMessage({ tcMap: 'ready' }, location.origin);
})();
