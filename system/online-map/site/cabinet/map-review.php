<?php
/* Проверка заявок ИИ-ассистентом. Может только смотреть ждущие заявки, принимать и отклонять, а ещё забрать копию данных (map-watch). Ключ: map-places bot-key */
require __DIR__ . '/lib/module/map-store.php';
$key = (string) preg_replace('/^Bearer\s+/i', '', $_SERVER['HTTP_AUTHORIZATION'] ?? '');
$good = tc_map_read('auth.json')['bot'] ?? '';
if ($key === '' || $good === '' || !hash_equals($good, hash('sha256', $key))) { http_response_code(404); exit; }
$who = 'ИИ-ассистент';
$in = tc_body();
$do = $in['do'] ?? 'list';
$id = is_string($in['id'] ?? null) ? $in['id'] : '';
if ($do === 'list') {
	$wait = array_values(array_filter(tc_map_read('queue.json'), fn($q) => $q['status'] === 'wait'));
	tc_out(200, ['wait' => array_map(function ($q) { unset($q['who']); return $q; }, $wait)]);
}
if ($do === 'export') tc_out(200, tc_export());
$error = $do === 'approve' ? tc_approve($id, $who) : ($do === 'reject' ? tc_reject($id, $who, tc_text($in['reason'] ?? '', 200)) : 'Нет такого действия.');
tc_out($error ? 400 : 200, $error ? ['error' => $error] : ['ok' => true]);
