<?php /* Список значков в map-icons.js (что видит человек) и в map-store.php (что примет сервер) должен совпадать */
require "$argv[1]/map-store.php";
preg_match('/tcIconGroups = (.*?)\n\t\];/s', file_get_contents("$argv[1]/map-icons.js"), $m);
preg_match_all("/(\w+): '/", $m[1] ?? '', $n);
sort($n[1]); $server = TC_MAP_ICONS; sort($server);
exit($n[1] && $n[1] === $server ? 0 : 1);
