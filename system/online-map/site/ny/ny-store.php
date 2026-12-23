<?php
/* Новогодняя ёлка: подключать ли её сейчас. Точный день решает браузер посетителя (ny.js), здесь запас в сутки на часовые пояса */
require_once __DIR__ . '/home-store.php';
function tc_tree_tags(array $doc): string {
	$day = (new DateTime('@' . (getenv('TC_NOW') ?: time())))->setTimezone(new DateTimeZone('Europe/Moscow'))->format('m-d');
	if (($doc['tree'] ?? true) === false || ($day > '01-09' && $day < '11-30')) return '';
	$v = fn(string $f) => (int) @filemtime(dirname(__DIR__, 2) . $f);
	return "<link rel='stylesheet' href='/lib/css/ny.css?v={$v('/lib/css/ny.css')}'>\n<script src='/lib/js/ny.js?v={$v('/lib/js/ny.js')}' data-img='/img/ny/' data-v='{$v('/img/ny/ny-tree.webp')}' defer data-cfasync='false'></script>\n";
}
