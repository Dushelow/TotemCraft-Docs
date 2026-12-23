<?php
/* Итоги года. Числа считает игровой сервер (data/tc_year.py), здесь только «какой сейчас случай» и один игрок по нику.
   Ни одного года в коде нет: 28 декабря каждый год проходит по одним правилам. */
require_once __DIR__ . '/home-store.php';
const TC_YEAR_DAY = '12-28', TC_YEAR_HOUR = 6; // день рождения сервера; к шести утра по Москве год уже посчитан
const TC_YEAR_BEFORE = 14, TC_YEAR_AFTER = 14; // сколько дней до и после висит полоса на главной

function tc_year_now(): int { return (int) (getenv('TC_NOW') ?: time()); }
function tc_years(): array {
	$y = tc_feed('years.json', 600, 400 * 86400)['years'] ?? [];
	$y = array_values(array_filter(is_array($y) ? $y : [], fn($n) => is_int($n) && $n > 2000 && $n < 2200)); sort($y); return $y;
}
function tc_year_data(int $y): array { return in_array($y, tc_years(), true) ? tc_feed("year-$y.json", 3600, 400 * 86400) : []; }
/* Что сейчас с праздником: ['soon', год, время итогов], ['ready', год] или [] */
function tc_year_state(): array {
	$now = tc_year_now(); $tz = new DateTimeZone('Europe/Moscow'); $y = (int) (new DateTime("@$now"))->setTimezone($tz)->format('Y');
	foreach ([$y, $y - 1] as $n) {
		$at = (new DateTime("$n-" . TC_YEAR_DAY . sprintf(' %02d:00', TC_YEAR_HOUR), $tz))->getTimestamp();
		if ($now < $at && $at - $now <= TC_YEAR_BEFORE * 86400) return ['soon', $n, $at];
		if ($now >= $at && $now - $at <= TC_YEAR_AFTER * 86400) return in_array($n, tc_years(), true) ? ['ready', $n] : []; // не посчиталось: молчим, а не обещаем
	}
	return [];
}
/* Когда ближайшие итоги. 0: день уже настал, но число ещё не посчитано */
function tc_year_next(): int {
	$now = tc_year_now(); $tz = new DateTimeZone('Europe/Moscow'); $y = (int) (new DateTime("@$now"))->setTimezone($tz)->format('Y');
	$at = fn(int $n) => (new DateTime("$n-" . TC_YEAR_DAY . sprintf(' %02d:00', TC_YEAR_HOUR), $tz))->getTimestamp();
	foreach ([$y - 1, $y] as $n) if ($now >= $at($n) && $now - $at($n) <= TC_YEAR_AFTER * 86400 && !in_array($n, tc_years(), true)) return 0;
	return $now < $at($y) ? $at($y) : $at($y + 1);
}
/* Сколько лет серверу 28 декабря года $y: открылся в 2025 */
function tc_year_age(int $y): string { $n = $y - 2025; $a = $n % 100; $b = $n % 10; return $n === 1 ? 'год' : "$n " . ($a > 10 && $a < 20 || $b === 0 || $b > 4 ? 'лет' : ($b === 1 ? 'год' : 'года')); }
function tc_year_banner(): string {
	$s = tc_year_state(); if (!$s) return ''; $age = tc_year_age($s[1]);
	if ($s[0] === 'ready') return "<aside class='yb'><p><b>Серверу $age</b><span>Посмотрите свою статистику за год</span></p><a href='/year'>Открыть</a></aside>";
	return "<aside class='yb' data-to='$s[2]'><p><b>28 декабря серверу $age</b><span>Покажем статистику каждого игрока за год</span></p><div class='yb-t' aria-hidden='true'></div><a href='/year'>Подробнее</a></aside>";
}
/* Игрок по нику, как бы его ни набрали. Нет такого: до пяти похожих */
function tc_year_person(array $d, string $nick): array {
	$people = is_array($d['people'] ?? null) ? $d['people'] : []; $hide = array_map('strtolower', tc_block(tc_site_live()['doc'], 'records')['hide'] ?? []);
	$q = strtolower(ltrim(trim($nick), '@')); $near = [];
	if (!preg_match('/^\.?\w{2,16}$/', $q)) return ['near' => []];
	foreach ($people as $n => $p) {
		$n = (string) $n; $low = strtolower($n); if (in_array($low, $hide, true)) continue;
		if ($low === $q) return ['nick' => $n, 'p' => $p];
		$far = str_contains($low, $q) || str_contains($q, $low) && strlen($low) > 3 ? 1 : levenshtein($low, $q);
		if ($far <= 2) $near[] = [$far, -($p['m'] ?? 0), $n];
	}
	sort($near); return ['near' => array_column(array_slice($near, 0, 5), 2)];
}
