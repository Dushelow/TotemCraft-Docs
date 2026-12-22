<?php
/* Хранилище карты и админ-панели. Общий код для map.php, map-add.php, map-review.php, admin.php и команды map-places.
   Файлы в /var/lib/totemcraft-map: places.json (всё, что на карте), queue.json (заявки), notice.json (объявление),
   log.json (журнал), site*.json и media/ (главная страница, см. home-store.php), history/ (список мест до каждой правки), auth.json (вход), trusted.json (чьим заголовкам с адресом верим). */
define('TC_MAP_DIR', getenv('TC_MAP_DIR') ?: '/var/lib/totemcraft-map'); // своя папка нужна только тестам
const TC_MAP_KINDS = ['city', 'build', 'trade'];
const TC_MAP_ICONS = ['house', 'castle', 'church', 'clock', 'lighthouse', 'mill', 'shop', 'tent', 'bridge', 'pyramid', 'statue', 'torii', 'tree', 'spruce', 'cherry', 'flower', 'mushroom', 'cactus', 'wheat', 'mountain', 'island', 'fish', 'snow', 'fire', 'pit', 'portal', 'eye', 'rail', 'boat', 'anchor', 'sign', 'compass', 'flag', 'chest', 'emerald', 'gold', 'diamond', 'pickaxe', 'anvil', 'potion', 'book', 'swords', 'shield', 'creeper', 'skull', 'mug', 'cake', 'bed', 'note', 'bell', 'lantern', 'star', 'heart', 'crown'];

function tc_map_read(string $file): array {
	$data = json_decode((string) @file_get_contents(TC_MAP_DIR . '/' . $file), true);
	return is_array($data) ? $data : [];
}
function tc_map_write(string $file, array $data): bool {
	$tmp = TC_MAP_DIR . '/' . $file . '.tmp';
	$json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
	return $json !== false && file_put_contents($tmp, $json) !== false && chmod($tmp, 0640) && rename($tmp, TC_MAP_DIR . '/' . $file);
}
/* Меняет файл под замком: две правки сразу не затрут друг друга. $change возвращает новое содержимое или null */
function tc_map_change(string $file, callable $change, bool $list = true): bool {
	$lock = @fopen(TC_MAP_DIR . '/lock', 'c');
	if (!$lock || !flock($lock, LOCK_EX)) return false;
	$new = $change(tc_map_read($file));
	$ok = $new === null || tc_map_write($file, $list ? array_values($new) : $new);
	flock($lock, LOCK_UN);
	return $ok;
}
/* Вошёл ли владелец: отпечаток его входа или пустая строка */
const TC_COOKIE = '__Host-tc_cab';
function tc_session(): string {
	$c = $_COOKIE[TC_COOKIE] ?? '';
	$t = is_string($c) && $c !== '' ? hash('sha256', $c) : '';
	if ($t !== '') foreach (tc_map_read('auth.json')['sessions'] ?? [] as $s) if (hash_equals($s['t'], $t) && $s['exp'] > time()) return $t;
	return '';
}
/* Однострочный текст без управляющих знаков */
function tc_text($value, int $max): string {
	$value = is_string($value) && mb_check_encoding($value, 'UTF-8') ? $value : '';
	return mb_substr(trim((string) preg_replace('/[\p{C}\s]+/u', ' ', $value)), 0, $max);
}
function tc_int($value, int $min, int $max): ?int {
	$n = filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => $min, 'max_range' => $max]]);
	return $n === false ? null : $n;
}
/* Адрес посетителя: заголовкам верим, только если запрос пришёл от Cloudflare или нашего прокси */
function tc_ip(): string {
	$ip = $_SERVER['REMOTE_ADDR'] ?? '';
	$trust = tc_map_read('trusted.json');
	$in = function (array $nets) use ($ip): bool {
		$a = ip2long($ip);
		foreach ($nets as $net) {
			[$base, $bits] = array_pad(explode('/', $net), 2, '32');
			if ($a !== false && ($a >> (32 - (int) $bits)) === (ip2long($base) >> (32 - (int) $bits))) return true;
		}
		return false;
	};
	if ($in($trust['cloudflare'] ?? []) && !empty($_SERVER['HTTP_CF_CONNECTING_IP'])) return $_SERVER['HTTP_CF_CONNECTING_IP'];
	if ($in($trust['proxy'] ?? []) && !empty($_SERVER['HTTP_X_REAL_IP'])) return $_SERVER['HTTP_X_REAL_IP'];
	return $ip;
}
/* Отпечаток адреса: сам адрес нигде не храним */
function tc_who(): string {
	$salt = TC_MAP_DIR . '/salt';
	if (!is_file($salt)) @file_put_contents($salt, bin2hex(random_bytes(16)));
	return substr(hash('sha256', tc_ip() . @file_get_contents($salt)), 0, 16);
}
function tc_own_origin(): bool {
	return in_array(parse_url($_SERVER['HTTP_ORIGIN'] ?? '', PHP_URL_HOST), ['totemcraft.net', 'www.totemcraft.net', 'ru.totemcraft.net'], true)
		&& stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') === 0;
}
function tc_out(int $code, array $data): void {
	http_response_code($code);
	header('Content-Type: application/json; charset=utf-8');
	header('Cache-Control: no-store');
	echo json_encode($data, JSON_UNESCAPED_UNICODE);
	exit;
}
function tc_body(int $max = 8192): array {
	$in = json_decode((string) file_get_contents('php://input', false, null, 0, $max), true);
	return is_array($in) ? $in : [];
}

/* ---------- Действия с записью в журнал ---------- */
function tc_log(string $who, string $what, string $snap = ''): void {
	tc_map_change('log.json', function (array $log) use ($who, $what, $snap) {
		$log[] = ['at' => gmdate('Y-m-d H:i'), 'who' => $who, 'what' => $what, 'snap' => $snap];
		return array_slice($log, -300);
	});
}
/* Правка списка мест: прежний список остаётся в history/, его можно вернуть из админ-панели */
function tc_places_change(string $who, string $what, callable $change): bool {
	$snap = ''; $done = false;
	$ok = tc_map_change('places.json', function (array $all) use ($change, &$snap, &$done) {
		$new = $change($all);
		if ($new === null) return null;
		$dir = TC_MAP_DIR . '/history';
		if (!is_dir($dir)) mkdir($dir, 0750);
		$snap = gmdate('Ymd-His') . '-' . bin2hex(random_bytes(2));
		if (!tc_map_write("history/$snap.json", $all)) { $snap = ''; return null; }
		foreach (array_slice(array_reverse(glob("$dir/*.json")), 100) as $old) unlink($old);
		$done = true;
		return $new;
	});
	if ($ok && $done) tc_log($who, $what, $snap);
	return $ok && $done;
}
/* Копия данных: всё, кроме входа в админ-панель и отпечатков адресов. Её же понимает map-places restore */
function tc_export(): array {
	$site = tc_map_read('site.json');
	$queue = array_map(function ($q) { unset($q['who']); return $q; }, tc_map_read('queue.json'));
	return ['format' => 1, 'at' => gmdate('Y-m-d H:i:s'), 'places' => tc_map_read('places.json'), 'queue' => $queue, 'notice' => (object) tc_map_read('notice.json'), 'site' => (object) $site, 'log' => tc_map_read('log.json')];
}
function tc_queue_get(string $id): ?array {
	foreach (tc_map_read('queue.json') as $q) if ($q['id'] === $id) return $q;
	return null;
}
function tc_queue_status(string $id, string $status, string $reason): bool {
	return tc_map_change('queue.json', function (array $all) use ($id, $status, $reason) {
		foreach ($all as &$q) if ($q['id'] === $id) { $q['status'] = $status; $q['reason'] = $reason; }
		return $all;
	});
}
function tc_approve(string $id, string $who, array $edit = []): string {
	$q = tc_queue_get($id);
	if (!$q || $q['status'] !== 'wait') return 'Этой заявки нет среди ждущих.';
	$place = array_merge(['id' => $id, 'name' => $q['name'], 'kind' => $q['kind'], 'icon' => $q['icon'], 'x' => $q['x'], 'y' => $q['y'], 'z' => $q['z'],
		'rank' => 20, 'zoom' => -2, 'text' => $q['text'], 'by' => $q['nick'], 'keys' => $q['nick']], $edit, ['id' => $id]);
	$ok = tc_places_change($who, 'Принята заявка «' . $place['name'] . '» от ' . $q['nick'], function (array $all) use ($place) {
		$all = array_filter($all, fn($p) => $p['id'] !== $place['id']); $all[] = $place; return $all;
	});
	return $ok && tc_queue_status($id, 'ok', '') ? '' : 'Не записалось.';
}
function tc_reject(string $id, string $who, string $reason): string {
	$q = tc_queue_get($id);
	if (!$q || $q['status'] !== 'wait') return 'Этой заявки нет среди ждущих.';
	if ($reason === '') return 'Напишите причину: её увидит игрок.';
	if (!tc_queue_status($id, 'no', $reason)) return 'Не записалось.';
	tc_log($who, 'Отклонена заявка «' . $q['name'] . '» от ' . $q['nick'] . ': ' . $reason);
	return '';
}
function tc_place_delete(string $id, string $who): string {
	$name = '';
	$ok = tc_places_change($who, 'Удалено место ' . $id, function (array $all) use ($id, &$name) {
		$left = array_filter($all, fn($p) => $p['id'] !== $id);
		return count($left) < count($all) ? $left : null;
	});
	if ($ok) tc_queue_status($id, 'no', 'Место убрали с карты');
	return $ok ? '' : 'Такого места нет.';
}
