<!doctype html>
<html lang="ru-RU">
<head>
<title>TotemCraft - Онлайн-карта</title>
<meta charset="utf-8">
<meta name="description" content="Онлайн-карта мира TotemCraft: изометрическая карта обычного мира, обновляется раз в сутки.">
<meta name="keywords" content="minecraft, server, карта, онлайн-карта, ванильный, сервер, майнкрафт, totemcraft">
<?php include 'lib/module/sys-meta.php';?>
<meta property="og:title" content="TotemCraft - Онлайн-карта" />
<meta property="og:description" content="Онлайн-карта мира TotemCraft: изометрическая карта обычного мира, обновляется раз в сутки." />
<meta property="og:image" content="https://totemcraft.net/img/meta/mobile/1200.png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:url" content="https://totemcraft.net/map" />
<meta property="og:locale" content="ru_RU"/>
<meta property="og:type" content="website" />
<meta property="og:site_name" content="TotemCraft" />

<?php include 'lib/module/sys-css.php';?>
<?php include 'lib/module/sys-js.php';?>
<script data-cfasync="false">
/* На этой странице нет фона с частицами: без заглушки скрипт сайта пишет ошибку */
window.particlesJS = function () {};
</script>
<style>
/* Карта на весь экран под закреплённой шапкой сайта */
html, body { background: #1a1a1a; overflow: hidden; }
.tc-map-wrap {
	position: fixed;
	top: 72px;
	left: 0;
	right: 0;
	bottom: 0;
	background: #1a1a1a;
}
.tc-map-wrap iframe {
	display: block;
	width: 100%;
	height: 100%;
	border: 0;
	visibility: hidden;
}
.tc-map-wrap.is-ready iframe { visibility: visible; }
.tc-map-note {
	position: absolute;
	top: 50%;
	left: 0;
	right: 0;
	transform: translateY(-50%);
	padding: 0 24px;
	text-align: center;
	color: #fff;
	font: 16px/24px Roboto-Regular, Arial, sans-serif;
}
.tc-map-wrap.is-ready .tc-map-note { display: none; }
.tc-map-note button {
	display: none;
	margin-top: 16px;
	padding: 12px 24px;
	border: 0;
	border-radius: 24px;
	background: #fff;
	color: #1a1a1a;
	font: inherit;
	cursor: pointer;
}
.tc-map-wrap.is-failed .tc-map-note button { display: inline-block; }
.menu-btn-backtotop { display: none !important; }
</style>
</head>
<body>
<?php include 'lib/module/sys-php.php';?>
<div class="tc-map-wrap" id="tc-map">
	<iframe title="Онлайн-карта TotemCraft" allowfullscreen></iframe>
	<div class="tc-map-note" role="status">
		<div id="tc-map-text">Загружаем карту…</div>
		<button type="button" id="tc-map-retry">Попробовать ещё раз</button>
	</div>
</div>
<script data-cfasync="false">
(function () {
	'use strict';
	var SRC = '/livemap/';
	var TAIL = '/2025/totemcraft';           // мир и слой из config.py на игровом сервере
	var START_ZOOM = -7;                     // 0 = самый близкий вид, меньше = дальше
	var wrap = document.getElementById('tc-map');
	var frame = wrap.querySelector('iframe');
	var text = document.getElementById('tc-map-text');
	var timer = null;
	var attempt = 0;
	var currentHash = '';

	// Место из адреса вида #/x/y/z/масштаб. Всё лишнее отбрасываем: чужое имя мира роняет Overviewer.
	function readPlace() {
		var m = /^#\/(-?\d{1,6})\/(-?\d{1,4})\/(-?\d{1,6})\/(-\d{1,2}|max|min)(?:\/|$)/.exec(location.hash);
		return m ? { x: +m[1], y: +m[2], z: +m[3], zoom: m[4] } : null;
	}

	function fail() {
		clearTimeout(timer);
		wrap.className = 'tc-map-wrap is-failed';
		text.textContent = 'Карта сейчас недоступна. Попробуйте через несколько минут.';
	}

	function load() {
		var p = readPlace();
		clearTimeout(timer);
		wrap.className = 'tc-map-wrap';
		text.textContent = 'Загружаем карту…';
		attempt++;
		var hash = p ? '#/' + p.x + '/' + p.y + '/' + p.z + '/' + p.zoom + TAIL : '';
		frame.src = SRC + (attempt > 1 ? '?r=' + attempt : '') + hash;
		timer = setTimeout(fail, 30000);
	}

	// Выполняется внутри окна карты. Снаружи карту двигать нельзя: Overviewer меняет свой
	// адрес относительно того, кто его вызвал, и внутрь окна загрузилась бы вся страница сайта.
	function insideMap(startZoom, hasPlace) {
		var map = overviewer.map;
		var conf = overviewerConfig.tilesets[0];
		var spawn = overviewer.util.fromWorldToLatLng(conf.spawn[0], conf.spawn[1], conf.spawn[2], conf);

		function level(z) {
			if (z === 'max') return conf.maxZoom;
			if (z === 'min') return conf.minZoom;
			return Math.max(conf.minZoom, Math.min(conf.maxZoom, conf.maxZoom + parseInt(z, 10)));
		}
		function report() {
			parent.postMessage({ tcMap: 'moved', hash: location.hash }, location.origin);
		}

		var Home = L.Control.extend({
			options: { position: 'topleft' },
			onAdd: function () {
				var box = L.DomUtil.create('div', 'leaflet-bar tc-home');
				var a = L.DomUtil.create('a', '', box);
				a.href = '#';
				a.title = 'К спавну';
				a.setAttribute('role', 'button');
				a.setAttribute('aria-label', 'К спавну');
				a.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 3 2 12h3v8h5v-6h4v6h5v-8h3z"/></svg>';
				L.DomEvent.disableClickPropagation(box);
				L.DomEvent.on(a, 'click', function (e) {
					L.DomEvent.preventDefault(e);
					map.setView(spawn, level(-3));
				});
				return box;
			}
		});
		map.addControl(new Home());

		var zin = document.querySelector('.leaflet-control-zoom-in');
		var zout = document.querySelector('.leaflet-control-zoom-out');
		if (zin) { zin.title = 'Приблизить'; zin.setAttribute('aria-label', 'Приблизить'); }
		if (zout) { zout.title = 'Отдалить'; zout.setAttribute('aria-label', 'Отдалить'); }

		if (!hasPlace) map.setView(spawn, level(startZoom), { animate: false });
		// Не даём утащить карту в пустоту: на ней нарисованы 10000 блоков в каждую сторону.
		// Мир на экране ромбом, поэтому сверяем координаты блоков, а не прямоугольник Leaflet.
		var edge = 10000;
		function clamp(v) { return Math.max(-edge, Math.min(edge, v)); }
		map.on('moveend', function () {
			var c = map.getCenter();
			var p = overviewer.util.fromLatLngToWorld(c.lat, c.lng, conf);
			if (Math.abs(p.x) > edge + 100 || Math.abs(p.z) > edge + 100) {
				map.panTo(overviewer.util.fromWorldToLatLng(clamp(p.x), 64, clamp(p.z), conf));
			}
		});

		map.on('moveend zoomend', function () { setTimeout(report, 0); });

		window.addEventListener('message', function (e) {
			if (e.origin !== location.origin || e.source !== parent) return;
			var d = e.data || {};
			if (d.tcMap !== 'go') return;
			map.setView(overviewer.util.fromWorldToLatLng(d.x, d.y, d.z, conf), level(d.zoom));
		});
		parent.postMessage({ tcMap: 'ready' }, location.origin);
	}

	frame.addEventListener('load', function () {
		if (!frame.getAttribute('src')) return;
		var w, d;
		try { w = frame.contentWindow; d = w.document; } catch (e) { return fail(); }
		if (!w.overviewer || !w.overviewer.map || !w.overviewerConfig) return fail();

		var css = d.createElement('style');
		css.textContent =
			'.worldcontrol, .leaflet-control-layers, .progress { display: none !important; }' +
			'.leaflet-bar a { width: 40px !important; height: 40px !important; line-height: 40px !important; }' +
			'.tc-home a { display: flex !important; align-items: center; justify-content: center; }';
		d.head.appendChild(css);

		var js = d.createElement('script');
		js.textContent = '(' + insideMap + ')(' + START_ZOOM + ',' + (readPlace() ? 'true' : 'false') + ');';
		d.body.appendChild(js);
	});

	window.addEventListener('message', function (e) {
		if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data) return;
		if (e.data.tcMap === 'ready') {
			clearTimeout(timer);
			wrap.className = 'tc-map-wrap is-ready';
		} else if (e.data.tcMap === 'moved') {
			var h = String(e.data.hash).split('/').slice(0, 5).join('/');
			if (!/^#\/-?\d+\/-?\d+\/-?\d+\/(-\d+|max|min)$/.test(h)) return;
			currentHash = h;
			try { history.replaceState(null, '', location.pathname + location.search + h); } catch (err) {}
		}
	});

	// Вставили другую ссылку в ту же вкладку
	window.addEventListener('hashchange', function () {
		var p = readPlace();
		if (!p || location.hash === currentHash) return;
		if (wrap.className.indexOf('is-ready') < 0) return load();
		frame.contentWindow.postMessage({ tcMap: 'go', x: p.x, y: p.y, z: p.z, zoom: p.zoom }, location.origin);
	});

	document.getElementById('tc-map-retry').addEventListener('click', load);
	load();
})();
</script>
</body>
</html>
