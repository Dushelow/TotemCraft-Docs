<?php
/* Онлайн и общий чат: /live. Все посетители читают один сохранённый ответ, игровой сервер спрашиваем не чаще раза в 3 секунды.
   /live?n отдаёт только число играющих. Нет свежих данных: online = null, и строка на сайте пропадает. */
require __DIR__ . '/lib/module/home-store.php';
$d = tc_feed('live.json', 3, 86400);
$hide = array_map('strtolower', tc_block(tc_site_live()['doc'], 'records')['hide'] ?? []);
$seen = fn($nick) => is_string($nick) && !in_array(strtolower($nick), $hide, true);
$all = $d['players'] ?? []; $players = array_values(array_filter($all, fn($p) => $seen($p[0] ?? null)));
$ok = isset($d['online']) && time() - ($d['at'] ?? 0) < 90;
$out = ['online' => $ok ? max(0, $d['online'] - count($all) + count($players)) : null, 'max' => $ok ? $d['max'] : null];
if (!isset($_GET['n'])) $out += ['players' => $ok ? $players : [], 'chat' => array_values(array_filter($d['chat'] ?? [], fn($c) => $seen($c[2] ?? null) && $c[1] > time() - 86400 && (!in_array($c[5] ?? 0, [1, 2, 3], true) || !array_filter(preg_split('/[^\w.]+/', (string) $c[4]), fn($w) => !$seen($w)))))];
/* Игровое время: сколько тиков суток сейчас (0 = 6:00) и идёт ли оно */
if (!isset($_GET['n']) && is_array($t = $d['day'] ?? null) && time() - $t[1] < 90) $out['day'] = ['t' => ((int) $t[0] + ($t[2] ? max(0, time() - (int) $t[1]) * 20 : 0)) % 24000, 'run' => (bool) $t[2]];
tc_out(200, $out);
