<?php
/* Страница рекордов: /records. Главные рекорды те же, что на главной (home-blocks.php), остальное считает игровой сервер (data/tc_top.py).
   С &json отдаёт места одного игрока, поэтому список всех не уходит в браузер. */
require_once __DIR__ . '/lib/module/home-store.php';
require_once __DIR__ . '/lib/module/home-blocks.php';
require_once __DIR__ . '/lib/module/ny-store.php';
$doc = tc_site_live()['doc']; $b = tc_block($doc, 'records'); $hide = array_map('strtolower', $b['hide'] ?? []);
$see = fn($n) => !in_array(strtolower((string) $n), $hide, true);
if (isset($_GET['json'])) {
	$q = strtolower(ltrim(trim(is_string($_GET['nick'] ?? null) ? mb_substr($_GET['nick'], 0, 20) : ''), '@')); $d = tc_feed('ranks.json', 3600, 14 * 86400);
	if (!$d) tc_out(503, ['error' => 'Рекорды сейчас недоступны']);
	if (!preg_match('/^\.?\w{2,16}$/', $q) || !$see($q)) tc_out(200, ['near' => []]);
	$out = []; $nick = ''; $near = [];
	foreach (array_keys(TC_KINDS) as $k) {
		$rows = array_values(array_filter($d['top'][$k] ?? [], fn($r) => $see($r[0])));
		foreach ($rows as $i => $r) if (strtolower((string) $r[0]) === $q) { $nick = (string) $r[0]; $out[$k] = [$i + 1, $r[1], $i ? $rows[$i - 1][0] : '', $i ? $rows[$i - 1][1] : 0]; break; }
	}
	if ($nick !== '') tc_out(200, ['nick' => $nick, 'skin' => $d['skins'][$nick] ?? null, 'top' => $out]);
	foreach ($d['top']['hours'] ?? [] as $r) if ($see($r[0]) && (str_contains(strtolower((string) $r[0]), $q) || levenshtein(strtolower((string) $r[0]), $q) <= 2)) $near[] = (string) $r[0];
	tc_out(200, ['near' => array_slice($near, 0, 5)]);
}
$d = tc_feed('top.json', 600, 14 * 86400); $rows = fn($l, $i = 0) => array_values(array_filter(is_array($l) ? $l : [], fn($r) => $see($r[$i] ?? '')));
if ($d) {
	foreach ($d['months'] as &$m) foreach ($m['cards'] as &$c) $c['top'] = array_slice($rows($c['top']), 0, 3); unset($m, $c);
	$d['odd'] = $rows($d['odd'], 3); $d['adv']['most'] = array_slice($rows($d['adv']['most']), 0, 5);
	foreach ($d['adv']['rare'] as &$r) if (!$see($r['who'])) $r['who'] = ''; unset($r);
	$need = array_flip(array_merge(array_column($d['odd'], 3), array_column($d['adv']['most'], 0), ...array_map(fn($m) => array_merge(...array_map(fn($c) => array_column($c['top'], 0), $m['cards'])), $d['months'])));
	$fly = $rows(tc_feed('records.json', 600, 14 * 86400)['top']['fly'] ?? []); $d['who'] = $fly[0] ?? null; $d['skins'] = (object) array_intersect_key($d['skins'], $need);
}
if ($b) $b = ['h' => 'За всё время', 'total' => true] + $b;
$v = fn(string $f) => "/lib/$f?v=" . (int) @filemtime(__DIR__ . "/lib/$f");
$text = 'Кто больше всех играл, добывал, летал и охотился на TotemCraft: за всё время и по месяцам.';
?>
<!doctype html>
<html lang="ru-RU">
<head>
<title>Рекорды TotemCraft</title>
<meta charset="utf-8">
<meta name="description" content="<?php echo $text; ?>">
<?php include 'lib/module/sys-meta.php';?>
<meta property="og:title" content="Рекорды TotemCraft" />
<meta property="og:description" content="<?php echo $text; ?>" />
<meta property="og:image" content="https://totemcraft.net/img/meta/mobile/1200.png" />
<meta property="og:url" content="https://totemcraft.net/records" />
<meta property="og:locale" content="ru_RU"/>
<?php include 'lib/module/sys-css.php';?>
<?php include 'lib/module/sys-js.php';?>
<link rel="stylesheet" href="<?php echo $v('css/home.css'); ?>">
<link rel="stylesheet" href="<?php echo $v('css/records.css'); ?>">
<script src="<?php echo $v('js/home.js'); ?>" data-podium="<?php echo $v('js/podium.js'); ?>" defer data-cfasync="false"></script>
<script src="<?php echo $v('js/records.js'); ?>" defer data-cfasync="false"></script>
<?php echo tc_tree_tags($doc); ?>
</head>
<body class="rk-page">
<?php include 'lib/module/sys-php.php';?>
<main class="rk"><h1>Рекорды</h1>
<?php $main = $b ? tc_block_records($b, true) : ''; echo $main !== '' || $d ? $main : '<p>Рекорды сейчас недоступны. Они обновляются раз в сутки, загляните позже.</p>'; ?>
<div id="tc-top"></div></main>
<script type="application/json" id="tc-top-d"><?php echo json_encode($d ?: null, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP); ?></script>
</body>
</html>
