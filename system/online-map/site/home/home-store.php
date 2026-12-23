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
const TC_ONCE = ['hero', 'online', 'join', 'records', 'builds', 'news'];
const TC_TYPES = ['hero', 'online', 'join', 'title', 'text', 'note', 'faq', 'gallery', 'count', 'records', 'builds', 'news'];
const TC_JOIN = ['a', 'pc', 'ph', 'far', 'go']; // тексты шагов «Как зайти»: получить доступ, добавить сервер с компьютера, с телефона, другой адрес, зайти
const TC_IMG = '~^(?:/img/site/[a-z0-9-]+\.webp|[0-9a-f]{20}\.webp)$~';

/* Файл с игрового сервера: спрашиваем не чаще раза в $fresh секунд и по одному, остальным отдаём прежний, пока он не старше $keep */
function tc_feed(string $name, int $fresh, int $keep): array {
	$dir = TC_MAP_DIR . '/cache'; $file = "$dir/$name"; $mark = "$file.try";
	if (!is_dir($dir)) @mkdir($dir, 0750);
	/* Пустая отметка: ещё не спрашивали. Копии нет: после неудачи спрашиваем снова через полминуты, а не через весь срок */
	$due = function () use ($file, $mark, $fresh) { clearstatcache(); return !@filesize($mark) || time() - filemtime($mark) >= (is_file($file) ? $fresh : min($fresh, 30)); };
	$none = !is_file($file);
	if ($none || $due()) {
		$lock = @fopen($mark, 'c');
		// копия есть: пока её обновляет другой посетитель, отдаём прежнюю. Копии нет: ждём его, это не дольше двух секунд
		if ($lock && flock($lock, $none ? LOCK_EX : LOCK_EX | LOCK_NB) && $due()) {
			fwrite($lock, '1'); fflush($lock); touch($mark);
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
		if (!in_array($type, TC_TYPES, true) || !preg_match('/^[a-z0-9]{1,16}$/', $id) || isset($seen["#$id"])) continue;
		if (in_array($type, TC_ONCE, true)) { if (isset($seen[$type])) continue; $seen[$type] = 1; }
		$seen["#$id"] = 1;
		$n = ['id' => $id, 'type' => $type, 'show' => !empty($b['show'])];
		if ($type === 'hero') $n = ['show' => true] + $n + ['h' => tc_lines($b['h'] ?? '', 80), 't' => tc_lines($b['t'] ?? '', 1200), 'ip' => preg_match('/^[a-z0-9.:-]{3,60}$/i', (string) ($b['ip'] ?? '')) ? $b['ip'] : 'play.totemcraft.net'];
		elseif (!in_array($type, ['online', 'news', 'join', 'note'], true)) $n['h'] = tc_text($b['h'] ?? '', 90);
		if ($type === 'title') $n['t'] = tc_text($b['t'] ?? '', 200);
		if ($type === 'text') { $n['t'] = tc_lines($b['t'] ?? '', 6000); $n['img'] = is_string($b['img'] ?? null) && preg_match(TC_IMG, $b['img']) ? $b['img'] : ''; }
		if ($type === 'join') {
			$std = tc_block(tc_site_default(), 'join'); // поля ещё нет в сохранённом: берём из site-default.json. Пустое поле это выбор владельца
			foreach (TC_JOIN as $k) $n[$k] = tc_lines($b[$k] ?? $std[$k], 400);
			$bot = trim((string) (is_string($b['bot'] ?? null) ? $b['bot'] : $std['bot'])); $n['bot'] = preg_match('~^https://[^\s"\'<>]{4,200}$~', $bot) ? $bot : '';
			$ru = trim((string) (is_string($b['ru'] ?? null) ? $b['ru'] : $std['ru'])); $n['ru'] = preg_match('/^[a-z0-9.:-]{3,60}$/i', $ru) ? $ru : '';
			$n['port'] = tc_int($b['port'] ?? null, 1, 65535) ?? $std['port'];
		}
		if ($type === 'note') $n['t'] = tc_lines($b['t'] ?? '', 600);
		if ($type === 'faq') { $n['q'] = []; foreach (array_slice(is_array($b['q'] ?? null) ? $b['q'] : [], 0, 30) as $q) if (is_array($q)) $n['q'][] = [tc_text($q[0] ?? '', 160), tc_lines($q[1] ?? '', 1500)]; }
		if ($type === 'gallery') $n['g'] = array_values(array_slice(array_filter(is_array($b['g'] ?? null) ? $b['g'] : [], fn($g) => is_string($g) && preg_match(TC_IMG, $g)), 0, 12));
		if ($type === 'count') $n['to'] = is_string($b['to'] ?? null) && tc_moment($b['to']) ? $b['to'] : '';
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
	/* «Как зайти» и новости появились позже: в сохранённых раньше страницах их нет. Спрятать можно, потерять нельзя */
	if (!isset($seen['join'])) array_unshift($out, tc_block(tc_site_clean(tc_site_default()), 'join'));
	if (!isset($seen['news'])) $out[] = ['id' => 'news', 'type' => 'news', 'show' => true];
	$at = fn($b) => ['hero' => 0, 'online' => 1][$b['type']] ?? 2;
	usort($out, fn($a, $b) => $at($a) <=> $at($b)); // порядок остальных usort не меняет
	return ['blocks' => $out] + (($in['tree'] ?? true) === false ? ['tree' => false] : []); // ёлка включена, пока её не выключили
}
function tc_site_default(): array { return json_decode((string) file_get_contents(__DIR__ . '/site-default.json'), true); }
/* «2026-12-28T00:00» по Москве в секунды; непонятное это 0 */
function tc_moment(string $s): int {
	$d = DateTime::createFromFormat('!Y-m-d\TH:i', $s, new DateTimeZone('Europe/Moscow')); return $d && $d->format('Y-m-d\TH:i') === $s ? $d->getTimestamp() : 0;
}
function tc_site_now(): int { return (int) (getenv('TC_NOW') ?: time()); }
/* Отложенная публикация: лежит в site-next.json, пришло время - выкладывает первый же посетитель. Таймер на сервере не нужен */
function tc_site_due(): void {
	$n = tc_map_read('site-next.json'); if (!$n || ($n['at'] ?? 0) > tc_site_now()) return;
	$run = TC_MAP_DIR . '/site-next.run'; if (!@rename(TC_MAP_DIR . '/site-next.json', $run)) return; // успел другой посетитель
	if (!empty($n['doc']['blocks'])) tc_site_put($n['who'] ?? 'владелец', $n['doc']);
	@unlink($run);
}
function tc_site_live(): array { tc_site_due(); $s = tc_map_read('site.json'); return empty($s['doc']['blocks']) ? ['at' => 0, 'doc' => tc_site_default()] : $s; }
function tc_site_draft(): array { $s = tc_map_read('site-draft.json'); return empty($s['doc']['blocks']) ? ['rev' => 0, 'doc' => tc_site_live()['doc']] : $s; }
function tc_block(array $doc, string $type): array { foreach ($doc['blocks'] as $b) if ($b['type'] === $type) return $b; return []; }

/* Для раздела «Сайт» админ-панели */
function tc_site_state(): array {
	$live = tc_site_live(); $draft = tc_site_draft(); $old = [];
	foreach (array_slice(array_reverse(glob(TC_MAP_DIR . '/site-history/*.json') ?: []), 0, 50) as $f) { $h = tc_map_read('site-history/' . basename($f)); $old[] = ['id' => basename($f, '.json'), 'at' => $h['at'] ?? 0, 'note' => $h['note'] ?? '']; }
	$next = tc_map_read('site-next.json');
	$draft['doc'] = tc_site_clean($draft['doc']); $live['doc'] = tc_site_clean($live['doc']); // блоки, которых раньше не было, это не правка
	return ['doc' => $draft['doc'], 'live' => $live['doc'], 'next' => $next['at'] ?? 0, 'pics' => tc_media_list(), 'rev' => $draft['rev'], 'changed' => $draft['doc'] != $live['doc'], 'at' => $live['at'], 'note' => $live['note'] ?? '', 'history' => $old,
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
	$name = fn($x) => ['hero' => 'Первый экран', 'online' => 'Сейчас играют', 'news' => 'Новости сервера', 'join' => 'Как зайти', 'note' => 'Важное'][$x['type']] ?? ($x['h'] !== '' ? $x['h'] : 'Без заголовка');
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
	if (tc_site_clean($draft['doc']) == tc_site_clean($live['doc'])) return 'На сайте уже эта версия.';
	$error = tc_site_put($who, $draft['doc']); if ($error === '') @unlink(TC_MAP_DIR . '/site-next.json'); // выложили сейчас: отложенная старше и больше не нужна
	return $error;
}
/* Выложить черновик, каким он стал сейчас, в назначенное время. '' вместо времени: отменить */
function tc_site_later(string $who, int $rev, string $when): string {
	if ($when === '') { if (is_file(TC_MAP_DIR . '/site-next.json')) { unlink(TC_MAP_DIR . '/site-next.json'); tc_log($who, 'Отложенная публикация отменена'); } return ''; }
	$draft = tc_site_draft(); $at = tc_moment($when);
	if ($draft['rev'] !== $rev) return 'Черновик изменили в другой вкладке. Обновите страницу.';
	if ($at <= tc_site_now() || $at > tc_site_now() + 366 * 86400) return 'Выберите время в будущем, не дальше года.';
	if (!tc_map_change('site-next.json', fn() => ['at' => $at, 'who' => $who, 'doc' => $draft['doc']], false)) return 'Не записалось.';
	tc_log($who, 'Публикация назначена на ' . (new DateTime("@$at"))->setTimezone(new DateTimeZone('Europe/Moscow'))->format('d.m.Y H:i')); return '';
}
function tc_site_put(string $who, array $doc): string {
	$live = tc_map_read('site.json'); if (empty($live['doc']['blocks'])) $live = ['at' => 0, 'doc' => tc_site_default()];
	$dir = TC_MAP_DIR . '/site-history'; if (!is_dir($dir)) mkdir($dir, 0750);
	if (!tc_map_write('site-history/' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(2)) . '.json', $live)) return 'Не записалось.';
	$note = tc_site_diff(tc_site_clean($live['doc']), tc_site_clean($doc));
	if (!tc_map_change('site.json', fn() => ['at' => time(), 'note' => $note, 'doc' => $doc], false)) return 'Не записалось.';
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
/* Что уже загружали, новые сверху: чтобы выбрать, а не загружать снова */
function tc_media_list(): array {
	$f = array_filter(glob(TC_MAP_DIR . '/media/*.webp') ?: [], fn($x) => !str_ends_with($x, '-s.webp')); usort($f, fn($a, $b) => filemtime($b) <=> filemtime($a));
	return array_merge(array_map('basename', array_slice($f, 0, 60)), array_values(array_unique(array_filter(array_column(tc_site_default()['blocks'], 'img')))));
}
/* Картинки, которых уже нет ни на сайте, ни в черновике, ни в историях, держим ещё месяц и убираем */
function tc_media_trim(): void {
	$used = ''; foreach (['*.json', 'history/*.json', 'site-history/*.json'] as $g) foreach (glob(TC_MAP_DIR . "/$g") ?: [] as $f) $used .= file_get_contents($f);
	foreach (glob(TC_MAP_DIR . '/media/*.webp') ?: [] as $f) if (filemtime($f) < time() - 30 * 86400 && !str_contains($used, substr(basename($f), 0, 20))) unlink($f);
}
