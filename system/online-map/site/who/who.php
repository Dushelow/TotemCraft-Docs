<?php
/* Вход игроков по нику и паролю с сервера: общий код для me.php и шапки (inc-menu.php).
   Пароль и места знает только игровой сервер (data/tc_who.py). Спрашиваем его через /livemap/who, разговор зашифрован ключом who.key:
   он лежит в /var/lib/totemcraft-map и совпадает с /etc/tc-who.key игрового сервера. Нет ключа: входа игроков на сайте просто нет.
   Сессии в players.json: отпечаток куки, ник, клан, срок. Паролей и адресов здесь нет. */
require_once __DIR__ . '/home-store.php';
define('TC_WHO', getenv('TC_WHO') ?: 'https://totemcraft.net/livemap/who'); // отвечает этот же сервер, наружу запрос не идёт
const TC_ME = '__Host-tc_me';
const TC_ME_DAYS = 30;    // столько помним вход. Срок идёт от последнего захода; смена пароля, бан и «Выйти» закрывают сразу
const TC_ME_TRIES = 10;   // неудачных попыток с одного адреса за 15 минут. На один ник столько же считает игровой сервер

function tc_game_key(): string {
	$k = trim((string) @file_get_contents(TC_MAP_DIR . '/who.key'));
	return preg_match('/^[0-9a-f]{64}$/', $k) ? hex2bin($k) : '';
}
/* Вопрос игровому серверу. null: он молчит. После неудачи пять секунд не спрашиваем о местах, чтобы страницы сайта не ждали */
function tc_game_ask(array $q): ?array {
	$key = tc_game_key(); $down = TC_MAP_DIR . '/cache/who.down'; $wait = $q['do'] !== 'login';
	if ($key === '' || ($wait && time() - (int) @filemtime($down) < 5)) return null;
	$n = random_bytes(12);
	$c = curl_init(TC_WHO);
	curl_setopt_array($c, [CURLOPT_POSTFIELDS => $n . sodium_crypto_aead_chacha20poly1305_ietf_encrypt(json_encode($q + ['t' => time()], JSON_THROW_ON_ERROR), 'tc-who-q1', $n, $key),
		CURLOPT_HTTPHEADER => ['Content-Type: application/octet-stream', 'Expect:'], CURLOPT_RETURNTRANSFER => true, CURLOPT_FAILONERROR => true, CURLOPT_CONNECTTIMEOUT => 1, CURLOPT_TIMEOUT => $wait ? 3 : 8,
		CURLOPT_RESOLVE => ['totemcraft.net:443:127.0.0.1'], CURLOPT_SSL_VERIFYPEER => false, CURLOPT_SSL_VERIFYHOST => 0]); // своя петля; подлинность проверяет шифр
	$r = curl_exec($c);
	$a = is_string($r) && strlen($r) > 28 ? sodium_crypto_aead_chacha20poly1305_ietf_decrypt(substr($r, 12), 'tc-who-a1' . $n, substr($r, 0, 12), $key) : false;
	$a = is_string($a) ? json_decode($a, true) : null;
	if (is_array($a) && ($a['error'] ?? '') !== 'down') return $a;
	if (!is_dir(dirname($down))) @mkdir(dirname($down), 0750);
	@touch($down);
	return null;
}

function tc_players(callable $f): bool { return tc_map_change('players.json', $f, false); }
/* Вошедший игрок или null */
function tc_player(): ?array {
	$c = $_COOKIE[TC_ME] ?? ''; $t = is_string($c) && $c !== '' ? hash('sha256', $c) : '';
	if ($t !== '') foreach (tc_map_read('players.json')['sessions'] ?? [] as $s) if (hash_equals($s['t'], $t) && $s['exp'] > time()) return $s;
	return null;
}
/* Кто вошёл, для шапки и карты. panel: вошёл в админ-панель сайта; admin: видит на карте всех */
function tc_me(): ?array {
	$p = tc_player(); $panel = tc_session() !== '';
	if (!$p && !$panel) return null;
	return ['nick' => $p['nick'] ?? 'Админ', 'clan' => $p['clan'] ?? '', 'skin' => $p['skin'] ?? '', 'game' => (bool) $p, 'admin' => $panel || !empty($p['admin']), 'panel' => $panel];
}
function tc_me_cookie(string $value, int $exp = 0): void {
	setcookie(TC_ME, $value, ['expires' => $exp, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax']);
	if ($value === '') unset($_COOKIE[TC_ME]); else $_COOKIE[TC_ME] = $value;
}
/* Попытка считается до проверки пароля: сто запросов сразу не проскочат */
function tc_player_attempt(): void {
	$who = tc_who(); $busy = false;
	$ok = tc_players(function (array $a) use ($who, &$busy) {
		$a['fails'] = array_values(array_filter($a['fails'] ?? [], fn($f) => $f['at'] > time() - 900));
		if (count(array_filter($a['fails'], fn($f) => $f['w'] === $who)) >= TC_ME_TRIES) { $busy = true; return null; }
		$a['fails'][] = ['w' => $who, 'at' => time()];
		return $a;
	});
	if ($busy) tc_out(429, ['error' => 'Слишком много попыток. Подождите 15 минут.']);
	if (!$ok) tc_out(500, ['error' => 'Сейчас не получается войти. Попробуйте позже.']);
}
function tc_player_enter(array $me, string $v): void {
	$key = bin2hex(random_bytes(32)); $who = tc_who(); $old = tc_player();
	tc_players(function (array $a) use ($me, $v, $key, $who, $old) {
		$a['fails'] = array_values(array_filter($a['fails'] ?? [], fn($f) => $f['w'] !== $who));
		$s = array_values(array_filter($a['sessions'] ?? [], fn($s) => $s['exp'] > time() && $s['t'] !== ($old['t'] ?? '')));
		$s[] = ['t' => hash('sha256', $key), 'exp' => time() + TC_ME_DAYS * 86400, 'v' => $v] + tc_player_card($me);
		$a['sessions'] = array_slice($s, -3000);
		return $a;
	});
	tc_me_cookie($key, time() + TC_ME_DAYS * 86400);
}
/* Заходит: отодвигаем срок, не чаще раза в сутки. Старые входы на 12 часов тоже становятся долгими */
function tc_player_renew(array $p): void {
	$exp = time() + TC_ME_DAYS * 86400;
	if ($p['exp'] > $exp - 86400) return;
	$ok = tc_players(function (array $a) use ($p, $exp) {
		foreach ($a['sessions'] ?? [] as $i => $s) if ($s['t'] === $p['t']) $a['sessions'][$i]['exp'] = $exp;
		return $a;
	});
	if ($ok) tc_me_cookie($_COOKIE[TC_ME], $exp);
}
function tc_player_card(array $me): array {
	return ['nick' => (string) $me['nick'], 'clan' => (string) ($me['clan'] ?? ''), 'skin' => (string) ($me['skin'] ?? ''), 'admin' => !empty($me['admin'])];
}
/* Сменился клан, скин или права: запоминаем, чтобы шапка не отставала */
function tc_player_update(array $p, array $me): void {
	$card = tc_player_card($me);
	if (array_intersect_key($p, $card) == $card) return;
	tc_players(function (array $a) use ($p, $card) {
		foreach ($a['sessions'] ?? [] as $i => $s) if ($s['t'] === $p['t']) $a['sessions'][$i] = $card + $s;
		return $a;
	});
}
function tc_player_leave(): void {
	$p = tc_player();
	if ($p) tc_players(function (array $a) use ($p) { $a['sessions'] = array_values(array_filter($a['sessions'] ?? [], fn($s) => $s['t'] !== $p['t'])); return $a; });
	tc_me_cookie('', 1);
}
