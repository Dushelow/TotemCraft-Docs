<?php
/* Онлайн-карта. Посетителям новая (lib/js/map-nav.js). Прежняя (map-ui.js в окне Overviewer) работает в админ-панели (?embed=1) и запасной (?old=1).
   ?list: места для игрового сервера, он ищет порталы рядом с ними. Места правят в админ-панели */
$tcRoot = __DIR__;
require_once $tcRoot . '/lib/module/home-store.php';
$tcEmbed = !empty($_GET['embed']); $tcOld = $tcEmbed || !empty($_GET['old']);
$tcPlaces = array_values(array_filter(tc_map_read('places.json'), fn($p) => empty($p['hide'])));
if (isset($_GET['list'])) tc_out(200, array_map(fn($p) => ['id' => $p['id'], 'x' => $p['x'], 'z' => $p['z']], $tcPlaces));
$tcFlags = JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP;
$tcV = fn(string $f) => "/lib/$f?v=" . (int) @filemtime("$tcRoot/lib/$f");
?>
<!doctype html>
<html lang="ru-RU">
<head>
<title>TotemCraft - Онлайн-карта</title>
<meta charset="utf-8">
<meta name="description" content="Онлайн-карта мира TotemCraft: города, постройки и магазины игроков, поиск по местам и координатам. Обновляется раз в сутки.">
<meta name="keywords" content="minecraft, server, карта, онлайн-карта, ванильный, сервер, майнкрафт, totemcraft">
<?php include 'lib/module/sys-meta.php';?>
<meta property="og:title" content="TotemCraft - Онлайн-карта" />
<meta property="og:description" content="Онлайн-карта мира TotemCraft: города, постройки и магазины игроков, поиск по местам и координатам. Обновляется раз в сутки." />
<meta property="og:image" content="https://totemcraft.net/img/meta/mobile/1200.png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:url" content="https://totemcraft.net/map" />
<meta property="og:locale" content="ru_RU"/>
<meta property="og:type" content="website" />
<meta property="og:site_name" content="TotemCraft" />

<?php include 'lib/module/sys-css.php';?>
<?php include 'lib/module/sys-js.php';?>
<script>/* Ширина полосы прокрутки: на остальных страницах она сдвигает шапку, на карте отступаем столько же */
(function (r) { var b = document.createElement('div'); b.style.cssText = 'position:absolute;width:99px;height:99px;overflow:scroll;visibility:hidden'; r.appendChild(b); r.style.setProperty('--bar', b.offsetWidth - b.clientWidth + 'px'); b.remove(); })(document.documentElement);</script>
<style>
/* Карта на весь экран под закреплённой шапкой сайта */
html, body { background: #1a1a1a; overflow: hidden; }
html { scrollbar-gutter: auto; }
.menu-con-container { box-sizing: border-box; padding-right: var(--bar, 0px); }
.tc-map-wrap {
	position: fixed;
	top: calc(<?php echo $tcEmbed ? '0px' : '72px'; ?> + var(--tc-notice, 0px));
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
<?php if (!$tcEmbed) include 'lib/module/sys-php.php'; /* embed: карта внутри админ-панели, без шапки */ ?>
<div class="tc-map-wrap" id="tc-map">
	<?php if ($tcOld): ?><iframe title="Онлайн-карта TotemCraft" allowfullscreen></iframe><?php endif; ?>
	<div class="tc-map-note" role="status">
		<div id="tc-map-text">Загружаем карту…</div>
		<button type="button" id="tc-map-retry">Попробовать ещё раз</button>
	</div>
</div>
<?php if (!$tcOld): foreach ($tcPlaces as &$p) if (!empty($p['img'])) $p['pic'] = tc_media_url($p['img']); unset($p); ?>
<link rel="stylesheet" href="<?php echo $tcV('css/map-nav.css'); ?>">
<script data-cfasync="false">
window.TC_MAP = { places: <?php echo json_encode($tcPlaces, $tcFlags); ?>, site: location.origin + location.pathname, admin: <?php echo tc_session() !== '' ? 'true' : 'false'; ?> };
(function () {
	var wrap = document.getElementById('tc-map'), wait = setTimeout(fail, 40000);
	function fail() { clearTimeout(wait); wrap.className = 'tc-map-wrap is-failed'; document.getElementById('tc-map-text').textContent = 'Карта сейчас недоступна. Попробуйте через несколько минут.'; }
	window.tcMapFail = fail; window.tcMapReady = function () { clearTimeout(wait); wrap.className = 'tc-map-wrap is-ready'; };
	document.getElementById('tc-map-retry').addEventListener('click', function () { location.reload(); });
})();
</script>
<?php foreach (['/livemap/overviewerConfig.js?t=' . intdiv(time(), 600), /* иначе Cloudflare отдаёт старый часами */ $tcV('js/map-icons.js'), $tcV('js/map-nav.js'), $tcV('js/map-live.js'), $tcV('js/map-air.js')] as $tcJs): ?>
<script src="<?php echo $tcJs; ?>" defer data-cfasync="false"></script>
<?php endforeach; else: ?>
<script data-cfasync="false">
(function () {
	'use strict';
	var SRC = '/livemap/';
	var PLACES = <?php echo json_encode($tcPlaces, $tcFlags); ?>;
	var JS = '/lib/js/map-ui.js?v=<?php echo (int) @filemtime($tcRoot . '/lib/js/map-ui.js'); ?>';
	var ICONS = '/lib/js/map-icons.js?v=<?php echo (int) @filemtime($tcRoot . '/lib/js/map-icons.js'); ?>';
	var LIVE = '<?php echo !$tcEmbed ? '/lib/js/map-live.js?v=' . (int) @filemtime($tcRoot . '/lib/js/map-live.js') : ''; /* в админ-панели чат не нужен */ ?>';
	var CSS = '/lib/css/map-ui.css?v=<?php echo (int) @filemtime($tcRoot . '/lib/css/map-ui.css'); ?>';
	var wrap = document.getElementById('tc-map');
	var frame = wrap.querySelector('iframe');
	var text = document.getElementById('tc-map-text');
	var timer = null;
	var attempt = 0;
	var currentHash = '';

	function fail() {
		clearTimeout(timer);
		wrap.className = 'tc-map-wrap is-failed';
		text.textContent = 'Карта сейчас недоступна. Попробуйте через несколько минут.';
	}

	function load() {
		clearTimeout(timer);
		wrap.className = 'tc-map-wrap';
		text.textContent = 'Загружаем карту…';
		attempt++;
		frame.src = SRC + (attempt > 1 ? '?r=' + attempt : '');
		timer = setTimeout(fail, 30000);
	}

	frame.addEventListener('load', function () {
		if (!frame.getAttribute('src')) return;
		var w, d;
		try { w = frame.contentWindow; d = w.document; } catch (e) { return fail(); }
		if (!w.overviewer || !w.overviewer.map || !w.overviewerConfig) return fail();

		w.TC_MAP = { embed: <?php echo $tcEmbed ? 'true' : 'false'; ?>, places: PLACES, site: location.origin + location.pathname, hash: location.hash, admin: <?php echo tc_session() !== '' ? 'true' : 'false'; ?> };
		d.documentElement.lang = 'ru';
		var css = d.createElement('link');
		css.rel = 'stylesheet';
		css.href = CSS;
		// Сначала стили, потом скрипт: он измеряет подписи и панель
		css.onload = function () {
			[ICONS, JS].forEach(function (src) {
				var js = d.createElement('script');
				js.src = src;
				js.async = false; // по порядку: сначала значки
				js.onerror = fail;
				d.body.appendChild(js);
			});
		};
		css.onerror = fail;
		d.head.appendChild(css);
	});

	window.addEventListener('message', function (e) {
		if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data) return;
		if (e.data.tcMap === 'ready') {
			clearTimeout(timer);
			wrap.className = 'tc-map-wrap is-ready';
			// Чат и онлайн: после карты и отдельно, их сбой карту не трогает
			if (LIVE) { var d = frame.contentWindow.document, live = d.createElement('script'); live.src = LIVE; d.body.appendChild(live); }
		} else if (e.data.tcMap === 'hash') {
			var h = String(e.data.hash);
			if (!/^#[a-z0-9\/-]+$/.test(h)) return;
			currentHash = h;
			try { history.replaceState(null, '', location.pathname + location.search + h); } catch (err) {}
		}
	});

	// Вставили другую ссылку в ту же вкладку
	window.addEventListener('hashchange', function () {
		if (location.hash === currentHash) return;
		currentHash = location.hash;
		if (wrap.className.indexOf('is-ready') < 0) return load();
		frame.contentWindow.postMessage({ tcMap: 'go', hash: location.hash }, location.origin);
	});

	document.getElementById('tc-map-retry').addEventListener('click', load);
	load();
})();
</script>
<?php endif; ?>
</body>
</html>
