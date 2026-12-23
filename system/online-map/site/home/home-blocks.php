<?php
/* Блоки главной страницы. Что показывать, решает содержимое из home-store.php */
function tc_e(string $s): string { return htmlspecialchars($s, ENT_QUOTES, 'UTF-8'); }
/* Строка текста: **жирный** и [ссылка](https://адрес) */
function tc_inline(string $s): string {
	$s = preg_replace('/\*\*(.+?)\*\*/u', '<b>$1</b>', tc_e($s));
	return preg_replace('~\[([^\]]+)\]\((https?://[^\s()"\'<>]+|/[^\s()"\'<>]*)\)~u', '<a href="$2">$1</a>', $s);
}
function tc_prose(string $t): string {
	return implode("\n", array_map(fn($l) => $l === '' ? '<br>' : '<p>' . tc_inline($l) . '</p>', explode("\n", $t)));
}
function tc_num(int $n): string { return number_format($n, 0, '', "\u{00A0}"); }

function tc_block_title(array $b): string {
	return "<div class='custom-header-block' data-b='{$b['id']}'><div class='banner-con-title fade-up-onstart'><div class='banner-tx1-title fade-up-onstart'><h1>" . tc_e($b['h']) . "</h1></div><div class='banner-con-divider'></div>"
		. ($b['t'] === '' ? '' : "<div class='banner-tx2-title fade-up-onstart'><p>" . tc_e($b['t']) . '</p></div>') . '</div></div>';
}
function tc_block_text(array $b, bool $left): string {
	$text = "<div class='splitter-txt-wrapper'><div class='container-con-block darkmode-block'><div class='container-con-wrapper'>"
		. ($b['h'] === '' ? '' : "<div class='container-tx1-block darkmode-txt'><div class='container-emp-block'></div><h2>" . tc_e($b['h']) . '</h2></div>')
		. "<div class='container-tx2-block darkmode-txt'>" . tc_prose($b['t']) . '</div></div></div></div>';
	if ($b['img'] === '') return "<div class='tc-wide' data-b='{$b['id']}'>$text</div>";
	$img = "<div class='splitter-img-container splitter-con-" . ($left ? 'left' : 'right') . "'><div class='splitter-img-wrapper'><img src=\"" . tc_e(tc_media_url($b['img'])) . '" width="1120" height="630" loading="lazy" decoding="async" alt=""></div></div>';
	return "<div class='splitter-con-container' data-b='{$b['id']}'>" . ($left ? $img . $text : $text . $img) . '</div>';
}
/* Рекорды: нет ника или игрок скрыт - следующий поднимается, нет категории - нет вкладки, нет ничего - нет блока */
function tc_block_records(array $b): string {
	$d = tc_feed('records.json', 600, 14 * 86400); $hide = array_map('strtolower', $b['hide']); $kinds = [];
	foreach ($b['kinds'] as $k) {
		$rows = array_values(array_filter(is_array($d['top'][$k] ?? null) ? $d['top'][$k] : [], fn($r) => is_array($r) && preg_match('/^\.?\w{2,16}$/', (string) ($r[0] ?? '')) && (int) ($r[1] ?? 0) > 0
			&& preg_match('/^[\w-]+\.png$/', (string) ($r[2] ?? '')) && !in_array(strtolower($r[0]), $hide, true)));
		if ($rows) $kinds[] = [TC_KINDS[$k], array_slice($rows, 0, 8)];
	}
	if (!$kinds) return '';
	$tabs = ''; foreach ($kinds as $i => $k) $tabs .= "<button type='button' role='tab' id='rc-$i' aria-controls='rc-box' aria-selected='" . ($i ? 'false' : 'true') . "'" . ($i ? " tabindex='-1'" : '') . '>' . tc_e($k[0][0]) . '</button>';
	$total = ''; if ($b['total']) foreach (TC_TOTAL as $k => $name) if (($n = (int) ($d['total'][$k] ?? 0)) > 0) $total .= "<div><b data-n='$n'>" . tc_num($n) . "</b><span>$name</span></div>";
	return "<section class='rc' data-b='{$b['id']}'><div class='rc-h'><h2>" . tc_e($b['h']) . "</h2><div class='rc-t' role='tablist' aria-label='Рекорды'>$tabs</div></div>"
		. "<div class='rc-g' id='rc-box' role='tabpanel' aria-labelledby='rc-0'><div class='rc-s' aria-hidden='true'><canvas></canvas><div class='rc-v'><div></div><div></div><div></div></div><div class='rc-tag'></div><div class='rc-tag'></div><div class='rc-tag'></div></div><ol class='rc-l'></ol></div>"
		. ($total === '' ? '' : "<div class='rc-n'>$total</div>")
		. '<script type="application/json" class="rc-d">' . json_encode($kinds, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP) . '</script></section>';
}
/* Постройки: места карты, у которых есть фото. Скрыли или удалили место - пропало и отсюда */
function tc_block_builds(array $b): string {
	$all = array_column(array_filter(tc_map_read('places.json'), fn($p) => empty($p['hide']) && !empty($p['img'])), null, 'id'); $list = [];
	foreach ($b['ids'] as $id) if (isset($all[$id]) && preg_match(TC_IMG, $all[$id]['img'])) $list[] = $all[$id];
	if (!$list) return '';
	$pics = $rows = '';
	foreach ($list as $i => $p) {
		$pics .= '<img ' . ($i ? 'data-src' : 'src') . '="' . tc_e(tc_media_url($p['img'])) . '" alt="' . tc_e($p['name']) . '" loading="lazy" decoding="async"' . ($i ? '' : ' class="on"') . '>';
		$rows .= '<button type="button" aria-pressed="' . ($i ? 'false' : 'true') . '" data-t="' . tc_e($p['text'] ?? '') . '" data-l="/map#' . tc_e($p['id']) . '"><img src="' . tc_e(tc_media_url($p['img'], true)) . '" alt="" width="66" height="40" loading="lazy" decoding="async"><span>' . tc_e($p['name']) . '</span></button>';
	}
	return "<section class='bl' data-b='{$b['id']}'><h2>" . tc_e($b['h']) . "</h2><div class='bl-g'><div class='bl-s'>$pics</div><div class='bl-c' aria-live='polite'><b>" . tc_e($list[0]['name']) . '</b><p>' . tc_e($list[0]['text'] ?? '') . "</p><a class='bl-b' href='/map#" . tc_e($list[0]['id']) . "'>Показать на карте</a>"
		. (count($list) > 1 ? "<div class='bl-l'>$rows</div>" : '') . '</div></div></section>';
}
/* Новости: что показать, решил игровой сервер (data/tc_news.py). Его данных нет: останется место дня с карты. Рисует news.js */
function tc_block_news(array $b): string {
	$d = tc_feed('news.json', 600, 14 * 86400); $hide = array_map('strtolower', tc_block(tc_site_live()['doc'], 'records')['hide'] ?? []);
	$ok = fn($i) => is_array($i) && is_string($i['x'] ?? null) && !in_array(strtolower((string) ($i['n'] ?? '')), $hide, true);
	$rows = array_values(array_filter(is_array($d['rows'] ?? null) ? $d['rows'] : [], $ok)); $lead = $ok($d['lead'] ?? null) ? $d['lead'] : null;
	$places = array_values(array_map(fn($p) => ['id' => $p['id'], 'name' => $p['name'], 'text' => $p['text'] ?? ''], array_filter(tc_map_read('places.json'), fn($p) => empty($p['hide']) && !empty($p['text']))));
	if (!$rows && !$lead && !$places) return '';
	return "<section class='nw' data-b='{$b['id']}'><script type='application/json' class='nw-d'>" . json_encode(['lead' => $lead, 'rows' => $rows, 'places' => $places], JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP) . '</script></section>';
}
function tc_blocks(array $doc): string {
	$out = ''; $n = 0;
	foreach ($doc['blocks'] as $b) if ($b['show']) $out .= match ($b['type']) {
		'title' => tc_block_title($b), 'text' => tc_block_text($b, $b['img'] !== '' && $n++ % 2 === 1), 'records' => tc_block_records($b), 'builds' => tc_block_builds($b), 'news' => tc_block_news($b), default => ''};
	return $out;
}
