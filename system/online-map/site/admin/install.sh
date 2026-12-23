#!/bin/bash
# Раскладка сайта по местам: install.sh <папка с файлами> <корень сайта>
# Повторный запуск безопасен. Данные в /var/lib/totemcraft-map не трогает.
set -euo pipefail
S=$1; W=$2
sed -i 's/\r$//' "$S"/*.php "$S"/*.js "$S"/*.css "$S"/map-places
for f in "$S"/*.php "$S"/map-places; do php -l "$f" >/dev/null; done
install -m 644 "$S"/map-store.php "$S"/home-store.php "$S"/home-blocks.php "$S"/year-store.php "$S"/ny-store.php "$S"/who.php "$S"/site-default.json "$S"/notice.php "$S"/sys-css.php "$S"/sys-js.php "$W"/lib/module/
install -m 644 "$S"/map-ui.css "$S"/map-nav.css "$S"/admin.css "$S"/site.css "$S"/home.css "$S"/login.css "$S"/news.css "$S"/year.css "$S"/records.css "$S"/ny.css "$W"/lib/css/
install -m 644 "$S"/map-ui.js "$S"/map-nav.js "$S"/map-icons.js "$S"/map-live.js "$S"/map-air.js "$S"/admin.js "$S"/admin-site.js "$S"/home.js "$S"/home-preview.js "$S"/podium.js "$S"/site.js "$S"/login.js "$S"/news.js "$S"/year.js "$S"/records.js "$S"/ny.js "$W"/lib/js/
install -d -m 755 "$W"/img/site "$W"/img/year "$W"/img/ny
for f in "$S"/*.webp; do case "$f" in */year-*) install -m 644 "$f" "$W"/img/year/ ;; */ny-*) install -m 644 "$f" "$W"/img/ny/ ;; *) install -m 644 "$f" "$W"/img/site/ ;; esac; done
install -m 644 "$S"/map-add.php "$S"/map-review.php "$S"/live.php "$S"/me.php "$S"/media.php "$S"/year.php "$S"/records.php "$W"/
install -m 644 "$S"/admin.php "$S"/cabinet.php "$W"/
rm -f "${W:?}"/lib/js/cabinet.js "${W:?}"/lib/css/cabinet.css # прежние имена admin.js и admin.css
grep -q notice.php "$W"/lib/module/sys-php.php || printf '\n%s\n' "<?php include_once __DIR__ . '/notice.php'; ?>" >> "$W"/lib/module/sys-php.php
install -m 755 "$S"/map.php "$W"/
install -m 644 "$S"/404.php "$S"/index.php "$W"/
install -m 644 "$S"/inc-menu.php "$W"/lib/module/
