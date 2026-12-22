import telebot
from telebot import types
import glob, gzip, os, re, sqlite3, time, zlib, requests, threading, schedule, html as _html
from datetime import date, timedelta
from collections import defaultdict

from tcbot import config, storage, timeutil
from tcbot.config import TOKEN, ADMIN_ID, DISCORD_WEBHOOK_URL, CONSOLE_WEBHOOK_URL
from tcbot.logs import log_error, log_warning, scrub
from tcbot.rcon import rcon_command
from tcbot import autoaccept, bans, badwords, mmdb, tgage, i18n
try:
    from tcbot import guard, lexicon  # правила защиты группы: в открытый репозиторий не кладём, чтобы спамеры не видели пороги
except ImportError:
    guard = lexicon = None

# 4 потока: одно медленное действие (профиль, досье, рассылка команде) не держит очередь нажатий
bot = telebot.TeleBot(TOKEN, num_threads=4)
telebot.apihelper.CONNECT_TIMEOUT = 5  # было 15: один зависший запрос держал кнопку 15 секунд

# База: схема и разовый перенос старых файлов JSON/CSV
storage.migrate()

class AppStates(dict):
    """Шаги хранятся в памяти (там пароль). В базе только отметка «идёт анкета», без данных: после перезапуска
    бота следующее сообщение игрока может быть паролем, его нельзя передавать в обращение."""
    def __setitem__(self, uid, state):
        super().__setitem__(uid, state)
        if state.get('step') == 'nick':
            interrupted_apps[str(uid)] = 1

    def __delitem__(self, uid):
        super().__delitem__(uid)
        if str(uid) in interrupted_apps:
            del interrupted_apps[str(uid)]

    def pop(self, uid, *default):
        if uid in self:
            value = self[uid]
            del self[uid]
            return value
        return default[0] if default else super().pop(uid)

interrupted_apps = storage.PersistentDict('app_started')
user_states = AppStates()                                   # игрок -> шаг анкеты или обращения (в памяти, это черновик)
pending = storage.PersistentDict('pending')        # заявки в очереди: str(tg_id) -> данные заявки
blocked_users = storage.PersistentSet('blocked', int)
last_application = storage.PersistentDict('last_application')  # str(tg_id) -> UTC ISO последней подачи
active_tickets = storage.PersistentDict('tickets')  # str(tg_id) -> {'id', 'status', 'message', 'nick', 'date'}
unread_messages = storage.PersistentSet('unread', str)
registration_paused = bool(storage.setting('paused', False))
user_lang = storage.PersistentDict('lang')          # str(tg_id) -> язык игрока: ru, uk, en

def lang_of(uid):
    return user_lang.get(str(uid)) or i18n.DEFAULT

def tr(uid, key, **kw):
    """Текст для игрока на его языке (tcbot/i18n.py)."""
    return i18n.text(lang_of(uid), key, **kw)

user_last_request = {}
RATE_LIMIT = 5
RATE_WINDOW = 5
RATE_COOLDOWN = 10
user_cooldown_until = {}

HIDDEN_PASSWORD = '***'

def save_json(_name, data):
    """Совместимость со старым кодом: записать изменения вложенных значений в базу."""
    data.sync()

def escape_md(text):
    escape_chars = r'_*[]()~`>#+-=|{}.!'
    return re.sub(f'([{re.escape(escape_chars)}])', r'\\\1', str(text))

def escape_html(text):
    """Экранирует спецсимволы для HTML parse_mode в Telegram."""
    return _html.escape(str(text), quote=False)

def tz_of(uid):
    """Пояс, в котором человеку показываем время: свой у админа, иначе по умолчанию (Москва)."""
    return staff.get(uid, {}).get('tz') or config.DEFAULT_TZ

def fmt_time(value, uid=None, pattern='%d.%m.%Y %H:%M'):
    """Время из базы (UTC) в поясе того, кто смотрит."""
    try:
        return timeutil.fmt(value, tz_of(uid), pattern)
    except (TypeError, ValueError):
        return str(value or '—')

def when(value, uid=None):
    """Время словами: «сегодня в 10:07», «вчера в 21:03», «12.09 в 10:07».
    Годится везде, в том числе в отправленных сообщениях: не устаревает."""
    try:
        return timeutil.human(value, tz_of(uid))
    except (TypeError, ValueError):
        return str(value or '—')

SLOW_API_SEC = 5

def api(what, fn, *args, **kwargs):
    """Вызов Telegram с замером: если ответ идёт дольше 5 секунд, пишем в журнал, какой это был вызов.
    Так видно, когда очередь нажатий стоит из-за сети, а не из-за бота."""
    started = time.time()
    try:
        return fn(*args, **kwargs)
    finally:
        spent = time.time() - started
        if spent > SLOW_API_SEC:
            log_warning(f"медленно Telegram: {what} {spent:.1f} с")

def answer_cb(call_id, text=None, show_alert=None):
    """Ответ на нажатие кнопки. Telegram ждёт его 15 секунд; если нажатие пролежало в очереди дольше,
    Telegram отвечает ошибкой «query is too old». Раньше она обрывала всё действие: игрок нажимал кнопку,
    и ничего не происходило. Теперь действие выполняется, просто без всплывающей подсказки."""
    try:
        return api('ответ на кнопку', bot.answer_callback_query, call_id, text, show_alert=show_alert)
    except telebot.apihelper.ApiTelegramException as e:
        if 'query is too old' in str(e) or 'query ID is invalid' in str(e):
            log_warning(f"ответ на кнопку опоздал, действие выполнено без подсказки: {text or ''}")
            return None
        raise

def safe_send(chat_id, text, parse_mode=None, reply_markup=None, **kwargs):
    try:
        return api('отправка сообщения', bot.send_message, chat_id, text,
                   parse_mode=parse_mode, reply_markup=reply_markup, **kwargs)
    except Exception as e:
        # Без разметки только если сломана сама разметка, иначе игрок увидит теги <b>. Сбой связи: повтор как есть.
        retry_mode = None if "can't parse entities" in str(e) else parse_mode
        log_error(e)
        try:
            return bot.send_message(chat_id, text, parse_mode=retry_mode, reply_markup=reply_markup, **kwargs)
        except Exception as e2:
            log_error(e2)
            return None

TG_MAX_LEN = 4096  # Лимит Telegram на длину одного сообщения

def safe_send_long(chat_id, text, parse_mode=None, reply_markup=None, **kwargs):
    """Отправляет текст, разбивая на части если он превышает лимит Telegram (4096 символов)."""
    if len(text) <= TG_MAX_LEN:
        return safe_send(chat_id, text, parse_mode=parse_mode, reply_markup=reply_markup, **kwargs)
    # Разбиваем по абзацам, чтобы не резать посередине строки
    parts = []
    current = ""
    lines = []
    for line in text.split('\n'):
        # строку длиннее лимита (сообщение без переносов) режем на куски
        lines += [line[i:i + TG_MAX_LEN] for i in range(0, len(line), TG_MAX_LEN)] or ['']
    for line in lines:
        if len(current) + len(line) + 1 > TG_MAX_LEN:
            if current:
                parts.append(current)
            current = line
        else:
            current = current + '\n' + line if current else line
    if current:
        parts.append(current)
    result = None
    for i, part in enumerate(parts):
        if i == len(parts) - 1:
            result = safe_send(chat_id, part, parse_mode=parse_mode, reply_markup=reply_markup, **kwargs)
        else:
            safe_send(chat_id, part, parse_mode=parse_mode, **kwargs)
    return result

def edit_message_safe(chat_id, message_id, text, parse_mode=None, reply_markup=None):
    try:
        api('правка сообщения', bot.edit_message_text, text, chat_id, message_id,
            parse_mode=parse_mode, reply_markup=reply_markup)
    except Exception as e:
        log_error(e)
        safe_send(chat_id, text, parse_mode=parse_mode, reply_markup=reply_markup)

def run_in_background(func, *args, **kwargs):
    """Запускает медленную работу (Discord, картинки, RCON) отдельно, чтобы кнопки не ждали её."""
    def runner():
        try:
            func(*args, **kwargs)
        except Exception as e:
            log_error(e)
    threading.Thread(target=runner, daemon=True).start()

def _post_webhook(url, payload):
    try:
        requests.post(url, json=payload, timeout=10)
    except Exception as e:
        log_error(e)

def post_discord(payload):
    if DISCORD_WEBHOOK_URL:
        run_in_background(_post_webhook, DISCORD_WEBHOOK_URL, payload)

def send_console_command(command):
    """Дублирует строку в канал консоли Discord. Команды отсюда сервер не выполняет."""
    if CONSOLE_WEBHOOK_URL:
        run_in_background(_post_webhook, CONSOLE_WEBHOOK_URL, {"content": md_escape(command)})

# Одобренные игроки, которых не удалось зарегистрировать: ник -> заявка и комментарий. Лежит в базе, как и
# ожидающие заявки: переживает перезапуск, запись стирается сразу после успешной регистрации.
failed_registrations = storage.PersistentDict('reg_retry')
REG_RETRY_MAX = 288  # повторы раз в 5 минут: сутки, дальше только кнопка у команды

def authme_has(nick):
    """Есть ли аккаунт в базе AuthMe. None: базу прочитать не удалось."""
    path = os.path.join(config.MC_SERVER_DIR, 'plugins', 'AuthMe', 'authme.db')
    try:
        c = sqlite3.connect(f'file:{path}?mode=ro', uri=True, timeout=3)
        try:
            return bool(c.execute("SELECT 1 FROM authme WHERE username=? LIMIT 1", (nick.lower(),)).fetchone())
        finally:
            c.close()
    except sqlite3.Error:
        return None

def nick_taken(nick, except_uid=None):
    """Ник занят: одобрен в заявках или есть в AuthMe. Заявку другого игрока учитываем только с except_uid
    (при вводе ника). При решении её не считаем: иначе две заявки на один ник блокируют друг друга."""
    if check_nick_already_approved(nick) or authme_has(nick):
        return True
    return except_uid is not None and any(k != str(except_uid) and (a.get('nick') or '').lower() == nick.lower() and not a.get('test_by')
               for k, a in list(pending.items()))

def bedrock_name(nick):
    """Ник Bedrock-игрока на сервере: Floodgate ставит префикс «.» и обрезает имя до 16 знаков."""
    return (config.BEDROCK_PREFIX + nick)[:16] if config.BEDROCK_PREFIX else ''

def name_variants(nicks):
    """Ники вместе с Bedrock-вариантами (.ник): бан на .ник — это бан того же человека."""
    out = []
    for n in nicks:
        is_bedrock = bool(config.BEDROCK_PREFIX) and n.startswith(config.BEDROCK_PREFIX)
        for v in (n, bedrock_name(n) if n and not is_bedrock else ''):
            if v and v.lower() not in {x.lower() for x in out}:
                out.append(v)
    return out

def register_on_server(nick, password, decided_by=None, player_id=None):
    """Регистрирует в AuthMe через RCON ник и его Bedrock-вариант (.ник) с тем же паролем,
    чтобы игрок мог зайти и с Java, и с телефона или консоли. В Discord уходят команды со звёздочками.
    Успех подтверждаем по базе AuthMe: RCON отвечает и тогда, когда AuthMe отказал. Возвращает True или False."""
    names = [nick] + ([bedrock_name(nick)] if bedrock_name(nick) else [])
    for name in names:
        send_console_command(f"authme register {name} {'*' * 8}")
    try:
        answers = [rcon_command(f"authme register {name} {password}") for name in names]
        answer = "; ".join(a for a in answers if a)
        created = authme_has(nick)
        for _ in range(10):  # AuthMe создаёт аккаунт не мгновенно
            if created is not False:
                break
            time.sleep(1)
            created = authme_has(nick)
        if created is False:
            raise RuntimeError(f"AuthMe не создал аккаунт: {answer or 'нет ответа'}")
        audit(None, 'registered', player_id, nick, f"{', '.join(names)}" + (f": {answer}" if answer else ""))
        if answer:
            send_console_command(f"Ответ сервера: {answer}")
        return True
    except Exception as e:
        log_error(e)
        if nick in failed_registrations:  # о сбое команда уже знает, автоповтор продолжается
            return False
        audit(None, 'reg_failed', player_id, nick, str(e))
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("🔁 Повторить регистрацию", callback_data=f"retry_reg_{nick}"))
        notify_staff(None, f"⚠️ Не удалось зарегистрировать <code>{escape_html(nick)}</code> на сервере: {escape_html(scrub(str(e)))}\n\n"
                           f"Игрок ещё не получил сообщение об одобрении. Бот сам повторяет раз в 5 минут в течение суток, "
                           f"кнопка повторяет сразу.",
                     reply_markup=markup, kind='reg', ref=nick,
                     only=sorted({a for a in (decided_by, ADMIN_ID) if a in staff}))
        return False

def finish_approval(app, comment, decided_by):
    """Сначала аккаунт, потом сообщение игроку: «одобрено» уходит только когда можно зайти."""
    nick = app['nick']
    if register_on_server(nick, app['password'], decided_by, app['user_id']):
        if nick in failed_registrations:
            del failed_registrations[nick]
        notify_player_decision('approve', str(app['user_id']), app, comment)
    elif nick not in failed_registrations:
        failed_registrations[nick] = {'app': app, 'comment': comment, 'decided_by': decided_by, 'tries': 0}

_reg_retry_lock = threading.Lock()

def retry_registrations():
    """Раз в 5 минут повторяет регистрации, которые не прошли (сервер был недоступен)."""
    if not _reg_retry_lock.acquire(blocking=False):
        return
    try:
        for nick in list(failed_registrations):
            saved = failed_registrations[nick]
            if saved.get('tries', 0) >= REG_RETRY_MAX:
                continue
            failed_registrations[nick] = {**saved, 'tries': saved.get('tries', 0) + 1}
            finish_approval(saved['app'], saved.get('comment', ''), saved.get('decided_by'))
    finally:
        _reg_retry_lock.release()

# ---------- Discord ----------
_MD_SPECIAL = re.compile(r'([\\\*_~`|>])')

def md_escape(text):
    """Для Discord вне `code`: экранирует разметку, иначе _ник_ станет курсивом, а *ник* жирным."""
    return _MD_SPECIAL.sub(r'\\\1', str(text))

def discord_escape(text):
    """Для Discord: НЕ экранируем подчёркивания и другие символы в embed-полях — они отображаются как есть."""
    return str(text)

def discord_new_application(user, tg_id, nick, password, comment="", old_nicks=None, bans_found=0, test_by=None, risks=None,
                            verdict=""):
    if not DISCORD_WEBHOOK_URL: return
    hidden_pw = '*' * len(password) if password else 'не указан'
    username = md_escape(f"@{user.username}") if user.username else "—"
    desc = (
        f"**TG Имя:** {md_escape(user.first_name or '')} {md_escape(user.last_name or '')}\n"
        f"**TG Username:** {username}\n"
        f"**TG ID:** {tg_id}\n"
        f"**Игровой ник:** `{discord_escape(nick)}`\n"
        f"**Пароль:** {hidden_pw}\n"
        f"**Комментарий:** {comment if comment else 'нет'}"
    )
    if old_nicks:
        desc += "\n**Повторная заявка, прошлые ники:** " + ", ".join(f"`{discord_escape(n)}`" for n in old_nicks)
    if bans_found:
        desc += f"\n**⚠️ Блокировки:** найдено {bans_found}, подробности в Telegram"
    if test_by:
        desc += f"\n**🧪 Тестовая заявка** (режим игрока, {md_escape(test_by)})"
    for risk in risks or []:
        desc += f"\n**🔴 Риск:** {md_escape(risk)}"
    if verdict:
        desc += f"\n**Автомат:** {md_escape(verdict)}"
    embed = {"title": "📩 Новая заявка", "description": desc, "color": 0xFFFF00,
             "timestamp": timeutil.now_iso()}
    try:
        post_discord({"embeds": [embed]})
    except Exception as e:
        log_error(e)

def discord_decision_notify(nick, status, admin_comment="", decided_by=""):
    if not DISCORD_WEBHOOK_URL: return
    color = 0x00ff00 if status == 'Одобрено' else 0xff0000
    status_text = 'Одобрена' if status == 'Одобрено' else 'Отклонена'
    desc = f"**Игровой ник:** `{discord_escape(nick)}`\n**Статус:** {status_text}"
    if decided_by:
        desc += f"\n**Рассмотрел:** {md_escape(decided_by)}"
    if admin_comment:
        desc += f"\n**Комментарий админа:** {md_escape(admin_comment)}"
    embed = {"title": f"📋 Заявка {status_text.lower()}", "description": desc, "color": color,
             "timestamp": timeutil.now_iso()}
    try:
        post_discord({"embeds": [embed]})
    except Exception as e:
        log_error(e)

def discord_player_message(user, tg_id, nick, message_text):
    if not DISCORD_WEBHOOK_URL: return
    username = md_escape(f"@{user.username}") if user.username else "—"
    desc = (
        f"**TG Имя:** {md_escape(user.first_name or '')} {md_escape(user.last_name or '')}\n"
        f"**TG Username:** {username}\n"
        f"**TG ID:** {tg_id}\n"
        f"**Игровой ник:** `{discord_escape(nick)}`\n\n"
        f"*Администратор – перейдите в Telegram для просмотра сообщения.*"
    )
    embed = {"title": "📬 Обращение игрока", "description": desc, "color": 0x808080,
             "timestamp": timeutil.now_iso()}
    try:
        post_discord({"embeds": [embed]})
    except Exception as e:
        log_error(e)

def discord_guest_message(user, tg_id):
    if not DISCORD_WEBHOOK_URL: return
    username = md_escape(f"@{user.username}") if user.username else "—"
    desc = (
        f"**TG Имя:** {md_escape(user.first_name or '')} {md_escape(user.last_name or '')}\n"
        f"**TG Username:** {username}\n"
        f"**TG ID:** {tg_id}\n\n"
        f"*Администратор – перейдите в Telegram для просмотра сообщения.*"
    )
    embed = {"title": "📬 Обращение гостя", "description": desc, "color": 0x808080,
             "timestamp": timeutil.now_iso()}
    try:
        post_discord({"embeds": [embed]})
    except Exception as e:
        log_error(e)

def discord_player_blocked(nick, tg_id, username, reason="", blocked_by=""):
    if not DISCORD_WEBHOOK_URL: return
    uname = md_escape(f"@{username}") if username else "—"
    desc = f"**Игровой ник:** `{discord_escape(nick)}`\n**TG ID:** {tg_id}\n**TG Username:** {uname}"
    if blocked_by:
        desc += f"\n**Заблокировал:** {md_escape(blocked_by)}"
    if reason:
        desc += f"\n**Причина:** {md_escape(reason)}"
    embed = {"title": "🚫 Игрок заблокирован", "description": desc, "color": 0xff4400,
             "timestamp": timeutil.now_iso()}
    try:
        post_discord({"embeds": [embed]})
    except Exception as e:
        log_error(e)

def discord_dialog_opened(nick, tg_id, username, admin_name=""):
    if not DISCORD_WEBHOOK_URL: return
    uname = md_escape(f"@{username}") if username else "—"
    desc = f"**Игровой ник:** `{discord_escape(nick)}`\n**TG ID:** {tg_id}\n**TG Username:** {uname}"
    if admin_name:
        desc += f"\n**Администратор:** {md_escape(admin_name)}"
    embed = {"title": "💬 Диалог открыт администратором", "description": desc, "color": 0x00aaff,
             "timestamp": timeutil.now_iso()}
    try:
        post_discord({"embeds": [embed]})
    except Exception as e:
        log_error(e)

def discord_dialog_closed(nick, tg_id, username, by_user=False, admin_name=""):
    if not DISCORD_WEBHOOK_URL: return
    uname = md_escape(f"@{username}") if username else "—"
    who = "игроком" if by_user else "администратором"
    if admin_name:
        who += f" ({md_escape(admin_name)})"
    desc = f"**Игровой ник:** `{discord_escape(nick)}`\n**TG ID:** {tg_id}\n**TG Username:** {uname}\n**Закрыт:** {who}"
    embed = {"title": "🔇 Диалог (тикет) закрыт", "description": desc, "color": 0x888888,
             "timestamp": timeutil.now_iso()}
    try:
        post_discord({"embeds": [embed]})
    except Exception as e:
        log_error(e)

def discord_application_cancelled(nick, tg_id, username, tg_name=""):
    if not DISCORD_WEBHOOK_URL: return
    uname = md_escape(f"@{username}") if username and not username.startswith('id') else "—"
    desc = (
        f"**TG Имя:** {md_escape(tg_name) if tg_name else '—'}\n"
        f"**TG Username:** {uname}\n"
        f"**TG ID:** {tg_id}\n"
        f"**Игровой ник:** `{discord_escape(nick)}`"
    )
    embed = {"title": "↩️ Игрок отменил заявку", "description": desc, "color": 0xff8800,
             "timestamp": timeutil.now_iso()}
    try:
        post_discord({"embeds": [embed]})
    except Exception as e:
        log_error(e)

def discord_staff_change(title, name, tg_id, role_text, by_name):
    if not DISCORD_WEBHOOK_URL: return
    desc = (f"**Кто:** {md_escape(name)}\n**TG ID:** {tg_id}\n"
            f"**Роль:** {role_text}\n**Изменил:** {md_escape(by_name)}")
    embed = {"title": title, "description": desc, "color": 0x9b59b6,
             "timestamp": timeutil.now_iso()}
    post_discord({"embeds": [embed]})

def discord_daily_reminder():
    if not DISCORD_WEBHOOK_URL: return
    reload_pending()
    if not pending: return
    desc = f"В очереди {len(pending)} заявок(и). Проверьте их в Telegram."
    embed = {"title": "⏳ Незакрытые заявки", "description": desc, "color": 0xffaa00,
             "timestamp": timeutil.now_iso()}
    try:
        post_discord({"embeds": [embed]})
    except Exception as e:
        log_error(e)

def reload_pending():
    pending.reload()

# ---------- Валидация AuthMe ----------
def attempted_nick(typed):
    """Telegram может съесть подчёркивания как разметку (limon4k, 08.10): бот видит уже обрезанный ник.
    Настоящий ник есть в отказах входа: сервер пишет его, если игрок пробовал зайти до заявки.
    Читаем только при вводе ника с подчёркиванием и только три последних лога и latest.log."""
    if '_' not in typed:
        return None
    logs = os.path.join(config.MC_SERVER_DIR, 'logs')
    bare, found = typed.replace('_', '').lower(), None
    try:
        files = sorted(glob.glob(os.path.join(logs, '*.log.gz')), key=os.path.getmtime)[-3:]
        for path in files + [os.path.join(logs, 'latest.log')]:
            opener = gzip.open if path.endswith('.gz') else open
            with opener(path, 'rt', encoding='utf-8', errors='replace') as f:
                for line in f:
                    m = 'Disconnecting ' in line and re.search(r'Disconnecting ([A-Za-z0-9_]{3,16}) \(', line)
                    if m and m.group(1).count('_') > typed.count('_') and m.group(1).replace('_', '').lower() == bare:
                        found = m.group(1)
    except (OSError, EOFError, zlib.error):  # битый архив лога не должен мешать подать заявку
        return None
    return found

def validate_nick_authme(nick, lang=i18n.DEFAULT):
    """
    Проверяет ник по правилам AuthMe:
    - Длина: 3–16 символов
    - Разрешённые символы: латиница, цифры, подчёркивание
    Возвращает (True, '') или (False, 'причина')
    """
    if not nick:
        return False, i18n.text(lang, 'nick_empty')
    if len(nick) < 3:
        return False, i18n.text(lang, 'nick_short', n=len(nick))
    if len(nick) > 16:
        return False, i18n.text(lang, 'nick_long', n=len(nick))
    if not re.fullmatch(r'[A-Za-z0-9_]+', nick):
        fixed = re.sub(r'\s+', '_', nick)  # Floodgate тоже меняет пробел в нике Bedrock на «_»
        if re.fullmatch(r'[A-Za-z0-9_]+', fixed):
            return False, i18n.text(lang, 'nick_space', fixed=fixed)
        invalid = dict.fromkeys(re.sub(r'[A-Za-z0-9_\s]', '', nick))  # по порядку, без повторов
        return False, i18n.text(lang, 'nick_chars', chars=' '.join(invalid))
    return True, ''

WEAK_PASSWORDS = {
    # Цифровые последовательности и повторы
    "123456", "1234567", "12345678", "123456789", "1234567890",
    "123123", "123123123", "1231231234", "111111", "1111111", "11111111",
    "222222", "333333", "444444", "555555", "666666", "777777", "888888", "999999", "000000",
    "112233", "121212", "123321", "654321", "987654321", "010101", "102030",
    "147258", "147258369", "159357", "123654", "321321",
    # Клавиатурные паттерны
    "qwerty", "qwerty123", "qwertyui", "qwertyuiop", "qwertyu",
    "asdfgh", "asdfghjkl", "zxcvbn", "zxcvbnm",
    "qazwsx", "qazwsxedc", "1qaz2wsx", "1q2w3e", "1q2w3e4r", "1q2w3e4r5t",
    "qweqwe", "asdaSD", "zxczxc",
    # Часто используемые слова
    "password", "password1", "password123", "passw0rd", "passwd",
    "minecraft", "minecraf", "mine1234", "minecraft1",
    "dragon", "master", "monkey", "shadow", "superman", "batman",
    "letmein", "welcome", "login", "admin", "administrator",
    "hello", "hello123", "iloveyou", "love", "lovely",
    "test", "test123", "testing", "temp", "temp123",
    "user", "user123", "guest", "guest123",
    "hunter", "hunter2", "hunter123",
    "abc123", "abc1234", "abcd1234", "abcdef", "abcdefg",
    "football", "baseball", "soccer", "hockey", "gaming",
    "pass", "pass1234", "mypass", "mypassword",
    # Дополнительно популярные
    "sunshine", "princess", "flower", "computer", "internet",
    "samsung", "iphone", "android", "windows", "linux",
}

def _is_sequential(password):
    """Проверяет, является ли пароль простой последовательностью (1234..., abcd..., zyxw...)."""
    if len(password) < 4:
        return False
    ascending = all(ord(password[i+1]) - ord(password[i]) == 1 for i in range(len(password)-1))
    descending = all(ord(password[i]) - ord(password[i+1]) == 1 for i in range(len(password)-1))
    return ascending or descending

def _is_repeated_pattern(password):
    """Проверяет, состоит ли пароль из повторяющегося блока (abcabc, 123123, aaaa и т.д.)."""
    n = len(password)
    for block_len in range(1, n // 2 + 1):
        if n % block_len == 0:
            block = password[:block_len]
            if password == block * (n // block_len):
                return True
    return False

def validate_password_authme(password, nick=None, lang=i18n.DEFAULT):
    """
    Проверяет пароль по правилам AuthMe:
    - Длина: 6–26 символов (passwordMaxLength в config.yml AuthMe)
    - Только символы, которые принимает AuthMe: [!-~]
    - Пробелы запрещены
    - Нет кириллицы
    - Не должен совпадать с ником (регистронезависимо)
    - Не должен быть из списка слабых паролей
    - Не должен быть простой последовательностью или повтором
    Возвращает (True, '') или (False, 'причина')
    """
    if not password:
        return False, i18n.text(lang, 'pw_empty')
    if len(password) < 6:
        return False, i18n.text(lang, 'pw_short', n=len(password))
    if len(password) > 26:
        return False, i18n.text(lang, 'pw_long', n=len(password))
    if re.search(r'[а-яёА-ЯЁ]', password):
        return False, i18n.text(lang, 'pw_cyrillic')
    if ' ' in password:
        return False, i18n.text(lang, 'pw_space')
    if not re.fullmatch(r'[!-~]+', password):
        return False, i18n.text(lang, 'pw_chars')
    if nick and password.lower() == nick.lower():
        return False, i18n.text(lang, 'pw_is_nick')
    if password.lower() in WEAK_PASSWORDS:
        return False, i18n.text(lang, 'pw_weak')
    if _is_repeated_pattern(password):
        return False, i18n.text(lang, 'pw_repeated')
    if _is_sequential(password):
        return False, i18n.text(lang, 'pw_sequence')
    if re.fullmatch(r'\d+', password):
        return False, i18n.text(lang, 'pw_digits')
    # тот же словарь, что у автомата в очереди: игрок сразу видит, что не так, и заявка не застревает
    hits = badwords.find(password, owner_words())
    if hits:
        cat, word = hits[0]
        cat = {'символика': 'запрещённая символика', 'словарь владельца': 'запрещённое слово'}.get(cat, cat)
        return False, i18n.text(lang, 'pw_badword', word=word, cat=cat)
    return True, ''

def check_nick_already_approved(nick):
    """
    Проверяет, был ли данный ник одобрен ранее (строка статуса = 'Одобрено').
    Сравнение регистронезависимое.
    Возвращает True если ник уже занят.
    """
    return bool(storage.query("SELECT 1 FROM applications WHERE status='Одобрено' AND nick=? COLLATE NOCASE LIMIT 1",
                              (nick,)))

def check_duplicate_tg_id(tg_id):
    """
    Проверяет, подавал ли данный TG ID заявку ранее (по approved CSV).
    Возвращает True если был в прошлых заявках.
    """
    return bool(storage.query("SELECT 1 FROM applications WHERE tg_id=? LIMIT 1", (int(tg_id),)))

def previous_nicks(tg_id):
    """Ники, с которыми этот TG ID подавал заявки раньше (из истории заявок)."""
    rows = storage.query("SELECT nick FROM applications WHERE tg_id=? AND nick<>'' GROUP BY nick COLLATE NOCASE "
                         "ORDER BY MIN(id)", (int(tg_id),))
    return [r[0] for r in rows]

# ---------- Проверка блокировок на сервере (данные — tcbot/bans.py) ----------
def ban_span(td, parts=2):
    """Длительность как у AdvancedBanX: «365 дн.», «3 ч. 30 мин.». parts — сколько крупных единиц оставить."""
    minutes = max(0, round(td.total_seconds() / 60))
    units = [(minutes // 1440, 'дн.'), (minutes // 60 % 24, 'ч.'), (minutes % 60, 'мин.')]
    shown = [f"{n} {u}" for n, u in units if n][:parts]
    return " ".join(shown) or "меньше минуты"

def ban_line(it, viewer=None):
    """Наказание одной строкой: «Gromada32: бан 365 дн. за Grief, выдан Steve 09.09.2026»."""
    kind = it['kind'].replace('временный ', '').replace('временное ', '')
    term = "навсегда" if it['until'] is None or it['start'] is None else ban_span(it['until'] - it['start'])
    issued = {'предупреждение': 'выдано', 'заметка': 'выдана'}.get(kind, 'выдан')
    date = f" {fmt_time(it['start'], viewer, '%d.%m.%Y')}" if it['start'] else ""
    return (f"<code>{escape_html(it['who'])}</code>: {escape_html(kind)} {term} за {escape_html(it['reason'] or '?')}, "
            f"{issued} {escape_html(it['operator'] or '?')}{date}")

def ban_report(tg_id, nick, viewer=None):
    """Блок для карточки заявки: наказания по нику заявки и по прошлым никам этого TG ID. Пусто, если ничего нет.
    Время показывается в поясе того, кто смотрит (viewer)."""
    try:
        nicks = [n for n in [nick] + [n for n in previous_nicks(tg_id) if n.lower() != (nick or '').lower()] if n]
        found, past, errors = bans.find(name_variants(nicks))
    except Exception as e:
        log_error(e)
        return f"\n\n⚠️ Не удалось проверить блокировки: {escape_html(e)}"
    lines = []
    for it in found:
        lines.append(f"{it['icon']} {ban_line(it, viewer)}"
                     + ("" if it['until'] is None else f", осталось {ban_span(it['until'] - timeutil.now_utc(), 1)}"))
    for it in past[:5]:
        lines.append(f"🕘 {ban_line(it, viewer)}, " + ("истёк" if it.get('expired') else "снят"))
    if len(past) > 5:
        lines.append(f"🕘 …и ещё {len(past) - 5} снятых или истёкших")
    text = ""
    if lines:
        checked = ", ".join(f"<code>{escape_html(n)}</code>" for n in nicks)
        if len(lines) > 12:
            lines = lines[:12] + [f"…и ещё {len(lines) - 12}"]
        text += f"\n\n<b>🚨 Блокировки</b>\n<i>проверены ники: {checked}</i>\n" + "\n".join(lines)
    for err in errors:
        text += f"\n⚠️ Не удалось проверить {escape_html(err)}"
    return text


# ---------- Досье игрока и проверки ----------
AUTHME_GEOIP = os.path.join(config.MC_SERVER_DIR, 'plugins', 'AuthMe', 'GeoLite2-Country.mmdb')
VERY_NEW_DAYS = 30        # «совсем новый» аккаунт Telegram: новее всех, кто подавал заявки 30+ дней назад
RAID_WINDOW_MIN = 60      # рейд: столько-то заявок от совсем новых аккаунтов за час
RAID_COUNT = 5
_frontier_cache = {'at': 0.0, 'anchors': [], 'border': None}

def _frontier():
    """Граница по истории заявок (обновляется раз в час):
    anchors — месяцы, когда подавал заявку самый свежий ID (для оценки возраста новых аккаунтов);
    border — (самый свежий ID среди заявок старше VERY_NEW_DAYS дней, дата)."""
    if time.time() - _frontier_cache['at'] < 3600:
        return _frontier_cache
    anchors, running = [], max(i for i, _ in tgage.ANCHORS)
    for month, max_id in storage.query(
            "SELECT substr(decided_at,1,7), MAX(tg_id) FROM applications WHERE tg_id IS NOT NULL "
            "AND decided_at IS NOT NULL GROUP BY 1 ORDER BY 1"):
        if max_id and max_id > running:  # только новые максимумы, иначе оценка «помолодеет» зря
            running = max_id
            anchors.append((max_id, date(int(month[:4]), int(month[5:7]), 1)))
    cutoff = (timeutil.now_utc() - timedelta(days=VERY_NEW_DAYS)).isoformat(timespec='seconds')
    row = storage.query("SELECT MAX(tg_id) FROM applications WHERE decided_at < ?", (cutoff,))
    _frontier_cache.update(at=time.time(), anchors=anchors, border=(row[0][0], cutoff) if row and row[0][0] else None)
    return _frontier_cache

def is_very_new(tg_id):
    """Аккаунт новее всех, кто подавал заявки больше VERY_NEW_DAYS дней назад. Возвращает дату-границу или None."""
    border = _frontier()['border']
    return border[1] if border and int(tg_id) > border[0] else None

def _flag_country(iso):
    return ''.join(chr(0x1F1E6 + ord(ch) - ord('A')) for ch in iso.upper()) if iso and len(iso) == 2 else ''

def _authme_time(value):
    """Время из AuthMe (миллисекунды или строка) -> UTC ISO."""
    try:
        if isinstance(value, (int, float)) or str(value).isdigit():
            v = int(value)
            return timeutil.from_ms(v if v > 10 ** 11 else v * 1000).isoformat(timespec='seconds')
        return timeutil.parse(value).isoformat(timespec='seconds') if value else None
    except Exception:
        return None

def collect_tg_facts(user):
    """Что Telegram отдаёт о человеке: снимается при подаче заявки и хранится в ней."""
    facts = {'premium': bool(getattr(user, 'is_premium', False)), 'lang': user.language_code or '',
             'username': bool(user.username)}
    try:
        facts['photo'] = bot.get_user_profile_photos(user.id, limit=1).total_count > 0
    except Exception as e:
        log_error(e)
    return facts

def tg_lines(tg_id, app=None):
    """Строки об аккаунте Telegram: возраст и приметы. Приметы снимаются при подаче заявки."""
    lines = []
    facts_tg = (app or {}).get('tg') or {}
    try:
        lines.append(f"Аккаунт Telegram: {tgage.describe(tg_id, _frontier()['anchors'])}")
        if facts_tg:
            marks = []
            if 'photo' in facts_tg:
                marks.append("Фото: " + ("есть" if facts_tg['photo'] else "нет"))
            marks.append("Username: " + ("есть" if facts_tg.get('username') else "нет"))
            marks.append("Premium: " + ("есть" if facts_tg.get('premium') else "нет"))
            if facts_tg.get('lang'):
                marks.append(f"Язык: {escape_html(facts_tg['lang'])}")
            lines.append(" · ".join(marks))
    except Exception as e:
        log_error(e)
        lines.append(f"Аккаунт Telegram: не удалось оценить ({escape_html(e)})")
    return lines


def server_lines(tg_id, nick, viewer=None, compact=False):
    """Строки об аккаунтах на сервере: регистрация, последний вход, страна.
    Кто ещё заходил с того же IP, не показываем: через обратный прокси в России IP общий у разных игроков."""
    nicks = name_variants([n for n in [nick] + [n for n in previous_nicks(tg_id) if n.lower() != (nick or '').lower()] if n])
    lines, found_any = [], False
    try:
        for username, ip, regip, regdate, lastlogin in bans.authme_accounts(nicks):
            found_any = True
            geo = None
            try:
                geo = mmdb.country(AUTHME_GEOIP, ip or regip)
            except Exception as e:
                log_error(e)
            login = _authme_time(lastlogin)
            where = f" · {_flag_country(geo[0])} {escape_html(geo[1])}" if geo else ""
            lines.append(f"<code>{escape_html(username)}</code>: рег. {when(_authme_time(regdate), viewer)}"
                         + (f" · вход {when(login, viewer)}" if login else " · ни разу не заходил") + where)
    except Exception as e:
        log_error(e)
        lines.append(f"Сервер: не удалось прочитать AuthMe ({escape_html(e)})")
    if not found_any and not lines:
        lines.append("На сервере ещё не был")
    return lines


def check_flags(tg_id, nick, app=None, own_account=False):
    """Проверки: те же, по которым решает автопринятие, поэтому досье и автомат не расходятся."""
    try:
        base = dict(app) if app else {'nick': nick}
        facts = auto_facts(tg_id, base)
        if own_account:
            facts['approved_before'] = []  # в профиле это его собственный аккаунт, а не твинк
        v = autoaccept.decide(facts)
        return [('🔴', r) for r in v['stop']] + [('🟡', r) for r in v['minor']]
    except Exception as e:
        log_error(e)
        return [('🔴', f"не удалось проверить: {e}")]


def checks_text(flags):
    """Список проверок. Если пусто, пишем, что именно проверено, а не просто «чисто»."""
    if not flags:
        return "✅ Наказаний нет · твинков нет · раньше не отклоняли"
    return "\n".join(f"{lvl} {escape_html(txt)}" for lvl, txt in flags)


def dossier(tg_id, nick, viewer=None, app=None, compact=False):
    """Досье и проверки для карточки заявки. Возвращает (текст, список (уровень, текст))."""
    tg_id = int(tg_id)
    lines = tg_lines(tg_id, app)
    try:
        counts = dict(storage.query("SELECT status, COUNT(*) FROM applications WHERE tg_id=? GROUP BY status", (tg_id,)))
        if counts:
            lines.append(f"Заявки раньше: одобрено {counts.get('Одобрено', 0)}, отклонено {counts.get('Отклонено', 0)}")
    except Exception as e:
        log_error(e)
    server = server_lines(tg_id, nick, viewer, compact=compact)
    flags = check_flags(tg_id, nick, app=app, own_account=not app)
    body = "\n".join(lines) + ("\n\n<b>Аккаунты на сервере</b>\n" + "\n".join(server) if server else "")
    text = ("\n\n<b>🔍 Проверки</b>\n" + checks_text(flags)
            + ("\n" + auto_line(app, viewer) if app and app.get('auto') else "")
            + "\n\n<blockquote expandable><b>🧾 Досье</b>\n" + body + "</blockquote>")
    return text, flags


def check_raid(uid):
    """Рейд: много заявок от совсем новых аккаунтов за час. Включает рейд-режим (если автовключение не выключено)
    или, если выключено, один раз предупреждает команду (не чаще раза в 3 часа)."""
    try:
        if not is_very_new(uid):
            return
        since = (timeutil.now_utc() - timedelta(minutes=RAID_WINDOW_MIN)).isoformat(timespec='seconds')
        ids = [r[0] for r in storage.query("SELECT DISTINCT target_id FROM audit WHERE action='app_submitted' AND ts >= ?", (since,))]
        fresh = [i for i in ids if i and is_very_new(i)]
        if len(fresh) < RAID_COUNT or raid_active():
            return
        reason = f"За последние {RAID_WINDOW_MIN} мин {len(fresh)} заявок от совсем новых аккаунтов Telegram."
        if storage.setting('raid_auto', True):
            set_raid(True, reason=reason)
            return
        last = storage.setting('raid_alert_at')
        if not last or timeutil.now_utc() - timeutil.parse(last) > timedelta(hours=3):
            storage.set_setting('raid_alert_at', timeutil.now_iso())
            notify_staff('apps', f"🔴 <b>Похоже на рейд</b>: {reason}\nАвтовключение рейд-режима выключено. "
                                 f"Включить вручную: «Управление» → «Автопринятие и рейды».")
            post_discord({"embeds": [{"title": "🔴 Похоже на рейд", "color": 0xff0000,
                                      "description": reason, "timestamp": timeutil.now_iso()}]})
    except Exception as e:
        log_error(e)

def check_rate_limit(user_id):
    if user_id in staff:
        return True
    now = time.time()
    if user_id in user_cooldown_until and now < user_cooldown_until[user_id]:
        return False
    timestamps = user_last_request.get(user_id, [])
    timestamps.append(now)
    timestamps = [t for t in timestamps if now - t < RATE_WINDOW]
    user_last_request[user_id] = timestamps
    if len(timestamps) > RATE_LIMIT:
        user_cooldown_until[user_id] = now + RATE_COOLDOWN
        user_last_request[user_id] = []
        try: bot.send_message(user_id, tr(user_id, 'rate_limit'))
        except: pass
        return False
    return True

def user_display_name(user):
    name = (user.first_name or "") + (" " + user.last_name if user.last_name else "")
    name = name.strip()
    if name:
        return name
    if user.username:
        return f"@{user.username}"
    return f"id{user.id}"

def format_admin_notify(user, text, extra="", ticket_id=None):
    """Уведомление команде: сперва текст человека, потом кто он. Время абсолютное: сообщение не обновляется."""
    uid = user.id
    head = "📬 <b>Обращение" + (f" #{ticket_id}" if ticket_id else "") + "</b> · " + when(timeutil.now_iso())
    who = [f"Имя в Telegram: {escape_html(user_display_name(user))}",
           "Username: " + (f"@{escape_html(user.username)}" if user.username else "нет"),
           f"ID в Telegram: <code>{uid}</code>"]
    msg = f"{head}\n\n«{escape_html(text[:1500])}»\n\n" + "\n".join(who)
    if extra:
        msg += "\n" + extra.rstrip("\n")
    return msg

def notify_new_ticket(user, text_msg, tid, nick=''):
    """Новое обращение: уведомление всем, кто отвечает на сообщения."""
    uid = user.id
    extra = f"Ник в игре: <code>{escape_html(nick)}</code>\n" if nick else ""
    if uid in player_view:
        extra += f"🧪 Тест: написал {escape_html(staff_name(uid))} в режиме игрока\n"
    notify = format_admin_notify(user, text_msg, extra=extra, ticket_id=tid)
    B = types.InlineKeyboardButton
    markup = types.InlineKeyboardMarkup()
    markup.row(B("💬 Ответить", callback_data=f"reply_{uid}"))
    markup.row(B("👤 Профиль игрока", callback_data=f"user_profile_{uid}"), B("📜 Переписка", callback_data=f"hist_{uid}"))
    markup.row(B("🔒 Закрыть без ответа", callback_data=f"askclose_{uid}"),
               B("🚫 Заблокировать", callback_data=f"block_{uid}"))
    markup.row(B("🏠 Меню", callback_data="admin_back"))
    audit(uid, 'ticket_opened', uid, nick, text_msg)
    notify_staff('messages', notify, reply_markup=markup, kind='ticket', ref=uid)

def notify_ticket_followup(user, text_msg, tid, reopened=False):
    """Игрок дописал в обращение, а диалога нет (никто не отвечал, админ отошёл или обращение уже закрыли)."""
    extra = "↩️ Ответил после закрытия, обращение открыто снова" if reopened else "↩️ Дописал в открытое обращение"
    notify = format_admin_notify(user, text_msg, extra=extra, ticket_id=tid)
    B = types.InlineKeyboardButton
    markup = types.InlineKeyboardMarkup()
    markup.row(B("💬 Ответить", callback_data=f"reply_{user.id}"), B("📜 Переписка", callback_data=f"hist_{user.id}"))
    markup.row(B("🔒 Закрыть без ответа", callback_data=f"askclose_{user.id}"),
               B("🏠 Меню", callback_data="admin_back"))
    notify_staff('messages', notify, reply_markup=markup, kind='ticket', ref=user.id)

FOLLOWUP_DAYS = 7   # столько после нашего сообщения ответ игрока считается продолжением разговора
THANKS_RE = re.compile(r"(большое |дуже |thank |ok |ок )?"
                       r"(спасибо|спс|благодарю|дякую|thanks|thank you|thx|you|ок|окей|ok|okay|понял|поняла|хорошо|добре)"
                       r"( большое| огромное| вам| велике| понял| поняла| you)?", re.I)

def recently_answered(uid):
    border = (timeutil.now_utc() - timedelta(days=FOLLOWUP_DAYS)).isoformat(timespec="seconds")
    return bool(storage.query("SELECT 1 FROM messages WHERE tg_id=? AND sender='admin' AND created_at>=? LIMIT 1",
                              (int(uid), border)))

def is_thanks(text):
    """«Спасибо», «ок» и смайлик: разговор окончен, обращение открывать незачем."""
    words = " ".join(re.findall(r"\w+", text))
    return not words or bool(THANKS_RE.fullmatch(words))

def photo_text(caption=''):
    return "[фото]" + (f": {caption}" if caption else "")

def send_media(chat_id, file_id, caption='', kind='photo'):
    """Картинка по file_id. Картинку, присланную файлом, Telegram принимает обратно только файлом."""
    if kind == 'photo':
        try:
            return bot.send_photo(chat_id, file_id, caption=caption)
        except telebot.apihelper.ApiTelegramException as e:
            if e.error_code != 400:
                raise
    return bot.send_document(chat_id, file_id, caption=caption)

def send_media_to_staff(uid, file_id, kind='photo'):
    label = enrich_user_label(uid)
    for aid in staff_with('messages'):
        try:
            send_media(aid, file_id, f"🖼 Фото от {label}", kind)
        except Exception as e:
            log_error(e)

def player_followup(user, uid, text, file_id=None, kind='photo', ack=True):
    """Сообщение игрока вне диалога, когда разговор ещё идёт: обращение открыто или мы недавно писали.
    Сохраняем и сообщаем команде; закрытое обращение открываем снова. False — разговора нет."""
    with decision_lock:  # альбом приходит несколькими сообщениями сразу: обращение должно открыться одно
        ticket = get_ticket(uid)
        reopened = ticket is None
        if reopened:
            if not recently_answered(uid):
                return False
            if not file_id and is_thanks(text):
                add_to_history(uid, text, from_user=True)
                send_main_menu(uid)
                return True
            open_ticket(uid, message_text=text, nick=player_nick(uid))
            ticket = get_ticket(uid)
    add_to_history(uid, text, from_user=True, file_id=file_id)
    add_unread(uid)
    audit(uid, 'ticket_followup', uid, player_nick(uid), text)
    if file_id:
        send_media_to_staff(uid, file_id, kind)
    notify_ticket_followup(user, text, ticket['id'], reopened)
    if reopened:
        discord_player_message(user, uid, player_nick(uid) or f"ID {uid}", text)
    if ack:
        safe_send(uid, tr(uid, 'followup_reopened' if reopened else 'followup_added', id=ticket['id']),
                  reply_markup=main_keyboard(is_admin=False, user_id=uid))
    return True

def submit_ticket(user, uid, text, nick='', guest=False, files=()):
    """Новое обращение игрока: переписка, номер, уведомления команде и Discord."""
    head = f"Гость: {text}" if guest else f"Ник: {nick}\nПроблема: {text}"
    add_to_history(uid, head, from_user=True, file_id=files[0][0] if files else None)
    for file_id, _ in files[1:]:
        add_to_history(uid, photo_text(), from_user=True, file_id=file_id)
    add_unread(uid)
    tid = open_ticket(uid, message_text=text, nick=nick)
    if uid in user_states:
        del user_states[uid]
    for file_id, kind in files:
        send_media_to_staff(uid, file_id, kind)
    notify_new_ticket(user, text, tid, nick=nick)
    if guest:
        discord_guest_message(user, uid)
    else:
        discord_player_message(user, uid, nick, text)
    safe_send(uid, tr(uid, 'guest_sent' if guest else 'ticket_sent', tid=tid), parse_mode='HTML')
    send_main_menu(uid)

def player_nick(uid):
    """Самый свежий известный ник игрока: заявка в очереди, история заявок, тикет. Пусто, если не знаем."""
    app = pending.get(str(uid))
    if app and app.get('nick'):
        return app['nick']
    try:
        row = storage.query("SELECT nick FROM applications WHERE tg_id=? AND nick<>'' ORDER BY id DESC LIMIT 1", (int(uid),))
        if row:
            return row[0][0]
    except (TypeError, ValueError):
        return ''
    ticket = active_tickets.get(str(uid)) or {}
    return ticket.get('nick') or ''

def player_username(uid):
    app = pending.get(str(uid))
    name = (app or {}).get('username') or ''
    if not name:
        try:
            row = storage.query("SELECT tg_username FROM applications WHERE tg_id=? ORDER BY id DESC LIMIT 1", (int(uid),))
            name = row[0][0] if row else ''
        except (TypeError, ValueError):
            name = ''
    return '' if not name or name.startswith('id') else name

def get_user_label(uid):
    """Короткая подпись игрока для кнопок и списков: «Ник (@username)»."""
    nick, username = player_nick(uid), player_username(uid)
    if nick and username:
        return f"{nick} (@{username})"
    return nick or (f"@{username}" if username else f"ID {uid}")

def enrich_user_label(uid):
    try:
        chat = bot.get_chat(uid)
        first = chat.first_name or ""
        last = chat.last_name or ""
        username = chat.username or ""
    except:
        first = last = username = ""
    name = (first + " " + last).strip()
    nick = player_nick(uid)
    parts = [p for p in (name, f"@{username}" if username else '', f"[{nick}]" if nick else '') if p]
    return " ".join(parts) or f"ID {uid}"

def unanswered_messages(target):
    """Сообщения игрока после последнего ответа команды."""
    tail = []
    for x in reversed(storage.get_messages(target, 30)):
        if x['from'] != 'user':
            break
        tail.insert(0, x)
    return tail

def dialog_intro(viewer, target):
    """Экран открытого диалога: с кем, все неотвеченные сообщения игрока, пометка о чужом нике."""
    tail = unanswered_messages(target)
    try:
        chat = bot.get_chat(target)
        name = " ".join(p for p in (chat.first_name, chat.last_name) if p)
    except Exception:
        name = ""
    lines = [f"💬 <b>Вы отвечаете:</b> {escape_html(get_user_label(target))}" + (f" · {escape_html(name)}" if name else ""),
             "Пишите сюда, игрок увидит подпись «Администрация»."]
    row = storage.query("SELECT nick FROM applications WHERE tg_id=? AND nick<>'' ORDER BY id DESC LIMIT 1", (int(target),))
    app_nick = row[0][0] if row else ''
    said = ((active_tickets.get(str(target)) or {}).get('nick') or '').strip()
    bare = said[len(config.BEDROCK_PREFIX):] if config.BEDROCK_PREFIX and said.startswith(config.BEDROCK_PREFIX) else said
    if app_nick and bare and validate_nick_authme(bare)[0] and bare.lower() != app_nick.lower():
        lines.append(f"⚠️ Указал другой ник: <code>{escape_html(said)}</code>, в заявке <code>{escape_html(app_nick)}</code>")
    if tail:
        lines.append(f"\n<b>Сообщения игрока ({len(tail)}):</b>" if len(tail) > 1 else "\n<b>Сообщение игрока:</b>")
        budget = 3000
        for x in tail[-10:]:
            text = x['text'].replace("Игровой ник: ", "Ник: ", 1).replace("\nСообщение: ", "\nПроблема: ", 1)
            text = escape_html(text[:budget])
            budget = max(0, budget - len(text))
            lines.append(f"<i>{fmt_time(x['time'], viewer, '%d.%m %H:%M')}</i>\n{text}")
    return "\n".join(lines)

def add_to_history(user_id, text, from_user=True, by=None, file_id=None):
    """Сообщение в переписку. by — кто из команды написал (игрок этого не видит), file_id — картинка."""
    storage.add_message(user_id, 'user' if from_user else 'admin', text,
                        staff_id=by, staff_name=staff_name(by) if by is not None else None, file_id=file_id)

def add_unread(user_id):
    unread_messages.add(str(user_id))

def clear_unread(user_id):
    unread_messages.discard(str(user_id))

# ---------- Команда: админы, роли, журнал (база bot.db) ----------
ROLE_OWNER, ROLE_ADMIN, ROLE_HELPER = 'owner', 'admin', 'helper'
ROLE_NAMES = {ROLE_OWNER: 'Владелец', ROLE_ADMIN: 'Админ', ROLE_HELPER: 'Помощник'}
# Что может каждая роль
PERMS = {
    ROLE_OWNER:  {'apps', 'messages', 'block', 'stats', 'search', 'controls', 'journal', 'staff'},
    ROLE_ADMIN:  {'apps', 'messages', 'block', 'stats', 'search'},
    ROLE_HELPER: {'apps', 'search'},
}

def db_exec(sql, params=(), fetch=False):
    return storage.query(sql, params) if fetch else storage.execute(sql, params)

staff = {}  # tg_id -> {'name': ..., 'role': ..., 'tz': ...}

def load_staff():
    staff.clear()
    for tg_id, name, role, tz in db_exec("SELECT tg_id, name, role, tz FROM staff", fetch=True):
        staff[tg_id] = {'name': name, 'role': role, 'tz': tz}
    owner = staff.get(ADMIN_ID, {})
    staff[ADMIN_ID] = {'name': owner.get('name') or 'Владелец', 'role': ROLE_OWNER, 'tz': owner.get('tz')}

load_staff()

player_view = set()  # админы, которые сейчас смотрят бота глазами игрока

def is_staff(uid):
    """Член команды, который сейчас работает как админ (не в режиме игрока)."""
    return uid in staff and uid not in player_view

def can(uid, perm):
    return is_staff(uid) and perm in PERMS.get(staff[uid]['role'], set())

def staff_name(uid):
    return staff[uid]['name'] if uid in staff else f"ID {uid}"

def staff_with(perm):
    return [a for a, s in staff.items() if perm in PERMS.get(s['role'], set())]

ACTION_NAMES = {
    'app_submitted': '📩 подал заявку', 'app_cancelled': '↩️ отозвал заявку',
    'approved': '✅ одобрил заявку', 'rejected': '❌ отклонил заявку',
    'registered': '🎮 зарегистрирован на сервере', 'reg_failed': '⚠️ регистрация не прошла',
    'ticket_opened': '🎫 открыл обращение', 'ticket_closed_by_player': '🔒 закрыл своё обращение',
    'dialog_opened': '💬 начал диалог', 'dialog_closed': '🔇 завершил диалог',
    'dialog_paused': '⏸ отошёл от диалога', 'ticket_followup': '✉️ дописал в обращение',
    'msg_to_player': '✉️ написал игроку', 'ticket_closed': '🔒 закрыл обращение без ответа',
    'blocked': '🚫 заблокировал в боте', 'unblocked': '✅ разблокировал в боте',
    'paused': '⏸️ приостановил регистрацию', 'resumed': '▶️ возобновил регистрацию',
    'reset_timers': '⏰ сбросил таймеры заявок', 'clear_stats': '🧹 очистил статистику',
    'clear_dialogs': '🗑 очистил историю диалогов',
    'staff_added': '👥 выдал доступ', 'staff_role': '👥 сменил роль', 'staff_removed': '👥 снял доступ',
    'auto_on': '🤖 включил автопринятие', 'auto_off': '🤖 выключил автопринятие', 'auto_limit': '🤖 упёрся в лимит автопринятия',
    'raid_on': '🛡 включил рейд-режим', 'raid_off': '🛡 выключил рейд-режим',
    'raid_auto_on': '🛡 включил автовключение рейд-режима', 'raid_auto_off': '🛡 выключил автовключение рейд-режима',
    'group_mute': '🔇 мут в группе', 'group_ban': '🚫 бан в группе', 'group_unmute': '✅ снял мут в группе', 'group_unban': '✅ разбанил в группе',
    'word_added': '📖 добавил слово в словарь', 'word_removed': '📖 убрал слово из словаря',
    'twin_suspect': '🔴 возможный твинк: IP связан с баном',
    'ticket_answered': '✅ ответил и закрыл обращение', 'outbox_refused': '⛔ ответ не отправлен',
    'group_reply': '💬 ответил в группе',
}

def audit(actor_id, action, target_id=None, target_nick='', details='', actor_role=None, actor_name=None):
    """Запись в журнал: кто, что и с кем сделал. actor_id=None — действие самого бота
    (actor_name — от чьего имени, например Claude через очередь ответов)."""
    try:
        if actor_role is None:
            actor_role = staff[actor_id]['role'] if actor_id in staff else ('system' if actor_id is None else 'player')
        name = actor_name or ('бот' if actor_id is None else (staff_name(actor_id) if actor_role != 'player' else ''))
        db_exec("INSERT INTO audit (ts, actor_id, actor_name, actor_role, action, target_id, target_nick, details) "
                "VALUES (?,?,?,?,?,?,?,?)",
                (timeutil.now_iso(), actor_id, name, actor_role, action,
                 int(target_id) if target_id not in (None, '') else None, target_nick or '', (details or '')[:2000]))
    except Exception as e:
        log_error(e)

def last_decision(target_id):
    """Кто и когда последним рассмотрел заявку игрока: (имя, время, действие) или None."""
    try:
        rows = db_exec("SELECT actor_name, ts, action FROM audit WHERE target_id=? AND action IN ('approved','rejected') "
                       "ORDER BY id DESC LIMIT 1", (int(target_id),), fetch=True)
        return rows[0] if rows else None
    except Exception as e:
        log_error(e)
        return None

# ---------- Уведомления команде ----------
admin_states = {}                          # admin_id -> что админ сейчас вводит
delayed_notifications = defaultdict(list)  # admin_id -> уведомления, отложенные на время ввода комментария
dialogs = storage.PersistentDict('dialogs', int)  # admin_id -> player_id: с кем админ в диалоге (переживает перезапуск)
APP_CLAIM_TTL = 15 * 60
app_claim_times = {}                       # player_id (str) -> когда админ начал решать
app_claims = {}                            # player_id (str) -> admin_id: кто сейчас пишет решение по заявке

def dialog_admin(player_id):
    """Админ, который ведёт диалог с игроком, или None."""
    return next((a for a, p in dialogs.items() if p == player_id), None)

def _deliver(aid, text, markup, kind, ref):
    m = safe_send(aid, text, parse_mode='HTML', reply_markup=markup)
    if m and kind:
        try:
            db_exec("INSERT INTO notices VALUES (?,?,?,?,?)", (kind, str(ref), aid, m.message_id, text))
        except Exception as e:
            log_error(e)

def notify_staff(perm, text, reply_markup=None, kind=None, ref=None, only=None):
    """Уведомление всем, у кого есть право perm (или списку only).
    Кто сейчас вводит комментарий, получит его после ввода.
    kind/ref запоминают сообщение, чтобы потом у всех дописать итог (close_notices)."""
    for aid in (only if only is not None else staff_with(perm)):
        if aid in admin_states:
            delayed_notifications[aid].append((text, reply_markup, kind, ref))
        else:
            _deliver(aid, text, reply_markup, kind, ref)

def flush_admin_notifications(aid):
    """Доставляет админу уведомления, отложенные на время ввода комментария."""
    items = delayed_notifications.pop(aid, [])
    if items:
        safe_send(aid, f"📬 Пока вы вводили комментарий, пришло уведомлений: {len(items)}")
        for text, markup, kind, ref in items:
            _deliver(aid, text, markup, kind, ref)

def close_notices(kind, ref, footer, title=None, skip=None, markup=None):
    """Дописывает итог к уведомлению у всех админов и убирает кнопки, чтобы дело не взяли дважды.
    title — заменить текст уведомления (строка или функция от chat_id: время в поясе того, кто смотрит);
    markup — что оставить под закрытой карточкой (функция от chat_id: у ролей разные права);
    skip — (chat_id, message_id), уже исправленное. {t} в footer — время итога словами: «сегодня в 17:43»."""
    try:
        rows = db_exec("SELECT chat_id, message_id, text FROM notices WHERE kind=? AND ref=?", (kind, str(ref)), fetch=True)
        db_exec("DELETE FROM notices WHERE kind=? AND ref=?", (kind, str(ref)))
    except Exception as e:
        log_error(e)
        return
    now = timeutil.now_iso()
    def edit_all():
        for chat_id, message_id, text in rows:
            if skip and (chat_id, message_id) == tuple(skip):
                continue
            line = footer.replace('{t}', when(now, chat_id))
            head = title(chat_id) if callable(title) else title
            body = f"{head}\n\n{line}" if head else f"{text}\n\n{line}"
            try:
                keys = markup(chat_id) if callable(markup) else markup
                bot.edit_message_text(body[:TG_MAX_LEN], chat_id, message_id, parse_mode='HTML', reply_markup=keys)
            except Exception:
                pass
    run_in_background(edit_all)
    # Отложенные, ещё не доставленные уведомления по этому делу тоже устарели
    for aid in list(delayed_notifications):
        delayed_notifications[aid] = [n for n in delayed_notifications[aid] if not (n[2] == kind and str(n[3]) == str(ref))]

def open_ticket(user_id, message_text='', nick=''):
    """Открывает новый тикет для пользователя. Возвращает номер тикета."""
    number = storage.next_counter('ticket_counter')
    active_tickets[str(user_id)] = {
        'id': number,
        'status': 'open',
        'message': message_text,
        'nick': nick,
        'date': timeutil.now_iso()
    }
    return number

def close_ticket(user_id):
    """Закрывает тикет пользователя."""
    active_tickets.pop(str(user_id), None)

def get_ticket(user_id):
    """Возвращает данные тикета или None."""
    return active_tickets.get(str(user_id))

def main_keyboard(is_admin=False, user_id=None):
    # Для совместимости: reply-клавиатура нужна только пользователю в диалоге/вводе
    if is_admin:
        # Больше не используем reply-клавиатуру для админа — возвращаем RemoveKeyboard
        return types.ReplyKeyboardRemove()
    else:
        step = user_states.get(user_id, {}).get('step') if user_id else None
        text_input_steps = {'nick', 'password', 'comment', 'support_nick', 'support_text', 'guest_message'}
        in_text_input = step in text_input_steps
        in_active_dialog = user_id is not None and dialog_admin(user_id) is not None

        if in_text_input or in_active_dialog:
            markup = types.ReplyKeyboardMarkup(resize_keyboard=True, row_width=1)
            if in_active_dialog:
                markup.add(tr(user_id, 'btn_end_dialog'))
            elif step in {'support_nick', 'support_text', 'guest_message'}:
                markup.add(tr(user_id, 'btn_cancel'))
            else:
                markup.add(tr(user_id, 'btn_cancel_app'))
            return markup

        markup = types.ReplyKeyboardMarkup(resize_keyboard=True, row_width=1)
        markup.add(tr(user_id, 'btn_main_menu'))
        has_ticket = (user_id is not None and get_ticket(user_id))
        has_active_app = (user_id is not None and str(user_id) in pending)
        if has_ticket:
            markup.add(tr(user_id, 'btn_my_tickets'))
        if has_active_app:
            markup.add(tr(user_id, 'btn_cancel_app'))
        return markup

def send_admin_menu(chat_id, edit_message=None):
    """Отправляет/обновляет инлайн-панель администратора."""
    pending_count = len(pending)
    unread_count = len(unread_messages)
    my_dialog = dialogs.get(chat_id)
    B = types.InlineKeyboardButton

    inline = types.InlineKeyboardMarkup(row_width=2)
    if can(chat_id, 'apps'):
        inline.row(B("📋 Заявки" + (f" • {pending_count}" if pending_count else ""), callback_data="admin_menu_applications"))
    if can(chat_id, 'messages'):
        inline.row(B("💬 Сообщения" + (f" • {unread_count}" if unread_count else ""), callback_data="admin_menu_messages"))
    row = [B("🔍 Поиск по нику", callback_data="admin_search")] if can(chat_id, 'search') else []
    if can(chat_id, 'stats'):
        row.append(B("📊 Статистика", callback_data="admin_menu_stats"))
    if row:
        inline.row(*row)
    row = []
    if can(chat_id, 'journal'):
        row.append(B("📒 Журнал", callback_data="jr_a_0_0"))
    if can(chat_id, 'staff'):
        row.append(B("👥 Команда", callback_data="staff_list"))
    if row:
        inline.row(*row)
    inline.row(B("⚙️ Управление и настройки", callback_data="admin_menu_controls"))
    inline.row(B("👤 Посмотреть как игрок", callback_data="player_view_on"))
    if my_dialog:
        inline.row(B("⏸ Отойти от диалога", callback_data="pause_dialog"),
                   B("✅ Ответил, закрыть", callback_data="admin_end_dialog"))

    lines = ["🛡 <b>Панель администратора</b>"]
    if can(chat_id, 'staff'):
        lines.append(f"👑 {escape_html(staff_name(chat_id))}")
    if pending_count and can(chat_id, 'apps'):
        lines.append(f"⏳ Ожидают рассмотрения: <b>{pending_count}</b>")
    if can(chat_id, 'apps') and raid_active():
        lines.append("🛡 <b>Рейд-режим</b>: автопринятие на паузе")
    if can(chat_id, 'controls') and auto_enabled() and not raid_active():
        hour, day = auto_counts()
        lines.append(f"🤖 Автопринятие: вкл · сегодня {day}/{autoaccept.LIMIT_DAY}")
    if unread_count and can(chat_id, 'messages'):
        lines.append(f"📬 Непрочитанных сообщений: <b>{unread_count}</b>")
    busy = [f"{escape_html(staff_name(a))} ↔ {escape_html(get_user_label(p))}" for a, p in dialogs.items() if a != chat_id]
    if my_dialog:
        lines.append(f"💬 Ваш диалог: <b>{escape_html(enrich_user_label(my_dialog))}</b>")
    if busy and can(chat_id, 'messages'):
        lines.append("🗣 Диалоги коллег: " + "; ".join(busy))
    text = "\n".join(lines)

    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=inline)
    else:
        try:
            rm = bot.send_message(chat_id, "...", reply_markup=types.ReplyKeyboardRemove())
            bot.delete_message(chat_id, rm.message_id)
        except Exception:
            pass
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=inline)

def send_lang_menu(uid, edit_message=None):
    """Три кнопки с флагами: при первом /start и по кнопке языка в главном меню."""
    inline = types.InlineKeyboardMarkup(row_width=1)
    inline.add(*[types.InlineKeyboardButton(i18n.LANG_BUTTONS[code], callback_data=f"lang_{code}") for code in i18n.LANGS])
    if edit_message:
        edit_message_safe(uid, edit_message.message_id, i18n.LANG_PICK, reply_markup=inline)
    else:
        safe_send(uid, i18n.LANG_PICK, reply_markup=inline)

def approved_nick(uid):
    """Ник последней одобренной заявки. У отклонённого его нет."""
    row = storage.query("SELECT nick FROM applications WHERE tg_id=? AND status='Одобрено' "
                        "AND nick<>'' ORDER BY id DESC LIMIT 1", (int(uid),))
    return row[0][0] if row else ''

def join_steps(uid, nick):
    bedrock = bedrock_name(nick)
    return tr(uid, 'join_steps', bedrock=tr(uid, 'join_bedrock_nick', nick=escape_html(bedrock)) if bedrock else '')

def send_join_help(uid, edit_message):
    nick = approved_nick(uid)
    if not nick:
        send_main_menu(uid, edit_message=edit_message)
        return
    inline = types.InlineKeyboardMarkup(row_width=1)
    if str(uid) not in pending:
        inline.add(types.InlineKeyboardButton(tr(uid, 'btn_support'), callback_data="menu_support"))
    inline.add(types.InlineKeyboardButton(tr(uid, 'btn_main_menu'), callback_data="user_main_menu"))
    edit_message_safe(uid, edit_message.message_id, parse_mode='HTML', reply_markup=inline,
                      text=tr(uid, 'join_help', nick=escape_html(nick), steps=join_steps(uid, nick),
                              support=tr(uid, 'btn_support')))

def send_main_menu(uid, edit_message=None):
    """Отправляет главное меню. Убирает реплай-клавиатуру одним сообщением."""
    text = tr(uid, 'main_menu')
    app_now = pending.get(str(uid))
    # ник показываем только тому, кого одобрили: у отклонённого его нет
    nick_now = '' if app_now else approved_nick(uid)
    if app_now:
        text += "\n\n" + tr(uid, 'menu_pending', date=fmt_time(app_now.get('date'), uid, '%d.%m.%Y'))
    elif nick_now:
        text += "\n\n" + tr(uid, 'menu_playing', nick=escape_html(nick_now))
    inline = types.InlineKeyboardMarkup(row_width=1)
    buttons = [
        types.InlineKeyboardButton(tr(uid, 'btn_handbook'), callback_data="menu_handbook"),
        types.InlineKeyboardButton(tr(uid, 'btn_subscribe'), callback_data="menu_subscribe"),
        types.InlineKeyboardButton(i18n.LANG_BUTTONS[lang_of(uid)], callback_data="menu_lang"),
    ]
    if not app_now:
        # пока заявка на рассмотрении, подать вторую и обратиться нельзя: этих кнопок нет
        buttons.insert(0, types.InlineKeyboardButton(tr(uid, 'btn_support'), callback_data="menu_support"))
        if nick_now:  # уже играет: подача нужна редко, она внизу
            buttons.insert(3, types.InlineKeyboardButton(tr(uid, 'btn_apply_more'), callback_data="menu_apply"))
        else:
            buttons.insert(0, types.InlineKeyboardButton(tr(uid, 'btn_apply'), callback_data="menu_apply"))
    if get_ticket(uid):
        buttons.insert(0 if app_now else 1, types.InlineKeyboardButton(tr(uid, 'btn_my_tickets'), callback_data="menu_my_tickets"))
    if nick_now:
        buttons.insert(0, types.InlineKeyboardButton(tr(uid, 'btn_join'), callback_data="menu_join"))
    if uid in player_view:
        # Кнопку видит только админ в режиме игрока, обычным игрокам её нет
        text = tr(uid, 'main_menu') + "\n\n🧪 <i>Режим игрока: вы видите бота как обычный игрок. Заявки отсюда помечаются как тестовые и не регистрируются на сервере.</i>"
        buttons.append(types.InlineKeyboardButton("🛡 Вернуться в админку", callback_data="player_view_off"))
    inline.add(*buttons)
    if edit_message:
        # Редактируем существующее сообщение вместо нового
        edit_message_safe(uid, edit_message.message_id, text, parse_mode='HTML', reply_markup=inline)
    else:
        # Убираем реплай-клавиатуру и отправляем инлайн-меню.
        try:
            rm = bot.send_message(uid, "...", reply_markup=types.ReplyKeyboardRemove())
            bot.delete_message(uid, rm.message_id)
        except Exception:
            pass
        safe_send(uid, text, parse_mode='HTML', reply_markup=inline)


def cancel_keyboard(uid, key='btn_cancel_app'):
    markup = types.ReplyKeyboardMarkup(resize_keyboard=True, row_width=1)
    markup.add(tr(uid, key))
    return markup

# ---------- Интерфейсные разделы ----------
def auto_short(app, viewer=None):
    """Вердикт автомата для короткой карточки: что будет с заявкой и почему."""
    a = (app or {}).get('auto')
    if not a:
        return ""
    if a['manual']:
        return "Автопринятие: нет, решение вручную"
    due = when(a['due'], viewer)
    if not auto_enabled():
        return "Автопринятие: выключено в настройках"
    if raid_active():
        return "Автопринятие: на паузе, рейд-режим"
    if a.get('limit_wait'):
        return f"{a['icon']} Автопринятие: ждёт лимита, примет позже"
    return f"{a['icon']} Автопринятие: {due}, если команда не решит раньше"

def app_compact(user_id, app, viewer=None, title="Заявка"):
    """Карточка заявки для команды: кто подал, когда, что просил, проверки, вердикт автомата.
    Время только абсолютное: сообщение в чате не обновляется, и «ждёт 18 минут» в нём застынет."""
    nick = app.get('nick', '?')
    username = app.get('username', '')
    lines = [f"📩 <b>{title}</b>", ""]
    lines.append(f"Ник в игре: <code>{escape_html(nick)}</code>")
    lines.append("Имя в Telegram: " + (escape_html(app['tg_name']) if (app.get('tg_name') or '').strip() else "не указано"))
    lines.append("Username: " + (f"@{escape_html(username)}" if username and not username.startswith('id') else "нет"))
    lines.append(f"ID в Telegram: <code>{user_id}</code>")
    lines.append(f"Подал: {when(app.get('date'), viewer)}")
    if app.get('comment'):
        c = app['comment'].replace('\n', ' ')
        lines.append("")  # чтобы комментарий не слипался с данными выше
        lines.append("Комментарий игрока: " + escape_html(c if len(c) <= 100 else c[:100] + '…'))
    if app.get('test_by'):
        lines.append(f"🧪 Тестовая заявка: {escape_html(staff_name(app['test_by']))} в режиме игрока")
    claimer = app_claims.get(str(user_id))
    if claimer and claimer != viewer:
        lines.append(f"⏳ Сейчас рассматривает: {escape_html(staff_name(claimer))}")

    # В карточке только счёт замечаний: список причин, прошлые ники и досье показывает «🧾 Подробнее»
    auto = app.get('auto') or {}
    if auto:
        stop, minor = list(auto.get('stop', [])), list(auto.get('minor', []))
    else:
        flags = check_flags(user_id, nick, app=app)
        stop = [t for lvl, t in flags if lvl == '🔴']
        minor = [t for lvl, t in flags if lvl == '🟡']
    lines.append("")
    if stop or minor:
        # считаем все замечания вместе: серьёзные красным, одни мелочи жёлтым
        lines.append(f"{'🔴' if stop else '🟡'} Замечаний: {len(stop) + len(minor)}. Нажмите «🧾 Подробнее»")
    else:
        lines.append("✅ Проверки пройдены: наказаний нет, твинков нет, раньше не отклоняли")
    verdict = auto_short(app, viewer)
    if verdict:
        lines.append(verdict)
    return "\n".join(lines)


def closed_markup(chat_id, user_id):
    """Под закрытой заявкой одна кнопка: открыть профиль игрока со всеми подробностями.
    Помощнику её не показываем: профиль ему по правам не положен."""
    if not can(chat_id, 'messages'):
        return None
    return types.InlineKeyboardMarkup().add(
        types.InlineKeyboardButton("👤 Профиль игрока", callback_data=f"user_profile_{user_id}"))

def app_closed_text(user_id, app, viewer=None):
    """Закрытая заявка: те же сведения, что в карточке, без проверок и кнопок.
    Раньше карточка сворачивалась до ника, и через день было не понять, что это была за заявка."""
    username = app.get('username', '')
    lines = ["📁 <b>Заявка закрыта</b>", "",
             f"Ник в игре: <code>{escape_html(app.get('nick', '?'))}</code>",
             "Имя в Telegram: " + (escape_html(app['tg_name']) if (app.get('tg_name') or '').strip() else "не указано"),
             "Username: " + (f"@{escape_html(username)}" if username and not username.startswith('id') else "нет"),
             f"ID в Telegram: <code>{user_id}</code>",
             f"Подал: {when(app.get('date'), viewer)}"]
    if app.get('comment'):
        c = app['comment']
        lines.append("")  # чтобы комментарий не слипался с данными выше
        lines.append("Комментарий игрока: " + escape_html(c if len(c) <= 200 else c[:200] + '…'))
    return "\n".join(lines)

def app_details(user_id, app, viewer=None):
    """Подробная карточка: кто подал, комментарий, проверки, блокировки, досье.
    Длинное (комментарий игрока и досье) убрано в сворачиваемые цитаты, чтобы экран не превращался в простыню."""
    nick = app.get('nick', '?')
    username = app.get('username', '')
    lines = [f"🧾 <b>Подробно</b> · <code>{escape_html(nick)}</code>", "",
             "Имя в Telegram: " + (escape_html(app['tg_name']) if (app.get('tg_name') or '').strip() else "не указано"),
             "Username: " + (f"@{escape_html(username)}" if username and not username.startswith('id') else "нет"),
             f"ID в Telegram: <code>{user_id}</code>",
             f"Подал: {when(app.get('date'), viewer)}"]
    old = [n for n in previous_nicks(user_id) if n.lower() != nick.lower()]
    if old:
        lines.append("Прошлые ники: " + ", ".join(f"<code>{escape_html(n)}</code>" for n in old))
    if app.get('comment'):
        c = escape_html(app['comment'])
        lines.append("")
        lines.append("<b>Комментарий игрока</b>")
        lines.append(f"<blockquote expandable>{c}</blockquote>")
    text = "\n".join(lines) + dossier(user_id, nick, viewer, app=app)[0] + ban_report(user_id, nick, viewer)
    return text if len(text) <= TG_MAX_LEN else text[:TG_MAX_LEN - 1] + '…'


def app_decision_buttons(user_id):
    B = types.InlineKeyboardButton
    return [B("✅ Одобрить", callback_data=f"approve_{user_id}"), B("❌ Отклонить", callback_data=f"reject_{user_id}")]

def show_pending_applications(chat_id, page=0, edit_message=None, detailed=False):
    """Очередь заявок: одна карточка с листанием. Коротко по умолчанию, «Подробнее» — досье и проверки."""
    B = types.InlineKeyboardButton
    if not pending:
        markup = types.InlineKeyboardMarkup().add(B("🔙 Назад", callback_data="admin_back"))
        if edit_message:
            edit_message_safe(chat_id, edit_message.message_id, "⏳ Нет заявок в ожидании.", reply_markup=markup)
        else:
            safe_send(chat_id, "⏳ Нет заявок в ожидании.", reply_markup=markup)
        return
    sorted_apps = sorted(pending.items(), key=lambda x: x[1].get('date', ''))
    total = len(sorted_apps)
    page = max(0, min(page, total - 1))  # коллега мог закрыть заявку, пока листали
    app_id, app = sorted_apps[page]
    user_id = app.get('user_id', app_id)
    try:
        schedule_auto(user_id, app, keep_due=True)  # свежая перепроверка при открытии карточки
        app = pending.get(str(user_id), app)
        if detailed:
            text = f"📋 Заявка {page + 1} из {total}\n\n" + app_details(user_id, app, chat_id)
        else:
            text = app_compact(user_id, app, chat_id, title=f"Заявка {page + 1} из {total}")
        markup = types.InlineKeyboardMarkup()
        if total > 1:
            nav = []
            if page > 0:
                nav.append(B("◀️", callback_data=f"pending_page_{page - 1}"))
            nav.append(B(f"{page + 1}/{total}", callback_data="noop"))
            if page < total - 1:
                nav.append(B("▶️", callback_data=f"pending_page_{page + 1}"))
            markup.row(*nav)
        markup.row(*app_decision_buttons(user_id))
        row = [B("🔙 Кратко", callback_data=f"pending_page_{page}") if detailed
               else B("🧾 Подробнее", callback_data=f"pending_page_{page}_d")]
        if can(chat_id, 'messages'):
            row.append(B("💬 Написать", callback_data=f"reply_{user_id}"))
        markup.row(*row)
        if can(chat_id, 'journal'):
            markup.row(B("📒 Журнал", callback_data=f"jr_p_{user_id}_0"))
        markup.row(B("🏠 Меню", callback_data="admin_back"))
        if can(chat_id, 'block'):
            # опасное действие отдельной строкой внизу, подальше от «Одобрить» и навигации
            markup.row(B("🚫 Заблокировать", callback_data=f"block_{user_id}"))
        if edit_message:
            edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
        else:
            safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)
    except Exception as e:
        safe_send(chat_id, f"⚠️ Ошибка при показе заявки {app_id}: {e}")
        log_error(e)


def do_nick_search(chat_id, query):
    """Ищет ник в активных заявках, истории CSV и сообщениях. Показывает результат."""
    results = []
    # 1. Ищем в pending (активные заявки)
    for app_id, app in pending.items():
        nick = app.get('nick', '')
        if query in nick.lower():
            results.append({
                'source': 'pending',
                'nick': nick,
                'tg_name': app.get('tg_name', ''),
                'username': app.get('username', ''),
                'tg_id': str(app.get('user_id', app_id)),
                'date': when(app.get('date'), chat_id),
                'status': '⏳ Ожидает',
                'comment': app.get('comment', ''),
            })
    # 2. Ищем в CSV истории
    for row in read_approved_csv():
        if len(row) < 6:
            continue
        nick = row[3]
        if query in nick.lower():
            status_icon = '✅' if row[5] == 'Одобрено' else '❌'
            results.append({
                'source': 'csv',
                'nick': nick,
                'tg_name': '',
                'username': row[1],
                'tg_id': row[2],
                'date': when(row[0], chat_id),
                'status': f"{status_icon} {row[5]}",
                'comment': row[6] if len(row) > 6 else '',
            })
    if not results:
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("🔙 Главное меню", callback_data="admin_back"))
        safe_send(chat_id, f"🔍 По запросу <b>{escape_html(query)}</b> ничего не найдено.", parse_mode='HTML', reply_markup=markup)
        return
    lines = [f"🔍 <b>Результаты поиска по «{escape_html(query)}»</b> — найдено: {len(results)}\n"]
    for i, r in enumerate(results[:20], 1):
        uname = f"@{escape_html(r['username'])}" if r['username'] and not r['username'].startswith('id') else ''
        tg_id = r['tg_id']
        nick_e = escape_html(r['nick'])
        lines.append(
            f"<b>{i}.</b> 🎮 <code>{nick_e}</code> | {r['status']}\n"
            f"   🆔 {tg_id}" + (f" | {uname}" if uname else '') +
            (f" | 🧑 {escape_html(r['tg_name'])}" if r['tg_name'] else '') +
            f"\n   📅 {r['date']}"
        )
    text = "\n".join(lines)
    markup = types.InlineKeyboardMarkup(row_width=1)
    # Для активных заявок — добавляем быстрые кнопки
    for r in results[:5]:
        if r['source'] == 'pending' and r['tg_id']:
            markup.add(types.InlineKeyboardButton(
                f"📋 Открыть заявку {r['nick']}", callback_data=f"pending_goto_{r['tg_id']}"))
        elif r['tg_id'] and can(chat_id, 'messages'):
            markup.add(types.InlineKeyboardButton(
                f"👤 Профиль {r['nick']}", callback_data=f"user_profile_{r['tg_id']}"))
    markup.add(types.InlineKeyboardButton("🔍 Новый поиск", callback_data="admin_search"))
    markup.add(types.InlineKeyboardButton("🏠 Главное меню", callback_data="admin_back"))
    safe_send_long(chat_id, text, parse_mode='HTML', reply_markup=markup)


def show_application_history(chat_id, page=0, edit_message=None):
    """История всех заявок из CSV — постраничный просмотр."""
    all_rows = read_approved_csv()
    if not all_rows:
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("🔙 Назад", callback_data="admin_back"))
        if edit_message:
            edit_message_safe(chat_id, edit_message.message_id, "📂 История заявок пуста.", reply_markup=markup)
        else:
            safe_send(chat_id, "📂 История заявок пуста.", reply_markup=markup)
        return
    # Список по PROFILES_PER_PAGE, новые сверху; кнопка ника открывает карточку
    total = len(all_rows)
    pages = (total + PROFILES_PER_PAGE - 1) // PROFILES_PER_PAGE
    page = max(0, min(page, pages - 1))
    first = total - 1 - page * PROFILES_PER_PAGE
    indexes = range(first, max(first - PROFILES_PER_PAGE, -1), -1)
    markup = types.InlineKeyboardMarkup(row_width=3)
    for i in indexes:
        row = all_rows[i]
        icon = '✅' if len(row) > 5 and row[5] == 'Одобрено' else ('❌' if len(row) > 5 and row[5] == 'Отклонено' else '⏳')
        nick = row[3] if len(row) > 3 else '—'
        markup.add(types.InlineKeyboardButton(f"{icon} {nick} · {when(row[0], chat_id)}", callback_data=f"apphistory_view_{i}"))
    nav = []
    if page > 0:
        nav.append(types.InlineKeyboardButton("◀️", callback_data=f"apphistory_page_{page - 1}"))
    nav.append(types.InlineKeyboardButton(f"{page + 1}/{pages}", callback_data="noop"))
    if page < pages - 1:
        nav.append(types.InlineKeyboardButton("▶️", callback_data=f"apphistory_page_{page + 1}"))
    markup.add(*nav)
    markup.add(types.InlineKeyboardButton("🔍 Поиск по нику", callback_data="admin_search"))
    markup.add(types.InlineKeyboardButton("🔙 Назад", callback_data="admin_menu_stats"))
    text = f"👥 <b>Профили пользователей</b>\nВсего заявок: {total}, новые сверху. Страница {page + 1} из {pages}."
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

PROFILES_PER_PAGE = 10

def show_application_card(chat_id, index, edit_message=None):
    """Карточка одной заявки из истории. index — номер строки в CSV."""
    all_rows = read_approved_csv()
    if not all_rows:
        show_application_history(chat_id, edit_message=edit_message)
        return
    total = len(all_rows)
    index = max(0, min(index, total - 1))
    row = all_rows[index]  # [Дата, TG_Username, TG_ID, MC_Ник, Пароль, Статус, Комм_игрока, Комм_админа]
    num = total - index  # номер в списке «новые сверху»
    date_s = when(row[0], chat_id)
    tg_uname = row[1] if len(row) > 1 else '—'
    tg_id = row[2] if len(row) > 2 else '—'
    mc_nick = row[3] if len(row) > 3 else '—'
    status = row[5] if len(row) > 5 else '—'
    player_comment = row[6] if len(row) > 6 else ''
    admin_comment = row[7] if len(row) > 7 else ''
    status_icon = '✅' if status == 'Одобрено' else ('❌' if status == 'Отклонено' else '⏳')
    uname_display = f"@{escape_html(tg_uname)}" if tg_uname and not tg_uname.startswith('id') else f"ID {tg_id}"
    text = (
        f"📂 <b>История заявок — #{num} из {total}</b>\n\n"
        f"🎮 Ник: <code>{escape_html(mc_nick)}</code>\n"
        f"🧑 TG Username: {uname_display}\n"
        f"🆔 TG ID: <code>{tg_id}</code>\n"
        f"📅 Дата: {date_s}\n"
        f"📌 Статус: {status_icon} {status}"
    )
    if player_comment:
        text += f"\n💬 Комментарий игрока: {escape_html(player_comment)}"
    if admin_comment:
        text += f"\n👑 Комментарий админа: {escape_html(admin_comment)}"
    if len(row) > 8 and row[8]:
        text += f"\n🛡 Рассмотрел: {escape_html(row[8])}"
    markup = types.InlineKeyboardMarkup(row_width=3)
    nav = []
    if index < total - 1:
        nav.append(types.InlineKeyboardButton("◀️", callback_data=f"apphistory_view_{index + 1}"))
    nav.append(types.InlineKeyboardButton(f"{num}/{total}", callback_data="noop"))
    if index > 0:
        nav.append(types.InlineKeyboardButton("▶️", callback_data=f"apphistory_view_{index - 1}"))
    markup.add(*nav)
    if str(tg_id).isdigit() and can(chat_id, 'messages'):
        markup.add(types.InlineKeyboardButton("👤 Профиль и сообщения", callback_data=f"user_profile_{tg_id}"))
    if str(tg_id).isdigit() and can(chat_id, 'journal'):
        markup.add(types.InlineKeyboardButton("📒 Журнал по игроку", callback_data=f"jr_p_{tg_id}_0"))
    markup.add(types.InlineKeyboardButton("🔙 К списку", callback_data=f"apphistory_page_{(total - 1 - index) // PROFILES_PER_PAGE}"))
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def show_statistics(chat_id, edit_message=None):
    total_approved = total_rejected = today_approved = today_rejected = 0
    day_start, day_end = timeutil.today_bounds_iso(tz_of(chat_id))  # «сегодня» в поясе админа
    for status, total, today in storage.query(
            "SELECT status, COUNT(*), SUM(decided_at >= ? AND decided_at < ?) FROM applications GROUP BY status",
            (day_start, day_end)):
        if status == 'Одобрено':
            total_approved, today_approved = total, today or 0
        elif status == 'Отклонено':
            total_rejected, today_rejected = total, today or 0
    pending_count = len(pending)
    text = (
        f"📊 <b>Статистика</b>\n"
        f"✅ Одобрено: {total_approved} (сегодня: {today_approved})\n"
        f"❌ Отклонено: {total_rejected} (сегодня: {today_rejected})\n"
        f"⏳ Ожидают: {pending_count}\n"
    )
    markup = types.InlineKeyboardMarkup(row_width=2)
    markup.add(types.InlineKeyboardButton("✅ Подтверждённые", callback_data="show_approved"),
               types.InlineKeyboardButton("❌ Отклонённые", callback_data="show_rejected"))
    markup.add(types.InlineKeyboardButton("👥 Профили пользователей", callback_data="show_apphistory"))
    markup.add(types.InlineKeyboardButton("🔙 Назад", callback_data="admin_back"))
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def read_approved_csv():
    """История заявок строками в прежнем порядке столбцов:
    [решение (UTC ISO), TG username, TG ID, ник, '***', статус, комм. игрока, комм. админа, рассмотрел]."""
    return [[a['decided_at'] or '', a['tg_username'] or '', str(a['tg_id'] or ''), a['nick'] or '', HIDDEN_PASSWORD,
             a['status'] or '', a['player_comment'] or '', a['admin_comment'] or '', a['decided_by_name'] or '']
            for a in storage.applications()]

def show_approved_list(chat_id, page=0, edit_message=None):
    approved = [row for row in read_approved_csv() if len(row) >= 6 and row[5] == 'Одобрено']
    if not approved:
        markup = types.InlineKeyboardMarkup().add(types.InlineKeyboardButton("🔙 Назад", callback_data="back_to_stats"))
        if edit_message:
            edit_message_safe(chat_id, edit_message.message_id, "Нет одобренных заявок.", reply_markup=markup)
        else:
            safe_send(chat_id, "Нет одобренных заявок.", reply_markup=markup)
        return
    per_page = 10
    pages = (len(approved) + per_page - 1) // per_page
    chunk = approved[page * per_page:(page + 1) * per_page]
    lines = [f"• <code>{escape_html(r[3])}</code> | {when(r[0], chat_id)} | @{escape_html(r[1])}" for r in chunk]
    text = f"✅ <b>Подтверждённые заявки</b> ({page+1}/{pages})\n" + "\n".join(lines)
    markup = types.InlineKeyboardMarkup(row_width=3)
    if page > 0: markup.add(types.InlineKeyboardButton("◀️", callback_data=f"approved_page_{page-1}"))
    if page < pages - 1: markup.add(types.InlineKeyboardButton("▶️", callback_data=f"approved_page_{page+1}"))
    markup.add(types.InlineKeyboardButton("🔙 Назад", callback_data="back_to_stats"))
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def show_rejected_list(chat_id, page=0, edit_message=None):
    rejected = [row for row in read_approved_csv() if len(row) >= 6 and row[5] == 'Отклонено']
    if not rejected:
        markup = types.InlineKeyboardMarkup().add(types.InlineKeyboardButton("🔙 Назад", callback_data="back_to_stats"))
        if edit_message:
            edit_message_safe(chat_id, edit_message.message_id, "Нет отклонённых заявок.", reply_markup=markup)
        else:
            safe_send(chat_id, "Нет отклонённых заявок.", reply_markup=markup)
        return
    per_page = 10
    pages = (len(rejected) + per_page - 1) // per_page
    chunk = rejected[page * per_page:(page + 1) * per_page]
    lines = [f"• <code>{escape_html(r[3])}</code> | {when(r[0], chat_id)} | @{escape_html(r[1])}" for r in chunk]
    text = f"❌ <b>Отклонённые заявки</b> ({page+1}/{pages})\n" + "\n".join(lines)
    markup = types.InlineKeyboardMarkup(row_width=3)
    if page > 0: markup.add(types.InlineKeyboardButton("◀️", callback_data=f"rejected_page_{page-1}"))
    if page < pages - 1: markup.add(types.InlineKeyboardButton("▶️", callback_data=f"rejected_page_{page+1}"))
    markup.add(types.InlineKeyboardButton("🔙 Назад", callback_data="back_to_stats"))
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def show_messages_menu(message, page=0, edit_message=None, category='unanswered'):
    """Показывает меню сообщений с категориями: не отвеченные / отвеченные."""
    last_times = storage.message_users()
    uids_with_history = list(last_times)
    chat_id = message.chat.id
    if not uids_with_history:
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("🔙 Назад", callback_data="admin_back"))
        if edit_message:
            edit_message_safe(chat_id, edit_message.message_id, "Нет сообщений.", reply_markup=markup)
        else:
            safe_send(chat_id, "Нет сообщений.", reply_markup=markup)
        return

    unread_set = {str(u) for u in unread_messages}
    unanswered_uids = [uid for uid in uids_with_history if uid in unread_set]
    answered_uids = [uid for uid in uids_with_history if uid not in unread_set]

    def last_time(uid):
        return last_times.get(uid) or '0'

    if category == 'unanswered':
        pool = sorted(unanswered_uids, key=last_time, reverse=True)
        tab_current = f"🔴 Не отвеченные ({len(unanswered_uids)})"
        tab_other = f"✅ Отвеченные ({len(answered_uids)})"
        other_cat = 'answered'
        empty_text = "📬 Нет неотвеченных сообщений."
    else:
        pool = sorted(answered_uids, key=last_time, reverse=True)
        tab_current = f"✅ Отвеченные ({len(answered_uids)})"
        tab_other = f"🔴 Не отвеченные ({len(unanswered_uids)})"
        other_cat = 'unanswered'
        empty_text = "✅ Нет отвеченных сообщений."

    per_page = 5
    total_pages = max(1, (len(pool) + per_page - 1) // per_page)
    start = page * per_page
    page_uids = pool[start:start + per_page]

    markup = types.InlineKeyboardMarkup(row_width=2)
    # Вкладки-переключатели (активная подчёркнута символом ▸)
    markup.add(
        types.InlineKeyboardButton(f"▸ {tab_current}", callback_data=f"msg_cat_{category}_0"),
        types.InlineKeyboardButton(tab_other, callback_data=f"msg_cat_{other_cat}_0")
    )

    if not page_uids:
        markup.add(types.InlineKeyboardButton("🔙 Главное меню", callback_data="admin_back"))
        header = f"💬 <b>Сообщения</b>"
        if unanswered_uids and category == 'answered':
            header += f"\n🔴 Неотвеченных: <b>{len(unanswered_uids)}</b>"
        text = f"{header}\n\n{empty_text}"
        if edit_message:
            edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
        else:
            safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)
        return

    for uid in page_uids:
        label = get_user_label(int(uid)) if uid.isdigit() else uid
        talker = dialog_admin(int(uid)) if uid.isdigit() else None
        if talker:
            label += f" · 💬 {staff_name(talker)}"  # видно, кто из команды уже отвечает
        markup.add(types.InlineKeyboardButton(f"👤 {label}", callback_data=f"user_profile_{uid}"))

    nav_buttons = []
    if page > 0:
        nav_buttons.append(types.InlineKeyboardButton("◀️", callback_data=f"msg_cat_{category}_{page-1}"))
    if page < total_pages - 1:
        nav_buttons.append(types.InlineKeyboardButton("▶️", callback_data=f"msg_cat_{category}_{page+1}"))
    if nav_buttons:
        markup.add(*nav_buttons)
    markup.add(types.InlineKeyboardButton("🔙 Главное меню", callback_data="admin_back"))

    # Заголовок — при открытии «не отвеченных» перечисляем их ники отдельным блоком
    header = f"💬 <b>Сообщения</b>"
    if unanswered_uids:
        header += f"\n🔴 Неотвеченных: <b>{len(unanswered_uids)}</b>"
        if category == 'unanswered' and page == 0:
            names = []
            for uid in unanswered_uids[:10]:
                lbl = get_user_label(int(uid)) if uid.isdigit() else uid
                names.append(f"• {lbl}")
            header += "\n" + "\n".join(names)

    text = f"{header}\n\nСтраница {page+1}/{total_pages}"
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def app_history(tg_id):
    """История заявок игрока из базы: когда подал, когда и кем решена, с каким ником."""
    return storage.query("SELECT created_at, decided_at, nick, status, decided_by_name FROM applications "
                         "WHERE tg_id=? ORDER BY id", (int(tg_id),))


def show_user_profile(admin_chat_id, target_uid, origin_msg):
    """Профиль игрока: кто это, что с заявкой, что на сервере, проверки. Редактирует текущее сообщение."""
    uid = int(target_uid)
    try:
        tchat = bot.get_chat(uid)
        tg_name = " ".join(p for p in (tchat.first_name, tchat.last_name) if p).strip()
        tg_username = tchat.username or ""
    except Exception:
        tg_name = tg_username = ""

    app_now = next((a for a in pending.values() if str(a.get('user_id')) == str(uid)), None)
    nick = (app_now or {}).get('nick') or player_nick(uid)

    lines = [f"👤 <b>{escape_html(nick or tg_name or f'ID {uid}')}</b>", ""]
    if nick:
        lines.append(f"Ник в игре: <code>{escape_html(nick)}</code>")
    if tg_name:
        lines.append(f"Имя в Telegram: {escape_html(tg_name)}")
    lines.append("Username: " + (f"@{escape_html(tg_username)}" if tg_username else "нет"))
    lines.append(f"ID в Telegram: <code>{uid}</code>")

    # Заявки
    rows = app_history(uid)
    lines.append("\n<b>Заявка</b>")
    if app_now:
        lines.append("Статус: ждёт решения")
        lines.append(f"Подал: {when(app_now.get('date'), admin_chat_id)}")
    elif rows:
        created, decided, last_nick, status, by = rows[-1]
        word = {'Одобрено': 'одобрена', 'Отклонено': 'отклонена'}.get(status, escape_html(str(status)).lower())
        lines.append(f"Статус: {word} {when(decided or created, admin_chat_id)}")
        lines.append(f"Подал: {when(created, admin_chat_id)}")
        if by:
            lines.append(f"Решил: {escape_html(by)}")
    else:
        lines.append("Статус: заявок не подавал")
    if rows:
        ok_n = sum(1 for r in rows if r[3] == 'Одобрено')
        no_n = sum(1 for r in rows if r[3] == 'Отклонено')
        lines.append(f"Всего заявок: {len(rows)} (одобрено {ok_n}, отклонено {no_n})")
        old = [n for n in dict.fromkeys(r[2] for r in rows if r[2]) if n.lower() != (nick or '').lower()]
        if old:
            lines.append("Прошлые ники: " + ", ".join(f"<code>{escape_html(n)}</code>" for n in old[:5]))

    # Сервер
    server = server_lines(uid, nick, admin_chat_id)
    if server:
        lines.append("\n<b>Аккаунт на сервере</b>")
        lines += server

    # Обращения
    ticket = get_ticket(uid)
    talker = dialog_admin(uid)
    msg_count = storage.message_count(uid)
    if ticket or talker or msg_count:
        lines.append("\n<b>Обращения</b>")
        if ticket:
            lines.append(f"Открытый тикет: #{ticket['id']}")
        if talker:
            lines.append(f"Сейчас отвечает: {escape_html(staff_name(talker))}")
        lines.append(f"Сообщений в переписке: {msg_count}")

    # Проверки и блокировка
    lines.append("\n<b>Проверки</b>")
    lines.append(checks_text(check_flags(uid, nick, own_account=True)))
    bans_text = ban_report(uid, nick, admin_chat_id)
    if uid in blocked_users:
        lines.append("\n🚫 <b>Заблокирован в боте</b>")

    # Свёрнутое: приметы аккаунта Telegram и последние сообщения
    extra = tg_lines(uid, app_now)
    msgs = storage.get_messages(uid, 5)
    for x in msgs[-5:]:
        who = 'Игрок' if x['from'] == 'user' else f"Команда ({escape_html(x.get('by', ''))})".replace(" ()", "")
        text_line = x['text'] if len(x['text']) <= 300 else x['text'][:300] + '…'
        extra.append(f"{who}, {when(x['time'], admin_chat_id)}:\n{escape_html(text_line)}")
    if extra:
        lines.append("\n<blockquote expandable><b>Ещё о человеке</b>\n" + "\n".join(extra) + "</blockquote>")

    profile_text = "\n".join(lines) + bans_text

    B = types.InlineKeyboardButton
    markup = types.InlineKeyboardMarkup(row_width=2)
    markup.row(B("💬 Написать игроку", callback_data=f"reply_{uid}"))
    row = [B("📜 Вся переписка", callback_data=f"hist_{uid}")]
    if can(admin_chat_id, 'journal'):
        row.append(B("📒 Журнал", callback_data=f"jr_p_{uid}_0"))
    markup.row(*row)
    if ticket or str(uid) in unread_messages:
        markup.row(B("🔒 Закрыть без ответа", callback_data=f"askclose_{uid}"))
    row = [B("🔙 К сообщениям", callback_data="admin_menu_messages"), B("🏠 Меню", callback_data="admin_back")]
    markup.row(*row)
    if can(admin_chat_id, 'block'):
        markup.row(B("🔓 Разблокировать", callback_data=f"unblock_{uid}") if uid in blocked_users
                   else B("🚫 Заблокировать", callback_data=f"block_{uid}"))

    if len(profile_text) > TG_MAX_LEN:
        profile_text = profile_text[:TG_MAX_LEN - 1] + '…'
    edit_message_safe(admin_chat_id, origin_msg.message_id, profile_text, parse_mode='HTML', reply_markup=markup)


def show_blocked_users(chat_id, edit_message=None):
    if not blocked_users:
        text = "Список заблокированных пуст."
        markup = types.InlineKeyboardMarkup().add(types.InlineKeyboardButton("🔙 Назад", callback_data="admin_back"))
    else:
        text = "🚫 Заблокированные пользователи:\n" + "\n".join(f"• <code>{uid}</code>" for uid in blocked_users)
        markup = types.InlineKeyboardMarkup()
        for uid in list(blocked_users)[:10]:
            markup.add(types.InlineKeyboardButton(f"🔓 Разблокировать {uid}", callback_data=f"unblock_{uid}"))
        markup.add(types.InlineKeyboardButton("🔙 Назад", callback_data="admin_back"))
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def show_admin_controls(chat_id, edit_message=None):
    B = types.InlineKeyboardButton
    markup = types.InlineKeyboardMarkup()
    tz_label = timeutil.TZ_NAMES.get(tz_of(chat_id), tz_of(chat_id))
    lines = ["⚙️ <b>Управление и настройки</b>", ""]
    lines.append("📝 Регистрация: " + ("⏸ на паузе" if registration_paused else "✅ открыта"))
    if can(chat_id, 'controls'):
        lines.append("🤖 Автопринятие: " + ("✅ включено" if auto_enabled() else "⛔ выключено")
                     + (" · 🛡 рейд-режим" if raid_active() else ""))
    lines.append(f"🕐 Ваш пояс: {tz_label}")
    if can(chat_id, 'controls'):
        markup.row(B("🤖 Автопринятие и рейды", callback_data="auto_menu"))
        markup.row(B("▶️ Открыть регистрацию" if registration_paused else "⏸ Приостановить регистрацию",
                     callback_data="admin_resume" if registration_paused else "admin_pause"))
    row = [B("📊 Статус", callback_data="admin_status")]
    if can(chat_id, 'block'):
        row.append(B("🚫 Заблокированные", callback_data="show_blocked"))
    markup.row(*row)
    row = [B("🕐 Часовой пояс", callback_data="tz_menu")]
    if can(chat_id, 'controls'):
        row.insert(0, B("📤 Выгрузка в Excel", callback_data="admin_export"))
    markup.row(*row)
    if can(chat_id, 'controls'):
        markup.row(B("⏰ Сбросить таймеры", callback_data="admin_resettimers"),
                   B("🧹 Очистить статистику", callback_data="admin_clearstats"))
        markup.row(B("🗑 Очистить историю диалогов", callback_data="admin_cleardialogs"))
    markup.row(B("📖 Инструкция", callback_data="admin_help"), B("🔙 Меню", callback_data="admin_back"))
    text = "\n".join(lines)
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def end_dialog(admin_id=None, player_id=None, user_initiated=False, quiet_admin=False):
    """Завершает диалог. Можно указать админа или игрока: второго бот найдёт сам."""
    if admin_id is None and player_id is not None:
        admin_id = dialog_admin(player_id)
    target = dialogs.pop(admin_id, None) if admin_id is not None else None
    if not target:
        if admin_id is not None and not quiet_admin:
            safe_send(admin_id, "Нет активного диалога.")
            send_admin_menu(admin_id)
        return
    label = enrich_user_label(target)
    close_ticket(target)
    if user_initiated:
        audit(target, 'ticket_closed_by_player', target, player_nick(target), f"диалог вёл {staff_name(admin_id)}")
        safe_send(admin_id, f"🔔 Пользователь {label} завершил диалог (тикет закрыт).")
    else:
        audit(admin_id, 'dialog_closed', target, player_nick(target))
        if not quiet_admin:
            safe_send(admin_id, f"🔇 Диалог с {label} завершён.")
    try:
        tchat = bot.get_chat(target)
        t_nick = next((app.get('nick', '') for app in pending.values() if str(app.get('user_id')) == str(target)), "")
        discord_dialog_closed(t_nick or f"ID {target}", target, tchat.username or "", by_user=user_initiated,
                              admin_name=staff_name(admin_id))
    except Exception:
        pass
    if not quiet_admin:
        send_admin_menu(admin_id)
    safe_send(target, tr(target, 'dialog_ended') + (tr(target, 'still_question') if recently_answered(target) else ""),
              reply_markup=main_keyboard(is_admin=False, user_id=target))

# Какое право нужно для кнопки: первый подходящий префикс (порядок важен: approved_ раньше approve_)
CALLBACK_PERMS = [
    ('approved_page_', 'stats'), ('rejected_page_', 'stats'),
    ('approve_', 'apps'), ('reject_', 'apps'), ('admin_menu_applications', 'apps'), ('pending_', 'apps'), ('appv_', 'apps'),
    ('admin_menu_messages', 'messages'), ('msg_', 'messages'), ('user_profile_', 'messages'),
    ('admin_close_ticket_', 'messages'), ('askclose_', 'messages'), ('endclose_', 'messages'),
    ('reply_', 'messages'), ('hist_', 'messages'),
    ('admin_menu_stats', 'stats'), ('back_to_stats', 'stats'), ('show_approved', 'stats'),
    ('show_rejected', 'stats'), ('show_apphistory', 'stats'), ('apphistory_', 'stats'),
    ('admin_search', 'search'),
    ('show_blocked', 'block'), ('block_', 'block'), ('unblock_', 'block'),
    ('admin_pause', 'controls'), ('admin_resume', 'controls'), ('admin_clearstats', 'controls'),
    ('admin_resettimers', 'controls'), ('admin_cleardialogs', 'controls'), ('confirm_', 'controls'),
    ('admin_export', 'controls'),
    ('jr_', 'journal'), ('staff_', 'staff'),
    ('auto_', 'controls'), ('raid_', 'controls'), ('words_', 'controls'),
]

def tg_display_name(tg_id):
    """Имя человека из Telegram для списка команды: «Имя @username»."""
    try:
        chat = bot.get_chat(tg_id)
        name = " ".join(p for p in (chat.first_name, chat.last_name) if p)
        if chat.username:
            name = f"{name} @{chat.username}".strip()
        return name or f"ID {tg_id}"
    except Exception:
        return f"ID {tg_id}"

def admin_help_text(uid):
    role = staff.get(uid, {}).get('role')
    parts = [f"📖 <b>Инструкция</b> · {ROLE_NAMES.get(role, '')}"]
    parts.append("📋 <b>Заявки</b>\n"
                 "Нажмите «Одобрить» или «Отклонить», затем напишите комментарий или нажмите «Пропустить». "
                 "Пока вы пишете, заявка закреплена за вами, коллеги её не возьмут. Решение видят все.")
    parts.append("🧾 <b>Досье и проверки</b>\n"
                 "Возраст аккаунта Telegram (примерно, ±3 месяца), фото, username, прошлые заявки, аккаунт на сервере, "
                 "страна, другие аккаунты с того же IP.\n"
                 "Проверки те же, по которым решает автопринятие:\n"
                 "🔴 стоп: бан или мут когда-либо, твинк, блок в боте, брань и символика, раньше отклоняли, "
                 "Telegram моложе 2 месяцев\n"
                 "🟡 мелочь: нет аватарки, нет username, Telegram моложе года, есть комментарий, 6+ цифр в нике\n"
                 "✅ всё чисто")
    parts.append("🤖 <b>Автопринятие</b>\n"
                 "В заявке видно, примет ли её бот сам и когда: 🟢 через час, 🟡 через 12 ч, 🟠 через сутки и больше, "
                 "✋ только вручную. Принять или отклонить раньше можно как обычно.")
    if can(uid, 'messages'):
        parts.append("💬 <b>Сообщения</b>\n"
                     "«Ответить» открывает диалог: игрок видит «Администрация», ваше имя ему не показывается. "
                     "«Закрыть без ответа» убирает обращение из непрочитанных.")
    if can(uid, 'block'):
        parts.append("🚫 <b>Блокировка в боте</b>\nКнопка «Заблокировать» или /block &lt;ID&gt; &lt;причина&gt;, снять: /unblock &lt;ID&gt;.")
    parts.append("👤 <b>Посмотреть как игрок</b>\n"
                 "Бот выглядит как у обычного игрока. Заявки оттуда тестовые и на сервере не регистрируются. "
                 "Вернуться: «🛡 Вернуться в админку» или /admin.")
    if can(uid, 'journal'):
        parts.append("📒 <b>Журнал</b>\nВсе действия команды, бота и игроков. Фильтр по админу и по игроку.")
    if can(uid, 'staff'):
        parts.append("👥 <b>Команда</b>\nВыдать доступ по Telegram ID (человек узнаёт его командой /id), сменить роль, снять доступ.")
    if can(uid, 'controls'):
        parts.append("⚙️ <b>Автопринятие, рейд-режим, словарь</b>\n«Управление и настройки» → «Автопринятие и рейды».")
    return "\n\n".join(parts)

# ---------- Журнал ----------
JOURNAL_PER_PAGE = 8

def resolve_player(query):
    """Telegram ID игрока по нику или ID: из заявок, истории и журнала."""
    q = query.strip()
    if q.isdigit():
        return int(q)
    ql = q.lower()
    for app in pending.values():
        if app.get('nick', '').lower() == ql:
            return int(app['user_id'])
    for row in reversed(read_approved_csv()):
        if len(row) > 3 and row[3].lower() == ql and row[2].isdigit():
            return int(row[2])
    rows = db_exec("SELECT target_id FROM audit WHERE LOWER(target_nick)=? AND target_id IS NOT NULL ORDER BY id DESC LIMIT 1",
                   (ql,), fetch=True)
    return rows[0][0] if rows else None

def _journal_line(viewer, ts, actor_id, actor_name, actor_role, action, target_id, target_nick, details):
    when = fmt_time(ts, viewer, '%d.%m %H:%M')
    if actor_role == 'system':
        who = f"🤖 {escape_html(actor_name)}" if actor_name and actor_name != 'бот' else "🤖 Бот"
    elif actor_role == 'player':
        who = "👤 Игрок"
    else:
        who = f"🛡 {escape_html(actor_name or '')}"
    what = ACTION_NAMES.get(action, action)
    target = ""
    if target_id and not (actor_role == 'player' and actor_id == target_id and not target_nick):
        target = f" · <code>{escape_html(target_nick)}</code>" if target_nick else ""
        target += f" (ID {target_id})"
    line = f"<b>{when}</b> {who}\n{what}{target}"
    if details:
        d = details if len(details) <= 160 else details[:160] + '…'
        line += f"\n   <i>{escape_html(d)}</i>"
    return line

def show_journal(chat_id, mode, value, page, edit_message=None):
    """mode: a — все действия, s — действия члена команды value, p — всё по игроку value."""
    where, params, title = "", (), "все действия"
    if mode == 's':
        where, params = "WHERE actor_id=?", (value,)
        title = f"действия: {escape_html(staff_name(value) if value in staff else (db_exec('SELECT actor_name FROM audit WHERE actor_id=? ORDER BY id DESC LIMIT 1', (value,), fetch=True) or [['ID ' + str(value)]])[0][0])}"
    elif mode == 'p':
        where, params = "WHERE target_id=? OR actor_id=?", (value, value)
        nick = next((r[3] for r in reversed(read_approved_csv()) if len(r) > 3 and r[2] == str(value)), '')
        title = f"игрок {escape_html(nick) + ' ' if nick else ''}(ID {value})"
    try:
        total = db_exec(f"SELECT COUNT(*) FROM audit {where}", params, fetch=True)[0][0]
        pages = max(1, (total + JOURNAL_PER_PAGE - 1) // JOURNAL_PER_PAGE)
        page = max(0, min(page, pages - 1))
        rows = db_exec(f"SELECT ts, actor_id, actor_name, actor_role, action, target_id, target_nick, details FROM audit {where} "
                       f"ORDER BY id DESC LIMIT ? OFFSET ?", params + (JOURNAL_PER_PAGE, page * JOURNAL_PER_PAGE), fetch=True)
    except Exception as e:
        log_error(e)
        safe_send(chat_id, f"⚠️ Не удалось прочитать журнал: {escape_html(e)}", parse_mode='HTML')
        return
    head = f"📒 <b>Журнал</b> · {title}\nЗаписей: {total}, страница {page + 1} из {pages}, новые сверху"
    body = "\n\n".join(_journal_line(chat_id, *r) for r in rows) if rows else "<i>Записей пока нет.</i>"
    text = f"{head}\n\n{body}"
    if len(text) > TG_MAX_LEN:
        text = text[:TG_MAX_LEN - 1] + '…'
    B = types.InlineKeyboardButton
    markup = types.InlineKeyboardMarkup()
    nav = []
    if page > 0:
        nav.append(B("◀️ Новее", callback_data=f"jr_{mode}_{value}_{page - 1}"))
    if page < pages - 1:
        nav.append(B("Старее ▶️", callback_data=f"jr_{mode}_{value}_{page + 1}"))
    if nav:
        markup.row(*nav)
    markup.row(B("👥 По админу", callback_data="jr_pick"), B("🔍 По игроку", callback_data="jr_ask"))
    row = []
    if mode != 'a':
        row.append(B("📒 Все действия", callback_data="jr_a_0_0"))
    if mode == 'p' and can(chat_id, 'messages'):
        row.append(B("👤 Профиль", callback_data=f"user_profile_{value}"))
    if mode == 's' and value in staff and can(chat_id, 'staff') and value != ADMIN_ID:
        row.append(B("🛡 Карточка", callback_data=f"staff_card_{value}"))
    if row:
        markup.row(*row)
    markup.row(B("🏠 Меню", callback_data="admin_back"))
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def show_journal_staff_pick(chat_id, edit_message):
    """Выбор члена команды для фильтра журнала (и тех, у кого доступ уже сняли)."""
    people = {a: s['name'] for a, s in staff.items()}
    for actor_id, name in db_exec("SELECT DISTINCT actor_id, actor_name FROM audit WHERE actor_role IN ('owner','admin','helper')", fetch=True):
        people.setdefault(actor_id, f"{name} (доступ снят)")
    markup = types.InlineKeyboardMarkup()
    for actor_id, name in sorted(people.items(), key=lambda x: x[1].lower()):
        markup.row(types.InlineKeyboardButton(f"🛡 {name}", callback_data=f"jr_s_{actor_id}_0"))
    markup.row(types.InlineKeyboardButton("🔙 Журнал", callback_data="jr_a_0_0"))
    edit_message_safe(chat_id, edit_message.message_id, "📒 Чьи действия показать?", reply_markup=markup)

# ---------- Команда ----------
def show_staff_list(chat_id, edit_message=None):
    B = types.InlineKeyboardButton
    groups = {ROLE_OWNER: [], ROLE_ADMIN: [], ROLE_HELPER: []}
    for a, s in staff.items():
        groups.setdefault(s['role'], []).append((a, s['name']))
    lines = ["👥 <b>Команда</b>\n"]
    lines.append("👑 Владелец: " + ", ".join(escape_html(n) for _, n in groups[ROLE_OWNER]))
    lines.append("🛡 Админы: " + (", ".join(escape_html(n) for _, n in groups[ROLE_ADMIN]) or "—"))
    lines.append("🤝 Помощники: " + (", ".join(escape_html(n) for _, n in groups[ROLE_HELPER]) or "—"))
    lines.append("\n<b>Что может роль</b>\n"
                 "• Админ: заявки, сообщения, блокировки в боте, статистика, поиск\n"
                 "• Помощник: только заявки и поиск\n"
                 "• Журнал, команда и опасные кнопки есть только у владельца")
    markup = types.InlineKeyboardMarkup()
    for role in (ROLE_ADMIN, ROLE_HELPER):
        for a, n in sorted(groups[role], key=lambda x: x[1].lower()):
            markup.row(B(f"{'🛡' if role == ROLE_ADMIN else '🤝'} {n}", callback_data=f"staff_card_{a}"))
    markup.row(B("➕ Добавить", callback_data="staff_add"))
    markup.row(B("🔙 Меню", callback_data="admin_back"))
    text = "\n".join(lines)
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def show_staff_card(chat_id, member, edit_message=None):
    if member not in staff:
        show_staff_list(chat_id, edit_message=edit_message)
        return
    B = types.InlineKeyboardButton
    s = staff[member]
    info = db_exec("SELECT added_by, added_at FROM staff WHERE tg_id=?", (member,), fetch=True)
    stats = db_exec("SELECT COUNT(*), MAX(ts), SUM(action='approved'), SUM(action='rejected') FROM audit WHERE actor_id=?",
                    (member,), fetch=True)[0]
    lines = [f"🛡 <b>{escape_html(s['name'])}</b>",
             f"Роль: <b>{ROLE_NAMES.get(s['role'], s['role'])}</b>",
             f"TG ID: <code>{member}</code>"]
    if info and info[0][1]:
        lines.append(f"Добавлен: {fmt_time(info[0][1], chat_id)}, выдал: {escape_html(staff_name(info[0][0]))}")
    lines.append(f"\nДействий в журнале: {stats[0]}, одобрил: {stats[2] or 0}, отклонил: {stats[3] or 0}")
    if stats[1]:
        lines.append(f"Последнее действие: {fmt_time(stats[1], chat_id)}")
    if member in dialogs:
        lines.append(f"💬 Сейчас в диалоге с {escape_html(get_user_label(dialogs[member]))}")
    markup = types.InlineKeyboardMarkup()
    if s['role'] == ROLE_ADMIN:
        markup.row(B("🤝 Сделать помощником", callback_data=f"staff_role_{member}_{ROLE_HELPER}"))
    elif s['role'] == ROLE_HELPER:
        markup.row(B("🛡 Сделать админом", callback_data=f"staff_role_{member}_{ROLE_ADMIN}"))
    markup.row(B("📒 Его действия", callback_data=f"jr_s_{member}_0"),
               B("🗑 Снять доступ", callback_data=f"staff_del_{member}"))
    markup.row(B("🔙 К команде", callback_data="staff_list"))
    text = "\n".join(lines)
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def show_staff_add_role(chat_id, new_id):
    if new_id in staff:
        safe_send(chat_id, "Этот человек уже в команде.")
        show_staff_card(chat_id, new_id)
        return
    name = tg_display_name(new_id)
    warn = ""
    if name == f"ID {new_id}":
        warn = "\n\n⚠️ Бот не знает этого человека: пусть сначала напишет боту /start, иначе бот не сможет присылать ему уведомления."
    if new_id in blocked_users:
        warn += "\n\n⚠️ Он заблокирован в боте. При выдаче доступа блокировка снимется."
    markup = types.InlineKeyboardMarkup()
    markup.row(types.InlineKeyboardButton("🛡 Админ", callback_data=f"staff_new_{new_id}_{ROLE_ADMIN}"),
               types.InlineKeyboardButton("🤝 Помощник", callback_data=f"staff_new_{new_id}_{ROLE_HELPER}"))
    markup.row(types.InlineKeyboardButton("❌ Отмена", callback_data="staff_list"))
    safe_send(chat_id, f"➕ Выдать доступ: <b>{escape_html(name)}</b> (ID <code>{new_id}</code>)\nВыберите роль:{warn}",
              parse_mode='HTML', reply_markup=markup)

# ---------- Справочник "О сервере" ----------

# Тексты справочника на трёх языках: tcbot/i18n.py (HANDBOOK)
def handbook_index_markup(chat_id):
    markup = types.InlineKeyboardMarkup(row_width=2)
    buttons = []
    for key in i18n.CHAPTER_ORDER:
        title, _ = i18n.chapter(lang_of(chat_id), key)
        buttons.append(types.InlineKeyboardButton(f"{i18n.CHAPTER_EMOJI[key]} {title}", callback_data=f"hb_{key}"))
    markup.add(*buttons)
    markup.add(types.InlineKeyboardButton(tr(chat_id, 'btn_main_menu'), callback_data="user_main_menu"))
    return markup

def handbook_chapter_markup(chat_id):
    markup = types.InlineKeyboardMarkup()
    markup.add(types.InlineKeyboardButton(tr(chat_id, 'btn_hb_back'), callback_data="hb_index"))
    markup.add(types.InlineKeyboardButton(tr(chat_id, 'btn_main_menu'), callback_data="user_main_menu"))
    return markup

def show_handbook_index(chat_id, edit_message=None):
    text = tr(chat_id, 'handbook_index')
    markup = handbook_index_markup(chat_id)
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def show_handbook_chapter(chat_id, chapter_key, edit_message=None):
    if chapter_key not in i18n.CHAPTER_ORDER:
        return
    _, text = i18n.chapter(lang_of(chat_id), chapter_key)
    markup = handbook_chapter_markup(chat_id)
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)


# ---------- Автопринятие заявок и рейд-режим (правила — tcbot/autoaccept.py) ----------
SUBSCRIBE_CHAT = os.environ.get('SUBSCRIBE_CHAT', '@totemcraftnet')
SUBSCRIBE_URL = 'https://t.me/' + SUBSCRIBE_CHAT.lstrip('@')

def group_member(uid):
    """Подписан ли игрок на группу: True, False или None, если проверить нельзя (бот не админ, сбой Telegram)."""
    try:
        return bot.get_chat_member(SUBSCRIBE_CHAT, uid).status in ('member', 'administrator', 'creator')
    except Exception as e:
        log_warning(f"не удалось проверить подписку на {SUBSCRIBE_CHAT}: {e}")
        return None
RAID_DURATION_MIN = 60
decision_lock = threading.RLock()   # одна заявка не может быть решена дважды (админ и автомат одновременно)

def auto_enabled():
    return bool(storage.setting('auto_enabled', False))

def owner_words():
    return storage.setting('bad_words', []) or []

def raid_active():
    if storage.setting('raid_manual', False):
        return True
    until = storage.setting('raid_until')
    return bool(until and timeutil.parse(until) > timeutil.now_utc())

def raid_status_text(viewer=None):
    if storage.setting('raid_manual', False):
        return "🔴 включён вручную\n   Автопринятие на паузе, пока не выключите"
    until = storage.setting('raid_until')
    if until and timeutil.parse(until) > timeutil.now_utc():
        return f"🔴 активен до {fmt_time(until, viewer, '%H:%M')}\n   Автопринятие на паузе"
    if storage.setting('raid_auto', True):
        return f"👀 слежу\n   Включится сам на час, если за час придёт {RAID_COUNT}+ заявок от совсем новых аккаунтов"
    return "⚪ сам не включается\n   При рейде бот только предупредит команду"

def set_raid(active, actor=None, reason=''):
    """Включить рейд-режим (на RAID_DURATION_MIN минут, или вручную до выключения) или выключить."""
    if active:
        if actor is None:
            storage.set_setting('raid_until', (timeutil.now_utc() + timedelta(minutes=RAID_DURATION_MIN)).isoformat(timespec='seconds'))
        else:
            storage.set_setting('raid_manual', True)
        audit(actor, 'raid_on', details=reason)
        who = f"сам, на {RAID_DURATION_MIN} мин" if actor is None else f"вручную · {escape_html(staff_name(actor))}"
        text = (f"🛡 <b>Рейд-режим включён</b> ({who})\n"
                + (f"{escape_html(reason)}\n" if reason else "")
                + "\nАвтопринятие на паузе. Заявки можно решать вручную как обычно.")
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("⚪ Выключить рейд-режим", callback_data="raid_off"))
        for aid in set(staff_with('apps')) | set(staff_with('controls')):
            notify_staff(None, text, reply_markup=markup if aid in staff_with('controls') else None, only=[aid])
        post_discord({"embeds": [{"title": "🛡 Рейд-режим включён", "color": 0xff0000,
                                  "description": reason or f"Включил: {staff_name(actor)}", "timestamp": timeutil.now_iso()}]})
    else:
        storage.set_setting('raid_manual', False)
        storage.set_setting('raid_until', None)
        audit(actor, 'raid_off')
        notify_staff('apps', "🛡 <b>Рейд-режим выключен</b> (" + (f"вручную · {escape_html(staff_name(actor))}" if actor else "время вышло")
                     + ")\nАвтопринятие снова работает, если включено.")
        post_discord({"embeds": [{"title": "🛡 Рейд-режим выключен", "color": 0x2ecc71, "timestamp": timeutil.now_iso()}]})

def auto_facts(uid, app):
    """Факты о заявке для правил автопринятия."""
    uid = int(uid)
    nick = app.get('nick', '')
    nicks = name_variants([n for n in [nick] + [n for n in previous_nicks(uid) if n.lower() != nick.lower()] if n])
    f = {'nick': nick, 'comment': app.get('comment', ''), 'blocked': uid in blocked_users,
         'subscribed': bool(app.get('subscribed'))}
    tg = app.get('tg') or {}
    if 'photo' in tg:
        f['has_photo'] = tg['photo']
    if 'username' in tg:
        f['has_username'] = tg['username']
    try:
        f['tg_age_days'] = (date.today() - tgage.estimate(uid, _frontier()['anchors'])).days
    except Exception as e:
        log_error(e)
    words = owner_words()
    f['nick_taken'] = nick_taken(nick)
    f['bad_nick'] = badwords.find(nick, words)
    f['bad_password'] = badwords.find(app.get('password', ''), words)
    f['bad_comment'] = badwords.find(app.get('comment', ''), words)
    # Твинк определяется только по Telegram ID: тот же человек уже получил аккаунт.
    # По IP не смотрим: через обратный прокси в России у разных игроков один IP.
    f['approved_before'] = [r[0] for r in storage.query(
        "SELECT nick FROM applications WHERE tg_id=? AND status='Одобрено'", (uid,))]
    f['rejected_before'] = storage.query("SELECT COUNT(*) FROM applications WHERE tg_id=? AND status='Отклонено'", (uid,))[0][0]
    found, past, errors = bans.find(nicks)
    banned_who = {it['who'].lower() for it in found if 'бан' in it['kind']}
    f['approved_before_banned'] = [n for n in f['approved_before']
                                   if any(v.lower() in banned_who for v in name_variants([n]))]
    # бан прошлого аккаунта уже назван в строке про твинка, второй раз его не пишем
    twin_names = {v.lower() for v in name_variants(f['approved_before_banned'])}
    f['bans'] = ([f"{it['who']} ({it['kind']})" for it in found
                  if ('бан' in it['kind'] or 'мут' in it['kind']) and it['who'].lower() not in twin_names]
                 # в карточке коротко: подробности (причина, кто выдал, когда) показывает «Подробнее»
                 + [f"раньше {it['kind']} на нике {it['who']}, " + ('истёк' if it.get('expired') else 'снят')
                    for it in past if 'бан' in it['kind'] or 'мут' in it['kind']])
    if errors:
        f['bans'].append("не удалось проверить: " + "; ".join(errors))  # не прочитали баны — не рискуем
    return f

def schedule_auto(uid, app, keep_due=False):
    """Считает вердикт автомата и записывает его в заявку. keep_due — не сдвигать уже назначенное время."""
    try:
        v = autoaccept.decide(auto_facts(uid, app))
    except Exception as e:
        log_error(e)
        v = {'manual': True, 'stop': [f"не удалось проверить заявку: {e}"], 'minor': [], 'delay': None, 'icon': '✋'}
    old = app.get('auto') or {}
    due = None
    if not v['manual']:
        due = (timeutil.parse(app.get('date')) + v['delay']).isoformat(timespec='seconds')
        if keep_due and old.get('due'):
            due = min(due, old['due'])
    app['auto'] = {'manual': v['manual'], 'stop': v['stop'], 'minor': v['minor'], 'icon': v['icon'], 'due': due,
                   'delay': autoaccept.delay_text(v['delay']) if v['delay'] else None}
    if not v['manual'] and old.get('limit_wait'):
        app['auto']['limit_wait'] = True  # перепроверка не должна сбрасывать очередь лимита
    if str(uid) in pending:
        pending[str(uid)] = app
    return app['auto']

def auto_line(app, viewer=None, html=True):
    """Строка вердикта для карточки, уведомления и Discord (игрок её не видит)."""
    a = (app or {}).get('auto')
    if not a:
        return ""
    b = (lambda x: f"<b>{x}</b>") if html else (lambda x: x)
    if not html:  # для Discord: итог, под ним причины списком
        if a['manual']:
            return "\n".join(["только вручную"] + [f"• {r}" for r in a['stop']])
        return "\n".join([f"примет сам через {a['delay']}"] + [f"• {r}" for r in a['minor']])
    if a['manual']:
        return f"✋ {b('Автопринятие: нет, решение вручную')}"
    due_txt = when(a['due'], viewer)
    head = f"{a['icon']} {b('Автопринятие через ' + a['delay'])} · {due_txt}"
    # мелочи уже перечислены в «Проверках» над вердиктом, здесь только подписка
    details = "\n   ⚡ подписан на группу" if (app or {}).get('subscribed') else ""
    note = ""
    if not auto_enabled():
        note = "\n   ⏸ <i>автопринятие выключено в настройках</i>"
    elif raid_active():
        note = "\n   🛡 <i>ждёт окончания рейд-режима</i>"
    elif a.get('limit_wait'):
        note = f"\n   ⏳ <i>ждёт лимита, продолжит примерно в {fmt_time(auto_limit_free_at(), viewer, '%H:%M')}</i>"
    return f"{head}{details}{note}"

def auto_counts():
    now = timeutil.now_utc()
    hour = (now - timedelta(hours=1)).isoformat(timespec='seconds')
    day = (now - timedelta(days=1)).isoformat(timespec='seconds')
    rows = storage.query("SELECT SUM(ts >= ?), SUM(ts >= ?) FROM audit WHERE actor_role='system' AND action='approved'",
                         (hour, day))[0]
    return rows[0] or 0, rows[1] or 0

def auto_limit_free_at():
    """Когда освободится место в лимите (UTC ISO): самое раннее автопринятие в окне + час или сутки."""
    now = timeutil.now_utc()
    hour, day = auto_counts()
    candidates = []
    if hour >= autoaccept.LIMIT_HOUR:
        first = storage.query("SELECT MIN(ts) FROM audit WHERE actor_role='system' AND action='approved' AND ts >= ?",
                              ((now - timedelta(hours=1)).isoformat(timespec='seconds'),))[0][0]
        if first:
            candidates.append(timeutil.parse(first) + timedelta(hours=1))
    if day >= autoaccept.LIMIT_DAY:
        first = storage.query("SELECT MIN(ts) FROM audit WHERE actor_role='system' AND action='approved' AND ts >= ?",
                              ((now - timedelta(days=1)).isoformat(timespec='seconds'),))[0][0]
        if first:
            candidates.append(timeutil.parse(first) + timedelta(days=1))
    return max(candidates).isoformat(timespec='seconds') if candidates else timeutil.now_iso()

def auto_job():
    """Каждую минуту: рейд-режим по времени и автопринятие подошедших заявок (с перепроверкой)."""
    try:
        until = storage.setting('raid_until')
        if until and timeutil.parse(until) <= timeutil.now_utc():
            set_raid(False)
        if not auto_enabled() or raid_active():
            return
        now = timeutil.now_utc()
        queue = sorted((a['auto']['due'], k) for k, a in pending.items()
                       if a.get('auto') and not a['auto'].get('manual') and a['auto'].get('due'))
        for due, key in queue:
            if timeutil.parse(due) > now:
                break
            if key in app_claims:
                if time.time() - app_claim_times.get(key, 0) < APP_CLAIM_TTL:
                    continue  # сейчас решает админ
                app_claims.pop(key, None)  # админ начал и бросил: заявка не должна зависнуть
            app = pending.get(key)
            if not app:
                continue
            verdict = schedule_auto(int(key), app, keep_due=True)  # перепроверка: вдруг появился бан и т.п.
            if verdict['manual']:
                notify_staff('apps', f"✋ Автомат не принял <code>{escape_html(app.get('nick', ''))}</code>, решите вручную:\n"
                                     + "\n".join(f"• {escape_html(r)}" for r in verdict['stop']),
                             reply_markup=types.InlineKeyboardMarkup().add(
                                 types.InlineKeyboardButton("📋 Открыть заявку", callback_data=f"pending_goto_{key}")))
                continue
            hour, day = auto_counts()
            if hour >= autoaccept.LIMIT_HOUR or day >= autoaccept.LIMIT_DAY:
                # Лимит: подошедшие заявки ждут и примутся сами, когда лимит освободится (админы могут решить раньше)
                waiting = [k for d, k in queue if timeutil.parse(d) <= now and k in pending]
                for k in waiting:
                    a = pending[k]
                    if not a['auto'].get('limit_wait'):
                        a['auto']['limit_wait'] = True
                        pending[k] = a
                last = storage.setting('auto_limit_alert_at')
                if not last or now - timeutil.parse(last) > timedelta(hours=1):
                    storage.set_setting('auto_limit_alert_at', timeutil.now_iso())
                    free_at = auto_limit_free_at()
                    audit(None, 'auto_limit', details=f"за час {hour}, за сутки {day}, ждут {len(waiting)}")
                    notify_staff('apps', f"🤖 <b>Автомат упёрся в лимит</b>: за час {hour} из {autoaccept.LIMIT_HOUR}, "
                                         f"за сутки {day} из {autoaccept.LIMIT_DAY}. Похоже на наплыв заявок.\n"
                                         f"Ждут автопринятия: {len(waiting)}. Продолжу сам примерно в "
                                         f"{fmt_time(free_at, None, '%H:%M')} (МСК). Их можно принять и вручную, "
                                         f"ничего не заморожено и не отклонено.")
                    post_discord({"embeds": [{"title": "🤖 Автопринятие упёрлось в лимит", "color": 0xffaa00,
                                              "description": f"За час {hour}, за сутки {day}. Ждут: {len(waiting)}. "
                                                             f"Продолжит сам, когда лимит освободится.",
                                              "timestamp": timeutil.now_iso()}]})
                break
            desc = f"{app['auto']['icon']} {', '.join(app['auto']['minor']) or 'мелочей нет'}, срок {app['auto']['delay']}"
            if app['auto'].get('limit_wait'):
                desc += ", ждала лимита"
            process_admin_decision('approve', key, '', {'actor': None, 'auto_desc': desc})
    except Exception as e:
        log_error(e)

def show_auto_settings(chat_id, edit_message=None):
    B = types.InlineKeyboardButton
    enabled = auto_enabled()
    hour, day = auto_counts()
    waiting = [a for a in pending.values() if (a.get('auto') or {}).get('due') and not a['auto'].get('manual')]
    manual = [a for a in pending.values() if (a.get('auto') or {}).get('manual')]
    nearest = min((a['auto']['due'] for a in waiting), default=None)
    limit_wait = sum(1 for a in waiting if a['auto'].get('limit_wait'))
    lines = [f"🤖 <b>Автопринятие</b> · {'✅ включено' if enabled else '⛔ выключено'}",
             "",
             "📊 <b>Сейчас</b>",
             f"   Принято за час: <b>{hour}</b> из {autoaccept.LIMIT_HOUR} · за сутки: <b>{day}</b> из {autoaccept.LIMIT_DAY}",
             f"   Ждут автопринятия: <b>{len(waiting)}</b>" + (f" · ближайшая в {fmt_time(nearest, chat_id, '%d.%m %H:%M')}" if nearest else ""),
             *([f"   ⏳ Ждут лимита: <b>{limit_wait}</b> · продолжу примерно в {fmt_time(auto_limit_free_at(), chat_id, '%H:%M')}"]
               if limit_wait else []),
             f"   Только вручную: <b>{len(manual)}</b>",
             "",
             f"🛡 <b>Рейд-режим</b> · {raid_status_text(chat_id)}",
             "",
             "⏱ <b>Сроки</b>",
             "   ⚡ 5 мин: без мелочей и подписан на группу",
             "   🟢 1 ч: без мелочей",
             "   🟡 12 ч: одна мелочь",
             "   🟠 24 ч: две мелочи · 48 ч: три и больше",
             "",
             "🔸 <b>Мелочи</b>: нет аватарки, нет username, Telegram моложе года, есть комментарий, 6+ цифр в нике",
             "✋ <b>Только вручную</b>: бан или мут когда-либо, твинк, блок в боте, брань и символика, раньше отклоняли, "
             "Telegram моложе 2 месяцев",
             "",
             f"📖 Словарь: встроенный + своих слов {len(owner_words())}",
             "<i>Перед принятием бот всё перепроверяет. Игрок ничего этого не видит.</i>"]
    markup = types.InlineKeyboardMarkup()
    markup.row(B("⛔ Выключить автопринятие" if enabled else "✅ Включить автопринятие", callback_data="auto_toggle"))
    raid_auto = storage.setting('raid_auto', True)
    markup.row(B("⚪ Выключить рейд" if raid_active() else "🔴 Включить рейд", callback_data="raid_off" if raid_active() else "raid_on"),
               B(("✅" if raid_auto else "⬜") + " Рейд сам", callback_data="raid_auto_toggle"))
    markup.row(B(f"📖 Свои слова ({len(owner_words())})", callback_data="words_list"),
               B("🔙 Назад", callback_data="admin_menu_controls"))
    text = "\n".join(lines)
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

def show_words(chat_id, edit_message=None):
    B = types.InlineKeyboardButton
    words = owner_words()
    text = (f"📖 <b>Свои слова</b> · {len(words)}\n"
            "<i>Ищутся в нике, пароле и комментарии вместе со встроенным словарём: мат, оскорбления, символика, политика.</i>\n\n"
            + (" · ".join(f"<code>{escape_html(w)}</code>" for w in words) + "\n\nЧтобы убрать слово, нажмите ✖ рядом с ним."
               if words else "Своих слов пока нет."))
    markup = types.InlineKeyboardMarkup(row_width=3)
    markup.add(*[B(f"✖ {w}", callback_data=f"words_del_{i}") for i, w in enumerate(words[:60])])
    markup.row(B("➕ Добавить слово", callback_data="words_add"))
    markup.row(B("🔙 Назад", callback_data="auto_menu"))
    if edit_message:
        edit_message_safe(chat_id, edit_message.message_id, text, parse_mode='HTML', reply_markup=markup)
    else:
        safe_send(chat_id, text, parse_mode='HTML', reply_markup=markup)

# ---------- Страховка обработчиков ----------
SLOW_HANDLER_SEC = 5

def guarded(handler):
    """Ошибка в обработчике не должна оставлять кнопку «крутиться» и теряться молча:
    нажавший получает понятный ответ, ошибка — в журнал."""
    def wrapper(obj):
        # Бот работает только в личке. В группе (например, @totemcraftnet, где он админ ради проверки подписки)
        # он видит все сообщения — на них не отвечаем, иначе бот шлёт меню в общий чат.
        chat = getattr(obj, 'chat', None) or getattr(getattr(obj, 'message', None), 'chat', None)
        if chat is not None and chat.type != 'private':
            if hasattr(obj, 'data'):
                try:
                    answer_cb(obj.id)
                except Exception:
                    pass
            else:
                log_group_message(obj)
                group_guard(obj)  # спам, реклама, политика: удаляет и мутит, больше в группу ничего не пишет
            return None
        started = time.time()
        try:
            return handler(obj)
        except Exception as e:
            is_call = hasattr(obj, 'data') and hasattr(obj, 'message')
            if is_call and isinstance(e, (ValueError, IndexError)):
                # Испорченные данные кнопки (старая кнопка или изменённый клиент): не ошибка бота
                log_warning(f"некорректная кнопка {obj.data!r} от {obj.from_user.id}: {e}")
            else:
                log_error(e)
            try:
                if is_call:
                    answer_cb(obj.id, tr(obj.from_user.id, 'btn_outdated'), show_alert=True)
                else:
                    safe_send(obj.chat.id, tr(obj.chat.id, 'something_wrong'))
            except Exception:
                pass
        finally:
            spent = time.time() - started
            if spent > SLOW_HANDLER_SEC:
                # чтобы было видно, какое действие тормозит очередь нажатий
                # текст сообщения не пишем: там может быть пароль из анкеты
                what = getattr(obj, 'data', None) or 'сообщение'
                log_warning(f"медленно: {handler.__name__} «{what}» {spent:.1f} с")
    wrapper.__name__ = handler.__name__
    wrapper.__doc__ = handler.__doc__
    return wrapper

# ---------- Журнал групп ----------
GROUP_LOG_KEEP_DAYS = 60

def log_group_message(m):
    """Сообщение из группы в group_log, чтобы администрация (и Claude) могла прочитать общий чат.
    Бот в группе ничего не отправляет: эта функция только пишет в базу."""
    try:
        u = m.from_user
        name = " ".join(x for x in (getattr(u, 'first_name', None), getattr(u, 'last_name', None)) if x) if u else ''
        photo = m.photo[-1].file_id if getattr(m, 'photo', None) else None
        reply = m.reply_to_message.message_id if getattr(m, 'reply_to_message', None) else None
        storage.execute("INSERT INTO group_log (ts, chat_id, chat_title, message_id, from_id, from_name, from_username, "
                        "reply_to, text, photo) VALUES (?,?,?,?,?,?,?,?,?,?)",
                        (timeutil.now_iso(), m.chat.id, getattr(m.chat, 'title', None), m.message_id,
                         u.id if u else None, name, getattr(u, 'username', None) if u else None, reply,
                         (m.text or m.caption or '')[:4000], photo))
    except Exception as e:
        log_error(e)

def group_log_cleanup():
    try:
        border = (timeutil.now_utc() - timedelta(days=GROUP_LOG_KEEP_DAYS)).isoformat(timespec="seconds")
        storage.execute("DELETE FROM group_log WHERE ts < ?", (border,))
    except Exception as e:
        log_error(e)

# ---------- Защита группы ----------
# Те же правила, что в боте Discord (tcbot/guard.py, tcbot/lexicon.py), сроки по слову владельца: реклама и лозунги
# мут на месяц, продажа запрещённого и призывы к ненависти бан. Сомнительное только показывает команде.
GROUP_GUARD_ON = os.getenv('GROUP_GUARD', '1') == '1' and guard is not None
GROUP_WHY = {'invite': 'реклама запрещена', 'promo': 'реклама запрещена', 'politics': 'политика запрещена', 'nazi': 'нацистские отсылки запрещены', 'family': 'оскорбление родных запрещено', 'flood': 'флуд запрещён',
             'same': 'спам запрещён', 'scam': 'мошеннические ссылки запрещены', 'porn': 'такие ссылки запрещены',
             'mentions': 'массовые упоминания запрещены'}
group_rules = guard.Guard({'MWeUjNWJG3'}, ad_mute=guard.MONTH, telegram=True) if guard else None
_group_lock = threading.Lock()
_group_punished = {}       # tg_id -> до какого времени удаляем опоздавшие сообщения
_group_admins = (0, set())

def group_admin_ids():
    """Админы группы, список обновляется раз в час."""
    global _group_admins
    if time.time() - _group_admins[0] > 3600:
        try:
            _group_admins = (time.time(), {a.user.id for a in bot.get_chat_administrators(group_chat_id())})
        except Exception as e:
            log_warning(f"админы группы не прочитаны: {e}")
            _group_admins = (time.time() - 3300, _group_admins[1])
    return _group_admins[1]

def is_our_group(chat):
    """Наша ли это группа: по адресу из самого сообщения, без запроса к Telegram."""
    if _group_chat_id is not None:
        return chat.id == _group_chat_id
    return f"@{getattr(chat, 'username', None) or ''}".lower() == SUBSCRIBE_CHAT.lower()

def group_message_text(m):
    """Текст вместе со спрятанными ссылками: в словах («кликабельно») и в кнопках под постом."""
    links = [e.url for e in (m.entities or []) + (m.caption_entities or []) if e.type == 'text_link' and e.url]
    for line in (m.reply_markup.keyboard if getattr(m, 'reply_markup', None) else []):
        links += [b.url for b in line if getattr(b, 'url', None)]
    text = [m.text or m.caption or '']
    if getattr(m, 'poll', None):  # реклама бывает и в опросе
        text += [m.poll.question] + [o.text for o in m.poll.options]
    if getattr(m, 'quote', None) and m.quote.text:
        text.append(m.quote.text)
    return "\n".join(text + links).strip()

def group_guard(m, edited=False):
    """Проверка одного сообщения группы. Ошибка здесь не должна мешать остальной работе бота."""
    try:
        u, sender = m.from_user, getattr(m, 'sender_chat', None)
        if not GROUP_GUARD_ON or not is_our_group(m.chat) or u is None or getattr(m, 'is_automatic_forward', None):
            return
        if sender is not None and sender.id == m.chat.id:
            return  # админ пишет от имени группы
        if sender is None and (u.is_bot or u.id in staff or u.id in group_admin_ids()):
            return
        who_id = sender.id if sender is not None else u.id
        files = [f.file_unique_id for f in (m.photo[-1] if m.photo else None, m.document, m.video, m.animation, m.sticker, m.audio, m.voice) if f]
        known, first = storage.query("SELECT COUNT(*), MIN(ts) FROM group_log WHERE from_id=? AND message_id<>?", (who_id, m.message_id))[0]
        now = time.time()
        item = guard.Msg(id=m.message_id, channel=m.chat.id, author=who_id, ts=now, text=group_message_text(m),
                         mentions=len({e.user.id if e.type == 'text_mention' and e.user else (m.text or m.caption or '')[e.offset:e.offset + e.length]
                                       for e in (m.entities or []) + (m.caption_entities or []) if e.type in ('mention', 'text_mention')}),
                         files=tuple(files), joined=timeutil.parse(first).timestamp() if first else now, created=0, known=known,
                         pushed=bool(getattr(m, 'via_bot', None) or getattr(m, 'forward_origin', None)), edited=edited)
        with _group_lock:
            late = _group_punished.get(who_id, 0) > now
            verdict = None if late else group_rules.check(item)
            if verdict and verdict.level != guard.ALERT:
                _group_punished[who_id] = now + 60
                group_rules.forget(who_id)
        if late:
            bot.delete_message(m.chat.id, m.message_id)
        elif verdict:
            group_punish(m, who_id, sender, verdict, item.text)
    except Exception as e:
        log_error(e)

def group_punish(m, who_id, sender, verdict, text):
    chat, u, done, failed = m.chat.id, m.from_user, [], []
    name = sender.title if sender is not None else tg_name(u)
    if verdict.level != guard.ALERT:
        try:
            if sender is not None:  # пишет от имени канала: мута для каналов в Telegram нет
                bot.ban_chat_sender_chat(chat, who_id)
                done.append("канал больше не может писать в группу")
            elif verdict.level == guard.BAN:
                bot.ban_chat_member(chat, who_id)
                done.append("бан в группе")
            else:
                bot.restrict_chat_member(chat, who_id, until_date=int(time.time()) + verdict.mute, permissions=types.ChatPermissions(can_send_messages=False))
                done.append(f"мут {guard.term(verdict.mute)}")
        except Exception as e:
            failed.append(f"наказать не вышло: {e}"[:150])
        gone = 0
        for _, mid in verdict.delete or [(chat, m.message_id)]:
            try:
                bot.delete_message(chat, mid)
                gone += 1
            except Exception as e:
                log_warning(f"защита группы: {mid} не удалено: {e}")
        if gone:
            done.append(f"удалено сообщений: {gone}")
        if sender is None and verdict.level == guard.MUTE and not failed:
            mention = f"@{u.username}" if u.username else f'<a href="tg://user?id={u.id}">{escape_html(name)}</a>'
            safe_send(chat, f"{mention} выдан мут {guard.term(verdict.mute)}, {GROUP_WHY.get(verdict.rule, 'спам запрещён')}." + (' ' + verdict.note if verdict.note else ''), parse_mode='HTML')
        audit(None, 'group_ban' if verdict.level == guard.BAN else 'group_mute', who_id, player_nick(who_id) if sender is None else '',
              f"{verdict.reason}; {'; '.join(done + failed)}; текст: {text[:500]}")
    title = {guard.BAN: "🚫 Бот забанил в группе", guard.MUTE: "🔇 Бот выдал мут в группе", guard.ALERT: "👀 В группе подозрительно, посмотрите"}[verdict.level]
    lines = [f"<b>{title}</b>", f"Кто: {escape_html(name)}" + (f" @{u.username}" if sender is None and u.username else "") + f" (<code>{who_id}</code>)",
             f"Что не так: {escape_html(verdict.reason)}"]
    if text:
        lines.append(f"Текст: <i>{escape_html(text[:400])}</i>")
    if done or failed:
        lines.append("Сделано: " + escape_html('; '.join(done + failed)))
    else:
        lines.append(f"https://t.me/{SUBSCRIBE_CHAT.lstrip('@')}/{m.message_id}")
    markup = types.InlineKeyboardMarkup()
    if sender is None:
        acts = {guard.BAN: (('unban', "Разбанить"),), guard.MUTE: (('ban', "Забанить"), ('unmute', "Снять мут")),
                guard.ALERT: (('mute', "Удалить и мут на месяц"), ('ban', "Удалить и забанить"), ('ok', "Всё в порядке"))}[verdict.level]
        for act, label in acts:
            markup.add(types.InlineKeyboardButton(label, callback_data=f"gg_{act}_{who_id}_{m.message_id}"))
    notify_staff('block', "\n".join(lines), markup if sender is None else None, kind='group_guard', ref=f"{who_id}_{m.message_id}")

def group_guard_button(call, data, uid):
    """Кнопки под карточкой защиты группы."""
    if not can(uid, 'block'):
        answer_cb(call.id, "Недостаточно прав.", show_alert=True)
        return
    _, act, who, mid = data.split('_')
    chat, who = group_chat_id(), int(who)
    if act in ('mute', 'ban') and (who in staff or who in group_admin_ids()):
        answer_cb(call.id, "Это член команды, бот его не наказывает.", show_alert=True)
        return
    try:
        if act == 'mute':
            bot.restrict_chat_member(chat, who, until_date=int(time.time()) + guard.MONTH, permissions=types.ChatPermissions(can_send_messages=False))
        elif act == 'ban':
            bot.ban_chat_member(chat, who)
        elif act == 'unban':
            bot.unban_chat_member(chat, who, only_if_banned=True)
        elif act == 'unmute':
            bot.restrict_chat_member(chat, who, permissions=types.ChatPermissions(
                can_send_messages=True, can_send_audios=True, can_send_documents=True, can_send_photos=True, can_send_videos=True,
                can_send_video_notes=True, can_send_voice_notes=True, can_send_polls=True, can_send_other_messages=True, can_invite_users=True))
    except Exception as e:
        answer_cb(call.id, f"Не получилось: {e}"[:190], show_alert=True)
        return
    if act in ('mute', 'ban'):
        try:
            bot.delete_message(chat, int(mid))
        except Exception:
            pass  # уже удалено вместе с наказанием
    with _group_lock:
        _group_punished.pop(who, None)
        group_rules.forget(who)
    word = {'mute': "мут на месяц", 'ban': "бан в группе", 'unban': "разбанен", 'unmute': "мут снят", 'ok': "всё в порядке"}[act]
    answer_cb(call.id, word)
    if act != 'ok':
        audit(uid, f'group_{act}', who, player_nick(who))
    close_notices('group_guard', f"{who}_{mid}", f"<b>Решение: {word}</b> {{t}} · {escape_html(staff_name(uid))}")

@bot.edited_message_handler(content_types=['text', 'photo', 'video', 'document', 'animation'], func=lambda m: m.chat.type != 'private')
def group_edited(m):
    group_guard(m, edited=True)

@bot.message_handler(content_types=['document', 'voice', 'video', 'video_note', 'audio', 'sticker', 'animation', 'poll', 'contact', 'location'],
                     func=lambda m: m.chat.type != 'private')
def group_media(m):
    """Видео, файлы и стикеры в группе: журнал их не хранит, но реклама бывает и в подписи к видео."""
    group_guard(m)

@bot.message_handler(content_types=['new_chat_members'], func=lambda m: m.chat.type != 'private')
def group_joined(m):
    """Имя с лозунгом или рекламой и волна заходов: только показываем команде."""
    try:
        if not GROUP_GUARD_ON or not is_our_group(m.chat):
            return
        for u in m.new_chat_members or []:
            if u.is_bot:
                continue
            with _group_lock:
                wave = group_rules.join(time.time())
            hit = lexicon.check(tg_name(u))
            if hit and hit.level != lexicon.DOUBT:
                notify_staff('block', f"👀 <b>В группу зашёл человек с таким именем</b>\n{escape_html(tg_name(u))} (<code>{u.id}</code>): {escape_html(hit.reason)}")
            if wave:
                notify_staff('block', f"👀 <b>Похоже на налёт на группу</b>\nЗа 3 минуты зашли {wave} новых участников.")
    except Exception as e:
        log_error(e)

def tg_name(u):
    return " ".join(x for x in (u.first_name, u.last_name) if x) or f"ID {u.id}"

# ---------- Очередь ответов от Claude ----------
# Claude кладёт ответ в таблицу outbox (tcbot/outbox_cli.py на сервере), бот раз в 10 секунд отправляет.
# Игрок видит то же «Сообщение от администрации», что и от админов; в переписке и журнале подпись Claude.
OUTBOX_NAME = 'ИИ-ассистент'
OUTBOX_MAX_LEN = 3500

def outbox_refusal(tg_id, text, close=False):
    """Почему этот ответ отправлять нельзя, или None. Писать можно только в личку тому,
    кто сам писал боту: никаких групп, команды, заблокированных и чужих диалогов.
    Пустой текст с close — закрыть обращение молча (можно и у заблокированного)."""
    if tg_id <= 0:
        return "не личный чат (группа или канал)"
    if tg_id in staff:
        return "это член команды"
    if close and not text.strip():
        if get_ticket(tg_id) is None and str(tg_id) not in unread_messages:
            return "открытого обращения нет"
        talker = dialog_admin(tg_id)
        return f"с игроком сейчас ведёт диалог {staff_name(talker)}" if talker is not None else None
    if tg_id in blocked_users:
        return "игрок заблокирован в боте"
    if not text.strip():
        return "пустой текст"
    if len(text) > OUTBOX_MAX_LEN:
        return f"текст длиннее {OUTBOX_MAX_LEN} знаков"
    # заявка тоже считается (и ожидающая): игрок сам открыл чат с ботом
    if str(tg_id) not in pending and not storage.query("SELECT 1 FROM messages WHERE tg_id=? AND sender='user' "
                         "UNION SELECT 1 FROM applications WHERE tg_id=? LIMIT 1", (tg_id, tg_id)):
        return "игрок не писал боту"
    talker = dialog_admin(tg_id)
    if talker is not None:
        return f"с игроком сейчас ведёт диалог {staff_name(talker)}"
    return None

def outbox_job():
    try:
        rows = storage.query("SELECT id, tg_id, text, close, reply_to, action FROM outbox WHERE status='new' ORDER BY id")
    except Exception as e:
        log_error(e)
        return
    for row_id, tg_id, text, close, reply_to, action in rows:
        try:
            if action in ('approve', 'reject'):
                outbox_decision(row_id, int(tg_id), action, text or '')
            elif int(tg_id) == 0:
                outbox_group_reply(row_id, reply_to, text or '')
            else:
                outbox_send(row_id, int(tg_id), text or '', bool(close))
        except Exception as e:
            log_error(e)

def outbox_decision(row_id, tg_id, action, comment):
    """Решение по заявке от Claude: то же, что кнопки «Одобрить»/«Отклонить» у админа, подпись Claude."""
    storage.execute("UPDATE outbox SET status='sending' WHERE id=? AND status='new'", (row_id,))
    app = pending.get(str(tg_id))
    if not app:
        storage.execute("UPDATE outbox SET status='refused', done_at=?, note=? WHERE id=?",
                        (timeutil.now_iso(), "заявки нет в очереди", row_id))
        return
    if action == 'reject' and not comment.strip():
        storage.execute("UPDATE outbox SET status='refused', done_at=?, note=? WHERE id=?",
                        (timeutil.now_iso(), "отказ без причины не отправляем", row_id))
        return
    nick = app.get('nick', '')
    if action == 'approve' and not app.get('test_by') and nick_taken(nick):
        storage.execute("UPDATE outbox SET status='refused', done_at=?, note=? WHERE id=?",
                        (timeutil.now_iso(), f"ник {nick} уже занят", row_id))
        return
    process_admin_decision(action, str(tg_id), comment.strip(), {'actor': None, 'decider_name': OUTBOX_NAME})
    storage.execute("UPDATE outbox SET status='sent', done_at=?, note=? WHERE id=?",
                    (timeutil.now_iso(), f"{'одобрена' if action == 'approve' else 'отклонена'} заявка {nick}", row_id))

# Ответ в группе (tg_id=0 в очереди): только в группу проверки подписки и только ответом на сообщение.
# Сам бот на сообщения группы по-прежнему не реагирует: пишет туда только то, что положил Claude.
_group_chat_id = None

def group_chat_id():
    global _group_chat_id
    if _group_chat_id is None:
        _group_chat_id = bot.get_chat(SUBSCRIBE_CHAT).id
    return _group_chat_id

def outbox_group_reply(row_id, reply_to, text):
    storage.execute("UPDATE outbox SET status='sending' WHERE id=? AND status='new'", (row_id,))
    refusal = None
    if not reply_to:
        refusal = "в группе можно только ответом на сообщение"
    elif not text.strip():
        refusal = "пустой текст"
    elif len(text) > OUTBOX_MAX_LEN:
        refusal = f"текст длиннее {OUTBOX_MAX_LEN} знаков"
    if refusal:
        storage.execute("UPDATE outbox SET status='refused', done_at=?, note=? WHERE id=?",
                        (timeutil.now_iso(), refusal, row_id))
        audit(None, 'outbox_refused', None, '', refusal, actor_name=OUTBOX_NAME)
        return
    try:
        chat = group_chat_id()
        sent = bot.send_message(chat, text, reply_parameters=types.ReplyParameters(
            message_id=int(reply_to), allow_sending_without_reply=False))
    except Exception as e:
        storage.execute("UPDATE outbox SET status='failed', done_at=?, note=? WHERE id=?",
                        (timeutil.now_iso(), f"Telegram не принял: {e}"[:300], row_id))
        return
    storage.execute("INSERT INTO group_log (ts, chat_id, chat_title, message_id, from_id, from_name, from_username, "
                    "reply_to, text, photo) VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (timeutil.now_iso(), chat, None, getattr(sent, 'message_id', None), None, OUTBOX_NAME, None,
                     int(reply_to), text, None))
    audit(None, 'group_reply', None, '', text, actor_name=OUTBOX_NAME)
    storage.execute("UPDATE outbox SET status='sent', done_at=?, note=? WHERE id=?",
                    (timeutil.now_iso(), f"ответ на сообщение {reply_to}", row_id))

def outbox_send(row_id, tg_id, text, close):
    # сначала помечаем, потом шлём: при сбое посередине ответ не уйдёт игроку дважды
    storage.execute("UPDATE outbox SET status='sending' WHERE id=? AND status='new'", (row_id,))
    refusal = outbox_refusal(tg_id, text, close)
    if refusal:
        storage.execute("UPDATE outbox SET status='refused', done_at=?, note=? WHERE id=?",
                        (timeutil.now_iso(), refusal, row_id))
        audit(None, 'outbox_refused', tg_id, player_nick(tg_id), refusal, actor_name=OUTBOX_NAME)
        return
    if not text.strip():
        # старое, давно решённое обращение: закрыть без сообщения игроку
        ticket = get_ticket(tg_id)
        close_ticket(tg_id)
        clear_unread(tg_id)
        note = f"тикет #{ticket['id']} закрыт" if ticket else "отмечено прочитанным"
        audit(None, 'ticket_closed', tg_id, player_nick(tg_id), note, actor_name=OUTBOX_NAME)
        close_notices('ticket', tg_id, f"🔒 <b>Закрыто без ответа</b> · {OUTBOX_NAME}")
        storage.execute("UPDATE outbox SET status='sent', done_at=?, note=? WHERE id=?",
                        (timeutil.now_iso(), note, row_id))
        return
    sent = safe_send(tg_id, tr(tg_id, 'msg_from_admins', text=escape_html(text)), parse_mode='HTML')
    if not sent:
        storage.execute("UPDATE outbox SET status='failed', done_at=?, note=? WHERE id=?",
                        (timeutil.now_iso(), "Telegram не принял: сбой связи, или игрок заблокировал бота, или удалил чат", row_id))
        return
    storage.add_message(tg_id, 'admin', text, staff_name=OUTBOX_NAME)
    clear_unread(tg_id)
    audit(None, 'msg_to_player', tg_id, player_nick(tg_id), text, actor_name=OUTBOX_NAME)
    note = ''
    if close:
        ticket = get_ticket(tg_id)
        close_ticket(tg_id)
        if ticket:
            safe_send(tg_id, tr(tg_id, 'ticket_closed_by_admin', id=ticket['id']) + tr(tg_id, 'still_question'),
                      reply_markup=main_keyboard(is_admin=False, user_id=tg_id))
            note = f"тикет #{ticket['id']} закрыт"
        audit(None, 'ticket_answered', tg_id, player_nick(tg_id), note, actor_name=OUTBOX_NAME)
        close_notices('ticket', tg_id, f"✅ <b>Ответил и закрыл:</b> {OUTBOX_NAME} {{t}}")
    else:
        close_notices('ticket', tg_id, f"💬 <b>Ответил:</b> {OUTBOX_NAME} {{t}}")
    storage.execute("UPDATE outbox SET status='sent', done_at=?, note=? WHERE id=?",
                    (timeutil.now_iso(), note, row_id))

# ---------- Команды ----------
def set_paused(actor, value):
    global registration_paused
    registration_paused = value
    storage.set_setting('paused', value)
    audit(actor, 'paused' if value else 'resumed')

def do_unblock(actor, tid):
    blocked_users.discard(tid)
    audit(actor, 'unblocked', tid, player_nick(tid))
    safe_send(tid, tr(tid, 'unblocked'),
              reply_markup=main_keyboard(is_admin=False, user_id=tid))

@bot.message_handler(commands=['id'])
@guarded
def id_cmd(m):
    # Нужен, чтобы будущий админ узнал свой ID и передал владельцу
    safe_send(m.chat.id, tr(m.chat.id, 'your_id', id=m.chat.id), parse_mode='HTML')

@bot.message_handler(commands=['admin'])
@guarded
def admin_cmd(m):
    if m.chat.id in staff:
        player_view.discard(m.chat.id)
        send_admin_menu(m.chat.id)

@bot.message_handler(commands=['pause'])
@guarded
def pause_reg(m):
    if not can(m.chat.id, 'controls'): return
    set_paused(m.chat.id, True)
    safe_send(m.chat.id, "⏸️ Регистрация приостановлена.")

@bot.message_handler(commands=['resume'])
@guarded
def resume_reg(m):
    if not can(m.chat.id, 'controls'): return
    set_paused(m.chat.id, False)
    safe_send(m.chat.id, "▶️ Регистрация возобновлена.")

@bot.message_handler(commands=['block'])
@guarded
def block_user(m):
    if not can(m.chat.id, 'block'): return
    parts = m.text.strip().split()
    if len(parts) < 2:
        safe_send(m.chat.id, "Использование: /block <user_id> [причина]")
        return
    try:
        tid = int(parts[1])
    except ValueError:
        safe_send(m.chat.id, "ID пользователя должно быть числом.")
        return
    if tid in staff:
        safe_send(m.chat.id, "Это член команды. Сначала снимите доступ в разделе «Команда».")
        return
    reason = ' '.join(parts[2:]) if len(parts) > 2 else ''
    process_block(str(tid), reason, m, actor=m.chat.id)

@bot.message_handler(commands=['unblock'])
@guarded
def unblock_user(m):
    if not can(m.chat.id, 'block'): return
    try:
        tid = int(m.text.split()[1])
    except:
        safe_send(m.chat.id, "/unblock <id>"); return
    do_unblock(m.chat.id, tid)
    safe_send(m.chat.id, f"✅ {tid} разблокирован.")

def status_text(aid):
    my = dialogs.get(aid)
    lines = [f"📌 Регистрация: {'приостановлена' if registration_paused else 'активна'}",
             f"🚫 Заблокировано в боте: {len(blocked_users)}",
             f"📨 Ваш диалог: {get_user_label(my) if my else 'нет'}"]
    others = [f"{staff_name(a)} ↔ {get_user_label(p)}" for a, p in dialogs.items() if a != aid]
    if others:
        lines.append("🗣 Диалоги коллег: " + "; ".join(others))
    return "\n".join(lines)

@bot.message_handler(commands=['status'])
@guarded
def status_cmd(m):
    if not is_staff(m.chat.id): return
    safe_send(m.chat.id, status_text(m.chat.id))

@bot.message_handler(commands=['history'])
@guarded
def history_cmd(m):
    if not can(m.chat.id, 'messages'): return
    try:
        target = int(m.text.split()[1])
    except:
        safe_send(m.chat.id, "/history <id>"); return
    msgs = storage.get_messages(target, 50)
    if not msgs:
        safe_send(m.chat.id, "История пуста."); return
    txt = f"📜 История с {enrich_user_label(target)}:\n" + "\n".join(
        f"{'👤' if x['from']=='user' else '👑 ' + x.get('by', '')} {fmt_time(x['time'], m.chat.id)}: {x['text']}" for x in msgs)
    safe_send_long(m.chat.id, txt)

@bot.message_handler(commands=['stopreply'])
@guarded
def stopreply_cmd(m):
    if not is_staff(m.chat.id): return
    end_dialog(admin_id=m.chat.id)

# ---------- Старт ----------
@bot.message_handler(commands=['start'])
@guarded
def start_cmd(m):
    if not check_rate_limit(m.chat.id): return
    if m.chat.id in blocked_users:
        try:
            bot.send_message(m.chat.id, tr(m.chat.id, 'blocked_start'), reply_markup=types.ReplyKeyboardRemove())
        except: pass
        return
    if is_staff(m.chat.id):
        send_admin_menu(m.chat.id)
    elif str(m.chat.id) not in user_lang:
        send_lang_menu(m.chat.id)  # новенький сразу выбирает язык кнопкой с флагом
    else:
        send_main_menu(m.chat.id)

# ---------- Основной обработчик текста ----------
@bot.message_handler(content_types=['text'])
@guarded
def handle_all_messages(m):
    if not check_rate_limit(m.chat.id): return
    uid, text = m.chat.id, m.text.strip()

    if uid in blocked_users: return

    # Возврат в главное меню (для пользователя)
    if text in i18n.variants('btn_main_menu') and not is_staff(uid):
        step = user_states.get(uid, {}).get('step')
        text_input_steps = {'nick', 'password', 'comment', 'support_nick', 'support_text', 'guest_message'}
        # Если пользователь в активном диалоге — кнопка не должна была быть видна,
        # но на всякий случай: не прерываем диалог, напоминаем
        if dialog_admin(uid):
            safe_send(uid, tr(uid, 'in_dialog_warn', btn=tr(uid, 'btn_end_dialog')),
                      reply_markup=main_keyboard(is_admin=False, user_id=uid))
            return
        # Если ждём ввода текста — тоже не сбрасываем молча, а предупреждаем
        if step in text_input_steps:
            safe_send(uid, tr(uid, 'input_interrupted'))
            del user_states[uid]
        send_main_menu(uid)
        return
    if text in i18n.variants('btn_cancel_app') and not is_staff(uid):
        cancelled = False
        nick_cancelled = None
        # Отмена на этапе заполнения (до подтверждения)
        if uid in user_states:
            step = user_states[uid].get('step')
            if step not in ['support_nick', 'support_text', 'guest_message']:
                nick_cancelled = user_states[uid].get('nick')
                del user_states[uid]
                cancelled = True
        # Отмена уже поданной заявки (находится в pending)
        if not cancelled and str(uid) in pending:
            app = pending.pop(str(uid))
            nick_cancelled = app.get('nick', '?')
            audit(uid, 'app_cancelled', uid, nick_cancelled)
            # Сбрасываем таймер чтобы игрок мог подать заново немедленно
            last_application.pop(str(uid), None)
            close_notices('app', uid, "↩️ Игрок отозвал заявку {t}",
                          title=lambda chat_id: app_closed_text(uid, app, chat_id),
                          markup=lambda cid: closed_markup(cid, uid))
            # Если админ как раз пишет решение по этой заявке — прерываем
            claimer = app_claims.pop(str(uid), None)
            if claimer is not None and admin_states.get(claimer, {}).get('user_id') == str(uid):
                state = admin_states.pop(claimer)
                if state.get('prompt_msg_id'):
                    try:
                        bot.delete_message(claimer, state['prompt_msg_id'])
                    except Exception:
                        pass
                safe_send(claimer,
                    f"⚠️ <b>Заявка отменена игроком!</b>\n\n"
                    f"Игрок <code>{escape_html(nick_cancelled)}</code> (ID: <code>{uid}</code>) "
                    f"отозвал свою заявку, пока вы вводили комментарий. Решение не сохранено.",
                    parse_mode='HTML')
                flush_admin_notifications(claimer)
            label = enrich_user_label(uid)
            notify_staff('apps',
                f"🔔 <b>Заявка отозвана игроком</b>\n\n"
                f"Игрок {escape_html(label)} (<code>{escape_html(nick_cancelled)}</code>) отменил свою заявку.")
            discord_application_cancelled(nick_cancelled, uid, app.get('username', ''), app.get('tg_name', ''))
            cancelled = True
        if cancelled:
            safe_send(uid, tr(uid, 'app_cancelled'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
            return
        # Кнопка нажата но нет активной заявки
        safe_send(uid, tr(uid, 'no_active_app'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
        return
    if uid in user_states and not is_staff(uid):
        step = user_states[uid].get('step')
        if text in i18n.variants('btn_cancel') and step in ['support_nick','support_text','guest_message']:
            del user_states[uid]
            safe_send(uid, tr(uid, 'cancelled'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
            return

    # Админ вводит комментарий, причину, поиск и т.п.
    if is_staff(uid) and uid in admin_states:
        state = admin_states[uid]
        action = state.get('action')
        if action == 'search':
            del admin_states[uid]
            do_nick_search(uid, text.strip().lower())
            flush_admin_notifications(uid)
            return
        if action == 'journal_player':
            del admin_states[uid]
            query = text.strip()
            target = resolve_player(query)
            if target is None:
                safe_send(uid, f"🔍 Игрок «{escape_html(query)}» не найден ни в заявках, ни в журнале.", parse_mode='HTML')
                show_journal(uid, 'a', 0, 0)
            else:
                show_journal(uid, 'p', target, 0)
            flush_admin_notifications(uid)
            return
        if action == 'word_add':
            del admin_states[uid]
            words = owner_words()
            added = [w.lower() for w in text.split() if len(w) >= 3 and w.lower() not in words]
            if added:
                storage.set_setting('bad_words', words + added)
                audit(uid, 'word_added', details=", ".join(added))
            safe_send(uid, ("✅ Добавлено: " + ", ".join(added)) if added else "Ничего не добавлено: слово короче 3 букв или уже есть.")
            show_words(uid)
            flush_admin_notifications(uid)
            return
        if action == 'staff_add':
            del admin_states[uid]
            try:
                new_id = int(text.strip())
            except ValueError:
                safe_send(uid, "❌ Нужен числовой Telegram ID. Человек может узнать его командой /id в этом боте.")
                show_staff_list(uid)
                return
            show_staff_add_role(uid, new_id)
            flush_admin_notifications(uid)
            return
        if action in ('approve', 'reject'):
            del admin_states[uid]
            if state.get('prompt_msg_id'):
                try:
                    bot.delete_message(chat_id=uid, message_id=state['prompt_msg_id'])
                except Exception:
                    pass
            try:
                bot.delete_message(chat_id=uid, message_id=m.message_id)
            except Exception:
                pass
            state['prompt_msg_id'] = None
            process_admin_decision(action, state['user_id'], text if text != '-' else '', state)
            flush_admin_notifications(uid)
            return
        if action == 'block':
            del admin_states[uid]
            process_block(state['user_id'], text if text != '-' else '', m, actor=uid)
            flush_admin_notifications(uid)
            return

    # Админ в диалоге: любой текст — сообщение игроку (игрок видит «администрация», без имени)
    if is_staff(uid) and uid in dialogs:
        target = dialogs[uid]
        sent = safe_send(target, tr(target, 'msg_from_admins', text=escape_html(text)), parse_mode='HTML')
        if sent:
            add_to_history(target, text, from_user=False, by=uid)
            clear_unread(target)
            audit(uid, 'msg_to_player', target, player_nick(target), text)
        else:
            safe_send(uid, "❌ Сообщение не доставлено: возможно, игрок заблокировал бота.")
        return

    # Админ без диалога — любой текст возвращает в панель
    if is_staff(uid):
        send_admin_menu(uid)
        return

    # Пользовательские состояния (анкета, поддержка)
    if uid not in user_states and str(uid) in interrupted_apps:
        del interrupted_apps[str(uid)]  # бот перезапускался посреди анкеты: это может быть пароль, никуда не передаём
        safe_send(uid, tr(uid, 'app_interrupted'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
        return
    if uid in user_states:
        state = user_states[uid]
        step = state.get('step')
        if step == 'support_nick':
            typed = text.strip()
            if config.BEDROCK_PREFIX and typed.startswith(config.BEDROCK_PREFIX):
                typed = typed[len(config.BEDROCK_PREFIX):]
            if not validate_nick_authme(typed)[0]:
                # игрок сразу написал проблему вместо ника: текст сохраняем, ник спрашиваем отдельно
                state['support_draft'] = f"{state['support_draft']}\n{text}" if state.get('support_draft') else text
                safe_send(uid, tr(uid, 'support_nick_retry'), parse_mode='HTML',
                          reply_markup=cancel_keyboard(uid, 'btn_cancel'))
                return
            state['support_nick'] = text.strip()
            if not state.get('support_draft') and not state.get('files'):
                state['step'] = 'support_text'
                safe_send(uid, tr(uid, 'support_describe'), parse_mode='HTML',
                          reply_markup=cancel_keyboard(uid, 'btn_cancel'))
                return
            step, text = 'support_text', state.get('support_draft') or photo_text()
        if step == 'support_text':
            submit_ticket(m.from_user, uid, text, nick=state.get('support_nick', ''), files=state.get('files', ()))
            return
        elif step == 'guest_message':
            submit_ticket(m.from_user, uid, text, guest=True)
            return
        else:
            handle_application(m)
            return

    # Общие кнопки гостя
    if text == "📝 Подать заявку на сервер":
        if registration_paused:
            safe_send(uid, tr(uid, 'reg_paused')); return
        if uid in blocked_users:
            safe_send(uid, tr(uid, 'blocked_short')); return
        last_time_str = last_application.get(str(uid))
        if last_time_str:
            last_dt = timeutil.parse(last_time_str)
            if timeutil.now_utc() - last_dt < timedelta(hours=24):
                remaining = last_dt + timedelta(hours=24) - timeutil.now_utc()
                hours, rem = divmod(remaining.seconds, 3600)
                minutes = rem // 60
                safe_send(uid, tr(uid, 'wait_reapply', h=hours, m=minutes),
                          reply_markup=main_keyboard(is_admin=False, user_id=uid))
                return
        if str(uid) in pending:
            safe_send(uid, tr(uid, 'has_pending')); return
        user_states[uid] = {'step': 'nick'}
        safe_send(uid, tr(uid, 'ask_nick'), parse_mode='HTML', reply_markup=cancel_keyboard(uid))
        return
    if text == "🚨 Жалоба/вопрос админу":
        # Запрет писать при активной заявке
        if str(uid) in pending:
            safe_send(uid, tr(uid, 'support_blocked_by_app'), parse_mode='HTML', reply_markup=main_keyboard(is_admin=False, user_id=uid))
            return
        # Предупреждение об использовании поддержки
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton(tr(uid, 'btn_support_continue'), callback_data="support_confirmed"),
                   types.InlineKeyboardButton(tr(uid, 'btn_cancel_inline'), callback_data="support_cancel"))
        safe_send(uid, tr(uid, 'support_info'), parse_mode='HTML', reply_markup=markup)
        return
    if text == "📢 Подписаться на группу":
        markup = types.InlineKeyboardMarkup().add(types.InlineKeyboardButton(tr(uid, 'btn_go_group'), url="https://t.me/totemcraftnet"))
        safe_send(uid, tr(uid, 'subscribe_text'), parse_mode='HTML', reply_markup=markup)
        return
    if text == "📖 О сервере":
        show_handbook_index(uid)
        return
    if text in i18n.variants('btn_end_dialog') and not is_staff(uid):
        if dialog_admin(uid):
            end_dialog(player_id=uid, user_initiated=True)
        elif get_ticket(uid):  # админ отошёл, а у игрока осталась кнопка: закрываем обращение
            ticket = get_ticket(uid)
            close_ticket(uid)
            clear_unread(uid)
            audit(uid, 'ticket_closed_by_player', uid, player_nick(uid), f"тикет #{ticket['id']}")
            close_notices('ticket', uid, "🔒 <b>Игрок закрыл обращение</b>")
            safe_send(uid, tr(uid, 'ticket_closed_n', id=ticket['id']), reply_markup=main_keyboard(is_admin=False, user_id=uid))
        else:
            safe_send(uid, tr(uid, 'no_dialog'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
        return
    if text in i18n.variants('btn_my_tickets') and not is_staff(uid):
        ticket = get_ticket(uid)
        if ticket:
            markup = types.InlineKeyboardMarkup()
            markup.add(types.InlineKeyboardButton(tr(uid, 'btn_close_ticket'), callback_data="close_ticket"))
            safe_send(uid, tr(uid, 'ticket_open_wait', id=ticket['id']), reply_markup=markup)
        else:
            safe_send(uid, tr(uid, 'no_tickets'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
        return

    # Пользователь в активном диалоге с админом — пересылаем сообщение его админу
    talker = dialog_admin(uid)
    if talker:
        label = enrich_user_label(uid)
        add_to_history(uid, text, from_user=True)
        shown = text if len(text) <= 3500 else text[:3500] + '…'  # запас под подпись, лимит Telegram 4096
        notify_staff(None, f"👤 {escape_html(label)}:\n{escape_html(shown)}", only=[talker])
        return

    # Диалога нет, но разговор идёт: обращение открыто или мы недавно отвечали
    if player_followup(m.from_user, uid, text):
        return

    # Остальное — неизвестная команда, предлагаем меню
    send_main_menu(uid)

# ---------- Фото ----------
last_album = {}   # tg_id -> media_group_id: альбом приходит отдельными сообщениями, отвечаем на него один раз

def media_of(m):
    """(file_id, 'photo' или 'document') картинки в сообщении; (None, None), если это не картинка."""
    if getattr(m, 'photo', None):
        return m.photo[-1].file_id, 'photo'
    doc = getattr(m, 'document', None)
    if doc and (doc.mime_type or '').startswith('image/'):
        return doc.file_id, 'document'
    return None, None

@bot.message_handler(content_types=['photo'])
@bot.message_handler(content_types=['document'], func=lambda m: m.chat.type == 'private')
@guarded
def handle_photo(m):
    uid = m.chat.id
    album = getattr(m, 'media_group_id', None)
    same_album = bool(album) and last_album.get(uid) == album
    if album:
        last_album[uid] = album
    if not same_album and not check_rate_limit(uid): return
    if uid in blocked_users: return
    file_id, kind = media_of(m)
    if not file_id:
        reply_unsupported(uid)
        return
    caption = (m.caption or "")[:900]  # запас под подпись «Фото от ...», лимит Telegram 1024

    # Админ отправляет фото игроку
    if is_staff(uid) and uid in dialogs:
        target = dialogs[uid]
        try:
            send_media(target, file_id, tr(target, 'photo_from_admins') + (f"\n{caption}" if caption else ""), kind)
            add_to_history(target, f"[фото от админа]{': ' + caption if caption else ''}", from_user=False, by=uid, file_id=file_id)
            clear_unread(target)
            audit(uid, 'msg_to_player', target, player_nick(target), f"[фото] {caption}")
        except Exception as e:
            log_error(e)
            safe_send(uid, f"❌ Ошибка отправки фото: {e}")
        return

    # Игрок в активном диалоге отправляет фото своему админу
    talker = dialog_admin(uid)
    if talker:
        add_to_history(uid, photo_text(caption), from_user=True, file_id=file_id)
        try:
            send_media(talker, file_id, f"🖼 Фото от {enrich_user_label(uid)}" + (f"\n{caption}" if caption else ""), kind)
        except Exception as e:
            log_error(e)
        return

    if is_staff(uid):
        send_admin_menu(uid)
        return

    # Игрок пишет обращение: скриншот становится его частью
    state = user_states.get(uid) or {}
    step = state.get('step')
    if step == 'support_nick':
        state.setdefault('files', []).append((file_id, kind))
        if caption:
            state['support_draft'] = f"{state['support_draft']}\n{caption}" if state.get('support_draft') else caption
        if not same_album:
            safe_send(uid, tr(uid, 'support_nick_retry'), parse_mode='HTML', reply_markup=cancel_keyboard(uid, 'btn_cancel'))
        return
    if step in ('support_text', 'guest_message'):
        submit_ticket(m.from_user, uid, photo_text(caption), nick=state.get('support_nick', ''),
                      guest=step == 'guest_message', files=[(file_id, kind)])
        return
    if step in ('nick', 'password', 'comment'):
        safe_send(uid, tr(uid, 'photo_need_text'), reply_markup=cancel_keyboard(uid))
        return
    if step:
        safe_send(uid, tr(uid, 'use_buttons'))
        return

    if player_followup(m.from_user, uid, photo_text(caption), file_id, kind, ack=not same_album):
        return
    if same_album:
        return
    if str(uid) in pending:
        safe_send(uid, tr(uid, 'support_blocked_by_app'), parse_mode='HTML', reply_markup=main_keyboard(is_admin=False, user_id=uid))
        return
    safe_send(uid, tr(uid, 'photo_hint', btn=tr(uid, 'btn_support')), reply_markup=main_keyboard(is_admin=False, user_id=uid))

def reply_unsupported(uid):
    if is_staff(uid):
        safe_send(uid, "Бот передаёт только текст и картинки." + (" Игроку это не ушло." if uid in dialogs else ""))
    else:
        safe_send(uid, tr(uid, 'unsupported_type'))

@bot.message_handler(content_types=['voice', 'video', 'video_note', 'audio', 'sticker', 'animation', 'location', 'contact'],
                     func=lambda m: m.chat.type == 'private')
@guarded
def handle_unsupported(m):
    if not check_rate_limit(m.chat.id): return
    if m.chat.id in blocked_users: return
    reply_unsupported(m.chat.id)


# ---------- Анкета ----------
def handle_application(m):
    uid, text = m.chat.id, m.text.strip()
    state = user_states[uid]
    step = state['step']

    if step == 'nick':
        if config.BEDROCK_PREFIX and text.startswith(config.BEDROCK_PREFIX):
            text = text[len(config.BEDROCK_PREFIX):]  # ник с точкой видят игроки Bedrock, .ник бот регистрирует сам
        ok, reason = validate_nick_authme(text, lang_of(uid))
        if not ok:
            safe_send(uid, tr(uid, 'bad_nick', reason=escape_html(reason)), parse_mode='HTML',
                      reply_markup=cancel_keyboard(uid))
            return
        if nick_taken(text, uid):
            safe_send(uid, tr(uid, 'nick_taken'), parse_mode='HTML', reply_markup=cancel_keyboard(uid))
            return
        other = None if state.get('nick_offered') else attempted_nick(text)
        if other and not nick_taken(other, uid):
            state['nick_offered'] = True  # спрашиваем один раз; текст кнопки Telegram не переделывает
            markup = types.ReplyKeyboardMarkup(resize_keyboard=True, row_width=1)
            markup.add(other, text, tr(uid, 'btn_cancel_app'))
            safe_send(uid, tr(uid, 'nick_offer', other=escape_html(other), typed=escape_html(text)),
                      parse_mode='HTML', reply_markup=markup)
            return
        state['nick'] = text
        state['step'] = 'password'
        if state.get('editing'):
            ok, reason = validate_password_authme(state['password'], nick=text, lang=lang_of(uid))
            if ok:
                show_confirmation(uid, state)
            else:  # старый пароль не подходит к новому нику (например, совпал с ним)
                safe_send(uid, tr(uid, 'bad_password', reason=escape_html(reason)), parse_mode='HTML',
                          reply_markup=cancel_keyboard(uid))
            return
        # Telegram может съесть подчёркивания как разметку, бот видит уже обрезанный ник (limon4k, 08.10)
        check = tr(uid, 'nick_check', nick=escape_html(text)) + "\n\n" if '_' in text else ""
        safe_send(uid, check + tr(uid, 'ask_password'), parse_mode='HTML', reply_markup=cancel_keyboard(uid))
    elif step == 'password':
        ok, reason = validate_password_authme(text, nick=state.get('nick'), lang=lang_of(uid))
        if not ok:
            safe_send(uid, tr(uid, 'bad_password', reason=escape_html(reason)), parse_mode='HTML',
                      reply_markup=cancel_keyboard(uid))
            return
        state['password'] = text
        if state.get('editing'):
            show_confirmation(uid, state)
            return
        state['step'] = 'comment'
        ask_comment(uid)
    elif step == 'comment':
        if text in i18n.variants('btn_skip'):
            state['comment'] = ''
        else:
            if len(text) > 1000:
                safe_send(uid, tr(uid, 'comment_long', n=len(text)))
                return
            state['comment'] = text
        show_confirmation(uid, state)
    elif step in ('confirm', 'rules'):
        safe_send(uid, tr(uid, 'use_buttons'))

def ask_comment(uid):
    markup = types.ReplyKeyboardMarkup(resize_keyboard=True, row_width=2)
    markup.add(tr(uid, 'btn_skip'), tr(uid, 'btn_cancel_app'))
    safe_send(uid, tr(uid, 'ask_comment', skip=tr(uid, 'btn_skip')), parse_mode='HTML', reply_markup=markup)

def show_confirmation(uid, state):
    state.pop('editing', None)
    try:
        # Убрать нижние кнопки «Пропустить / Отменить»: пустое сообщение Telegram не принимает,
        # поэтому отправляем короткое и сразу удаляем
        rm = bot.send_message(uid, "📋", reply_markup=types.ReplyKeyboardRemove())
        bot.delete_message(uid, rm.message_id)
    except Exception as e:
        log_error(e)
    nick = escape_html(state['nick'])
    password = escape_html(state['password'])
    comment = escape_html(state.get('comment', ''))
    markup = types.InlineKeyboardMarkup(row_width=2)
    markup.add(types.InlineKeyboardButton(tr(uid, 'btn_confirm'), callback_data="confirm_yes"),
               types.InlineKeyboardButton(tr(uid, 'btn_cancel_inline'), callback_data="confirm_no"))
    markup.add(types.InlineKeyboardButton(tr(uid, 'btn_edit_nick'), callback_data="edit_nick"),
               types.InlineKeyboardButton(tr(uid, 'btn_edit_password'), callback_data="edit_password"))
    if comment:
        markup.add(types.InlineKeyboardButton(tr(uid, 'btn_edit_comment'), callback_data="edit_comment"))
    text = tr(uid, 'confirm_data', nick=nick, password=password)
    if comment: text += tr(uid, 'confirm_comment', comment=comment)
    text += tr(uid, 'confirm_q')
    safe_send(uid, text, parse_mode='HTML', reply_markup=markup)
    state['step'] = 'confirm'

# ---------- Callback-обработчик ----------
@bot.callback_query_handler(func=lambda call: True)
@guarded
def callback_handler(call):
    if not check_rate_limit(call.from_user.id):
        answer_cb(call.id); return
    data, uid, msg = call.data, call.from_user.id, call.message

    if data.startswith('gg_'):
        group_guard_button(call, data, uid)
        return

    # --- Поддержка ---
    if data == "support_confirmed":
        if get_ticket(uid):
            ticket = get_ticket(uid)
            answer_cb(call.id, tr(uid, 'ticket_already_alert', id=ticket['id']), show_alert=True)
            safe_send(uid, tr(uid, 'ticket_already', id=ticket['id']),
                      reply_markup=main_keyboard(is_admin=False, user_id=uid))
            return
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton(tr(uid, 'btn_have_account'), callback_data="support_existing"),
                   types.InlineKeyboardButton(tr(uid, 'btn_no_account'), callback_data="support_no_account"))
        safe_send(uid, tr(uid, 'q_have_account'), reply_markup=markup)
        answer_cb(call.id)
        return
    if data == "support_cancel":
        safe_send(uid, tr(uid, 'support_cancelled'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
        answer_cb(call.id)
        return
    if data == "support_existing":
        if get_ticket(uid):
            ticket = get_ticket(uid)
            answer_cb(call.id, tr(uid, 'ticket_already_alert', id=ticket['id']), show_alert=True)
            return
        user_states[uid] = {'step': 'support_nick'}
        safe_send(uid, tr(uid, 'ask_game_nick'), parse_mode='HTML',
                  reply_markup=cancel_keyboard(uid, 'btn_cancel'))
        answer_cb(call.id)
        return
    if data == "support_no_account":
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton(tr(uid, 'btn_apply_short'), callback_data="support_new"),
                   types.InlineKeyboardButton(tr(uid, 'btn_just_message'), callback_data="support_guest"))
        safe_send(uid, tr(uid, 'q_want_apply'), reply_markup=markup)
        answer_cb(call.id)
        return
    if data == "support_new":
        if registration_paused:
            safe_send(uid, tr(uid, 'reg_paused'))
        elif uid in blocked_users:
            safe_send(uid, tr(uid, 'blocked_short'))
        elif str(uid) in pending:
            safe_send(uid, tr(uid, 'has_pending_short'))
        else:
            user_states[uid] = {'step': 'nick'}
            safe_send(uid, tr(uid, 'ask_nick'), parse_mode='HTML', reply_markup=cancel_keyboard(uid))
        answer_cb(call.id)
        return
    if data == "support_guest":
        if get_ticket(uid):
            ticket = get_ticket(uid)
            answer_cb(call.id, tr(uid, 'ticket_already_alert', id=ticket['id']), show_alert=True)
            return
        user_states[uid] = {'step': 'guest_message'}
        safe_send(uid, tr(uid, 'write_message'), reply_markup=cancel_keyboard(uid, 'btn_cancel'))
        answer_cb(call.id)
        return

    # --- Выход из режима игрока (кнопку видит только админ в этом режиме) ---
    if data == "player_view_off" and uid in staff:
        player_view.discard(uid)
        user_states.pop(uid, None)
        answer_cb(call.id, "Вы снова в админке")
        send_admin_menu(uid, edit_message=msg)
        return

    # --- Комментарий админа ---
    if data == "skip_admin_comment" and is_staff(uid) and uid in admin_states:
        answer_cb(call.id, "Пропущено")
        state = admin_states.pop(uid)
        try:
            bot.delete_message(chat_id=msg.chat.id, message_id=msg.message_id)
        except Exception:
            pass
        if state.get('action') in ('approve', 'reject'):
            state['prompt_msg_id'] = None  # уже удалили выше
            process_admin_decision(state['action'], state['user_id'], '', state)
        elif state.get('action') == 'block':
            process_block(state['user_id'], '', msg, actor=uid)
        flush_admin_notifications(uid)
        return
    if data == "cancel_admin_comment" and is_staff(uid):
        state = admin_states.pop(uid, None)
        if state and app_claims.get(state.get('user_id')) == uid:
            app_claims.pop(state['user_id'], None)
        answer_cb(call.id, "Отменено")
        flush_admin_notifications(uid)
        try:
            bot.delete_message(chat_id=msg.chat.id, message_id=msg.message_id)
        except Exception:
            pass
        send_admin_menu(uid)
        return

    # --- Исправить ник, пароль или комментарий перед отправкой ---
    if data in ("edit_nick", "edit_password", "edit_comment"):
        state = user_states.get(uid)
        if not state or state.get('step') != 'confirm':
            answer_cb(call.id, tr(uid, 'app_outdated')); return
        answer_cb(call.id)
        try:
            bot.edit_message_reply_markup(uid, msg.message_id, reply_markup=None)  # старая карточка больше не нужна
        except Exception:
            pass
        state['editing'] = True
        state['step'] = data[5:]
        if data == "edit_comment":
            ask_comment(uid)
            return
        state.pop('nick_offered', None)
        safe_send(uid, tr(uid, 'ask_nick' if data == "edit_nick" else 'ask_password'), parse_mode='HTML',
                  reply_markup=cancel_keyboard(uid))
        return

    # --- Подтверждение заявки ---
    if data in ("confirm_yes", "confirm_no"):
        if uid not in user_states:
            answer_cb(call.id, tr(uid, 'app_outdated')); return
        state = user_states[uid]
        if state.get('step') != 'confirm':
            answer_cb(call.id, tr(uid, 'already_done')); return
        if data == "confirm_yes":
            last_time_str = None if uid in player_view else last_application.get(str(uid))
            if last_time_str:
                last_dt = timeutil.parse(last_time_str)
                if timeutil.now_utc() - last_dt < timedelta(hours=24):
                    remaining = last_dt + timedelta(hours=24) - timeutil.now_utc()
                    hours, rem = divmod(remaining.seconds, 3600)
                    minutes = rem // 60
                    safe_send(uid, tr(uid, 'wait_reapply', h=hours, m=minutes),
                              reply_markup=main_keyboard(is_admin=False, user_id=uid))
                    del user_states[uid]
                    answer_cb(call.id)
                    return
            # Показываем правила перед отправкой заявки
            state['step'] = 'rules'
            rules_text = tr(uid, 'rules_confirm')
            rules_markup = types.InlineKeyboardMarkup(row_width=2)
            rules_markup.add(
                types.InlineKeyboardButton(tr(uid, 'btn_agree'), callback_data="rules_agree"),
                types.InlineKeyboardButton(tr(uid, 'btn_disagree'), callback_data="rules_disagree")
            )
            safe_send(uid, rules_text, parse_mode='HTML', reply_markup=rules_markup)
        else:
            safe_send(uid, tr(uid, 'app_cancelled'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
            del user_states[uid]
        answer_cb(call.id)
        return

    # --- Правила сервера ---
    if data in ("rules_agree", "rules_disagree"):
        if uid not in user_states:
            answer_cb(call.id, tr(uid, 'app_outdated')); return
        state = user_states[uid]
        with decision_lock:  # повторное нажатие не должно подать заявку дважды
            if state.get('step') != 'rules':
                answer_cb(call.id, tr(uid, 'already_done')); return
            state['step'] = 'submitting'
        answer_cb(call.id)  # сразу, дальше идут медленные запросы: иначе кнопка крутится и игрок жмёт снова
        if data == "rules_agree":
            app_id = str(uid)
            test_by = uid if uid in player_view else None
            new_app = {
                'user_id': uid,
                'username': call.from_user.username or f"id{uid}",
                'tg_name': user_display_name(call.from_user),
                'nick': state['nick'],
                'password': state['password'],
                'comment': state.get('comment', ''),
                'date': timeutil.now_iso(),
                'tg': collect_tg_facts(call.from_user),
            }
            if test_by:
                new_app['test_by'] = test_by  # заявка из режима игрока: на сервере не регистрируется
            pending[app_id] = new_app
            if group_member(uid):
                new_app['subscribed'] = True  # подписан ещё до заявки: кнопку жать незачем
            schedule_auto(uid, new_app)
            if not test_by:
                last_application[str(uid)] = timeutil.now_iso()
            audit(uid, 'app_submitted', uid, state['nick'], state.get('comment', ''))
            old_nicks = previous_nicks(uid)
            bans = ban_report(uid, state['nick'])
            # Уведомление короткое, как было раньше: сама заявка смотрится в очереди, там же листание.
            # Когда заявку решат, это сообщение превратится в карточку закрытой заявки (close_notices).
            admin_markup = types.InlineKeyboardMarkup()
            admin_markup.add(types.InlineKeyboardButton("📋 Открыть заявки", callback_data="admin_menu_applications_new"))
            admin_msg = f"📩 <b>Новая заявка!</b>\nВ очереди: <b>{len(pending)}</b>"
            notify_staff('apps', admin_msg, reply_markup=admin_markup, kind='app', ref=uid)
            discord_new_application(call.from_user, uid, state['nick'], state['password'], state.get('comment', ''),
                                    old_nicks=old_nicks, bans_found=bans.count('\n🚫') + bans.count('\n🔇'),
                                    test_by=staff_name(uid) if test_by else None,
                                    risks=[],
                                    verdict=auto_line(new_app, html=False))
            check_raid(uid)
            safe_send(uid, tr(uid, 'app_submitted'),
                parse_mode='HTML',
                reply_markup=main_keyboard(is_admin=False, user_id=uid))
            if new_app.get('subscribed'):
                safe_send(uid, tr(uid, 'sub_already'))
            else:
                sub = types.InlineKeyboardMarkup()
                sub.row(types.InlineKeyboardButton(tr(uid, 'btn_go_group'), url=SUBSCRIBE_URL),
                        types.InlineKeyboardButton(tr(uid, 'btn_subscribed'), callback_data="sub_check"))
                safe_send(uid, tr(uid, 'sub_wait'),
                          reply_markup=sub)
        else:
            safe_send(uid, tr(uid, 'rules_declined'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
        if uid in user_states:
            del user_states[uid]
        return

    # --- Главное меню пользователя (инлайн-кнопка) ---
    if data == "user_main_menu":
        answer_cb(call.id)
        send_main_menu(uid, edit_message=msg)
        return
    if data == "menu_my_tickets" and not is_staff(uid):
        ticket = get_ticket(uid)
        if ticket:
            nick_line = tr(uid, 'ticket_card_nick', nick=escape_html(ticket['nick'])) if ticket.get('nick') else ""
            date_line = tr(uid, 'ticket_card_date', date=fmt_time(ticket.get('date'))) if ticket.get('date') else ""
            msg_text = escape_html(ticket.get('message', '')) or tr(uid, 'ticket_card_empty')
            text_out = tr(uid, 'ticket_card', id=ticket['id'], nick=nick_line, date=date_line, text=msg_text)
            markup = types.InlineKeyboardMarkup()
            markup.add(types.InlineKeyboardButton(tr(uid, 'btn_close_ticket'), callback_data="close_ticket"))
            markup.add(types.InlineKeyboardButton(tr(uid, 'btn_main_menu'), callback_data="user_main_menu"))
            safe_send(uid, text_out, parse_mode='HTML', reply_markup=markup)
        else:
            safe_send(uid, tr(uid, 'no_tickets'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
        answer_cb(call.id)
        return
    if data == "close_ticket" and not is_staff(uid):
        ticket = get_ticket(uid)
        if ticket:
            close_ticket(uid)
            clear_unread(uid)
            label = enrich_user_label(uid)
            # Если с этим пользователем открыт диалог — завершаем его
            if dialog_admin(uid):
                end_dialog(player_id=uid, user_initiated=True)
            else:
                audit(uid, 'ticket_closed_by_player', uid, player_nick(uid))
                close_notices('ticket', uid, "🔒 <b>Игрок сам закрыл обращение</b>")
                notify_staff('messages', f"🔔 Пользователь {escape_html(label)} закрыл тикет #{ticket['id']}.")
            try:
                bot.edit_message_reply_markup(uid, msg.message_id, reply_markup=None)
            except Exception:
                pass
            safe_send(uid, tr(uid, 'ticket_closed'))
            send_main_menu(uid)
        else:
            safe_send(uid, tr(uid, 'ticket_not_found'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
        answer_cb(call.id)
        return

    # --- Кнопки главного меню ---
    if data == "menu_apply":
        answer_cb(call.id)
        if registration_paused:
            safe_send(uid, tr(uid, 'reg_paused'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
            return
        if uid in blocked_users:
            safe_send(uid, tr(uid, 'blocked_short'), reply_markup=main_keyboard(is_admin=False, user_id=uid))
            return
        if str(uid) in pending:
            safe_send(uid, tr(uid, 'has_pending'))
            return
        last_time_str = last_application.get(str(uid))
        if last_time_str:
            last_dt = timeutil.parse(last_time_str)
            if timeutil.now_utc() - last_dt < timedelta(hours=24):
                remaining = last_dt + timedelta(hours=24) - timeutil.now_utc()
                hours_r, rem = divmod(remaining.seconds, 3600)
                minutes_r = rem // 60
                safe_send(uid, tr(uid, 'wait_reapply', h=hours_r, m=minutes_r),
                          reply_markup=main_keyboard(is_admin=False, user_id=uid))
                return
        user_states[uid] = {'step': 'nick'}
        safe_send(uid, tr(uid, 'ask_nick'), parse_mode='HTML', reply_markup=cancel_keyboard(uid))
        return
    if data == "menu_support":
        answer_cb(call.id)
        if str(uid) in pending:
            safe_send(uid, tr(uid, 'support_blocked_by_app'), parse_mode='HTML')
            return
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton(tr(uid, 'btn_support_continue'), callback_data="support_confirmed"),
                   types.InlineKeyboardButton(tr(uid, 'btn_cancel_inline'), callback_data="support_cancel"))
        safe_send(uid, tr(uid, 'support_info'), parse_mode='HTML', reply_markup=markup)
        return
    if data == "menu_join":
        answer_cb(call.id)
        send_join_help(uid, edit_message=msg)
        return
    if data == "menu_handbook":
        answer_cb(call.id)
        show_handbook_index(uid, edit_message=msg)
        return
    if data == "menu_subscribe":
        answer_cb(call.id)
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton(tr(uid, 'btn_go_group'), url="https://t.me/totemcraftnet"))
        markup.add(types.InlineKeyboardButton(tr(uid, 'btn_main_menu'), callback_data="user_main_menu"))
        edit_message_safe(uid, msg.message_id, tr(uid, 'subscribe_text'), parse_mode='HTML', reply_markup=markup)
        return
    if data == "menu_lang":
        answer_cb(call.id)
        send_lang_menu(uid, edit_message=msg)
        return
    if data.startswith("lang_") and data[5:] in i18n.LANGS:
        user_lang[str(uid)] = data[5:]
        answer_cb(call.id, i18n.LANG_BUTTONS[data[5:]])
        send_main_menu(uid, edit_message=msg)
        return

    # --- Справочник (доступен всем) ---
    if data == "hb_index":
        show_handbook_index(uid, edit_message=msg)
        answer_cb(call.id)
        return
    if data.startswith("hb_"):
        chapter_key = data[3:]
        show_handbook_chapter(uid, chapter_key, edit_message=msg)
        answer_cb(call.id)
        return

    # --- Подписка на группу (игрок): ускоряет только чистые заявки, игрок об этом не знает ---
    if data == "sub_check":
        member = group_member(uid)
        if member is False:
            answer_cb(call.id, tr(uid, 'sub_not_seen'), show_alert=True)
            return
        app = pending.get(str(uid))
        counted = bool(member and app)
        if counted and not app.get('subscribed'):
            app['subscribed'] = True
            schedule_auto(uid, app, keep_due=True)
        result = tr(uid, 'sub_counted' if counted else 'sub_thanks')
        answer_cb(call.id, result)
        edit_message_safe(uid, msg.message_id, result)  # видно и тогда, когда всплывашка опоздала
        return

    # --- Только команда ---
    if uid not in staff:
        answer_cb(call.id, tr(uid, 'no_access')); return
    if uid in player_view:
        answer_cb(call.id, "Вы в режиме игрока. Нажмите «🛡 Вернуться в админку» в меню или /admin.", show_alert=True)
        return
    need = next((perm for prefix, perm in CALLBACK_PERMS if data.startswith(prefix)), None)
    if need and not can(uid, need):
        answer_cb(call.id, f"У роли «{ROLE_NAMES.get(staff[uid]['role'], '')}» нет доступа к этому разделу.", show_alert=True)
        return

    def ok(text=None, alert=False):
        answer_cb(call.id, text, show_alert=alert)

    if data == "noop":
        ok(); return
    if data == "admin_back":
        ok(); send_admin_menu(uid, edit_message=msg); return
    if data == "player_view_on":
        if uid in dialogs:
            ok("Сначала завершите диалог с игроком.", alert=True); return
        admin_states.pop(uid, None)
        player_view.add(uid)
        ok("Режим игрока включён")
        send_main_menu(uid, edit_message=msg)
        return

    # --- Заявки ---
    if data == "admin_menu_applications":
        ok(); show_pending_applications(uid, page=0, edit_message=msg); return
    if data == "admin_menu_applications_new":
        # из уведомления: очередь отдельным сообщением, уведомление остаётся на месте
        ok(); show_pending_applications(uid, page=0); return
    if data.startswith('pending_page_'):
        parts = data.split('_')  # pending_page_<N>[_d]
        ok(); show_pending_applications(uid, page=int(parts[2]), edit_message=msg, detailed=len(parts) > 3); return
    if data.startswith('appv_'):
        _, target, mode = data.split('_')  # appv_<TG ID>_d — подробно, _s — кратко
        app = pending.get(target)
        if not app:
            ok("Заявка уже рассмотрена или отозвана.", alert=True)
            return
        markup = types.InlineKeyboardMarkup()
        markup.row(*app_decision_buttons(target))
        if mode == 'd':
            markup.row(types.InlineKeyboardButton("🔙 Кратко", callback_data=f"appv_{target}_s"))
            text = app_details(int(target), app, uid)
        else:
            markup.row(types.InlineKeyboardButton("🧾 Подробнее", callback_data=f"appv_{target}_d"))
            text = app_compact(int(target), app, uid, title=f"Заявка · в очереди {len(pending)}")
        ok(); edit_message_safe(uid, msg.message_id, text, parse_mode='HTML', reply_markup=markup); return
    if data.startswith('pending_goto_'):
        # Прыгнуть на конкретную заявку по TG ID (из уведомления или поиска)
        target_id = data.split('_')[2]
        sorted_apps = sorted(pending.items(), key=lambda x: x[1].get('date', ''))
        idx = next((i for i, (aid, app) in enumerate(sorted_apps) if str(app.get('user_id', aid)) == target_id), None)
        if idx is None:
            ok("Заявка уже рассмотрена или отозвана.", alert=True)
            return
        ok()
        show_pending_applications(uid, page=idx, edit_message=None if msg.text and msg.text.startswith("📩 Новая заявка") else msg)
        return
    if data.startswith('approve_') or data.startswith('reject_'):
        action = 'approve' if data.startswith('approve_') else 'reject'
        target_id = data.split('_')[1]
        if target_id not in pending:
            ok("Заявка уже рассмотрена коллегой или отозвана игроком.", alert=True)
            show_pending_applications(uid, edit_message=msg)
            return
        claimer = app_claims.get(target_id)
        if claimer is not None and claimer != uid and admin_states.get(claimer, {}).get('user_id') == target_id:
            ok(f"Эту заявку сейчас рассматривает {staff_name(claimer)}.", alert=True)
            return
        if uid in admin_states:
            ok("Сначала закончите предыдущее действие (введите комментарий или нажмите «Отмена»).", alert=True)
            return
        ok()
        app_claims[target_id] = uid
        app_claim_times[target_id] = time.time()
        admin_states[uid] = {'action': action, 'user_id': target_id, 'actor': uid,
                             'app_msg_chat_id': msg.chat.id, 'app_msg_message_id': msg.message_id}
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("Пропустить", callback_data="skip_admin_comment"),
                   types.InlineKeyboardButton("Отмена", callback_data="cancel_admin_comment"))
        action_label = 'одобрению' if action == 'approve' else 'отклонению'
        prompt_msg = safe_send(uid, f"✍️ Введите комментарий к {action_label} или нажмите кнопку.\n\n"
                                    f"⚠️ <b>Не отвечайте сейчас на другие сообщения</b> - любой текст будет принят как комментарий.",
                               parse_mode='HTML', reply_markup=markup)
        if prompt_msg:
            admin_states[uid]['prompt_msg_id'] = prompt_msg.message_id
        return
    if data.startswith('retry_reg_'):
        nick = data[len('retry_reg_'):]
        saved = failed_registrations.get(nick)
        if not saved:
            ok("Эта регистрация уже прошла.", alert=True)
            return
        ok("Повторяю регистрацию...")
        try:
            bot.edit_message_reply_markup(uid, msg.message_id, reply_markup=None)
        except Exception:
            pass
        run_in_background(finish_approval, saved['app'], saved.get('comment', ''), uid)
        return

    # --- Поиск ---
    if data == "admin_search":
        admin_states[uid] = {'action': 'search'}
        ok()
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("❌ Отмена", callback_data="cancel_admin_search"))
        safe_send(uid, "🔍 Введите ник (или его часть) для поиска:", reply_markup=markup)
        return
    if data == "cancel_admin_search":
        if admin_states.get(uid, {}).get('action') in ('search', 'journal_player', 'staff_add', 'word_add'):
            del admin_states[uid]
        flush_admin_notifications(uid)
        ok(); send_admin_menu(uid, edit_message=msg); return

    # --- Статистика и история заявок ---
    if data in ("admin_menu_stats", "back_to_stats"):
        ok(); show_statistics(uid, edit_message=msg); return
    if data == "show_approved":
        ok(); show_approved_list(uid, edit_message=msg); return
    if data == "show_rejected":
        ok(); show_rejected_list(uid, edit_message=msg); return
    if data.startswith('approved_page_'):
        ok(); show_approved_list(uid, page=int(data.split('_')[2]), edit_message=msg); return
    if data.startswith('rejected_page_'):
        ok(); show_rejected_list(uid, page=int(data.split('_')[2]), edit_message=msg); return
    if data == "show_apphistory":
        ok(); show_application_history(uid, page=0, edit_message=msg); return
    if data.startswith('apphistory_page_'):
        ok(); show_application_history(uid, page=int(data.split('_')[2]), edit_message=msg); return
    if data.startswith('apphistory_view_'):
        ok(); show_application_card(uid, int(data.split('_')[2]), edit_message=msg); return

    # --- Сообщения и диалоги ---
    if data == "admin_menu_messages":
        ok(); show_messages_menu(msg, edit_message=msg); return
    if data.startswith('msg_page_'):
        ok(); show_messages_menu(msg, page=int(data.split('_')[2]), edit_message=msg); return
    if data.startswith('msg_cat_'):
        parts = data.split('_')  # msg_cat_{category}_{page}
        ok(); show_messages_menu(msg, page=int(parts[3]), edit_message=msg, category=parts[2]); return
    if data.startswith('user_profile_'):
        ok(); show_user_profile(uid, data.split('_')[2], msg); return
    if data in ("admin_end_dialog", "end_dialog"):
        # если админ в этом диалоге ещё ничего не написал, переспрашиваем: закрытие игрок видит сразу
        target = dialogs.get(uid)
        msgs = storage.get_messages(target, 1) if target else []
        answered = bool(msgs) and msgs[-1]['from'] != 'user'
        if target and not answered:
            keys = types.InlineKeyboardMarkup()
            keys.row(types.InlineKeyboardButton("✅ Да, закрыть", callback_data=f"endclose_{target}"),
                     types.InlineKeyboardButton("Отмена", callback_data="close_cancel"))
            safe_send(uid, f"Закрыть диалог с {escape_html(enrich_user_label(target))}, не ответив?\n"
                           f"<i>Игрок получит сообщение, что диалог завершён.</i>",
                      parse_mode='HTML', reply_markup=keys)
            ok()
            return
        ok(); end_dialog(admin_id=uid); return
    if data.startswith('endclose_'):
        ok(); end_dialog(admin_id=uid); return
    if data == "pause_dialog":
        target = dialogs.pop(uid, None)
        if not target:
            ok("Диалог уже завершён."); return
        audit(uid, 'dialog_paused', target, player_nick(target))
        if not get_ticket(target):  # админ написал первым: без тикета ответ игрока не дошёл бы
            open_ticket(target, nick=player_nick(target))
        ticket = get_ticket(target)
        ok("Тикет остаётся открытым")
        safe_send(uid, f"⏸ Вы отошли от диалога с <b>{escape_html(get_user_label(target))}</b>. "
                       f"Тикет #{ticket['id']} открыт: когда игрок напишет, придёт уведомление "
                       f"с кнопкой «💬 Ответить». Ваши сообщения игроку больше не уходят.", parse_mode='HTML')
        send_admin_menu(uid)
        return
    if data.startswith('askclose_'):
        # спрашиваем, потому что закрытие обращения игрок видит сразу и вернуть тикет нельзя
        target = int(data.split('_')[1])
        ticket = get_ticket(target)
        if not ticket:
            ok("Обращение уже закрыто.", alert=True)
            return
        keys = types.InlineKeyboardMarkup()
        keys.row(types.InlineKeyboardButton("🔒 Да, закрыть", callback_data=f"admin_close_ticket_{target}"),
                 types.InlineKeyboardButton("Отмена", callback_data="close_cancel"))
        safe_send(uid, f"Закрыть обращение #{ticket['id']} от {escape_html(enrich_user_label(target))} без ответа?\n"
                       f"<i>Игрок получит сообщение, что тикет закрыт.</i>", parse_mode='HTML', reply_markup=keys)
        ok()
        return
    if data == "close_cancel":
        ok("Отменено")
        try:
            bot.delete_message(msg.chat.id, msg.message_id)
        except Exception:
            pass
        return
    if data.startswith('admin_close_ticket_'):
        target = int(data.split('_')[3])
        ticket = get_ticket(target)
        was_unread = str(target) in unread_messages
        clear_unread(target)  # закрытое обращение уходит из «Не отвеченных»
        from_notification = bool(msg.text and msg.text.startswith("📬 Обращение"))
        talker = dialog_admin(target)
        if talker is not None:
            dialogs.pop(talker, None)
            if talker != uid:
                safe_send(talker, f"🔇 Диалог с {enrich_user_label(target)} завершён: {staff_name(uid)} закрыл обращение.")
        if ticket:
            close_ticket(target)
            safe_send(target, tr(target, 'ticket_closed_by_admin', id=ticket['id']),
                      reply_markup=main_keyboard(is_admin=False, user_id=target))
            ok(f"Тикет #{ticket['id']} закрыт.")
        elif was_unread:
            ok("Отмечено как прочитанное.")
        else:
            ok("Тикет уже закрыт.")
        if ticket or was_unread:
            audit(uid, 'ticket_closed', target, player_nick(target), f"тикет #{ticket['id']}" if ticket else "")
        close_notices('ticket', target, f"🔒 <b>Закрыто без ответа</b> · {escape_html(staff_name(uid))}")
        if not from_notification:
            show_messages_menu(msg, edit_message=msg)
        return
    if data.startswith('reply_'):
        target = int(data.split('_')[1])
        if target in staff:
            ok("Это член команды, ему можно написать напрямую.", alert=True); return
        talker = dialog_admin(target)
        if talker is not None and talker != uid:
            if staff[uid]['role'] != ROLE_OWNER:
                ok(f"С этим игроком уже ведёт диалог {staff_name(talker)}.", alert=True); return
            dialogs.pop(talker, None)  # владелец забирает диалог себе
            safe_send(talker, f"👑 {staff_name(uid)} забрал(а) диалог с {enrich_user_label(target)}.")
        if uid in dialogs and dialogs[uid] != target:
            end_dialog(admin_id=uid, quiet_admin=True)  # у админа один диалог за раз
        waiting, intro = unanswered_messages(target), dialog_intro(uid, target)
        dialogs[uid] = target
        clear_unread(target)
        audit(uid, 'dialog_opened', target, player_nick(target))
        close_notices('ticket', target, f"💬 <b>Отвечает:</b> {escape_html(staff_name(uid))}")
        i_markup = types.InlineKeyboardMarkup()
        i_markup.row(types.InlineKeyboardButton("✅ Ответил, закрыть", callback_data="end_dialog"),
                     types.InlineKeyboardButton("⏸ Отойти", callback_data="pause_dialog"))
        row = [types.InlineKeyboardButton("🔒 Закрыть без ответа", callback_data=f"askclose_{target}")]
        if can(uid, 'block'):
            row.append(types.InlineKeyboardButton("🚫 Заблокировать", callback_data=f"block_{target}"))
        i_markup.row(*row)
        i_markup.row(types.InlineKeyboardButton("🏠 Меню", callback_data="admin_back"))
        for x in [x for x in waiting if x['file']][-5:]:
            try:
                send_media(uid, x['file'], f"🖼 {fmt_time(x['time'], uid, '%d.%m %H:%M')}")
            except Exception as e:
                log_error(e)
        safe_send(uid, intro, parse_mode='HTML', reply_markup=i_markup)
        try:
            tchat = bot.get_chat(target)
            t_nick = next((a.get('nick', '') for a in pending.values() if str(a.get('user_id')) == str(target)), "")
            discord_dialog_opened(t_nick or f"ID {target}", target, tchat.username or "", staff_name(uid))
        except Exception:
            pass
        safe_send(target, tr(target, 'dialog_started'), reply_markup=main_keyboard(is_admin=False, user_id=target))
        ok("Диалог открыт")
        return
    if data.startswith('hist_'):
        target = int(data.split('_')[1])
        msgs = storage.get_messages(target, 30)
        if not msgs:
            ok("История пуста."); return
        lines = []
        for x in msgs:
            who = '👤 Игрок' if x['from'] == 'user' else f"👑 {x.get('by') or 'Админ'}"
            lines.append(f"{who} [{fmt_time(x['time'], uid)}]:\n{x['text']}")
        history_text = f"📜 История с {enrich_user_label(target)}:\n\n" + "\n\n".join(lines)
        hist_markup = types.InlineKeyboardMarkup(row_width=1)
        hist_markup.add(types.InlineKeyboardButton("🔙 Назад к профилю", callback_data=f"user_profile_{target}"))
        hist_markup.add(types.InlineKeyboardButton("🏠 Главное меню", callback_data="admin_back"))
        safe_send_long(uid, history_text, reply_markup=hist_markup)
        ok()
        return

    # --- Блокировки в боте ---
    if data == "show_blocked":
        ok(); show_blocked_users(uid, edit_message=msg); return
    if data.startswith('block_'):
        target = int(data.split('_')[1])
        if target in staff:
            ok("Это член команды. Сначала снимите доступ в разделе «Команда».", alert=True); return
        if uid in dialogs and dialogs[uid] != target:
            ok("⚠️ Сначала завершите активный диалог!", alert=True); return
        if uid in admin_states:
            ok("Сначала закончите предыдущее действие.", alert=True); return
        admin_states[uid] = {'action': 'block', 'user_id': str(target), 'actor': uid,
                             'msg_chat_id': msg.chat.id, 'msg_message_id': msg.message_id}
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("Пропустить", callback_data="skip_admin_comment"),
                   types.InlineKeyboardButton("Отмена", callback_data="cancel_admin_comment"))
        safe_send(uid, f"✍️ Введите причину блокировки для {enrich_user_label(target)} или нажмите кнопку:", reply_markup=markup)
        ok()
        return
    if data.startswith('unblock_'):
        target = int(data.split('_')[1])
        do_unblock(uid, target)
        ok(f"Пользователь {target} разблокирован.")
        if msg and msg.text and msg.text.startswith("🚫 Заблокированные"):
            show_blocked_users(uid, edit_message=msg)
        return

    # --- Управление и настройки ---
    if data == "admin_menu_controls":
        ok(); show_admin_controls(uid, edit_message=msg); return
    if data == "tz_menu":
        markup = types.InlineKeyboardMarkup(row_width=2)
        current = tz_of(uid)
        markup.add(*[types.InlineKeyboardButton(("✅ " if tz == current else "") + label, callback_data=f"tz_set_{i}")
                     for i, (label, tz) in enumerate(timeutil.TIMEZONES)])
        markup.row(types.InlineKeyboardButton("🔙 Назад", callback_data="admin_menu_controls"))
        now = timeutil.now_iso()
        edit_message_safe(uid, msg.message_id,
                          f"🕐 <b>Часовой пояс</b>\nВо всех карточках, журнале и списках время будет в выбранном поясе.\n"
                          f"Сейчас у вас: {fmt_time(now, uid)}",
                          parse_mode='HTML', reply_markup=markup)
        ok(); return
    if data.startswith('tz_set_'):
        label, tz = timeutil.TIMEZONES[int(data.split('_')[2])]
        db_exec("UPDATE staff SET tz=? WHERE tg_id=?", (tz, uid))
        if not db_exec("SELECT 1 FROM staff WHERE tg_id=?", (uid,), fetch=True):
            db_exec("INSERT INTO staff (tg_id, name, role, added_by, added_at, tz) VALUES (?,?,?,?,?,?)",
                    (uid, staff_name(uid), staff[uid]['role'], uid, timeutil.now_iso(), tz))
        load_staff()
        ok(f"Пояс: {label}")
        show_admin_controls(uid, edit_message=msg)
        return
    if data == "admin_export":
        ok("Готовлю файл...")
        path = f"export_{uid}.csv"
        try:
            storage.export_applications_csv(path)
            with open(path, 'rb') as f:
                bot.send_document(uid, f, visible_file_name=f"zayavki_{fmt_time(timeutil.now_iso(), uid, '%Y-%m-%d')}.csv",
                                  caption="📤 История заявок. Время в файле в UTC, паролей нет.")
        except Exception as e:
            log_error(e)
            safe_send(uid, f"⚠️ Не удалось выгрузить: {e}")
        finally:
            try:
                os.remove(path)
            except OSError:
                pass
        return
    if data in ("admin_status", "admin_help"):
        back = types.InlineKeyboardMarkup().row(
            types.InlineKeyboardButton("🔙 Управление", callback_data="admin_menu_controls"),
            types.InlineKeyboardButton("🏠 Меню", callback_data="admin_back"))
        if data == "admin_status":
            edit_message_safe(uid, msg.message_id, "📊 <b>Статус</b>\n\n" + escape_html(status_text(uid)), parse_mode='HTML', reply_markup=back)
        else:
            edit_message_safe(uid, msg.message_id, admin_help_text(uid), parse_mode='HTML', reply_markup=back)
        ok(); return
    if data in ("admin_pause", "admin_resume"):
        set_paused(uid, data == "admin_pause")
        ok("Регистрация приостановлена." if data == "admin_pause" else "Регистрация возобновлена.")
        show_admin_controls(uid, edit_message=msg)
        return
    confirm_texts = {
        'admin_clearstats': ("clearstats", "✅ Да, очистить статистику", "Вы уверены, что хотите очистить всю статистику и заявки?"),
        'admin_resettimers': ("resettimers", "✅ Да, сбросить таймеры", "Сбросить 24-часовой таймер повторной заявки для всех пользователей?"),
        'admin_cleardialogs': ("cleardialogs", "✅ Да, очистить диалоги", "Вы уверены, что хотите очистить историю всех диалогов?"),
    }
    if data in confirm_texts:
        key, yes_text, question = confirm_texts[data]
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton(yes_text, callback_data=f"confirm_{key}_yes"),
                   types.InlineKeyboardButton("❌ Нет", callback_data=f"confirm_{key}_no"))
        safe_send(uid, question, reply_markup=markup)
        ok()
        return
    if data in ("confirm_clearstats_no", "confirm_resettimers_no", "confirm_cleardialogs_no"):
        ok("Отменено.")
        try:
            bot.edit_message_reply_markup(uid, msg.message_id, reply_markup=None)
        except Exception:
            pass
        return
    if data == "confirm_clearstats_yes":
        storage.backup()  # на случай, если нажали по ошибке
        storage.clear_applications()
        pending.clear()
        audit(uid, 'clear_stats')
        ok("Статистика и заявки очищены.")
        safe_send(uid, "🧹 Статистика и заявки полностью очищены.")
        return
    if data == "confirm_resettimers_yes":
        last_application.clear()
        audit(uid, 'reset_timers')
        ok("Таймеры сброшены.")
        safe_send(uid, "⏰ Таймеры 24-часового ожидания сброшены для всех пользователей.")
        send_admin_menu(uid)
        return
    if data == "confirm_cleardialogs_yes":
        storage.backup()  # на случай, если нажали по ошибке
        storage.clear_messages(); unread_messages.clear()
        active_tickets.clear()
        audit(uid, 'clear_dialogs')
        ok("История диалогов очищена.")
        safe_send(uid, "🗑 История диалогов и все тикеты полностью очищены.")
        return

    # --- Автопринятие, рейд-режим, словарь (владелец) ---
    if data == "auto_menu":
        ok(); show_auto_settings(uid, edit_message=msg); return
    if data == "auto_toggle":
        value = not auto_enabled()
        storage.set_setting('auto_enabled', value)
        audit(uid, 'auto_on' if value else 'auto_off')
        post_discord({"embeds": [{"title": "🤖 Автопринятие " + ("включено" if value else "выключено"), "color": 0x9b59b6,
                                  "description": f"Изменил: {staff_name(uid)}", "timestamp": timeutil.now_iso()}]})
        ok("Автопринятие включено" if value else "Автопринятие выключено")
        show_auto_settings(uid, edit_message=msg)
        return
    if data in ("raid_on", "raid_off"):
        if data == "raid_on" and not raid_active():
            set_raid(True, actor=uid)
        elif data == "raid_off" and raid_active():
            set_raid(False, actor=uid)
        ok()
        if msg.text and msg.text.startswith("🤖 Автопринятие"):
            show_auto_settings(uid, edit_message=msg)
        else:
            try:
                bot.edit_message_reply_markup(uid, msg.message_id, reply_markup=None)
            except Exception:
                pass
        return
    if data == "raid_auto_toggle":
        value = not storage.setting('raid_auto', True)
        storage.set_setting('raid_auto', value)
        audit(uid, 'raid_auto_on' if value else 'raid_auto_off')
        ok(); show_auto_settings(uid, edit_message=msg); return
    if data == "words_list":
        ok(); show_words(uid, edit_message=msg); return
    if data == "words_add":
        admin_states[uid] = {'action': 'word_add'}
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("❌ Отмена", callback_data="cancel_admin_search"))
        safe_send(uid, "📖 Напишите слово или часть слова (латиницей или по-русски). Несколько слов — через пробел.",
                  reply_markup=markup)
        ok(); return
    if data.startswith('words_del_'):
        words = owner_words()
        i = int(data.split('_')[2])
        if 0 <= i < len(words):
            removed = words.pop(i)
            storage.set_setting('bad_words', words)
            audit(uid, 'word_removed', details=removed)
        ok(); show_words(uid, edit_message=msg); return

    # --- Журнал ---
    if data == "jr_pick":
        ok(); show_journal_staff_pick(uid, msg); return
    if data == "jr_ask":
        admin_states[uid] = {'action': 'journal_player'}
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("❌ Отмена", callback_data="cancel_admin_search"))
        safe_send(uid, "🔍 Введите ник игрока или его Telegram ID:", reply_markup=markup)
        ok()
        return
    if data.startswith('jr_'):
        _, mode, value, page = data.split('_')
        ok(); show_journal(uid, mode, int(value), int(page), edit_message=msg); return

    # --- Команда ---
    if data == "staff_list":
        ok(); show_staff_list(uid, edit_message=msg); return
    if data == "staff_add":
        admin_states[uid] = {'action': 'staff_add'}
        markup = types.InlineKeyboardMarkup()
        markup.add(types.InlineKeyboardButton("❌ Отмена", callback_data="cancel_admin_search"))
        safe_send(uid, "➕ <b>Новый член команды</b>\n\nОтправьте его Telegram ID числом.\n"
                       "Человек может узнать свой ID, написав этому боту команду /id.",
                  parse_mode='HTML', reply_markup=markup)
        ok()
        return
    if data.startswith('staff_card_'):
        ok(); show_staff_card(uid, int(data.split('_')[2]), edit_message=msg); return
    if data.startswith('staff_new_') or data.startswith('staff_role_'):
        _, kind, member, role = data.split('_')
        member = int(member)
        if role not in (ROLE_ADMIN, ROLE_HELPER) or member == ADMIN_ID:
            ok(); return
        if kind == 'new' and member in staff:
            ok("Этот человек уже в команде."); show_staff_card(uid, member, edit_message=msg); return
        name = staff[member]['name'] if member in staff else tg_display_name(member)
        db_exec("INSERT OR REPLACE INTO staff (tg_id, name, role, added_by, added_at) VALUES (?,?,?,?, "
                "COALESCE((SELECT added_at FROM staff WHERE tg_id=?), ?))",
                (member, name, role, uid, member, timeutil.now_iso()))
        load_staff()
        blocked_users.discard(member)
        audit(uid, 'staff_added' if kind == 'new' else 'staff_role', member, name, ROLE_NAMES[role])
        discord_staff_change("👥 Новый член команды" if kind == 'new' else "👥 Роль изменена",
                             name, member, ROLE_NAMES[role], staff_name(uid))
        safe_send(member, f"🛡 Вам выдан доступ к админке TotemCraft.\nРоль: <b>{ROLE_NAMES[role]}</b>\n\nНажмите /start, чтобы открыть панель.",
                  parse_mode='HTML')
        ok("Готово")
        show_staff_card(uid, member, edit_message=msg)
        return
    if data.startswith('staff_del_'):
        member = int(data.split('_')[2])
        markup = types.InlineKeyboardMarkup()
        markup.row(types.InlineKeyboardButton("✅ Да, снять доступ", callback_data=f"staff_delok_{member}"),
                   types.InlineKeyboardButton("❌ Нет", callback_data=f"staff_card_{member}"))
        edit_message_safe(uid, msg.message_id, f"Снять доступ к админке у {escape_html(staff_name(member))}?\n"
                                               f"Журнал его действий сохранится.", parse_mode='HTML', reply_markup=markup)
        ok()
        return
    if data.startswith('staff_delok_'):
        member = int(data.split('_')[2])
        if member == ADMIN_ID or member not in staff:
            ok(); return
        name = staff_name(member)
        end_dialog(admin_id=member, quiet_admin=True)
        admin_states.pop(member, None)
        player_view.discard(member)
        for app_id, who in list(app_claims.items()):
            if who == member:
                app_claims.pop(app_id, None)
        db_exec("DELETE FROM staff WHERE tg_id=?", (member,))
        load_staff()
        audit(uid, 'staff_removed', member, name)
        discord_staff_change("👥 Доступ снят", name, member, "нет", staff_name(uid))
        safe_send(member, "Доступ к админке TotemCraft снят.")
        send_main_menu(member)
        ok("Доступ снят")
        show_staff_list(uid, edit_message=msg)
        return

    ok()


# ---------- Обработка решения по заявке ----------
def process_admin_decision(action, user_id_str, comment, state):
    """Решение по заявке. state['actor'] — кто решил; None — автомат (автопринятие)."""
    actor = state['actor'] if 'actor' in state else ADMIN_ID
    decider = state.get('decider_name') or (staff_name(actor) if actor is not None else "🤖 автоматически")
    conflict = None
    with decision_lock:
        app_claims.pop(user_id_str, None)
        app = pending.get(user_id_str)
        if app and action == 'approve' and not app.get('test_by') and nick_taken(app['nick']):
            conflict = app
        if not app:
            if actor is not None:
                safe_send(actor, "⚠️ Заявка не найдена: игрок её отменил или её уже рассмотрел коллега.")
                send_admin_menu(actor)
            return
        if conflict:  # пока заявка ждала, ник достался другому: одобрять нельзя, заявка остаётся в очереди
            schedule_auto(user_id_str, conflict)
            if actor is not None:
                safe_send(actor, f"⚠️ Ник <code>{escape_html(conflict['nick'])}</code> уже занят, заявка не одобрена. "
                                 f"Отклоните её с причиной.", parse_mode='HTML')
                send_admin_menu(actor)
            return
        status = 'Одобрено' if action == 'approve' else 'Отклонено'
        test_by = app.get('test_by')
        if not test_by:
            storage.add_application(app, status, comment, actor, decider)
        del pending[user_id_str]
        if action == 'reject':
            last_application.pop(user_id_str, None)  # после отказа новую заявку можно подать сразу
    details = (comment or '') + (' [тестовая заявка]' if test_by else '')
    if actor is None and not state.get('decider_name'):
        details = "автоматически: " + state.get('auto_desc', '') + details
    audit(actor, 'approved' if action == 'approve' else 'rejected', app['user_id'], app['nick'], details,
          actor_name=state.get('decider_name'))

    # Карточка заявки остаётся в чате с пометкой решения и того, кто решил
    action_icon = "✅" if action == 'approve' else "❌"
    action_label = "ОДОБРЕНО" if action == 'approve' else "ОТКЛОНЕНО"
    decided_at = when(timeutil.now_iso(), actor)
    closed_title = lambda chat_id: app_closed_text(user_id_str, app, chat_id)
    extra = ""
    if comment:
        extra += f"\n💬 Комментарий администратора: {escape_html(comment)}"
    if test_by:
        extra += "\n🧪 тестовая, на сервере не регистрировалась"
    own = (state.get('app_msg_chat_id', actor), state.get('app_msg_message_id'))
    if own[1]:
        try:
            bot.edit_message_text(
                chat_id=own[0], message_id=own[1],
                text=f"{closed_title(own[0])}\n\n{action_icon} <b>{action_label}</b> {decided_at} · {escape_html(decider)}{extra}",
                parse_mode='HTML', reply_markup=closed_markup(own[0], user_id_str))
        except Exception:
            pass
    # У коллег уведомление тоже закрывается: сведения о заявке остаются, кнопки уходят
    close_notices('app', user_id_str, f"{action_icon} <b>{action_label}</b> {{t}} · {escape_html(decider)}{extra}",
                  title=closed_title, skip=own, markup=lambda cid: closed_markup(cid, user_id_str))

    if state.get('prompt_msg_id') and actor is not None:
        try:
            bot.delete_message(chat_id=actor, message_id=state['prompt_msg_id'])
        except Exception:
            pass

    if action == 'approve' and not test_by:
        run_in_background(finish_approval, app, comment, actor)
    else:
        run_in_background(notify_player_decision, action, user_id_str, app, comment)
    discord_decision_notify(app["nick"], status, (comment or "") + (" [тестовая заявка]" if test_by else ""), decider)
    if actor is not None:  # автомату и ИИ-ассистенту панель слать некуда
        send_admin_menu(actor)

def notify_player_decision(action, user_id_str, app, comment):
    try:
        if action == 'approve':
            uid_int = int(user_id_str)
            msg = tr(uid_int, 'approved', nick=escape_html(app['nick']), password=escape_html(app['password']),
                     steps=join_steps(uid_int, app['nick']))
            if comment:
                msg += tr(uid_int, 'approved_comment', comment=escape_html(comment))
            safe_send_long(uid_int, msg, parse_mode='HTML', reply_markup=main_keyboard(is_admin=False, user_id=uid_int))
        else:
            msg = tr(user_id_str, 'rejected')
            if comment:
                msg += tr(user_id_str, 'rejected_comment', comment=comment)
            msg += tr(user_id_str, 'rejected_retry', menu=tr(user_id_str, 'btn_main_menu'))
            safe_send_long(int(user_id_str), msg, reply_markup=main_keyboard(is_admin=False, user_id=int(user_id_str)))
    except Exception as e:
        log_error(e)

# ---------- Блокировка ----------
def process_block(user_id_str, reason, original_msg, actor=ADMIN_ID):
    try:
        uid = int(user_id_str)
    except ValueError:
        safe_send(actor, "Некорректный ID."); return
    if uid in staff:
        safe_send(actor, "Это член команды. Сначала снимите доступ в разделе «Команда».")
        return
    blocked_users.add(uid)
    audit(actor, 'blocked', uid, player_nick(uid), reason)

    # Завершаем диалог, если кто-то из команды его вёл
    talker = dialog_admin(uid)
    if talker is not None:
        dialogs.pop(talker, None)
        close_ticket(uid)
        if talker != actor:
            safe_send(talker, f"🔇 Диалог с {enrich_user_label(uid)} завершён: {staff_name(actor)} заблокировал пользователя.")
    clear_unread(uid)
    close_notices('ticket', uid, f"🚫 <b>Заблокирован</b> · {escape_html(staff_name(actor))}")

    msg_text = tr(uid, 'blocked_by_admin')
    if reason:
        msg_text += tr(uid, 'block_reason', reason=reason)
    try:
        bot.send_message(uid, msg_text, reply_markup=types.ReplyKeyboardRemove())
    except Exception as e:
        log_error(e)
        safe_send(actor, f"Заблокирован, но не удалось уведомить {uid}: {e}")

    if talker == actor:
        safe_send(actor, f"🔇 Диалог с {enrich_user_label(uid)} завершён — пользователь заблокирован.")
    safe_send(actor, f"🚫 Пользователь {uid} заблокирован.")
    try:
        t_nick = ""
        t_username = ""
        for app in pending.values():
            if str(app.get('user_id')) == str(uid):
                t_nick = app.get('nick', '')
                t_username = app.get('username', '')
                break
        if not t_username:
            try:
                t_username = bot.get_chat(uid).username or ""
            except Exception:
                pass
        discord_player_blocked(t_nick or f"ID {uid}", uid, t_username, reason, staff_name(actor))
    except Exception:
        pass
    send_admin_menu(actor)

# ---------- Ежедневное напоминание ----------
def daily_job():
    reload_pending()
    if pending:
        discord_daily_reminder()
        notify_staff('apps', f"⏳ Напоминание: в очереди {len(pending)} заявок(и). Проверьте бот.")


def backup_job():
    try:
        storage.backup()
    except Exception as e:
        log_error(e)

def run_scheduler():
    schedule.every().day.at("08:00", "Europe/Moscow").do(daily_job)
    schedule.every().day.at("04:00", "Europe/Moscow").do(backup_job)  # копия bot.db в backups/, 14 последних
    schedule.every(1).minutes.do(auto_job)  # автопринятие подошедших заявок и конец рейд-режима
    # запись, оборвавшаяся посреди отправки при прошлом запуске, иначе висела бы вечно
    storage.execute("UPDATE outbox SET status='failed', done_at=?, note=? WHERE status='sending'",
                    (timeutil.now_iso(), "бот перезапустился во время отправки, проверьте вручную"))
    schedule.every(10).seconds.do(outbox_job)  # ответы игрокам от Claude
    schedule.every(5).minutes.do(run_in_background, retry_registrations)  # регистрации, которые не прошли
    schedule.every().day.at("04:10", "Europe/Moscow").do(group_log_cleanup)
    while True:
        schedule.run_pending()
        time.sleep(5)

if __name__ == '__main__':
    # Владелец в списке команды под своим именем из Telegram
    if not db_exec("SELECT 1 FROM staff WHERE tg_id=?", (ADMIN_ID,), fetch=True):
        db_exec("INSERT INTO staff (tg_id, name, role, added_by, added_at) VALUES (?,?,?,?,?)",
                (ADMIN_ID, tg_display_name(ADMIN_ID), ROLE_OWNER, ADMIN_ID, timeutil.now_iso()))
        load_staff()
    # Описание бота до кнопки START: русское из BotFather, украинское и английское ставим отсюда
    for code, text in i18n.DESCRIPTION.items():
        try:
            bot.set_my_description(text, language_code=code)
            bot.set_my_short_description(i18n.SHORT_DESCRIPTION[code], language_code=code)
        except Exception as e:
            log_warning(f"описание бота ({code}) не обновлено: {e}")
    print("✅ TotemCraftBot запущен")
    threading.Thread(target=run_scheduler, daemon=True).start()
    bot.infinity_polling()
