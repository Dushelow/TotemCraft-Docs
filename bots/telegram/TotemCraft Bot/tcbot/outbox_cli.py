"""Ответы игрокам от Claude через бота и чтение журнала группы. Запуск на сервере из папки бота:

  sudo -u totembot venv/bin/python -m tcbot.outbox_cli send <tg_id> [--close] < ответ.txt
  sudo -u totembot venv/bin/python -m tcbot.outbox_cli close <tg_id>       (закрыть молча, без сообщения)
  sudo -u totembot venv/bin/python -m tcbot.outbox_cli group <message_id> < ответ.txt   (ответ в группе на сообщение)
  sudo -u totembot venv/bin/python -m tcbot.outbox_cli approve <tg_id> [< комментарий.txt]   (одобрить заявку)
  sudo -u totembot venv/bin/python -m tcbot.outbox_cli reject <tg_id> < причина.txt          (отклонить, причина обязательна)
  sudo -u totembot venv/bin/python -m tcbot.outbox_cli pending              (заявки в очереди без паролей)
  sudo -u totembot venv/bin/python -m tcbot.outbox_cli status [N]
  sudo -u totembot venv/bin/python -m tcbot.outbox_cli photo <file_id> <файл.jpg, или - в поток>

send только кладёт ответ в очередь (таблица outbox). Отправляет сам бот, раз в 10 секунд:
он проверяет, что это личка игрока, который писал боту, пишет ответ в переписку и журнал
и с --close закрывает обращение. В группы и команде бот через очередь ничего не шлёт.
photo скачивает фото из журнала группы (group_log.photo) или обращения (messages.file_id) по токену из .env, токен не печатается.
"""
import json
import os
import sqlite3
import sys
import time
import urllib.request
from datetime import datetime, timezone

DB_FILE = 'bot.db'


def db():
    return sqlite3.connect(DB_FILE, timeout=10)


def decide(argv, action):
    if not argv or not argv[0].isdigit():
        sys.exit("нужен tg_id игрока")
    text = '' if sys.stdin.isatty() else sys.stdin.buffer.read().decode('utf-8').strip()
    with db() as c:
        row_id = c.execute("INSERT INTO outbox (created_at, tg_id, text, close, action) VALUES (?,?,?,?,?)",
                           (datetime.now(timezone.utc).isoformat(timespec='seconds'), int(argv[0]), text, 0, action)).lastrowid
    wait(row_id)


def pending(argv):
    """Заявки в очереди: tg_id, ник, когда подана, вердикт автомата. Пароли не печатаются."""
    for key, value in db().execute("SELECT key, value FROM kv WHERE space='pending' ORDER BY key"):
        a = json.loads(value)
        auto = a.get('auto') or {}
        print(" | ".join(str(x) for x in (key, a.get('nick'), a.get('date'), auto.get('icon'), auto.get('delay'),
                                           '; '.join(auto.get('stop') or []), '; '.join(auto.get('minor') or []),
                                           'подписан' if a.get('subscribed') else '', (a.get('comment') or '')[:200])))


def wait(row_id):
    for _ in range(40):
        time.sleep(1)
        status, note = db().execute("SELECT status, note FROM outbox WHERE id=?", (row_id,)).fetchone()
        if status not in ('new', 'sending'):
            break
    if status in ('new', 'sending'):
        print(f"#{row_id} ещё в очереди, бот отправит сам. Не повторяйте: будет дубль")
        sys.exit(0)
    print(f"#{row_id} {status}" + (f": {note}" if note else ''))
    sys.exit(0 if status == 'sent' else 1)


def send(argv, silent=False, group=False):
    if not argv or not argv[0].lstrip('-').isdigit():
        sys.exit("нужен номер сообщения группы" if group else "нужен tg_id игрока")
    tg_id, close = int(argv[0]), silent or '--close' in argv[1:]
    reply_to = None
    if group:  # tg_id=0 — группа, номер сообщения идёт в reply_to
        tg_id, reply_to, close = 0, int(argv[0]), False
    text = '' if silent else sys.stdin.buffer.read().decode('utf-8').strip()
    if not text and not silent:
        sys.exit("пустой текст")
    with db() as c:
        cur = c.execute("INSERT INTO outbox (created_at, tg_id, text, close, reply_to) VALUES (?,?,?,?,?)",
                        (datetime.now(timezone.utc).isoformat(timespec='seconds'), tg_id, text, int(close), reply_to))
        row_id = cur.lastrowid
    # ждём, пока бот заберёт: так сразу видно, ушло или отказано и почему
    for _ in range(30):
        time.sleep(1)
        status, note = db().execute("SELECT status, note FROM outbox WHERE id=?", (row_id,)).fetchone()
        if status not in ('new', 'sending'):
            break
    if status in ('new', 'sending'):
        print(f"#{row_id} ещё в очереди, бот отправит сам. Не повторяйте: будет дубль")
        sys.exit(0)
    print(f"#{row_id} {status}" + (f": {note}" if note else ''))
    sys.exit(0 if status == 'sent' else 1)


def status(argv):
    n = int(argv[0]) if argv else 10
    for row in db().execute("SELECT id, created_at, tg_id, close, status, note, substr(text,1,60) FROM outbox "
                            "ORDER BY id DESC LIMIT ?", (n,)):
        print(" | ".join('' if x is None else str(x) for x in row))


def token():
    for line in open('.env', encoding='utf-8'):
        key, _, value = line.strip().partition('=')
        if key.strip() == 'BOT_TOKEN':
            return value.strip().strip('"\'')
    sys.exit("в .env нет BOT_TOKEN")


def photo(argv):
    if len(argv) != 2:
        sys.exit("нужно: photo <file_id> <файл>")
    file_id, out = argv
    t = token()
    with urllib.request.urlopen(f"https://api.telegram.org/bot{t}/getFile?file_id={file_id}", timeout=30) as r:
        path = json.load(r)['result']['file_path']
    with urllib.request.urlopen(f"https://api.telegram.org/file/bot{t}/{path}", timeout=60) as r:
        data = r.read()
    if out == '-':  # байтами в поток: так картинку берёт инструмент ИИ-ассистента
        sys.stdout.buffer.write(data)
        return
    with open(out, 'wb') as f:
        f.write(data)
    print(out)


if __name__ == '__main__':
    cmd, rest = (sys.argv[1], sys.argv[2:]) if len(sys.argv) > 1 else ('', [])
    {'send': send, 'close': lambda a: send(a, silent=True), 'group': lambda a: send(a, group=True),
     'approve': lambda a: decide(a, 'approve'), 'reject': lambda a: decide(a, 'reject'), 'pending': pending,
     'status': status, 'photo': photo}.get(cmd, lambda _: sys.exit(__doc__))(rest)
