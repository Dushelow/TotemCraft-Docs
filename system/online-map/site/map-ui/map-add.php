<?php
/* Приём мест с карты. POST: новая заявка. GET ?ids=a,b: что решили по своим заявкам. На карту попадает только проверенное. */
require __DIR__ . '/lib/module/map-store.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function tc_out(int $code, array $data): void {
	http_response_code($code);
	echo json_encode($data, JSON_UNESCAPED_UNICODE);
	exit;
}
function tc_text($value, int $max): string {
	$value = is_string($value) && mb_check_encoding($value, 'UTF-8') ? $value : '';
	$value = trim((string) preg_replace('/[\p{C}\s]+/u', ' ', $value));
	return mb_substr($value, 0, $max);
}

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
	$ids = array_slice(explode(',', is_string($_GET['ids'] ?? null) ? $_GET['ids'] : ''), 0, 20);
	$out = [];
	foreach (tc_map_read('queue.json') as $q) {
		if (in_array($q['id'], $ids, true)) $out[$q['id']] = ['status' => $q['status'], 'reason' => $q['reason'] ?? ''];
	}
	tc_out(200, ['places' => (object) $out]);
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST') tc_out(405, ['error' => 'Так нельзя.']);

$origin = parse_url($_SERVER['HTTP_ORIGIN'] ?? '', PHP_URL_HOST);
if (!in_array($origin, ['totemcraft.net', 'www.totemcraft.net', 'ru.totemcraft.net'], true)
	|| stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') !== 0) tc_out(403, ['error' => 'Откройте карту на totemcraft.net и попробуйте ещё раз.']);

$in = json_decode((string) file_get_contents('php://input', false, null, 0, 8192), true);
if (!is_array($in)) tc_out(400, ['error' => 'Не получилось прочитать заявку.']);
if (!empty($in['site'])) tc_out(200, ['id' => 'u' . bin2hex(random_bytes(5))]); // поле-ловушка: люди его не видят

$name = tc_text($in['name'] ?? '', 40);
$text = tc_text($in['text'] ?? '', 200);
$nick = tc_text($in['nick'] ?? '', 17);
$x = filter_var($in['x'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => -10000, 'max_range' => 10000]]);
$z = filter_var($in['z'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => -10000, 'max_range' => 10000]]);
$y = filter_var($in['y'] ?? 64, FILTER_VALIDATE_INT, ['options' => ['min_range' => -64, 'max_range' => 320]]);
if (mb_strlen($name) < 3) tc_out(400, ['error' => 'Напишите название, хотя бы 3 буквы.']);
if (!preg_match('/^\.?[A-Za-z0-9_]{3,16}$/', $nick)) tc_out(400, ['error' => 'Проверьте ник: латинские буквы, цифры и _.']);
if ($x === false || $z === false) tc_out(400, ['error' => 'Проверьте координаты: на карте до 10 000 блоков в каждую сторону.']);

$salt = TC_MAP_DIR . '/salt';
if (!is_file($salt)) @file_put_contents($salt, bin2hex(random_bytes(16)));
$ip = $_SERVER['HTTP_CF_CONNECTING_IP'] ?? $_SERVER['HTTP_X_REAL_IP'] ?? $_SERVER['REMOTE_ADDR'];
$who = substr(hash('sha256', $ip . @file_get_contents($salt)), 0, 16); // сам адрес не храним

$place = [
	'id' => 'u' . bin2hex(random_bytes(5)), 'status' => 'wait', 'at' => gmdate('Y-m-d H:i'), 'who' => $who, 'nick' => $nick,
	'name' => $name, 'text' => $text, 'x' => $x, 'y' => $y === false ? 64 : $y, 'z' => $z,
	'kind' => in_array($in['kind'] ?? '', TC_MAP_KINDS, true) ? $in['kind'] : 'build',
	'icon' => in_array($in['icon'] ?? '', TC_MAP_ICONS, true) ? $in['icon'] : 'house',
];
$error = '';
$ok = tc_map_change('queue.json', function (array $all) use ($place, $who, &$error) {
	$day = gmdate('Y-m-d H:i', time() - 86400); $mine = 0; $wait = 0;
	foreach ($all as $q) {
		if ($q['who'] === $who && $q['at'] > $day) $mine++;
		if ($q['status'] === 'wait') $wait++;
	}
	if ($mine >= 5) $error = 'За сутки можно прислать 5 мест. Остальные добавьте завтра.';
	elseif ($wait >= 200) $error = 'Сейчас слишком много заявок. Попробуйте завтра.';
	if ($error) return null;
	$all[] = $place;
	return $all;
});
if ($error) tc_out(429, ['error' => $error]);
if (!$ok) tc_out(500, ['error' => 'Не получилось сохранить. Попробуйте позже.']);
tc_out(200, ['id' => $place['id']]);
