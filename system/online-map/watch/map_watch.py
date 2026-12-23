#!/usr/bin/env python3
"""map-watch: копия данных карты и оповещения. Работает по таймеру на игровом сервере, ИИ не использует.

Каждые 10 минут забирает с сайта копию (места, заявки, объявление, журнал) и:
  - раз в день кладёт её в /var/lib/totemcraft-map-watch/copies/ГГГГ-ММ-ДД.json (хранит 60 дней);
  - пишет в админ-чат Discord, если появились новые заявки или сайт не отвечает 30 минут (и когда снова ответил),
    или копия сайта и вики (site-backup) не делалась двое суток, или копии заняли больше 1 ГБ,
    или двое суток нет нового снимка статистики игроков (tc-days, из него считаются рекорды месяца и итоги года).
Проверить без отправки и без записи: map_watch.py --dry-run
"""
import datetime
import json
import os
import re
import sys
import time
import urllib.request

API = 'https://totemcraft.net/map-review'
KEY = '/etc/tcclaude/map.key'
CORE_ENV = '/home/totemcraftcore/.env'
ADMIN_CHAT = '1454170538095153252'
HOME = '/var/lib/totemcraft-map-watch'
COPY = re.compile(r'^\d{4}-\d\d-\d\d\.json$')
BACKUP = '/var/lib/totemcraft-site-backup/ok.json'
DAYS = '/var/lib/tc-site/days'
KEEP, FAILS = 60, 3
OLD_HOURS, MAX_MB = 48, 1024


def decide(state, data):
    """Что изменилось: (новое состояние, сообщения). data=None: сайт не ответил."""
    state, say = dict(state), []
    if data is None:
        state['fails'] = state.get('fails', 0) + 1
        if state['fails'] >= FAILS and not state.get('down'):
            state['down'] = True
            say.append('⚠️ Сайт totemcraft.net не отвечает уже 30 минут.')
        return state, say
    if state.get('down'):
        say.append('Сайт totemcraft.net снова работает.')
    state.update(fails=0, down=False)
    wait = [q['id'] for q in data['queue'] if q['status'] == 'wait']
    new = [i for i in wait if i not in state.get('seen', [])]
    if new:
        say.append(f'Новых заявок на карту сайта: {len(new)}. Всего ждут решения владельца: {len(wait)}.')
    state['seen'] = wait
    return state, say


def backup(state, info, now):
    """Копия сайта и вики: старая или разрослась. О каждой беде пишем один раз."""
    state, say = dict(state), []
    old = now - info.get('at', 0) > OLD_HOURS * 3600
    big = info.get('mb', 0) > MAX_MB
    if old and not state.get('backup_old'):
        say.append('⚠️ Копия сайта и вики не делалась больше двух суток.')
    if state.get('backup_old') and not old:
        say.append('Копия сайта и вики снова делается.')
    if big and not state.get('backup_big'):
        say.append(f"⚠️ Копии сайта и вики заняли {info['mb']} МБ, обычно меньше {MAX_MB}.")
    state.update(backup_old=old, backup_big=big)
    return state, say


def days(state, last, now):
    """Снимки статистики. last: дата последнего файла или None, если папки нет (сбор ещё не ставили)"""
    state, say = dict(state), []
    if last is None:
        return state, say
    old = now - last > OLD_HOURS * 3600
    if old and not state.get('days_old'):
        say.append('⚠️ Статистика игроков для рекордов и итогов года не сохраняется больше двух суток. Причина: `journalctl -u tc-days` на игровом сервере.')
    if state.get('days_old') and not old:
        say.append('Статистика игроков снова сохраняется.')
    state['days_old'] = old
    return state, say


def last_day():
    try:
        return max((os.stat(f'{DAYS}/{f}').st_mtime for f in os.listdir(DAYS) if f.endswith('.json.gz')), default=0)
    except OSError:
        return None


def good(data):
    """Пустую или чужую копию не сохраняем: она не должна затереть хорошую."""
    return isinstance(data, dict) and data.get('format') == 1 and bool(data.get('places')) and isinstance(data.get('queue'), list)


def fetch():
    req = urllib.request.Request(API, data=b'{"do":"export"}', method='POST', headers={
        'Authorization': 'Bearer ' + open(KEY, encoding='utf-8').read().strip(),
        'Content-Type': 'application/json', 'User-Agent': 'TotemCraftWatch/1.0'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def discord(text):
    token = ''
    for line in open(CORE_ENV, encoding='utf-8'):
        if line.startswith('SERVER_BOT_TOKEN='):
            token = line.split('=', 1)[1].strip()
    req = urllib.request.Request(f'https://discord.com/api/v10/channels/{ADMIN_CHAT}/messages', method='POST',
                                 data=json.dumps({'content': text, 'allowed_mentions': {'parse': []}}).encode(),
                                 headers={'Authorization': 'Bot ' + token, 'Content-Type': 'application/json',
                                          'User-Agent': 'DiscordBot (https://totemcraft.net, 1.0)'})
    urllib.request.urlopen(req, timeout=30).close()


def write(path, data):
    with open(path + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(path + '.tmp', path)


def main():
    dry = '--dry-run' in sys.argv
    copies, path = HOME + '/copies', HOME + '/state.json'
    state = json.load(open(path, encoding='utf-8')) if os.path.exists(path) else {}
    try:
        data = fetch()
        if not good(data):
            raise ValueError('сайт отдал пустые или чужие данные')
    except (OSError, ValueError) as e:
        print('сайт:', e)
        data = None
    state, say = decide(state, data)
    try:
        info = json.load(open(BACKUP, encoding='utf-8'))
    except (OSError, ValueError):
        info = {}
    state, more = backup(state, info, time.time())
    say += more
    state, more = days(state, last_day(), time.time())
    say += more
    if dry:
        print('мест:', len(data['places']) if data else '-', '| отправили бы:', say)
        return
    if data:
        os.makedirs(copies, exist_ok=True)
        write(f'{copies}/{datetime.date.today().isoformat()}.json', data)
        for old in sorted(f for f in os.listdir(copies) if COPY.match(f))[:-KEEP]:
            os.remove(f'{copies}/{old}')
    for text in say:
        discord(text)  # не отправилось: состояние не запишется, через 10 минут повторим
    write(path, state)


if __name__ == '__main__':
    main()
