#!/bin/bash
# Игровой сервер, от root: bash install.sh. Ставит или обновляет сбор данных для сайта. Minecraft не трогает и не перезапускает.
set -euo pipefail
cd "$(dirname "$0")"; D=/opt/tc-data
PYTHONDONTWRITEBYTECODE=1 python3 test_tc_data.py 2>&1 | tail -3 | grep -E "^OK"
install -d -m 755 $D; install -m 644 tc_data.py chat_clean.py words.json $D/
[ -e /etc/tc-site.json ] || { echo '{"hide": []}' > /etc/tc-site.json; echo "Впишите в /etc/tc-site.json ники, которых не должно быть на сайте (образец tc-site.example.json)"; }
install -m 644 tc-live.service tc-records.service tc-records.timer /etc/systemd/system/
systemctl daemon-reload; systemctl enable --now tc-records.timer; systemctl enable tc-live.service; systemctl restart tc-live.service; systemctl start tc-records.service
sleep 5; systemctl is-active tc-live.service; ls -la /var/lib/tc-site/pub | tail -n +2; echo "Скинов: $(ls /var/lib/tc-site/pub/skins | wc -l)"
