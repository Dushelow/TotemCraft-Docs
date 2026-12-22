#!/bin/bash
# Основной сервер: ежедневная копия сайта и вики в borg. Borg хранит только изменения, поэтому копии почти не занимают места.
#   site-backup.sh run                     забрать копию, проверить, сохранить, убрать старые (делает site-backup.timer)
#   site-backup.sh list                    какие копии есть и сколько занимают
#   site-backup.sh extract <копия|last> <новая папка>   достать копию в папку, на сайте ничего не меняет
# Хранится: 7 ежедневных, 4 еженедельных, 6 ежемесячных. Адрес: /etc/totemcraft-site-backup.conf, строка SITE=root@адрес
set -euo pipefail
export BORG_REPO=/var/backups/totemcraft-site BORG_UNKNOWN_UNENCRYPTED_REPO_ACCESS_IS_OK=yes
KEY=/etc/totemcraft-site-backup.key; HOSTS=/etc/totemcraft-site-backup.known; OK=/var/lib/totemcraft-site-backup/ok.json
case "${1:-}" in
run)
	SITE=$(sed -n 's/^SITE=//p' /etc/totemcraft-site-backup.conf)
	exec 9> /run/totemcraft-site-backup.lock; flock -n 9 || { echo "копия уже идёт"; exit 0; }
	umask 077; T=$(mktemp -d /var/tmp/site-backup.XXXXXX); trap 'rm -r "${T:?}"' EXIT
	timeout 20m ssh -i "$KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o UserKnownHostsFile="$HOSTS" -o StrictHostKeyChecking=yes \
		-o ConnectTimeout=20 -o ServerAliveInterval=30 "$SITE" > "$T/site.tar"
	# сохраняем только целую копию: есть метка конца, вики не пустая, места карты на месте
	mkdir "$T/x"; tar -xf "$T/site.tar" -C "$T/x" complete wiki-pages.txt var/lib/totemcraft-map/places.json var/www/totemcraft/index.php
	PAGES=$(cat "$T/x/wiki-pages.txt"); [ "$PAGES" -gt 0 ] || { echo "в вики нет страниц, копию не сохраняю"; exit 1; }
	[ -d "$BORG_REPO" ] || borg init -e none
	NAME=site-$(date +%Y-%m-%d_%H%M%S)
	borg import-tar --compression zstd "::$NAME" "$T/site.tar"
	borg prune --glob-archives 'site-*' --keep-daily 7 --keep-weekly 4 --keep-monthly 6
	borg compact
	borg check --last 1
	MB=$(du -sm "$BORG_REPO" | cut -f1)
	mkdir -p "$(dirname "$OK")"; echo "{\"at\": $(date +%s), \"mb\": $MB, \"pages\": $PAGES}" > "$OK.tmp"; mv "$OK.tmp" "$OK"
	echo "готово: $NAME, страниц вики $PAGES, все копии вместе занимают $MB МБ" ;;
list) borg list; du -sh "$BORG_REPO" ;;
extract)
	N=${2:?какую копию: имя из list или last}; D=${3:?в какую новую папку}
	[ "$N" != last ] || N=$(borg list --last 1 --format '{archive}'); [ -n "$N" ] || { echo "копий нет"; exit 1; }
	mkdir -m 700 "$D"; cd "$D"; borg extract --numeric-ids "::$N"; echo "копия $N в $D" ;;
*) sed -n '2,6p' "$0"; exit 1 ;;
esac
