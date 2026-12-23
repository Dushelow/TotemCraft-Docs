#!/bin/bash
# Выкладка сайта, карты и админ-панели, работает на сервере сайта от root. Обычно запускает deploy.ps1 с компьютера.
#   release.sh deploy <папка site> <версия>   тесты, копия, раскладка, проверка сайта; не прошла проверка: сама возвращает прежнее
#   release.sh rollback                       вернуть файлы, какими они были до последней выкладки (данные не трогает)
#   release.sh check                          что выложено и работает ли
#   release.sh password                       одноразовая ссылка для нового пароля админ-панели
set -euo pipefail
W=/var/www/totemcraft; BK=/root/site_backups/releases; VER=/var/lib/totemcraft-map/VERSION
# Всё, что меняет выкладка: по этому списку делается и копия, и откат
FILES="live.php me.php records.php lib/js/records.js lib/css/records.css lib/module/who.php media.php lib/module/home-store.php lib/module/home-blocks.php lib/module/site-default.json lib/js/map-live.js lib/js/map-air.js lib/js/map-nav.js lib/css/map-nav.css lib/js/admin-site.js lib/js/home.js lib/js/home-preview.js lib/js/podium.js lib/css/home.css img/site/bg-soft.webp map.php map-add.php map-review.php 404.php admin.php cabinet.php lib/module/map-store.php lib/module/notice.php lib/module/sys-php.php lib/module/inc-menu.php lib/js/map-ui.js lib/js/map-icons.js lib/js/cabinet.js lib/css/map-ui.css lib/css/cabinet.css index.php lib/module/sys-css.php lib/module/sys-js.php lib/js/site.js lib/css/site.css lib/js/login.js lib/css/login.css lib/js/admin.js lib/css/admin.css img/site/bg-main.webp img/site/bg-main-s.webp img/site/hero-main.webp img/site/about-project.webp img/site/about-history.webp img/site/about-team.webp img/site/about-plugins.webp year.php lib/module/year-store.php lib/js/year.js lib/css/year.css lib/js/news.js lib/css/news.css img/year/year-1.webp img/year/year-2.webp img/year/year-3.webp img/year/year-4.webp img/year/year-5.webp img/year/year-6.webp img/year/year-7.webp img/year/year-8.webp img/year/year-9.webp lib/module/ny-store.php lib/js/ny.js lib/css/ny.css img/ny/ny-tree.webp img/ny/ny-light-1.webp img/ny/ny-light-2.webp img/ny/ny-light-3.webp img/ny/ny-totem.webp img/ny/ny-hand.webp"

page() { curl -sk --max-time 15 --resolve totemcraft.net:443:127.0.0.1 -o /tmp/tc-page -w '%{http_code}' "https://totemcraft.net/$1"; }
smoke() { # живой сайт через свой nginx, без Cloudflare
	local bad=0 code
	want() { code=$(page "$1" || true); if [ "$code" != "$2" ] || { [ -n "$3" ] && ! grep -qF -- "$3" /tmp/tc-page; }; then echo "  не работает: $4 (код $code)"; bad=1; fi; }
	want "" 200 "TotemCraft" "главная"
	want map 200 '"id":"' "карта с местами"
	want "map-add?ids=u0000000000" 200 "" "приём заявок"
	want year 200 "tc-year" "итоги года"
	want records 200 "tc-top" "рекорды"
	want live 200 '"online"' "онлайн и чат"
	want me 200 '{"me":null}' "вход игроков"
	want admin 302 "" "админ-панель"
	want "lib/js/admin.js" 200 tcLogin "скрипт админ-панели"
	want map-review 404 "" "закрытый вход ассистента"
	# всё, что просят главная и карта, должно открываться: стили, скрипт, картинки
	local u p; for p in "" map records; do page "$p" >/dev/null || true; for u in $(grep -oE '(src|href)="/(lib|img)/[^"]+"' /tmp/tc-page | sed -E 's/^[a-z]+="\///;s/"$//;s/&amp;/\&/g' | sort -u); do want "$u" 200 "" "файл страницы /$p: $u"; done; done
	return $bad
}
restore() { # $1: папка копии. Файла не было до выкладки: убираем ровно его
	local f; [ -d "${1:?}/site" ] || { echo "копия $1 испорчена"; return 1; }
	for f in $FILES; do if [ -e "$1/site/$f" ]; then cp -a "$1/site/$f" "$W/$f"; else rm -f "${W:?}/${f:?}"; fi; done
	cp -a "$1/map-places" /usr/local/bin/map-places
	if [ -e "$1/VERSION" ]; then cp -a "$1/VERSION" "$VER"; else echo "нет отметки" > "$VER"; fi
}
copies() { ls -1 "$BK" 2>/dev/null | grep -E '^[0-9]{4}-[0-9-]+_[0-9-]+$' || true; }
# Копий перед выкладками храним 15, старшие убираем (вместе с .failed и .undone)
trim() { local n; ls -1 "$BK" | grep -E '^[0-9]{4}-[0-9-]+_[0-9-]+(\.failed|\.undone)?$' | head -n -15 | while read -r n; do rm -r "${BK:?}/${n:?}"; done; }
case "${1:-}" in
deploy)
	SRC=$2; HERE=$(dirname "$(realpath "$0")"); P=$(mktemp -d /tmp/tc-release.XXXXXX); trap 'rm -r "${P:?}"' EXIT
	cp "$SRC"/map.php "$SRC"/404.php "$SRC"/inc-menu.php "$SRC"/map-ui/* "$SRC"/admin/* "$SRC"/home/*.* "$SRC"/who/*.* "$SRC"/home/img/* "$SRC"/year/*.* "$SRC"/records/*.* "$SRC"/year/img/* "$SRC"/ny/*.* "$SRC"/ny/img/* "$P/"
	echo "Тесты..."; bash "$HERE/tests/run.sh" "$P" || { echo TESTS_FAIL; exit 1; }
	B=$BK/$(date +%Y-%m-%d_%H-%M-%S); mkdir -p "$B/site"; (cd "$W"; for f in $FILES; do [ ! -e "$f" ] || cp -a --parents "$f" "$B/site/"; done)
	cp -a /usr/local/bin/map-places "$B/"; [ ! -e "$VER" ] || cp -a "$VER" "$B/"; cp -a /var/lib/totemcraft-map "$B/data"; echo "Копия: $B"
	if bash "$P/install.sh" "$P" "$W" && install -m 755 "$P/map-places" /usr/local/bin/map-places && smoke; then
		echo "${3:-?} $(date '+%Y-%m-%d %H:%M')" > "$VER"; trim; echo STATUS_OK
	else restore "$B"; mv "$B" "$B.failed"; if smoke; then echo ROLLBACK_OK; else echo ROLLBACK_FAIL; fi; exit 1; fi ;;
rollback)
	N=$(copies | tail -1); [ -n "$N" ] || { echo "Копий нет, откатывать некуда"; exit 1; }
	restore "$BK/$N"; mv "$BK/$N" "$BK/$N.undone"; echo "Вернули файлы из копии $N"; smoke && echo STATUS_OK ;;
check)
	echo "Версия: $(cat "$VER" 2>/dev/null || echo 'нет отметки')"; echo "Копий для отката: $(copies | wc -l)"
	echo "Заявок ждёт: $(runuser -u www-data -- map-places list | sed -n 's/^Всего: //p')"; echo "Свободно на диске: $(df -h / | awk 'NR==2{print $4}')"; smoke && echo STATUS_OK ;;
password) L=$(runuser -u www-data -- map-places setup); echo "Откройте один раз, действует 7 дней: https://totemcraft.net/admin$L"; echo STATUS_OK ;;
*) sed -n '2,7p' "$0"; exit 1 ;;
esac
