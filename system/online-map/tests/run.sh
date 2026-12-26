#!/bin/bash
# Проверка сайта, карты и админ-панели на временной копии: tests/run.sh <папка со всеми файлами выкладки>
# Боевой сайт и данные не трогает. Нужны php (mbstring) и curl. Код выхода 0: всё прошло.
set -uo pipefail
SRC=$(realpath "$1"); HERE=$(dirname "$(realpath "$0")"); T=$(mktemp -d); W=$T/site; export TC_MAP_DIR=$T/data TC_SITE=$W
PORT=$((20000 + RANDOM % 20000)); B=http://127.0.0.1:$PORT; PID=
trap '[ -n "$PID" ] && { pkill -P "$PID"; kill "$PID"; } 2>/dev/null; rm -rf "$T"' EXIT
mkdir -p "$W"/lib/{module,css,js} "$TC_MAP_DIR"; cp -r "$SRC" "$T/src"
echo "<?php ?>" > "$W/lib/module/sys-meta.php"; echo "<?php include __DIR__ . '/inc-menu.php'; ?>" > "$W/lib/module/sys-php.php"
bash "$T/src/install.sh" "$T/src" "$W" || { echo "ПЛОХО: файлы не разложились"; exit 1; }
cat > "$T/router.php" <<'PHP'
<?php
$u = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH); $f = $_SERVER['DOCUMENT_ROOT'] . $u;
if ($u === '/') { chdir($_SERVER['DOCUMENT_ROOT']); require "index.php"; return true; }
if (is_file($f) && !str_ends_with($f, '.php')) return false;
if (!is_file("$f.php")) { http_response_code(404); return true; }
chdir($_SERVER['DOCUMENT_ROOT']); require "$f.php"; return true;
PHP
echo '[{"id":"spawn","name":"Спавн","kind":"start","icon":"ship","x":0,"y":64,"z":0,"radius":500}]' > "$TC_MAP_DIR/places.json"
# вместо игрового сервера: файлы рядом. Несколько работников, потому что страница спрашивает этот же сервер
export TC_FEED=$B/feed/ TC_WHO=$B/fakewho PHP_CLI_SERVER_WORKERS=4; mkdir -p "$W/feed"; NOW=$(date +%s)
echo '{"at":'$NOW',"day":[23990,'$NOW',true],"online":2,"max":50,"players":[["Ann","a.png",false],["Bad_1","b.png",true]],"chat":[[1,'$NOW',"Ann","","привет",0],[2,'$NOW',"Bad_1","","скрытое",0],[3,'$NOW',"Zed","","пал от руки Bad_1",2],[4,'$NOW',"Zed","","поймал рыбу: треска, 0,8 кг",3],[5,'$NOW',"Гость Д","","Bad_1 где ты",4],[6,'$NOW',"Bad_1","","из дискорда",4]]}' > "$W/feed/live.json"
echo '{"at":'$NOW',"total":{"hours":1000},"top":{"hours":[["Bad_1",9,"b.png",true],["<b>x",8,"c.png",false],["Ann",7,"a.png",false]],"fish":[]}}' > "$W/feed/records.json"
# и вместо службы входа tc_who.py: тот же шифр, три игрока, поведение меняют файлы gone и silent
cat > "$W/fakewho.php" <<'PHP'
<?php $k = hex2bin(trim(file_get_contents(getenv('TC_MAP_DIR') . '/who.key'))); $raw = file_get_contents('php://input'); $n = substr($raw, 0, 12);
$q = json_decode((string) sodium_crypto_aead_chacha20poly1305_ietf_decrypt(substr($raw, 12), 'tc-who-q1', $n, $k), true); if (!$q || is_file(__DIR__ . '/silent')) { http_response_code(500); exit; }
if (($q['do'] ?? '') === 'say') { $e = ['тихо' => 'mute', 'ссылка' => 'bad', 'часто' => 'fast'][$q['text']] ?? ''; $a = $q['nick'] !== 'Ann' || $q['v'] !== 'v1' || is_file(__DIR__ . '/gone') ? ['gone' => true] : ($e ? ['error' => $e] : ['ok' => true, 'text' => $q['text']]); goto out; }
$ann = ['nick' => 'Ann', 'clan' => is_file(__DIR__ . '/moved') ? 'blue' : 'red', 'skin' => 'a.png', 'admin' => false]; $all = [['nick' => 'Ann', 'rel' => 'me', 'x' => 1], ['nick' => 'Zed', 'rel' => 'all', 'x' => 2]];
if ($q['do'] === 'login') $a = $q['nick'] === 'Ann' && $q['password'] === 'ann-pass' ? ['me' => $ann, 'v' => 'v1'] : ['error' => ['Ban' => 'ban', 'Wait' => 'wait'][$q['nick']] ?? 'no'];
else $a = is_file(__DIR__ . '/gone') || ($q['nick'] && $q['v'] !== 'v1') ? ['gone' => true] : ['me' => $q['nick'] ? $ann : null, 'seen' => $q['panel'] ? $all : [$all[0]]];
out: $m = random_bytes(12); echo $m . sodium_crypto_aead_chacha20poly1305_ietf_encrypt(json_encode($a), 'tc-who-a1' . $n, $m, $k);
PHP
php -S 127.0.0.1:$PORT -t "$W" "$T/router.php" > "$T/log" 2>&1 & PID=$!
for i in $(seq 50); do curl -s -o /dev/null "$B/map" && break; sleep 0.1; done

BAD=0; N=0
# ok <что проверяем> <ожидаемый код> <ожидаемый кусок ответа> <параметры curl>
ok() { local name=$1 code=$2 text=$3 got; shift 3; got=$(curl -s -o "$T/r" -w '%{http_code}' "$@"); N=$((N + 1))
	if [ "$got" != "$code" ] || { [ -n "$text" ] && ! grep -qF -- "$text" "$T/r"; }; then BAD=$((BAD + 1)); echo "ПЛОХО: $name: код $got вместо $code, ответ: $(head -c 200 "$T/r")"; fi; }
yes() { N=$((N + 1)); if ! eval "$2"; then BAD=$((BAD + 1)); echo "ПЛОХО: $1"; fi; }
J=(-H 'Origin: https://totemcraft.net' -H 'Content-Type: application/json')
cab() { ok "$1" "$2" "$3" "${J[@]}" -H "Cookie: ${CK:-x=1}" -d "$4" "$B/admin"; }
P='"x":10,"y":70,"z":-20'

# карта и заявка игрока
ok "главная открывается" 200 'site.js?v=' "$B/"
for u in $(grep -oE '(src|href)="/(lib|img)/(site|js/|css/(site|login))[^"?]*' "$T/r" | sed 's/^[a-z]*="//'); do ok "файл главной $u" 200 '' "$B$u"; done
yes "картинки главной не тяжелее 700 КБ" '[ $(cat "$W"/img/site/* | wc -c) -lt 700000 ]'
yes "значки одинаковы на карте и на сервере" 'php "$HERE/icons.php" "$T/src"'
ok "карта открывается" 200 '"id":"spawn"' "$B/map"; yes "карта новая, без окна Overviewer" 'grep -q map-nav.js "$T/r" && ! grep -q "<iframe" "$T/r"'
ok "карта в админ-панели прежняя" 200 'embed: true' "$B/map?embed=1"; yes "без новой карты и шапки" '! grep -q map-nav.js "$T/r"'
ok "запасная карта" 200 'embed: false' "$B/map?old=1"; ok "места для игрового сервера" 200 '[{"id":"spawn","x":' "$B/map?list"
ok "заявка с чужого сайта" 403 error -H 'Origin: https://evil.example' -H 'Content-Type: application/json' -d '{}' "$B/map-add"
ok "заявка без названия" 400 error "${J[@]}" -d '{"nick":"Test_1","x":1,"z":1}' "$B/map-add"
ok "заявка принята" 200 '"id"' "${J[@]}" -d '{"name":"Дом <b>","text":"Текст","nick":"Test_1","kind":"build","icon":"house",'$P'}' "$B/map-add"
ID=$(grep -oE 'u[0-9a-f]{10}' "$TC_MAP_DIR/queue.json" | head -1)
# вход
cab "без входа ничего не видно" 401 error '{"do":"state"}'
cab "без входа ничего не изменить" 401 error '{"do":"delete","id":"spawn"}'
ok "админ-панель с чужого сайта" 403 error -H 'Origin: https://evil.example' -H 'Content-Type: application/json' -d '{"do":"state"}' "$B/admin"
cab "вход, когда пароля ещё нет" 403 error '{"do":"login","password":""}'
KEY=$(php "$T/src/map-places" setup); KEY=${KEY#*=}
cab "чужая ссылка для пароля" 403 error '{"do":"setup","key":"abc","password":"long-enough-1"}'
cab "короткий пароль" 400 error '{"do":"setup","key":"'$KEY'","password":"123"}'
C=$(curl -s -D - -o /dev/null "${J[@]}" -d '{"do":"setup","key":"'$KEY'","password":"long-enough-1"}' "$B/admin" | grep -i '^set-cookie')
CK=$(sed -E 's/^[^:]*: *([^;]*);.*/\1/' <<< "$C" | tr -d '\r')
yes "кука входа защищена" 'grep -qi "secure" <<< "$C" && grep -qi httponly <<< "$C" && grep -qi "samesite=strict" <<< "$C"'
cab "вход по ссылке" 200 '"places"' '{"do":"state"}'
yes "пароль лежит только отпечатком" '! grep -q long-enough "$TC_MAP_DIR/auth.json"'
SAVE=$CK; CK=x=1; cab "ссылка одноразовая" 403 error '{"do":"setup","key":"'$KEY'","password":"long-enough-2"}'
CK=__Host-tc_cab=aaaa; cab "поддельная кука" 401 error '{"do":"state"}'; CK=$SAVE
ok "без входа админ-панель отправляет к окну входа" 302 '' "$B/admin"
ok "вошедшему админ-панель открыта" 200 admin.js -H "Cookie: $CK" "$B/admin"
ok "старый адрес ведёт на новый" 302 '' "$B/cabinet"
ok "в шапке кнопка «Вход»" 200 'data-login class="menu-btn-login"' "$B/"; ok "у вошедшего вместо неё его меню" 200 '&quot;panel&quot;:true' -H "Cookie: $CK" "$B/"; yes "и кнопки «Вход» нет" '! grep -q "data-login class=\"menu-btn-login\"" "$T/r"'
yes "заголовки защиты" 'curl -sI "$B/admin" | grep -qi "frame-ancestors .none." && curl -sI "$B/admin" | grep -qi "noindex"'
# вход игроков и «Где я»
me() { ok "$1" "$2" "$3" "${J[@]}" -H "Cookie: ${PK:-x=1}" -d "$4" "$B/me"; }; see() { ok "$1" 200 "$2" -H "Cookie: ${PK:-x=1}" "$B/me"; }; key() { php -r 'echo bin2hex(random_bytes(32));' > "$TC_MAP_DIR/who.key"; }
ok "без ключа входа игроков нет" 200 'data-game="0"' "$B/"; me "и пароль никуда не уходит" 503 error '{"do":"login","nick":"Ann","password":"ann-pass"}'; key
ok "с ключом есть" 200 'data-game="1"' "$B/"; see "не вошёл" '{"me":null}'
ok "вход игрока с чужого сайта" 403 'Обновите' -H 'Origin: https://evil.example' -H 'Content-Type: application/json' -d '{"do":"login","nick":"Ann","password":"ann-pass"}' "$B/me"
me "чужой пароль" 403 'Неверный ник или пароль' '{"do":"login","nick":"Ann","password":"nope"}'; me "незнакомый ник: тот же ответ" 403 'Неверный ник или пароль' '{"do":"login","nick":"Nobody","password":"ann-pass"}'
me "забаненный" 403 'забанен' '{"do":"login","nick":"Ban","password":"x"}'; me "много попыток на ник" 429 'Подождите' '{"do":"login","nick":"Wait","password":"x"}'; me "мусор вместо ника" 403 error '{"do":"login","nick":["Ann"],"password":{"a":1}}'
C=$(curl -s -D - -o "$T/r" "${J[@]}" -d '{"do":"login","nick":"Ann","password":"ann-pass"}' "$B/me" | grep -i '^set-cookie'); PK=$(sed -E 's/^[^:]*: *([^;]*);.*/\1/' <<< "$C" | tr -d '\r')
yes "игрок вошёл" 'grep -q "\"nick\":\"Ann\"" "$T/r" && grep -q "\"panel\":false" "$T/r"'; yes "кука защищена, вход помнится 30 дней" 'grep -qi "; secure" <<< "$C" && grep -qi httponly <<< "$C" && grep -qi "max-age=2592000" <<< "$C"'
yes "пароля и самой куки в файлах нет" '! grep -rq "ann-pass" "$TC_MAP_DIR" "$T/log" && ! grep -rq "${PK#*=}" "$TC_MAP_DIR"'
see "видит себя" '"rel":"me"'; yes "чужих не видит" '! grep -q Zed "$T/r"'; ok "в шапке его ник" 200 '&quot;nick&quot;:&quot;Ann&quot;' -H "Cookie: $PK" "$B/"
ok "игроку админ-панель закрыта" 401 error "${J[@]}" -H "Cookie: $PK" -d '{"do":"state"}' "$B/admin"; ok "и правки на карте нет" 200 'admin: false' -H "Cookie: $PK" "$B/map"
ok "владелец сайта видит всех" 200 Zed -H "Cookie: $CK" "$B/me"; ok "и по обоим входам сразу" 200 '"nick":"Ann","clan":"red","skin":"a.png","game":true,"admin":true,"panel":true' -H "Cookie: $CK; $PK" "$B/me"
touch "$W/moved"; see "сменил клан" '"clan":"blue"'; ok "шапка знает" 200 '&quot;clan&quot;:&quot;blue&quot;' -H "Cookie: $PK" "$B/"
touch "$W/silent"; see "игровой сервер молчит" '"seen":null'; rm "$W/silent"; see "сразу после сбоя не дёргаем" '"seen":null'; me "но войти можно" 403 'Неверный' '{"do":"login","nick":"Ann","password":"z"}'; rm -f "$TC_MAP_DIR/cache/who.down"; see "снова отвечает" '"rel":"me"'
touch "$W/gone"; see "сменили пароль в игре" '{"me":null,"seen":[]}'; rm "$W/gone"; see "вход закрыт насовсем" '{"me":null}'
C=$(curl -s -D - -o /dev/null "${J[@]}" -d '{"do":"login","nick":"Ann","password":"ann-pass"}' "$B/me" | grep -i '^set-cookie'); PK=$(sed -E 's/^[^:]*: *([^;]*);.*/\1/' <<< "$C" | tr -d '\r'); see "вошёл снова" '"nick":"Ann"'
yes "свежий вход лишний раз не продлевается" '! curl -s -D - -o /dev/null -H "Cookie: $PK" "$B/me" | grep -qi "^set-cookie"'
php -r '$f=$argv[1]; $a=json_decode(file_get_contents($f),true); foreach ($a["sessions"] as &$s) $s["exp"]=time()+3600; file_put_contents($f,json_encode($a));' "$TC_MAP_DIR/players.json"
C=$(curl -s -D - -o "$T/r" -H "Cookie: $PK" "$B/me" | grep -i '^set-cookie'); yes "старый вход продлился, кука та же" 'grep -q "${PK#*=}" <<< "$C" && grep -qi "max-age=2592000" <<< "$C" && grep -q "\"nick\":\"Ann\"" "$T/r"'
say() { ok "$1" "$2" "$3" "${J[@]}" -H "Cookie: $PK" -d "{\"do\":\"say\",\"text\":\"$4\"}" "$B/me"; }
say "сообщение с карты" 200 '{"text":"привет"}' "привет"; say "мут" 403 "закрыт чат" "тихо"; say "ссылка" 403 "запрещены" "ссылка"; say "часто" 429 "Подождите" "часто"; ok "без входа писать нельзя" 401 "Войдите" "${J[@]}" -d '{"do":"say","text":"привет"}' "$B/me"
ok "писать с чужого сайта" 403 "Обновите" -H "Origin: https://evil.example" -H "Content-Type: application/json" -H "Cookie: $PK" -d '{"do":"say","text":"привет"}' "$B/me"
me "вышел" 200 '{"me":null}' '{"do":"logout"}'; see "кука больше не годится" '{"me":null}'
for i in $(seq 10); do curl -s -o /dev/null "${J[@]}" -d '{"do":"login","nick":"Ann","password":"bad'$i'"}' "$B/me"; done; me "подбор остановлен даже с верным паролем" 429 'Подождите' '{"do":"login","nick":"Ann","password":"ann-pass"}'
yes "вход владельца это не задело" 'curl -s "${J[@]}" -d "{\"do\":\"login\",\"password\":\"long-enough-1\"}" "$B/admin" | grep -q places'
# места, журнал, объявление
cab "плохая ссылка на вики" 400 error '{"do":"save","id":"spawn","place":{"name":"Ab",'$P',"wiki":"javascript:alert(1)"}}'
cab "координаты за краем" 400 error '{"do":"save","place":{"name":"Ab","x":99999,"y":1,"z":1}}'
cab "правка места" 200 'Новый спавн' '{"do":"save","id":"spawn","place":{"name":"Новый спавн","kind":"start","icon":"ship","text":"<script>x</script>",'$P'}}'
yes "правка не стёрла радиус" 'grep -q "\"radius\": 500" "$TC_MAP_DIR/places.json"'
ok "вошедшему видна кнопка правки" 200 "admin: true" -H "Cookie: $CK" "$B/map"; ok "остальным не видна" 200 "admin: false" "$B/map"
ok "копия без входа закрыта" 401 error "${J[@]}" -d '{"do":"export"}' "$B/admin"; cab "копия из админ-панели" 200 '"format":1' '{"do":"export"}'; yes "в ней нет входа" '! grep -qE "argon|sessions|\"hash\"" "$T/r"'
ok "место видно на карте" 200 'Новый спавн' "$B/map"
yes "HTML в тексте обезврежен" '! grep -qF "<script>x" "$T/r"'
SNAP=$(ls "$TC_MAP_DIR/history" | tail -1); cab "возврат из журнала" 200 '"name":"Спавн"' '{"do":"restore","id":"'${SNAP%.json}'"}'
cab "возврат чужого файла" 400 error '{"do":"restore","id":"../auth"}'
cab "скрыть место" 200 '"hide":true' '{"do":"save","id":"spawn","place":{"name":"Спавн","hide":true,'$P'}}'
ok "скрытого места нет на карте" 200 TC_MAP "$B/map"; yes "скрытое место" '! grep -q "\"id\":\"spawn\"" "$T/r"'; ok "и в списке для сервера" 200 '' "$B/map?list"; yes "его тоже нет" '! grep -q spawn "$T/r"'
cab "отказ без причины" 400 error '{"do":"reject","id":"'$ID'"}'
cab "принять заявку" 200 '"status":"ok"' '{"do":"approve","id":"'$ID'"}'
ok "игрок видит решение" 200 ok "$B/map-add?ids=$ID"
cab "удалить место" 200 '"status":"no"' '{"do":"delete","id":"'$ID'"}'
cab "объявление" 200 'Проверка' '{"do":"notice","text":"Проверка <i>","kind":"warn","hours":1}'
ok "объявление на сайте" 200 'Проверка &lt;i&gt;' "$B/map"
# главная: содержимое, рекорды, черновик, публикация, история
ok "рекорды на главной" 200 'class="rc-d"' "$B/"; yes "из рекордов видны игроки" 'grep -q "\"Ann\",7" "$T/r"'; yes "странный ник пропущен" '! grep -qF "<b>x" "$T/r"'; yes "пустая категория без вкладки" '! grep -q "Рыбалка</button>" "$T/r"'
yes "построек без фото нет" '! grep -q "class=.bl." "$T/r"'
ok "онлайн и чат" 200 '"online":2' "$B/live"; yes "игровое время отдано" 'grep -qE "\"day\":\{\"t\":[0-9]+,\"run\":true" "$T/r"'; yes "чат отдан" 'grep -q "привет" "$T/r"'
cab "раздел «Сайт»" 200 '"rev":0' '{"do":"site"}'; php -r '$s=json_decode(file_get_contents($argv[1]),true);$d=$s["doc"];foreach($d["blocks"] as &$b){if($b["id"]==="idea"){$b["h"]="Новая идея";$b["t"]="**Жир** [вики](https://wiki.totemcraft.net) [зло](javascript:alert(1)) <script>y</script>";}if($b["type"]==="records")$b["hide"]=["bad_1"];if($b["id"]==="clans")$b["show"]=false;}$d["blocks"][]=["id"=>"evil","type"=>"iframe"];echo json_encode(["do"=>"site-save","rev"=>0,"doc"=>$d]);' "$T/r" > "$T/doc"
ok "черновик без входа" 401 error "${J[@]}" -d @"$T/doc" "$B/admin"; ok "черновик сохранён" 200 '"rev":1,"changed":true' "${J[@]}" -H "Cookie: $CK" -d @"$T/doc" "$B/admin"; ok "правка из другой вкладки не затирает" 409 error "${J[@]}" -H "Cookie: $CK" -d @"$T/doc" "$B/admin"
ok "черновика на сайте нет" 200 'Идея и геймплей' "$B/"; ok "чужому черновик не показан" 200 'Идея и геймплей' "$B/?preview"; ok "вошедшему показан" 200 'Новая идея' -H "Cookie: $CK" "$B/?preview"
cab "публикация" 200 '"changed":false' '{"do":"site-publish","rev":1}'; ok "на сайте новое" 200 'Новая идея' "$B/"
yes "разметка текста" 'grep -qF "<b>Жир</b> <a href=\"https://wiki.totemcraft.net\">вики</a>" "$T/r"'; yes "чужой код обезврежен" '! grep -qF "<script>y" "$T/r" && ! grep -qF "href=\"javascript" "$T/r"'; yes "спрятанного блока нет" '! grep -q "Кланы и сражения" "$T/r"'; yes "скрытого ника нет, следующий поднялся" '! grep -q "Bad_1" "$T/r" && grep -q "\"Ann\",7" "$T/r"'
yes "неизвестный блок не сохранён" '! grep -q evil "$TC_MAP_DIR/site.json"'; sleep 1; ok "скрытый ник и из чата убран" 200 '"online":1' "$B/live"; yes "событие со скрытым ником убрано, улов остался" '! grep -q "пал от руки" "$T/r" && grep -q "поймал рыбу" "$T/r"'; yes "из Discord: скрытого нет, остальные есть" '! grep -q "из дискорда" "$T/r" && grep -q "где ты" "$T/r"'; yes "и его сообщения" '! grep -q "скрытое" "$T/r"'
H=$(ls "$TC_MAP_DIR/site-history" | tail -1); cab "прошлая версия в черновик" 200 'Идея и геймплей' '{"do":"site-load","id":"'${H%.json}'"}'; ok "на сайте пока новая" 200 'Новая идея' "$B/"; cab "чужой файл как версия" 400 error '{"do":"site-load","id":"../auth"}'; cab "сброс черновика" 200 '"changed":false' '{"do":"site-reset"}'
php -r '$i=imagecreatetruecolor(1500,800);imagepng($i);' > "$T/p.png"; echo '{"do":"photo","data":"'$(base64 -w0 "$T/p.png")'"}' > "$T/photo"
ok "картинка без входа" 401 error "${J[@]}" -d @"$T/photo" "$B/admin"; ok "картинка принята" 200 '"img"' "${J[@]}" -H "Cookie: $CK" -d @"$T/photo" "$B/admin"; IMG=$(grep -oE '[0-9a-f]{20}\.webp' "$T/r"); cab "не картинка" 400 error '{"do":"photo","data":"'$(echo '<?php echo 1;' | base64 -w0)'"}'
ok "картинка открывается" 200 '' "$B/media?f=$IMG"; ok "и маленькая" 200 '' "$B/media?f=${IMG%.webp}-s.webp"; ok "чужой файл не отдать" 404 '' "$B/media?f=../auth.json"
cab "фото места" 200 "$IMG" '{"do":"save","id":"spawn","place":{"name":"Спавн","kind":"start",'$P',"img":"'$IMG'"}}'; cab "чужой адрес фото" 400 error '{"do":"save","id":"spawn","place":{"name":"Спавн",'$P',"img":"https://evil.example/x.webp"}}'
cab "правка без фото его не теряет" 200 "$IMG" '{"do":"save","id":"spawn","place":{"name":"Спавн","kind":"start",'$P'}}'
yes "фото из консоли" 'php "$T/src/map-places" photo spawn < "$T/p.png" >/dev/null'
# «Как зайти», новые блоки, правка на странице, публикация по времени
ok "как зайти на главной" 200 "id='join'" "$B/"; yes "три случая, адреса из настроек" 'grep -q "ol class=.jn-pc" "$T/r" && grep -q "ol class=.jn-ph" "$T/r" && grep -q "data-ip=.ru.totemcraft.net" "$T/r" && grep -qF "addExternalServer=TotemCraft|play.totemcraft.net:19132" "$T/r"'
yes "для посетителей разметки редактора нет" '! grep -q "data-raw" "$T/r"'; ok "в предпросмотре есть" 200 'data-raw' -H "Cookie: $CK" "$B/?preview"
php -r '$s=json_decode(shell_exec("curl -s -H \"Origin: https://totemcraft.net\" -H \"Content-Type: application/json\" -H \"Cookie: ".$argv[1]."\" -d {\\\"do\\\":\\\"site\\\"} ".$argv[2]."/admin"),true);$d=$s["doc"];foreach($d["blocks"] as &$b)if($b["type"]==="join"){$b["ru"]="";$b["bot"]="javascript:alert(1)";$b["port"]="19133";$b["a"]="Новый шаг <i>";}
$d["blocks"][]=["id"=>"n1","type"=>"note","show"=>true,"t"=>"Важное дело"];$d["blocks"][]=["id"=>"q1","type"=>"faq","show"=>true,"h"=>"Вопросы","q"=>[["Есть <b>?","Да"],["Без ответа",""],"мусор"]];$d["blocks"][]=["id"=>"g1","type"=>"gallery","show"=>true,"h"=>"Фото","g"=>[$argv[3],"https://evil.example/x.webp",["x"]]];
$d["blocks"][]=["id"=>"c1","type"=>"count","show"=>true,"h"=>"Скоро ивент","to"=>date("Y-m-d\\TH:i",time()+864000)];$d["blocks"][]=["id"=>"c2","type"=>"count","show"=>true,"h"=>"Уже прошло","to"=>"2020-01-01T00:00"];$d["blocks"][]=["id"=>"c3","type"=>"count","show"=>true,"h"=>"Плохая дата","to"=>"2027-02-31T00:00"];echo json_encode(["do"=>"site-save","rev"=>$s["rev"],"doc"=>$d]);' "$CK" "$B" "$IMG" > "$T/doc2"
ok "черновик с новыми блоками" 200 '"changed":true' "${J[@]}" -H "Cookie: $CK" -d @"$T/doc2" "$B/admin"; R=$(grep -oE '"rev":[0-9]+' "$T/r" | tr -dc 0-9)
cab "время в прошлом" 400 error '{"do":"site-later","rev":'$R',"when":"2020-01-01T00:00"}'; cab "мусор вместо времени" 400 error '{"do":"site-later","rev":'$R',"when":"завтра"}'; cab "по времени" 200 '"next":1' '{"do":"site-later","rev":'$R',"when":"'$(TZ=Europe/Moscow date -d '+200 days' +%Y-%m-%dT%H:%M)'"}'
cab "отмена" 200 '"next":0' '{"do":"site-later","when":""}'; cab "ещё раз по времени" 200 '"next":' '{"do":"site-later","rev":'$R',"when":"'$(TZ=Europe/Moscow date -d '+2 days' +%Y-%m-%dT%H:%M)'"}'; ok "до срока на сайте прежнее" 200 "id='join'" "$B/"; yes "прежнее" '! grep -q "Важное дело" "$T/r"'
php -r '$f=getenv("TC_MAP_DIR")."/site-next.json";$n=json_decode(file_get_contents($f),true);$n["at"]=time()-5;file_put_contents($f,json_encode($n));'; ok "срок настал" 200 'Важное дело' "$B/"; yes "отложенного больше нет" '[ ! -e "$TC_MAP_DIR/site-next.json" ] && [ ! -e "$TC_MAP_DIR/site-next.run" ]'
yes "вопросы: полные пары, код обезврежен" 'grep -q "Есть &lt;b&gt;?" "$T/r" && ! grep -q "Без ответа" "$T/r"'; yes "галерея только из своих картинок" 'grep -q "class=.tg-g.><a href=./media?f=$IMG" "$T/r" && ! grep -q evil.example "$T/r"'; yes "отсчёт виден, прошедший и плохой нет" 'grep -q "Скоро ивент" "$T/r" && ! grep -q "Уже прошло" "$T/r" && ! grep -q "Плохая дата" "$T/r"'
yes "чужая ссылка вместо бота убрана" '! grep -qE "href=.javascript" "$T/r"'; yes "без другого адреса нет и вкладки" '! grep -q "ol class=.jn-far" "$T/r"'; yes "порт и текст из настроек" 'grep -q ":19133" "$T/r" && grep -q "Новый шаг &lt;i&gt;" "$T/r"'
# рекорды: данных нет, есть, скрытый ник
ok "рекорды без данных" 200 'id="tc-top-d">null<' "$B/records"; ok "место без данных" 503 error "$B/records?json&nick=Ann"
echo '{"at":'$NOW',"months":[{"id":"2026-12","closed":false,"cards":[{"k":"hours","name":"Время в игре","unit":["час","часа","часов"],"top":[["Bad_1",9],["Ann",7],["Zed",5],["Kim",4],["Lee",3]]}]}],"odd":[["Соня","Ночей","","Bad_1",5],["Диджей","Пластинок","","Ann",9]],"adv":{"have":1,"all":2,"rare":[{"t":"Т","d":"О","n":1,"who":"Bad_1","at":"2026-01-02"}],"none":[],"most":[["Bad_1",3],["Ann",2]]},"clans":{"month":"2026-12","rows":[["Альфа",1,2,3]]},"km":1000,"rate":5,"skins":{"Ann":["a.png",false],"Bad_1":["b.png",true],"Far":["c.png",false]}}' > "$W/feed/top.json"
echo '{"at":'$NOW',"top":{"hours":[["Bad_1",9],["Ann",7],["123",5]],"fish":[["123",4]]},"skins":{"Ann":["a.png",false],"123":["c.png",false]}}' > "$W/feed/ranks.json"; rm -f "$TC_MAP_DIR"/cache/top* "$TC_MAP_DIR"/cache/ranks*
ok "страница рекордов" 200 '"Альфа"' "$B/records"; yes "скрытого ника нет нигде" '! grep -q "Bad_1" "$T/r"'; yes "следующий поднялся, на карточке трое" 'grep -qF "[[\"Ann\",7],[\"Zed\",5],[\"Kim\",4]]" "$T/r"'; yes "лишних скинов нет" '! grep -q "Far" "$T/r"'
ok "место по нику" 200 '{"nick":"Ann","skin":["a.png",false],"top":{"hours":[1,7,"",0]}}' "$B/records?json&nick=aNN"; ok "ник из цифр" 200 '"hours":[2,5,"Ann",7]' "$B/records?json&nick=123"; ok "скрытого не найти" 200 '{"near":[]}' "$B/records?json&nick=Bad_1"; ok "похожие ники" 200 '"near":["Ann"]' "$B/records?json&nick=Anna"; ok "мусор вместо ника" 200 '{"near":[]}' "$B/records?json&nick=%3Cb%3E"; ok "список вместо ника" 200 '{"near":[]}' "$B/records?json&nick[]=x"
rm -f "$TC_MAP_DIR"/cache/ranks*
php -r '$d=getenv("TC_MAP_DIR")."/cache/";$l=fopen($d."ranks.json.try","c");flock($l,LOCK_EX);fwrite($l,"1");fflush($l);touch($argv[1]."/held");sleep(1);copy($argv[1]."/site/feed/ranks.json",$d."ranks.json");' "$T" & HOLD=$!; until [ -e "$T/held" ]; do sleep 0.05; done
ok "первый файл скачивает другой посетитель: ждём его" 200 '"nick":"Ann"' "$B/records?json&nick=Ann"; wait $HOLD
rm -f "$TC_MAP_DIR"/cache/ranks.json; echo 1 > "$TC_MAP_DIR/cache/ranks.json.try"; touch -d '-40 sec' "$TC_MAP_DIR/cache/ranks.json.try"; ok "после неудачи пробуем скоро, а не через час" 200 '"nick":"Ann"' "$B/records?json&nick=Ann"
echo 'мусор' > "$W/feed/top.json"; rm -f "$TC_MAP_DIR"/cache/top*; ok "вместо рекордов мусор" 200 'id="tc-top-d">null<' "$B/records"
# новости: данные есть, скрытый ник не показан, данных нет - остаётся место дня
echo '{"at":'$NOW',"day":"2026-12-22","lead":{"k":"new","h":"Новичок дня","n":"Bad_1","x":"скрытая новость"},"rows":[{"k":"rare","n":"Ann","h":"Редкое","x":"получает «Дело» <b>"}]}' > "$W/feed/news.json"; rm -f "$TC_MAP_DIR"/cache/news*
cab "описание места" 200 '"text"' '{"do":"save","id":"spawn","place":{"name":"Спавн","text":"Начало пути","kind":"start",'$P'}}'
ok "новости на главной" 200 "class='nw'" "$B/"; yes "новость есть, чужой код обезврежен" 'grep -q "получает «Дело»" "$T/r" && ! grep -q "Дело» <b>" "$T/r"'; yes "скрытый ник не в новостях" '! grep -q "скрытая новость" "$T/r"'; yes "место дня передано" 'grep -q "Начало пути" "$T/r"'
echo 'мусор' > "$W/feed/news.json"; rm -f "$TC_MAP_DIR"/cache/news*; ok "вместо новостей мусор" 200 "class='nw'" "$B/"
# итоги года: до праздника, в праздник, после, следующий год
YR() { kill "$PID" 2>/dev/null; pkill -P "$PID" 2>/dev/null; wait "$PID" 2>/dev/null; TC_NOW=$(date -d "$1" +%s) php -S 127.0.0.1:$PORT -t "$W" "$T/router.php" >> "$T/log" 2>&1 & PID=$!; for i in $(seq 50); do curl -s -o /dev/null "$B/live" && break; sleep 0.1; done; rm -f "$TC_MAP_DIR"/cache/year*; }
YR '2026-12-01 12:00 +0300'; ok "за месяц полосы нет" 200 '' "$B/"; yes "нет полосы" '! grep -q "class=.yb." "$T/r"'; yes "ёлка с 1 декабря" 'grep -q "js/ny.js" "$T/r"'
YR '2026-12-23 12:00 +0300'; ok "до праздника полоса" 200 'Скоро покажем итоги года каждого игрока' "$B/"; ok "страница до итогов" 200 '"soon":1798426800' "$B/year"; yes "есть что показать и до итогов" 'grep -q "\"total\":{\"hours\":1000" "$T/r"'; YR '2026-06-01 12:00 +0300'; ok "летом отсчёт до ближайших итогов" 200 '"soon":1798426800' "$B/year"; YR '2026-12-28 12:00 +0300'; ok "день настал, а чисел ещё нет" 200 '"soon":0' "$B/year"; YR '2026-12-23 12:00 +0300'; ok "игрока до итогов нет" 503 error "$B/year?json&nick=Ann"
YR '2026-12-28 07:00 +0300'; ok "год не посчитался" 200 '' "$B/"; yes "не обещаем того, чего нет" '! grep -q "class=.yb." "$T/r"'
Y='"titles":[["Соня","Ночей в кровати",""]],"total":{"hours":9},"people":{"Ann":{"m":600,"s":["a.png",false]},"Bad_1":{"m":900,"s":["b.png",true]},"Anna_K":{"m":60,"s":["c.png",false]},"123":{"m":5,"s":["c.png",false]}}'
echo '{"at":'$NOW',"years":[2026]}' > "$W/feed/years.json"; echo '{"at":'$NOW',"year":2026,"to":"2026-12-28",'$Y'}' > "$W/feed/year-2026.json"; rm -f "$TC_MAP_DIR"/cache/year*
ok "праздник" 200 '<b>Серверу год</b>' "$B/"; ok "страница итогов" 200 '"year":2026' "$B/year"; yes "список игроков наружу не отдаём" '! grep -q "Anna_K" "$T/r"'
ok "игрок по нику" 200 '"nick":"Ann"' "$B/year?json&nick=aNN"; ok "ник из цифр" 200 '"nick":"123"' "$B/year?json&nick=123"; ok "похожие" 200 '"near":["Ann","Anna_K"]' "$B/year?json&nick=Anna"; ok "скрытого нет" 200 '"near":[]' "$B/year?json&nick=Bad_1"; ok "мусор вместо ника" 200 '"near":[]' "$B/year?json&nick=%3Cscript%3E"; ok "список вместо ника" 200 '"near":[]' "$B/year?json&nick[]=a"
ok "ссылка на игрока" 200 'Ann: год на TotemCraft' "$B/year?nick=ann"; ok "чужой код в нике" 200 'tc-year' "$B/year?nick=%3Cscript%3Ey"; yes "обезврежен" '! grep -qF "<script>y" "$T/r"'
YR '2027-01-20 12:00 +0300'; ok "праздник прошёл" 200 '' "$B/"; yes "полоса ушла" '! grep -q "class=.yb." "$T/r"'; yes "ёлки после каникул нет" '! grep -q "ny.js" "$T/r"';
yes "ёлку выключили: запомнили и записали в историю" 'php -r '"'"'putenv("TC_NOW=1798700000"); require "$argv[1]/lib/module/ny-store.php"; $d = tc_site_default(); $on = tc_site_clean($d); $off = tc_site_clean(["tree" => false] + $d); exit(!isset($on["tree"]) && $off["tree"] === false && tc_tree_tags($on) !== "" && tc_tree_tags($off) === "" && str_contains(tc_site_diff($on, $off), "прятана новогодняя ёлка") ? 0 : 1);'"'"' "$W"'; ok "итоги остались" 200 '"year":2026' "$B/year"
YR '2027-12-20 12:00 +0300'; ok "через год то же самое" 200 'Серверу 2 года<' "$B/"; ok "обложка нового года" 200 '"cover":2027' "$B/year"; ok "прошлые итоги по ссылке" 200 '"year":2026' "$B/year?y=2026"; ok "ссылка на игрока и в эти дни" 200 'Ann: год на TotemCraft' "$B/year?nick=ann"
echo '{"at":'$NOW',"years":[2026,2027]}' > "$W/feed/years.json"; echo '{"at":'$NOW',"year":2027,"to":"2027-12-28",'$Y'}' > "$W/feed/year-2027.json"
YR '2027-12-20 12:00 +0300'; ok "итоги вышли раньше срока" 200 '"cover":2027' "$B/year"; yes "и уже открыты" 'grep -q "\"year\":2027" "$T/r"'; YR '2027-12-29 12:00 +0300'; ok "второй год" 200 '<b>Серверу 2 года</b>' "$B/"; ok "показан последний" 200 '"year":2027' "$B/year"; ok "первый никуда не делся" 200 '"year":2026' "$B/year?y=2026"; ok "неизвестный год" 200 '"year":2027' "$B/year?y=1999"
# игровой сервер замолчал
echo '{"at":'$((NOW - 600))',"online":2,"max":50,"players":[],"chat":[]}' > "$W/feed/live.json"; sleep 4; ok "старое число не висит" 200 '"online":null' "$B/live"
rm -rf "$W/feed" "$TC_MAP_DIR/cache"; ok "без данных главная работает" 200 'Новая идея' "$B/"; yes "и без блока рекордов" '! grep -q "class=.rc." "$T/r"'; ok "онлайн без данных" 200 '"online":null' "$B/live"
# ключ ассистента и копия
ok "ассистент без ключа" 404 '' -d '{"do":"list"}' "$B/map-review"
A=(-H "Authorization: Bearer $(php "$T/src/map-places" bot-key)")
ok "ассистент видит заявки" 200 '"wait"' "${A[@]}" -d '{"do":"list"}' "$B/map-review"
ok "ассистент не может удалять" 400 error "${A[@]}" -d '{"do":"delete","id":"spawn"}' "$B/map-review"
ok "копия данных" 200 '"format":1' "${A[@]}" -d '{"do":"export"}' "$B/map-review"; cp "$T/r" "$T/copy.json"
yes "в копии нет пароля" '! grep -qE "argon|\"hash\"|sessions|\"who\":\"[0-9a-f]{16}" "$T/copy.json"'
echo '[]' > "$TC_MAP_DIR/places.json"
yes "мусор вместо копии не принят" '! echo "{}" | php "$T/src/map-places" restore - 2>/dev/null'
yes "восстановление из копии" 'php "$T/src/map-places" restore - < "$T/copy.json" >/dev/null && grep -q spawn "$TC_MAP_DIR/places.json"'
# предел попыток входа: последним, он закрывает вход
CK=x=1; for i in 1 2 3 4 5 6; do curl -s -o /dev/null "${J[@]}" -d '{"do":"login","password":"nope"}' "$B/admin"; done
cab "подбор пароля остановлен" 429 error '{"do":"login","password":"long-enough-1"}'
ok "подмена адреса не помогает" 429 error "${J[@]}" -H 'CF-Connecting-IP: 9.9.9.9' -H 'X-Real-IP: 8.8.8.8' -d '{"do":"login","password":"long-enough-1"}' "$B/admin"
yes "PHP без предупреждений" '! grep -iE "PHP (warning|fatal|notice|deprecated)" "$T/log"'
echo "Проверок: $N, плохих: $BAD"; [ $BAD = 0 ]
