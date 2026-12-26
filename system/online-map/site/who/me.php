<?php
/* Вход игроков и «Где я»: /me.
   GET: кто вошёл и кого ему видно на карте. seen = null: игровой сервер молчит, на карте остаётся прежнее.
   POST {do: login, nick, password}, {do: logout} и {do: say, text}: сообщение в общий чат игры. Кого видно, решает игровой сервер (data/tc_who.py). */
require __DIR__ . '/lib/module/who.php';
header('X-Content-Type-Options: nosniff');

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
	if (!tc_own_origin()) tc_out(403, ['error' => 'Обновите страницу.']);
	$in = tc_body(2048); $do = $in['do'] ?? '';
	if ($do === 'logout') { tc_player_leave(); tc_out(200, ['me' => tc_me()]); }
	if ($do === 'say') {
		if (!($p = tc_player())) tc_out(401, ['error' => 'Войдите под своим игровым ником.']);
		$r = tc_game_ask(['do' => 'say', 'nick' => $p['nick'], 'v' => $p['v'], 'text' => tc_text($in['text'] ?? null, 200)]);
		if (!empty($r['ok'])) tc_out(200, ['text' => $r['text'] ?? '']);
		if (!empty($r['gone'])) { tc_player_leave(); tc_out(401, ['error' => 'Вход устарел. Войдите ещё раз.']); }
		[$code, $text] = ['empty' => [400, 'Напишите сообщение.'], 'mute' => [403, 'Вам закрыт чат на сервере.'], 'bad' => [403, 'Такое не отправить: ссылки, реклама, политика и команды запрещены.'],
			'fast' => [429, 'Слишком часто. Подождите немного.'], 'same' => [429, 'Это вы только что написали.']][$r['error'] ?? ''] ?? [503, 'Игра не отвечает. Попробуйте через минуту.'];
		tc_out($code, ['error' => $text]);
	}
	if ($do !== 'login') tc_out(400, ['error' => 'Непонятный запрос.']);
	$nick = tc_text($in['nick'] ?? null, 20); $pass = is_string($in['password'] ?? null) ? $in['password'] : '';
	if ($nick === '' || $pass === '' || strlen($pass) > 300) tc_out(403, ['error' => 'Неверный ник или пароль.']);
	tc_player_attempt();
	$r = tc_game_ask(['do' => 'login', 'nick' => $nick, 'password' => $pass]);
	if (isset($r['me']['nick'], $r['v'])) { tc_player_enter($r['me'], (string) $r['v']); tc_out(200, ['me' => tc_me()]); }
	$why = ['no' => [403, 'Неверный ник или пароль.'], 'wait' => [429, 'Слишком много попыток. Подождите 15 минут.'], 'ban' => [403, 'Этот ник забанен на сервере.']];
	[$code, $text] = $why[$r['error'] ?? ''] ?? [503, 'Игровой сервер не отвечает. Попробуйте через минуту.'];
	tc_out($code, ['error' => $text]);
}

$p = tc_player(); $panel = tc_session() !== '';
if (!$p && !$panel) tc_out(200, ['me' => null]);
$r = tc_game_ask(['do' => 'seen', 'nick' => $p['nick'] ?? null, 'v' => $p['v'] ?? null, 'panel' => $panel]);
if (!empty($r['gone'])) { tc_player_leave(); tc_out(200, ['me' => tc_me(), 'seen' => []]); } // сменили пароль или забанили: вход закрыт
if ($p && isset($r['me'])) { tc_player_update($p, $r['me']); tc_player_renew($p); } // продлеваем, только когда игровой сервер подтвердил вход
tc_out(200, ['me' => tc_me(), 'seen' => is_array($r['seen'] ?? null) ? $r['seen'] : null]);
