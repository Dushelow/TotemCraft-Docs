<?php
/* Старый адрес админ-панели: переход на /admin. Хвост адреса (#setup=, #edit=) браузер сохраняет сам */
header('Cache-Control: no-store');
header('Location: /admin', true, 302);
