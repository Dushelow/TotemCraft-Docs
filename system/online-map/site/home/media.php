<?php
/* Картинки, загруженные в админ-панели: /media?f=имя.webp. Имя зависит от содержимого, поэтому браузер хранит их год */
require __DIR__ . '/lib/module/map-store.php';
$f = is_string($_GET['f'] ?? null) ? $_GET['f'] : '';
$file = TC_MAP_DIR . "/media/$f";
if (!preg_match('/^[0-9a-f]{20}(-s)?\.webp$/', $f) || !is_file($file)) { http_response_code(404); exit; }
header('Content-Type: image/webp');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: public, max-age=31536000, immutable');
header('Content-Length: ' . filesize($file));
readfile($file);
