<?php
/* Хранилище мест, которые игроки присылают с карты. Общий код для map-add.php, map.php и команды map-places. */
const TC_MAP_DIR = '/var/lib/totemcraft-map';
const TC_MAP_KINDS = ['city', 'build', 'trade'];
const TC_MAP_ICONS = ['house', 'castle', 'church', 'clock', 'statue', 'torii', 'island', 'swords', 'emerald', 'gold', 'portal', 'wheat', 'fish', 'cherry', 'snow', 'book', 'fire', 'pit'];

function tc_map_read(string $file): array {
	$data = json_decode((string) @file_get_contents(TC_MAP_DIR . '/' . $file), true);
	return is_array($data) ? $data : [];
}

/* Меняет файл под замком: две заявки сразу не затрут друг друга. $change возвращает новый список или null */
function tc_map_change(string $file, callable $change): bool {
	$lock = @fopen(TC_MAP_DIR . '/lock', 'c');
	if (!$lock || !flock($lock, LOCK_EX)) return false;
	$new = $change(tc_map_read($file));
	$ok = true;
	if ($new !== null) {
		$tmp = TC_MAP_DIR . '/' . $file . '.tmp';
		$json = json_encode(array_values($new), JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
		$ok = $json !== false && file_put_contents($tmp, $json) !== false && rename($tmp, TC_MAP_DIR . '/' . $file);
	}
	flock($lock, LOCK_UN);
	return $ok;
}
