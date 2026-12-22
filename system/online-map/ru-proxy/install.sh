#!/bin/bash
# Включить память картинок на российском VPS, от root: bash install.sh <IP сервера сайта>
# Сам делает копию и возвращает её, если nginx не примет настройки. Игровой вход (frps) не трогает.
set -euo pipefail
IP=${1:?нужен IP сервера сайта}; HERE=$(dirname "$(realpath "$0")"); C=/etc/nginx/sites-enabled/ru.conf
B=/root/nginx-backup-$(date +%Y-%m-%d_%H-%M-%S); cp -a /etc/nginx "$B"; echo "Копия: $B"
back() { cp -a "$B/sites-enabled/ru.conf" "$C"; rm -f /etc/nginx/conf.d/totemcraft-cache.conf /etc/nginx/snippets/tc-ru-{static,cache}.conf
	for f in conf.d/totemcraft-cache.conf snippets/tc-ru-static.conf snippets/tc-ru-cache.conf; do [ ! -e "$B/$f" ] || cp -a "$B/$f" "/etc/nginx/$f"; done; echo "Настройки не подошли, вернули прежние"; exit 1; }
mkdir -p /etc/nginx/snippets
sed "s/IP_сервера_сайта/$IP/" "$HERE/totemcraft-cache.conf" > /etc/nginx/conf.d/totemcraft-cache.conf
cp "$HERE/tc-ru-static.conf" "$HERE/tc-ru-cache.conf" /etc/nginx/snippets/
sed -i 's/\r//' /etc/nginx/conf.d/totemcraft-cache.conf /etc/nginx/snippets/tc-ru-*.conf
python3 - "$C" "$IP" <<'P' || back
import re, sys
f, ip = sys.argv[1:]; t = open(f, encoding='utf8').read()
t = t.replace(f'proxy_pass https://{ip};', 'proxy_pass https://tc_site;').replace('proxy_set_header Connection "upgrade";', 'proxy_set_header Connection $tc_connection;')
if 'tc-ru-static.conf' not in t:
    t, n = re.subn(r'(listen 443 ssl http2;\s*server_name ru\.totemcraft\.net;\n)', r'\1    include /etc/nginx/snippets/tc-ru-static.conf;\n', t); assert n == 1, n
open(f, 'w', encoding='utf8').write(t)
P
nginx -t || back
systemctl reload nginx; echo "Готово"
