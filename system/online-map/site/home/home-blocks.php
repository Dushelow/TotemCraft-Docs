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
	return "<div class='custom-header-block' data-b='{$b['id']}'><div class='banner-con-title fade-up-onstart'><div class='banner-tx1-title fade-up-onstart'><h1" . tc_k($b, 'h') . '>' . tc_e($b['h']) . "</h1></div><div class='banner-con-divider'></div>"
		. ($b['t'] === '' ? '' : "<div class='banner-tx2-title fade-up-onstart'><p" . tc_k($b, 't') . '>' . tc_e($b['t']) . '</p></div>') . '</div></div>';
}
function tc_block_text(array $b, bool $left): string {
	$text = "<div class='splitter-txt-wrapper'><div class='container-con-block darkmode-block'><div class='container-con-wrapper'>"
		. ($b['h'] === '' ? '' : "<div class='container-tx1-block darkmode-txt'><div class='container-emp-block'></div><h2" . tc_k($b, 'h') . '>' . tc_e($b['h']) . '</h2></div>')
		. "<div class='container-tx2-block darkmode-txt'" . tc_k($b, 't') . '>' . tc_prose($b['t']) . '</div></div></div></div>';
	if ($b['img'] === '') return "<div class='tc-wide' data-b='{$b['id']}'>$text</div>";
	$img = "<div class='splitter-img-container splitter-con-" . ($left ? 'left' : 'right') . "'><div class='splitter-img-wrapper'><img src=\"" . tc_e(tc_media_url($b['img'])) . '" width="1120" height="630" loading="lazy" decoding="async" alt=""></div></div>';
	return "<div class='splitter-con-container' data-b='{$b['id']}'>" . ($left ? $img . $text : $text . $img) . '</div>';
}
/* В предпросмотре админ-панели текст правят прямо на странице: data-k поле, data-raw как он записан. На сайт это не попадает */
function tc_k(array $b, string $k): string { return defined('TC_EDIT') ? " data-k='$k' data-raw=\"" . tc_e((string) ($b[$k] ?? '')) . '"' : ''; }
/* Как зайти: шаги на три случая. Какой открыт сразу, решают стили по устройству, дальше home.js */
const TC_JOIN_TABS = [
	'pc' => ['Как зайти с компьютера', '<rect x="2.5" y="4" width="19" height="12.5" rx="1.5"/><path d="M8.5 20.5h7M12 16.5v4"/>'],
	'ph' => ['Как зайти с телефона', '<rect x="6.5" y="2" width="11" height="20" rx="2.2"/><path d="M10.8 18.6h2.4"/>'],
	'far' => ['Если не заходит', '<path d="M12 19.5h.01M8.6 15.9a4.9 4.9 0 0 1 6.8 0M5.2 12.4a9.8 9.8 0 0 1 4.6-2.5M14.8 10.1a9.8 9.8 0 0 1 4 2.3M1.9 8.9A14.6 14.6 0 0 1 6 6.2M10.3 4.9A14.6 14.6 0 0 1 22.1 8.9M3 3l18 18"/>']];
function tc_block_join(array $b, string $ip): string {
	$copy = fn($a) => "<button type='button' class='jn-b copy-ip-button' data-ip='" . tc_e($a) . "'>Скопировать " . tc_e($a) . '</button>';
	$step = fn($h, $k, $more, $end = '') => "<li><b>$h</b><p" . tc_k($b, $k) . '>' . implode('<br>', array_map('tc_inline', explode("\n", $b[$k]))) . "$end</p>$more</li>";
	$bot = $step('Получите доступ', 'a', $b['bot'] === '' ? '' : "<a class='jn-b' href='" . tc_e($b['bot']) . "' target='_blank' rel='noopener'>Открыть бота</a>");
	$go = $step('Зайдите на сервер', 'go', "<a class='jn-b' href='/map'>Посмотреть карту</a>"); $port = defined('TC_EDIT') ? '' : ' Порт <code>' . $b['port'] . '</code>.';
	$app = "<a class='jn-b jn-app' href='minecraft://?addExternalServer=" . tc_e(rawurlencode('TotemCraft') . '|' . $ip . ':' . $b['port']) . "'>Добавить в игру</a>";
	$mid = ['pc' => $step('Добавьте сервер', 'pc', $copy($ip)), 'ph' => $step('Добавьте сервер на телефоне', 'ph', $app . $copy($ip), $port), 'far' => $b['ru'] === '' ? '' : $step('Возьмите другой адрес', 'far', $copy($b['ru']), $port === '' ? '' : "<span class='jn-port'>$port</span>")];
	$tabs = $heads = $lists = '';
	foreach (TC_JOIN_TABS as $k => [$name, $svg]) if ($mid[$k] !== '') {
		$tabs .= "<button type='button' data-j='$k' title='$name' aria-label='$name'><svg width='26' height='26' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>$svg</svg></button>";
		$heads .= "<span class='jn-$k'>$name</span>"; $lists .= "<ol class='jn-$k'>$bot$mid[$k]$go</ol>";
	}
	return "<section class='jn' id='join' data-b='{$b['id']}'><div class='jn-h'><h2 aria-live='polite'>$heads</h2><div class='jn-t' role='group' aria-label='С чего играете'>$tabs</div></div>$lists</section>";
}
function tc_block_note(array $b): string { return $b['t'] === '' && !defined('TC_EDIT') ? '' : "<aside class='tn' data-b='{$b['id']}'><div" . tc_k($b, 't') . '>' . tc_prose($b['t']) . '</div></aside>'; }
function tc_head(array $b): string { return $b['h'] === '' && !defined('TC_EDIT') ? '' : '<h2' . tc_k($b, 'h') . '>' . tc_e($b['h']) . '</h2>'; }
function tc_block_faq(array $b): string {
	$rows = ''; foreach ($b['q'] as [$q, $a]) if ($q !== '' && $a !== '') $rows .= '<details><summary>' . tc_e($q) . '</summary><div>' . tc_prose($a) . '</div></details>';
	return $rows === '' && !defined('TC_EDIT') ? '' : "<section class='tb tq' data-b='{$b['id']}'>" . tc_head($b) . $rows . '</section>';
}
function tc_block_gallery(array $b): string {
	$pics = ''; foreach ($b['g'] as $g) $pics .= "<a href='" . tc_e(tc_media_url($g)) . "' target='_blank' rel='noopener'><img src='" . tc_e(tc_media_url($g)) . "' alt='' loading='lazy' decoding='async'></a>";
	return $pics === '' && !defined('TC_EDIT') ? '' : "<section class='tb tg' data-b='{$b['id']}'>" . tc_head($b) . "<div class='tg-g'>$pics</div></section>";
}
/* Отсчёт: время вышло - блок сам пропадает */
function tc_block_count(array $b): string {
	$at = tc_moment($b['to']); if ($at <= tc_site_now() && !defined('TC_EDIT')) return '';
	return "<section class='tb tt' data-b='{$b['id']}' data-to='$at'>" . tc_head($b) . "<div class='tt-g' role='timer'></div></section>";
}
/* Рекорды: нет ника или игрок скрыт - следующий поднимается, нет категории - нет вкладки, нет ничего - нет блока */
function tc_block_records(array $b, bool $page = false): string {
	$d = tc_feed('records.json', 600, 14 * 86400); $hide = array_map('strtolower', $b['hide']); $kinds = [];
	foreach ($b['kinds'] as $k) {
		$rows = array_values(array_filter(is_array($d['top'][$k] ?? null) ? $d['top'][$k] : [], fn($r) => is_array($r) && preg_match('/^\.?\w{2,16}$/', (string) ($r[0] ?? '')) && (int) ($r[1] ?? 0) > 0
			&& preg_match('/^[\w-]+\.png$/', (string) ($r[2] ?? '')) && !in_array(strtolower($r[0]), $hide, true)));
		if ($rows) $kinds[] = [TC_KINDS[$k], array_slice($rows, 0, 8), $k];
	}
	if (!$kinds) return '';
	$tabs = ''; foreach ($kinds as $i => $k) $tabs .= "<button type='button' role='tab' data-kind='{$k[2]}' id='rc-$i' aria-controls='rc-box' aria-selected='" . ($i ? 'false' : 'true') . "'" . ($i ? " tabindex='-1'" : '') . '>' . tc_e($k[0][0]) . '</button>';
	$total = ''; if ($b['total']) foreach (TC_TOTAL as $k => $name) if (($n = (int) ($d['total'][$k] ?? 0)) > 0) $total .= "<div><b data-n='$n'>" . tc_num($n) . "</b><span>$name</span></div>";
	return "<section class='rc' data-b='{$b['id']}'><div class='rc-h'><h2" . ($page ? '' : tc_k($b, 'h')) . '>' . tc_e($b['h']) . "</h2><div class='rc-t' role='tablist' aria-label='Рекорды'>$tabs</div></div>"
		. "<div class='rc-g' id='rc-box' role='tabpanel' aria-labelledby='rc-0'><div class='rc-s' aria-hidden='true'><canvas></canvas><div class='rc-v'><div></div><div></div><div></div></div><div class='rc-tag'></div><div class='rc-tag'></div><div class='rc-tag'></div></div><ol class='rc-l'></ol></div>"
		. ($page ? "<div class='rk-me'></div>" : '') . ($total === '' ? '' : "<div class='rc-n'>$total</div>") . ($page ? '' : "<p class='rc-all'><a href='/records'>Все рекорды</a></p>")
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
	return "<section class='bl' data-b='{$b['id']}'><h2" . tc_k($b, 'h') . '>' . tc_e($b['h']) . "</h2><div class='bl-g'><div class='bl-s'>$pics</div><div class='bl-c' aria-live='polite'><b>" . tc_e($list[0]['name']) . '</b><p>' . tc_e($list[0]['text'] ?? '') . "</p><a class='bl-b' href='/map#" . tc_e($list[0]['id']) . "'>Показать на карте</a>"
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
		'title' => tc_block_title($b), 'text' => tc_block_text($b, $b['img'] !== '' && $n++ % 2 === 1), 'records' => tc_block_records($b), 'builds' => tc_block_builds($b), 'news' => tc_block_news($b), 'note' => tc_block_note($b), 'faq' => tc_block_faq($b), 'gallery' => tc_block_gallery($b), 'count' => tc_block_count($b),
		'join' => tc_block_join($b, tc_block($doc, 'hero')['ip']), default => ''};
	return $out;
}
