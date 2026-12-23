<?php
/* Содержимое главной и данные игры. Общий код для index.php, live.php, media.php и раздела «Сайт» админ-панели.
   Файлы в /var/lib/totemcraft-map: site.json (на сайте), site-draft.json (черновик), site-history/ (прошлые версии), media/ (картинки),
   cache/ (последний ответ игрового сервера). Пока владелец ничего не менял, показывается site-default.json. */
require_once __DIR__ . '/map-store.php';
define('TC_FEED', getenv('TC_FEED') ?: 'https://totemcraft.net/livemap/tc/'); // отвечает этот же сервер, наружу запрос не идёт
const TC_KINDS = [ // рекорды: название, единица на 1, 2, 5
	'hours' => ['Время в игре', 'час', 'часа', 'часов'], 'mined' => ['Добыча', 'блок', 'блока', 'блоков'], 'fly' => ['Полёты', 'км', 'км', 'км'],
	'fish' => ['Рыбалка', 'рыба', 'рыбы', 'рыб'], 'mobs' => ['Охота', 'моб', 'моба', 'мобов'], 'deaths' => ['Смерти', 'раз', 'раза', 'раз']];
const TC_TOTAL = ['hours' => 'часов наиграно', 'mined' => 'блоков добыто', 'km' => 'километров пройдено', 'mobs' => 'мобов убито'];
const TC_ONCE = ['hero', 'online', 'records', 'builds', 'news'];
const TC_IMG = '~^(?:/img/site/[a-z0-9-]+\.webp|[0-9a-f]{20}\.webp)$~';

/* Файл с игрового сервера: спрашиваем не чаще раза в $fresh секунд и по одному, остальным отдаём прежний, пока он не старше $keep */
function tc_feed(string $name, int $fresh, int $keep): array {
	$dir = TC_MAP_DIR . '/cache'; $file = "$dir/$name"; $mark = "$file.try";
	if (!is_dir($dir)) @mkdir($dir, 0750);
	clearstatcache();
	if (!is_file($mark) || time() - filemtime($mark) >= $fresh) {
		$lock = @fopen($mark, 'c');
		if ($lock && flock($lock, LOCK_EX | LOCK_NB)) {
			touch($mark);
			$c = curl_init(TC_FEED . $name);
			curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 1, CURLOPT_TIMEOUT => 2, CURLOPT_FAILONERROR => true,
				CURLOPT_RESOLVE => ['totemcraft.net:443:127.0.0.1'], CURLOPT_SSL_VERIFYPEER => false, CURLOPT_SSL_VERIFYHOST => 0]);
			$body = curl_exec($c); $data = is_string($body) ? json_decode($body, true) : null;
			if (is_array($data) && isset($data['at']) && file_put_contents("$file.tmp", $body) !== false) rename("$file.tmp", $file);
			flock($lock, LOCK_UN);
			clearstatcache();
		}
	}
	if (!is_file($file) || time() - filemtime($file) > $keep) return [];
	$data = json_decode((string) file_get_contents($file), true);
	return is_array($data) ? $data : [];
}

/* ---------- Содержимое ---------- */
/* Текст в несколько строк без управляющих знаков */
function tc_lines($value, int $max): string {
	$value = is_string($value) && mb_check_encoding($value, 'UTF-8') ? str_replace(["\r\n", "\r"], "\n", $value) : '';
	$value = (string) preg_replace(['/[^\P{C}\n]+/u', '/[ \t\x{00A0}]+/u', '/ *\n */u', '/\n{3,}/u'], ['', ' ', "\n", "\n\n"], $value);
	return mb_substr(trim($value), 0, $max);
}
/* Что бы ни пришло, на выходе только известные блоки с известными полями */
function tc_site_clean($in): array {
	$out = []; $seen = [];
	foreach (array_slice(is_array($in['blocks'] ?? null) ? array_values($in['blocks']) : [], 0, 40) as $b) {
		if (!is_array($b)) continue;
		$type = is_string($b['type'] ?? null) ? $b['type'] : ''; $id = is_string($b['id'] ?? null) ? $b['id'] : '';
		if (!in_array($type, ['hero', 'online', 'title', 'text', 'records', 'builds', 'news'], true) || !preg_match('/^[a-z0-9]{1,16}$/', $id) || isset($seen["#$id"])) continue;
		if (in_array($type, TC_ONCE, true)) { if (isset($seen[$type])) continue; $seen[$type] = 1; }
		$seen["#$id"] = 1;
		$n = ['id' => $id, 'type' => $type, 'show' => !empty($b['show'])];
		if ($type === 'hero') $n = ['show' => true] + $n + ['h' => tc_lines($b['h'] ?? '', 80), 't' => tc_lines($b['t'] ?? '', 1200), 'ip' => preg_match('/^[a-z0-9.:-]{3,60}$/i', (string) ($b['ip'] ?? '')) ? $b['ip'] : 'play.totemcraft.net'];
		elseif ($type !== 'online' && $type !== 'news') $n['h'] = tc_text($b['h'] ?? '', 90);
		if ($type === 'title') $n['t'] = tc_text($b['t'] ?? '', 200);
		if ($type === 'text') { $n['t'] = tc_lines($b['t'] ?? '', 6000); $n['img'] = is_string($b['img'] ?? null) && preg_match(TC_IMG, $b['img']) ? $b['img'] : ''; }
		$words = fn($v) => array_values(array_unique(array_filter(is_array($v) ? $v : [], 'is_string')));
		if ($type === 'records') {
			$n['kinds'] = array_values(array_intersect($words($b['kinds'] ?? null), array_keys(TC_KINDS))); $n['total'] = !empty($b['total']);
			$n['hide'] = array_slice(array_values(array_filter($words($b['hide'] ?? null), fn($s) => preg_match('/^\.?\w{2,16}$/', $s))), 0, 200);
		}
		if ($type === 'builds') $n['ids'] = array_slice(array_values(array_filter($words($b['ids'] ?? null), fn($s) => preg_match('/^[a-z0-9-]{1,40}$/', $s))), 0, 12);
		$out[] = $n;
	}
	/* Первый экран и строка «Сейчас играют» всегда есть и стоят сверху */
	if (!isset($seen['hero'])) array_unshift($out, tc_site_default()['blocks'][0]);
	if (!isset($seen['online'])) $out[] = ['id' => 'online', 'type' => 'online', 'show' => false];
	/* Блок новостей появился позже: в сохранённых раньше страницах его ещё нет. Спрятать можно, потерять нельзя */
	if (!isset($seen['news'])) $out[] = ['id' => 'news', 'type' => 'news', 'show' => true];
	$at = fn($b) => ['hero' => 0, 'online' => 1][$b['type']] ?? 2;
	usort($out, fn($a, $b) => $at($a) <=> $at($b)); // порядок остальных usort не меняет
	return ['blocks' => $out] + (($in['tree'] ?? true) === false ? ['tree' => false] : []); // ёлка включена, пока её не выключили
}
function tc_site_default(): array { return json_decode((string) file_get_contents(__DIR__ . '/site-default.json'), true); }
function tc_site_live(): array { $s = tc_map_read('site.json'); return empty($s['doc']['blocks']) ? ['at' => 0, 'doc' => tc_site_default()] : $s; }
function tc_site_draft(): array { $s = tc_map_read('site-draft.json'); return empty($s['doc']['blocks']) ? ['rev' => 0, 'doc' => tc_site_live()['doc']] : $s; }
function tc_block(array $doc, string $type): array { foreach ($doc['blocks'] as $b) if ($b['type'] === $type) return $b; return []; }

/* Для раздела «Сайт» админ-панели */
function tc_site_state(): array {
	$live = tc_site_live(); $draft = tc_site_draft(); $old = [];
	foreach (array_slice(array_reverse(glob(TC_MAP_DIR . '/site-history/*.json') ?: []), 0, 50) as $f) { $h = tc_map_read('site-history/' . basename($f)); $old[] = ['id' => basename($f, '.json'), 'at' => $h['at'] ?? 0, 'note' => $h['note'] ?? '']; }
	return ['doc' => $draft['doc'], 'rev' => $draft['rev'], 'changed' => $draft['doc'] != $live['doc'], 'at' => $live['at'], 'note' => $live['note'] ?? '', 'history' => $old,
		'kinds' => array_map(fn($k) => $k[0], TC_KINDS), 'feed' => (int) (tc_feed('records.json', 600, 14 * 86400)['at'] ?? 0)];
}
/* Черновик. $rev: какую версию видел редактор. Правили в другой вкладке: не затираем */
function tc_site_save(array $doc, int $rev): int {
	$new = 0;
	tc_map_change('site-draft.json', function (array $d) use ($doc, $rev, &$new) {
		if (($d['rev'] ?? 0) !== $rev) return null;
		$new = $rev + 1; return ['rev' => $new, 'at' => time(), 'doc' => $doc];
	}, false);
	return $new;
}
/* Чем новая версия отличается от прошлой, одной строкой для истории */
function tc_site_diff(array $a, array $b): string {
	$name = fn($x) => ['hero' => 'Первый экран', 'online' => 'Сейчас играют', 'news' => 'Новости сервера'][$x['type']] ?? ($x['h'] !== '' ? $x['h'] : 'Без заголовка');
	$A = array_column($a['blocks'], null, 'id'); $B = array_column($b['blocks'], null, 'id'); $out = [];
	foreach ($B as $id => $x) {
		if (!isset($A[$id])) $out[] = 'добавлен «' . $name($x) . '»';
		elseif ($A[$id] != $x) $out[] = ($A[$id]['show'] != $x['show'] ? ($x['show'] ? 'показан' : 'спрятан') : 'изменён') . ' «' . $name($x) . '»';
	}
	foreach (array_diff_key($A, $B) as $x) $out[] = 'убран «' . $name($x) . '»';
	if (array_values(array_intersect(array_keys($A), array_keys($B))) !== array_values(array_intersect(array_keys($B), array_keys($A)))) $out[] = 'другой порядок блоков';
	if (isset($a['tree']) !== isset($b['tree'])) $out[] = isset($b['tree']) ? 'спрятана новогодняя ёлка' : 'показана новогодняя ёлка';
	$s = implode(', ', array_slice($out, 0, 5)) . (count($out) > 5 ? ' и ещё ' . (count($out) - 5) : '');
	return $s === '' ? 'без изменений' : mb_strtoupper(mb_substr($s, 0, 1)) . mb_substr($s, 1);
}
function tc_site_publish(string $who, int $rev): string {
	$draft = tc_site_draft(); $live = tc_site_live();
	if ($draft['rev'] !== $rev) return 'Черновик изменили в другой вкладке. Обновите страницу.';
	if ($draft['doc'] == $live['doc']) return 'На сайте уже эта версия.';
	$dir = TC_MAP_DIR . '/site-history'; if (!is_dir($dir)) mkdir($dir, 0750);
	if (!tc_map_write('site-history/' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(2)) . '.json', $live)) return 'Не записалось.';
	$note = tc_site_diff($live['doc'], $draft['doc']);
	if (!tc_map_change('site.json', fn() => ['at' => time(), 'note' => $note, 'doc' => $draft['doc']], false)) return 'Не записалось.';
	foreach (array_slice(array_reverse(glob("$dir/*.json")), 50) as $old) unlink($old);
	tc_log($who, 'Главная страница: ' . $note);
	tc_media_trim();
	return '';
}

/* ---------- Картинки ---------- */
function tc_media_url(string $img, bool $small = false): string {
	return $img === '' || $img[0] === '/' ? $img : '/media?f=' . ($small ? str_replace('.webp', '-s.webp', $img) : $img);
}
/* Перерисовываем заново: что бы ни было внутри присланного файла, останется только изображение. Возвращает имя или '' */
function tc_media_add(string $raw): string {
	$info = @getimagesizefromstring($raw);
	if (!$info || !in_array($info[2], [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_WEBP], true) || $info[0] < 50 || $info[1] < 50 || $info[0] * $info[1] > 16000000) return '';
	$src = @imagecreatefromstring($raw); if (!$src) return '';
	$dir = TC_MAP_DIR . '/media'; if (!is_dir($dir)) mkdir($dir, 0750);
	$name = substr(hash('sha256', $raw), 0, 20);
	foreach ([['', 1400, 80], ['-s', 200, 78]] as [$end, $max, $q]) {
		$w = min($max, $info[0]); $h = max(1, (int) round($info[1] * $w / $info[0]));
		$im = imagecreatetruecolor($w, $h); imagefill($im, 0, 0, imagecolorallocate($im, 27, 28, 30));
		imagecopyresampled($im, $src, 0, 0, 0, 0, $w, $h, $info[0], $info[1]);
		if (!imagewebp($im, "$dir/$name$end.tmp", $q) || !rename("$dir/$name$end.tmp", "$dir/$name$end.webp")) return '';
	}
	return "$name.webp";
}
/* Картинки, которых уже нет ни на сайте, ни в черновике, ни в историях, держим ещё месяц и убираем */
function tc_media_trim(): void {
	$used = ''; foreach (['*.json', 'history/*.json', 'site-history/*.json'] as $g) foreach (glob(TC_MAP_DIR . "/$g") ?: [] as $f) $used .= file_get_contents($f);
	foreach (glob(TC_MAP_DIR . '/media/*.webp') ?: [] as $f) if (filemtime($f) < time() - 30 * 86400 && !str_contains($used, substr(basename($f), 0, 20))) unlink($f);
}
