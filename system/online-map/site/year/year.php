<?php
/* Итоги года: /year, /year?nick=Ник, /year?y=2026. С &json отдаёт одного игрока, поэтому страница лёгкая, сколько бы людей ни играло */
require_once __DIR__ . '/lib/module/year-store.php';
require_once __DIR__ . '/lib/module/ny-store.php';
require_once __DIR__ . '/lib/module/home-blocks.php';
$years = tc_years(); $y = (int) ($_GET['y'] ?? 0); if (!in_array($y, $years, true)) $y = $years ? end($years) : 0;
$d = $y ? tc_year_data($y) : []; $nick = is_string($_GET['nick'] ?? null) ? mb_substr($_GET['nick'], 0, 20) : '';
if (isset($_GET['json'])) tc_out($d ? 200 : 503, $d ? tc_year_person($d, $nick) : ['error' => 'Итоги ещё не посчитаны']);
$me = $d && $nick !== '' ? tc_year_person($d, $nick) : []; $who = $me['nick'] ?? ''; $state = tc_year_state();
$title = $who !== '' ? "$who: год на TotemCraft" : 'Год на TotemCraft'; $text = $who !== '' ? 'Сколько наиграно, пройдено и добыто за год.' : 'Статистика каждого игрока за год. Поиск по нику.';
$v = fn(string $f) => "/lib/$f?v=" . (int) @filemtime(__DIR__ . "/lib/$f");
$data = $d ? ['year' => $y, 'years' => $years, 'titles' => $d['titles'] ?? [], 'total' => $d['total'] ?? [], 'to' => $d['to'] ?? '', 'me' => $me, 'asked' => $nick, 'soon' => $state[2] ?? 0]
	: ['soon' => tc_year_next(), 'asked' => $nick, 'total' => tc_feed('records.json', 600, 14 * 86400)['total'] ?? []];
?>
<!doctype html>
<html lang="ru-RU">
<head>
<title><?php echo tc_e($title); ?></title>
<meta charset="utf-8">
<meta name="description" content="<?php echo tc_e($text); ?>">
<?php if ($who !== '' || !$d): ?><meta name="robots" content="noindex"><?php endif; ?>
<?php include 'lib/module/sys-meta.php';?>
<meta property="og:title" content="<?php echo tc_e($title); ?>" />
<meta property="og:description" content="<?php echo tc_e($text); ?>" />
<meta property="og:image" content="https://totemcraft.net/img/meta/mobile/1200.png" />
<meta property="og:url" content="https://totemcraft.net/year<?php echo $who !== '' ? '?nick=' . rawurlencode($who) : ''; ?>" />
<meta property="og:locale" content="ru_RU"/>
<?php include 'lib/module/sys-css.php';?>
<?php include 'lib/module/sys-js.php';?>
<link rel="stylesheet" href="<?php echo $v('css/year.css'); ?>">
<script src="<?php echo $v('js/year.js'); ?>" defer data-cfasync="false"></script>
<?php echo tc_tree_tags(tc_site_live()['doc']); ?>
</head>
<body class="yr-page<?php echo $d ? '' : ' ys-page'; ?>">
<?php include 'lib/module/sys-php.php';?>
<main class="<?php echo $d ? 'yr-w' : 'ys'; ?>" id="tc-year"><h1>Год на TotemCraft</h1><noscript>Чтобы посмотреть итоги, включите JavaScript.</noscript></main>
<script type="application/json" id="tc-year-d"><?php echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP); ?></script>
</body>
</html>
