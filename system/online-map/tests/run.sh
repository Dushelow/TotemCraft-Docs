#!/bin/bash
# Проверка сайта, карты и админ-панели на временной копии: tests/run.sh <папка со всеми файлами выкладки>
# Боевой сайт и данные не трогает. Нужны php (mbstring) и curl. Код выхода 0: всё прошло.
set -uo pipefail
SRC=$(realpath "$1"); HERE=$(dirname "$(realpath "$0")"); T=$(mktemp -d); W=$T/site; export TC_MAP_DIR=$T/data TC_SITE=$W
PORT=$((20000 + RANDOM % 20000)); B=http://127.0.0.1:$PORT; PID=
trap '[ -n "$PID" ] && kill "$PID" 2>/dev/null; rm -rf "$T"' EXIT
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
ok "карта открывается" 200 '"id":"spawn"' "$B/map"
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
ok "в шапке кнопка «Вход»" 200 'data-login' "$B/"; ok "у вошедшего меню с выходом" 200 'data-logout' -H "Cookie: $CK" "$B/"; yes "и с админ-панелью" 'grep -q "href=\"/admin\"" "$T/r"'
yes "заголовки защиты" 'curl -sI "$B/admin" | grep -qi "frame-ancestors .none." && curl -sI "$B/admin" | grep -qi "noindex"'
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
ok "скрытого места нет на карте" 200 TC_MAP "$B/map"; yes "скрытое место" '! grep -q "\"id\":\"spawn\"" "$T/r"'
cab "отказ без причины" 400 error '{"do":"reject","id":"'$ID'"}'
cab "принять заявку" 200 '"status":"ok"' '{"do":"approve","id":"'$ID'"}'
ok "игрок видит решение" 200 ok "$B/map-add?ids=$ID"
cab "удалить место" 200 '"status":"no"' '{"do":"delete","id":"'$ID'"}'
cab "объявление" 200 'Проверка' '{"do":"notice","text":"Проверка <i>","kind":"warn","hours":1}'
ok "объявление на сайте" 200 'Проверка &lt;i&gt;' "$B/map"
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
