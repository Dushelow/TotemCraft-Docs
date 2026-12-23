#!/bin/bash
# Игровой сервер, от root: bash install.sh. Ставит или обновляет сбор данных для сайта. Minecraft не трогает и не перезапускает.
set -euo pipefail
cd "$(dirname "$0")"; D=/opt/tc-data
export PYTHONDONTWRITEBYTECODE=1 PYTHONIOENCODING=utf8
for t in test_*.py; do python3 "$t" > /tmp/tc-test.log 2>&1 || { tail -20 /tmp/tc-test.log; echo "тест $t не прошёл, ничего не изменилось"; exit 1; }; echo "$t: прошёл"; done
install -d -m 755 $D; install -m 644 tc_data.py tc_days.py tc_news.py tc_year.py tc_ways.py tc_top.py tc_who.py chat_clean.py words.json names.json $D/
[ -e /etc/tc-site.json ] || { echo '{"hide": []}' > /etc/tc-site.json; echo "Впишите в /etc/tc-site.json ники, которых не должно быть на сайте (образец tc-site.example.json)"; }
install -m 644 tc-live.service tc-records.service tc-records.timer tc-days.service tc-days.timer tc-land.service tc-land.timer tc-who.service /etc/systemd/system/
[ -e /etc/tc-who.key ] || (umask 077; openssl rand -hex 32 > /etc/tc-who.key)   # общий ключ с сайтом, сюда же кладёт его who.key
systemctl daemon-reload; systemctl enable --now tc-records.timer tc-days.timer tc-land.timer; systemctl enable tc-live.service tc-who.service; systemctl restart tc-live.service tc-who.service; systemctl reset-failed tc-records.service tc-days.service 2>/dev/null || true; systemctl start tc-records.service; systemctl start tc-days.service
[ -e /var/lib/tc-site/pub/land.bin ] || systemctl start --no-block tc-land.service   # первый раз: минут 7-15 в фоне
sleep 5; systemctl is-active tc-live.service tc-who.service; runuser -u nobody -- env PYTHONDONTWRITEBYTECODE=1 python3 $D/tc_who.py check; ls -la /var/lib/tc-site/pub | tail -n +2; echo "Скинов: $(ls /var/lib/tc-site/pub/skins | wc -l)"
