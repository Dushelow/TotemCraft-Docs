#!/bin/bash
# Сервер сайта: отдаёт копию сайта и вики одним tar-потоком. Только читает.
# Ставится как /usr/local/sbin/totemcraft-site-export и запускается ключом копий: этот ключ не умеет ничего другого,
# что бы ему ни передали (command= и restrict в /root/.ssh/authorized_keys).
set -euo pipefail
exec 2> >(logger -t site-export)
T=$(mktemp -d /tmp/site-export.XXXXXX); trap 'rm -r "${T:?}"' EXIT
docker exec wiki_db pg_dump -U wiki --no-owner wiki > "$T/wiki.sql"
grep -q 'PostgreSQL database dump complete' <(tail -5 "$T/wiki.sql")   # оборванную базу не отдаём
docker exec wiki_db psql -U wiki -d wiki -Atc 'select count(*) from pages' > "$T/wiki-pages.txt"
docker inspect -f '{{.Config.Image}} {{.Image}}' wiki wiki_db > "$T/docker-images.txt"
date -u '+%F %T UTC' > "$T/complete"
tar -cf - -C "$T" wiki.sql wiki-pages.txt docker-images.txt complete \
	-C / var/www/totemcraft var/lib/totemcraft-map opt/wiki etc/nginx etc/php/8.3/fpm/pool.d etc/totemcraft-site.conf \
	usr/local/bin/map-places usr/local/sbin/totemcraft-site-export
