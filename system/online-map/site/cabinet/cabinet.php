<?php
/* Кабинет владельца. На сервере файл лежит под другим именем (адрес знает владелец), ссылок на него нигде нет.
   Пароль владелец задаёт сам по одноразовой ссылке (map-places setup), хранится только его отпечаток. */
require __DIR__ . '/lib/module/map-store.php';
const TC_COOKIE = '__Host-tc_cab';
const TC_DAYS = 30;
header('X-Robots-Tag: noindex, nofollow');
header('X-Frame-Options: DENY');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('Cache-Control: no-store');
header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");

function tc_cookie(string $value, int $exp): void {
	setcookie(TC_COOKIE, $value, ['expires' => $exp, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
}
function tc_session(): string {
	$c = $_COOKIE[TC_COOKIE] ?? '';
	$t = is_string($c) && $c !== '' ? hash('sha256', $c) : '';
	if ($t !== '') foreach (tc_map_read('auth.json')['sessions'] ?? [] as $s) if (hash_equals($s['t'], $t) && $s['exp'] > time()) return $t;
	return '';
}
function tc_auth(callable $f): bool { return tc_map_change('auth.json', $f, false); }
function tc_enter(array &$a): void {
	$key = bin2hex(random_bytes(32)); $exp = time() + TC_DAYS * 86400;
	$a['sessions'] = array_values(array_filter($a['sessions'] ?? [], fn($s) => $s['exp'] > time()));
	$a['sessions'][] = ['t' => hash('sha256', $key), 'exp' => $exp, 'at' => gmdate('Y-m-d H:i')];
	$a['sessions'] = array_slice($a['sessions'], -20);
	tc_cookie($key, $exp);
}
function tc_hash(string $p): string { return password_hash($p, defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT); }
function tc_password($p): string {
	if (!is_string($p) || mb_strlen($p) < 10 || strlen($p) > 300) tc_out(400, ['error' => 'Пароль: не короче 10 знаков.']);
	return $p;
}
/* Не больше 5 неудачных входов за 15 минут с одного адреса. Попытку записываем до проверки пароля */
function tc_attempt(): void {
	$who = tc_who(); $busy = false;
	$ok = tc_auth(function (array $a) use ($who, &$busy) {
		$a['fails'] = array_values(array_filter($a['fails'] ?? [], fn($f) => $f['at'] > time() - 900));
		if (count(array_filter($a['fails'], fn($f) => $f['w'] === $who)) >= 5) { $busy = true; return null; }
		$a['fails'][] = ['w' => $who, 'at' => time()];
		return $a;
	});
	if ($busy) tc_out(429, ['error' => 'Слишком много попыток. Подождите 15 минут.']);
	if (!$ok) tc_out(500, ['error' => 'Сейчас не получается войти. Попробуйте позже.']);
}
function tc_state(): array {
		$log = array_reverse(tc_map_read('log.json'));
	$queue = array_map(function ($q) { unset($q['who']); return $q; }, array_reverse(tc_map_read('queue.json')));
	$notice = tc_map_read('notice.json');
	return ['queue' => array_slice($queue, 0, 200), 'places' => tc_map_read('places.json'), 'log' => array_slice($log, 0, 100), 'notice' => (object) $notice, 'now' => time(),
		'sessions' => count(array_filter(tc_map_read('auth.json')['sessions'] ?? [], fn($s) => $s['exp'] > time()))];
}
/* Поля места из формы. Чего нет в форме (radius), остаётся как было */
function tc_place(array $in): array {
	$p = ['name' => tc_text($in['name'] ?? '', 60), 'text' => tc_text($in['text'] ?? '', 400), 'by' => tc_text($in['by'] ?? '', 40), 'keys' => tc_text($in['keys'] ?? '', 200),
		'x' => tc_int($in['x'] ?? null, -10000, 10000), 'y' => tc_int($in['y'] ?? null, -64, 320), 'z' => tc_int($in['z'] ?? null, -10000, 10000),
		'rank' => is_numeric($in['rank'] ?? null) ? round(max(0, min(99, (float) $in['rank'])), 2) : 20, 'zoom' => tc_int($in['zoom'] ?? null, -7, 0) ?? -2, 'hide' => !empty($in['hide'])];
	$p['kind'] = in_array($in['kind'] ?? '', array_merge(['start'], TC_MAP_KINDS), true) ? $in['kind'] : 'build';
	$p['icon'] = in_array($in['icon'] ?? '', array_merge(['ship'], TC_MAP_ICONS), true) ? $in['icon'] : 'house';
	$p['wiki'] = preg_replace('~^https://(?:ru\.)?wiki\.totemcraft\.net~', '', tc_text($in['wiki'] ?? '', 200));
	if (mb_strlen($p['name']) < 2) tc_out(400, ['error' => 'Напишите название.']);
	if ($p['x'] === null || $p['y'] === null || $p['z'] === null) tc_out(400, ['error' => 'Проверьте координаты: X и Z до 10 000, Y от -64 до 320.']);
	if ($p['wiki'] !== '' && !preg_match('~^/[A-Za-z0-9/_-]+$~', $p['wiki'])) tc_out(400, ['error' => 'Ссылка должна вести на wiki.totemcraft.net.']);
	return $p;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
	if (!tc_own_origin()) tc_out(403, ['error' => 'Обновите страницу.']);
	$in = tc_body(16384);
	$do = is_string($in['do'] ?? null) ? $in['do'] : '';
	if ($do === 'login' || $do === 'setup') {
		tc_attempt();
		$auth = tc_map_read('auth.json'); $who = tc_who();
		if ($do === 'login') {
			$pass = is_string($in['password'] ?? null) ? substr($in['password'], 0, 300) : '';
			if (empty($auth['hash']) || !password_verify($pass, $auth['hash'])) tc_out(403, ['error' => 'Пароль не подошёл.']);
			tc_auth(function (array $a) use ($who) { $a['fails'] = array_values(array_filter($a['fails'] ?? [], fn($f) => $f['w'] !== $who)); tc_enter($a); return $a; });
			tc_log('владелец', 'Вход в кабинет');
		} else {
			$t = hash('sha256', is_string($in['key'] ?? null) ? $in['key'] : ''); $set = $auth['setup'] ?? null;
			if (!$set || !hash_equals($set['t'], $t) || $set['exp'] < time()) tc_out(403, ['error' => 'Ссылка уже использована или устарела. Попросите новую.']);
			$hash = tc_hash(tc_password($in['password'] ?? null)); $used = true;
			tc_auth(function (array $a) use ($t, $hash, &$used) {
				if (($a['setup']['t'] ?? '') !== $t) return null; // ссылку успели использовать
				$used = false; unset($a['setup']); $a['hash'] = $hash; $a['sessions'] = []; $a['fails'] = []; tc_enter($a); return $a;
			});
			if ($used) tc_out(403, ['error' => 'Ссылка уже использована.']);
			tc_log('владелец', 'Задан пароль кабинета');
		}
		tc_out(200, tc_state());
	}
	$session = tc_session();
	if ($session === '') tc_out(401, ['error' => 'Войдите ещё раз.']);
	$me = 'владелец'; $error = ''; $id = is_string($in['id'] ?? null) ? $in['id'] : '';
	switch ($do) {
		case 'state': break;
		case 'logout':
			tc_auth(function (array $a) use ($session) { $a['sessions'] = array_values(array_filter($a['sessions'] ?? [], fn($s) => $s['t'] !== $session)); return $a; });
			tc_cookie('', 1); tc_out(200, ['ok' => true]);
		case 'logoutall':
			tc_auth(function (array $a) { $a['sessions'] = []; return $a; });
			tc_cookie('', 1); tc_out(200, ['ok' => true]);
		case 'password':
			tc_attempt();
			if (!password_verify(is_string($in['old'] ?? null) ? $in['old'] : '', tc_map_read('auth.json')['hash'] ?? '')) tc_out(403, ['error' => 'Старый пароль не подошёл.']);
			$hash = tc_hash(tc_password($in['password'] ?? null));
			tc_auth(function (array $a) use ($hash) { $a['hash'] = $hash; $a['sessions'] = []; $a['fails'] = []; tc_enter($a); return $a; });
			tc_log($me, 'Сменён пароль кабинета'); break;
		case 'approve': $error = tc_approve($id, $me, isset($in['place']) && is_array($in['place']) ? tc_place($in['place']) : []); break;
		case 'reject': $error = tc_reject($id, $me, tc_text($in['reason'] ?? '', 200)); break;
		case 'delete': $error = tc_place_delete($id, $me); break;
		case 'save':
			$place = tc_place(is_array($in['place'] ?? null) ? $in['place'] : []);
			$new = $id === ''; if ($new) $id = 'm' . bin2hex(random_bytes(5));
			$ok = tc_places_change($me, ($new ? 'Добавлено место «' : 'Изменено место «') . $place['name'] . '»', function (array $all) use ($place, $id, $new) {
				if ($new) { $all[] = ['id' => $id] + $place; return $all; }
				$hit = false;
				foreach ($all as &$p) if ($p['id'] === $id) { $p = array_merge($p, $place); $hit = true; }
				return $hit ? $all : null;
			});
			if (!$ok) $error = 'Не записалось: такого места уже нет.';
			break;
		case 'restore':
			if (!preg_match('/^\d{8}-\d{6}-[0-9a-f]{4}$/', $id) || !is_file(TC_MAP_DIR . "/history/$id.json")) { $error = 'Эта копия уже не хранится.'; break; }
			$old = tc_map_read("history/$id.json");
			if (!tc_places_change($me, 'Возвращён прежний список мест', fn(array $all) => $old)) { $error = 'Не записалось.'; break; }
			/* Заявки идут вслед за картой: место пропало - заявка снова ждёт, вернулось - снова принята */
			$ids = array_column($old, 'id');
			tc_map_change('queue.json', function (array $all) use ($ids) {
				foreach ($all as &$q) {
					$on = in_array($q['id'], $ids, true);
					if ($q['status'] === 'ok' && !$on) $q['status'] = 'wait';
					elseif ($on && $q['status'] !== 'ok') { $q['status'] = 'ok'; $q['reason'] = ''; }
				}
				return $all;
			});
			break;
		case 'notice':
			$text = tc_text($in['text'] ?? '', 200); $hours = tc_int($in['hours'] ?? 0, 0, 8760) ?? 0;
			if (!tc_map_change('notice.json', fn(array $n) => ['text' => $text, 'kind' => ($in['kind'] ?? '') === 'warn' ? 'warn' : 'info', 'until' => $hours ? time() + $hours * 3600 : 0, 'at' => time()], false)) { $error = 'Не записалось.'; break; }
			tc_log($me, $text === '' ? 'Объявление снято' : 'Объявление: ' . $text); break;
		default: $error = 'Нет такого действия.';
	}
	if ($error) tc_out(400, ['error' => $error]);
	tc_out(200, tc_state());
}
$v = fn(string $f) => '/lib/' . $f . '?v=' . (int) @filemtime(__DIR__ . '/lib/' . $f);
?>
<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Кабинет</title>
<link rel="stylesheet" href="<?php echo $v('css/cabinet.css'); ?>">
</head>
<body>
<main id="app"><p class="load">Загружаем…</p></main>
<script src="<?php echo $v('js/map-icons.js'); ?>" data-cfasync="false"></script>
<script src="<?php echo $v('js/cabinet.js'); ?>" data-cfasync="false"></script>
</body>
</html>
