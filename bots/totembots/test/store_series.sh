#!/bin/sh
# Склад-секретка (стенд tc-up): вход с разных мест комнаты и выход с разных мест подвала. sh test/store_series.sh [N]
# LOGDIR=папка - полный журнал каждого прогона (in_N.log, out_N.log)
N=${1:-5}; ok_in=0; ok_out=0; LOG=${LOGDIR:-}; [ -n "$LOG" ] && mkdir -p "$LOG"
IN="239 68 -579|240 68 -579|242 68 -579|243 68 -579|244 68 -579"
OUT="240 -1 -574|241 -1 -573|242 -1 -574|243 -1 -572|244 -1 -573"
i=0
while [ $i -lt $N ]; do
  k=$((i % 5 + 1))
  s=$(echo "$IN" | cut -d'|' -f$k); f=${LOG:-/tmp}/in_$i.log; ACT='[{"act":"goto","x":242,"y":-1,"z":-574}]' TB_DEBUG_BACK=1 timeout 240 node test/secret_room_test.js $s > "$f" 2>&1; r=$(grep -a "ИТОГ" "$f" || echo "нет итога (тайм-аут)")
  echo "вход от $s: $r"; echo "$r" | grep -q "ИТОГ: дошёл до" && ok_in=$((ok_in + 1))
  s=$(echo "$OUT" | cut -d'|' -f$k); f=${LOG:-/tmp}/out_$i.log; ACT='[{"act":"goto","x":242,"y":68,"z":-579}]' TB_DEBUG_BACK=1 timeout 240 node test/secret_room_test.js $s > "$f" 2>&1; r=$(grep -a "ИТОГ" "$f" || echo "нет итога (тайм-аут)")
  echo "выход от $s: $r"; echo "$r" | grep -q "ИТОГ: дошёл до" && ok_out=$((ok_out + 1))
  i=$((i + 1))
done
echo "ВХОД $ok_in из $N, ВЫХОД $ok_out из $N"
