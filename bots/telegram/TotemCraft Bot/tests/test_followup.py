"""Разговор игрока с администрацией не обрывается: ответ после закрытия, скриншоты, правка анкеты, отказ.
Запуск: python tests/test_followup.py <временная папка>"""
import os
import shutil
import sys
from datetime import timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fakes
from fakes import check, sent_to, buttons

WORK = sys.argv[1]
shutil.rmtree(WORK, ignore_errors=True)
MC = os.path.join(WORK, 'mc')
fakes.make_mc(MC)
OWNER, ADMIN, HELPER, A, B, C, D, E = 1000, 2000, 3000, 7001, 7002, 7003, 7004, 7005
ctx = fakes.start(os.path.join(WORK, 'bot'), MC, owner=OWNER, names={OWNER: 'Влад', ADMIN: 'Вася', HELPER: 'Петя'})
bot, storage, press, say, photo = ctx.bot, ctx.bot.storage, ctx.press, ctx.say, ctx.photo
bot.RATE_LIMIT = 10 ** 6
for i, n, r in ((ADMIN, 'Вася', 'admin'), (HELPER, 'Петя', 'helper')):
    storage.execute("INSERT INTO staff (tg_id, name, role, added_by, added_at) VALUES (?,?,?,?,?)",
                    (i, n, r, OWNER, bot.timeutil.now_iso()))
bot.load_staff()


def media(log, chat):
    return [p.get('photo') or p.get('document') for m, p in log if m in ('sendPhoto', 'sendDocument') and str(p['chat_id']) == str(chat)]


def guest_ticket(who, text):
    bot.user_states[who] = {'step': 'guest_message'}
    return say(who, text)


print("=== 1. Ответ игрока после закрытого диалога ===")
guest_ticket(A, 'не могу зайти')
press(OWNER, f'reply_{A}'); say(OWNER, 'Попробуйте сейчас'); _, log = press(OWNER, 'end_dialog')
check(bot.get_ticket(A) is None and any('просто напишите сюда' in x for x in sent_to(log, A)), "диалог закрыт, игроку сказано, что можно ответить")
n = storage.message_count(A)
log = say(A, 'Спасибо!')
check(bot.get_ticket(A) is None and not sent_to(log, OWNER) and storage.message_count(A) == n + 1, "«Спасибо!» сохранено, но обращение не открылось")
log = say(A, 'всё равно не пускает')
check(bot.get_ticket(A) and str(A) in bot.unread_messages, "обращение открылось снова")
check(all(any('всё равно не пускает' in x and 'после закрытия' in x for x in sent_to(log, c)) for c in (OWNER, ADMIN)), "владелец и админ получили сообщение")
check(not sent_to(log, HELPER), "помощнику обращения не приходят")
check(any('снова открыто' in x for x in sent_to(log, A)), "игроку подтвердили")
number = bot.get_ticket(A)['id']
say(A, 'ошибка та же')
check(bot.get_ticket(A)['id'] == number, "второе сообщение попало в то же обращение")
bot.close_ticket(A)
old = (bot.timeutil.now_utc() - timedelta(days=8)).isoformat(timespec='seconds')
storage.execute("UPDATE messages SET created_at=? WHERE tg_id=? AND sender='admin'", (old, A))
log = say(A, 'привет')
check(bot.get_ticket(A) is None and any('Главное меню' in x for x in sent_to(log, A)), "через 8 дней это уже новый разговор: меню")
log = say(B, 'привет')
check(bot.get_ticket(B) is None and any('Главное меню' in x for x in sent_to(log, B)), "кому мы не писали, тому просто меню")
for text, want in [('спасибо большое', True), ('Ок 👍', True), ('👍', True), ('Дякую!', True), ('спасибо, но не работает', False),
                   ('ок, а когда?', False), ('нет', False), ('100 64 -200', False)]:
    check(bot.is_thanks(text) is want, f"«{text}»: {'благодарность' if want else 'сообщение по делу'}")

print("\n=== 2. ИИ-ассистент ответил через очередь и закрыл ===")
guest_ticket(C, 'пропал сундук')
storage.execute("INSERT INTO outbox (created_at, tg_id, text, close) VALUES (?,?,?,1)", (bot.timeutil.now_iso(), C, 'Пришлите координаты'))
ctx.tg_log.clear(); bot.outbox_job()
check(bot.get_ticket(C) is None and any('просто напишите сюда' in x for x in sent_to(ctx.tg_log, C)), "ответ ушёл, обращение закрыто, приглашение ответить есть")
say(C, '100 64 -200')
check(bot.get_ticket(C) and '100 64' in bot.get_ticket(C)['message'], "координаты игрока не потерялись")

print("\n=== 3. Админ написал первым и отошёл ===")
press(ADMIN, f'reply_{D}'); say(ADMIN, 'Здравствуйте, это ваша ферма?')
_, log = press(ADMIN, 'pause_dialog')
check(bot.get_ticket(D) and any(f"#{bot.get_ticket(D)['id']}" in x for x in sent_to(log, ADMIN)), "тикет правда открыт, номер назван")
log = say(D, 'да, моя')
check(any('да, моя' in x for x in sent_to(log, ADMIN)), "ответ игрока дошёл")

print("\n=== 4. Скриншоты ===")
bot.close_ticket(B)
bot.user_states[B] = {'step': 'guest_message'}
log = photo(B, 'вот ошибка', file_id='shot1')
check(bot.get_ticket(B) and media(log, OWNER) == ['shot1'] and media(log, ADMIN) == ['shot1'], "скриншот вместо текста: обращение создано, картинка у админов")
check(not media(log, HELPER), "помощнику картинка не ушла")
check(storage.get_messages(B)[-1]['file'] == 'shot1', "картинка сохранена в переписке")
log = photo(B, '', file_id='a1', album='g1') + photo(B, '', file_id='a2', album='g1')
check([x for x in sent_to(log, B) if 'Добавлено' in x].__len__() == 1, "альбом из двух картинок: игроку один ответ")
_, log = press(OWNER, f'reply_{B}')
check(media(log, OWNER) == ['shot1', 'a1', 'a2'], f"при открытии диалога админ видит все неотвеченные картинки {media(log, OWNER)}")
log = photo(B, 'x' * 1024, file_id='png1', mime='image/png')
check([m for m, p in log if m == 'sendDocument' and p['chat_id'] == str(OWNER) or m == 'sendDocument' and p['chat_id'] == OWNER], "картинка файлом в диалоге ушла файлом")
press(OWNER, 'pause_dialog')
log = photo(B, '', mime='application/zip')
check(any('только текст и картинки' in x for x in sent_to(log, B)) and not media(log, OWNER), "архив админам не передаётся, игроку объяснено")
bot.user_states[E] = {'step': 'support_nick'}
log = photo(E, 'не пускает', file_id='e1')
check(any('игровой ник' in x for x in sent_to(log, E)), "картинка на шаге ника: бот сохранил её и спросил ник")
log = say(E, 'Zhenya77')
check(bot.get_ticket(E)['nick'] == 'Zhenya77' and media(log, OWNER) == ['e1'] and 'не пускает' in bot.get_ticket(E)['message'], "обращение с ником, текстом и картинкой")
F = 7006
log = photo(F)
check(any('приложить к обращению' in x for x in sent_to(log, F)) and not media(log, OWNER), "картинка просто так: подсказка, как обратиться")
bot.user_states[F] = {'step': 'password', 'nick': 'Foo_1'}
log = photo(F)
check(any('нужен текст' in x for x in sent_to(log, F)) and bot.user_states[F]['step'] == 'password', "картинка вместо пароля: просим текст")
del bot.user_states[F]
types = ctx.types
m = types.Message.de_json({'message_id': 5, 'date': 0, 'chat': {'id': F, 'type': 'private'}, 'from': {'id': F, 'is_bot': False, 'first_name': 'X'},
                           'voice': {'file_id': 'v', 'file_unique_id': 'v', 'duration': 3}})
ctx.tg_log.clear(); bot.handle_unsupported(m)
check(any('только текст и картинки' in x for x in sent_to(ctx.tg_log, F)), "на голосовое бот отвечает")
group = types.Message.de_json({'message_id': 5, 'date': 0, 'chat': {'id': -100, 'type': 'supergroup'}, 'from': {'id': F, 'is_bot': False, 'first_name': 'X'},
                               'sticker': {'file_id': 's', 'file_unique_id': 's', 'type': 'regular', 'width': 1, 'height': 1, 'is_animated': False, 'is_video': False}})
matched = [h for h in bot.bot.message_handlers if bot.bot._test_message_handler(h, group)]
check([h['function'].__name__ for h in matched] == ['group_media'], "стикер в группе видит только защита группы")
ctx.tg_log.clear(); bot.group_media(group)
check(not ctx.tg_log, "на стикер в группе бот не отвечает")

print("\n=== 5. Анкета: исправить ник и пароль перед отправкой ===")
G = 7007
bot.user_lang[str(G)] = 'ru'
press(G, 'menu_apply')
log = say(G, 'My Nick')
check(any('My_Nick' in x and 'пробел' in x for x in sent_to(log, G)), "ник с пробелом: понятное объяснение")
log = say(G, 'Привет')
check(any('П р и в е т' in x for x in sent_to(log, G)), "лишние символы перечислены по порядку")
say(G, '.Anna10')
check(bot.user_states[G]['nick'] == 'Anna10', "ник с точкой Bedrock принят без точки")
say(G, 'Str0ngPa55'); log = say(G, 'Пропустить')
b = buttons(log, G)
check('✏️ Изменить ник' in b and '✏️ Изменить пароль' in b and not any('комментарий' in x for x in b), f"кнопки исправления {b}")
press(G, 'edit_nick')
check(any('Недопустимый пароль' in x for x in sent_to(say(G, 'Str0ngPa55'), G)), "новый ник совпал с паролем: просим другой пароль")
log = say(G, 'An0therPa55')
check(any('Проверьте данные' in x and 'An0therPa55' in x for x in sent_to(log, G)), "после пароля сразу проверка, комментарий не переспрашивается")
press(G, 'edit_nick'); log = say(G, 'Anna_11')
check(any('Проверьте данные' in x and 'Anna_11' in x and 'An0therPa55' in x for x in sent_to(log, G)), "ник исправлен, остальное сохранилось")
press(G, 'confirm_yes'); press(G, 'rules_agree')
check(bot.pending[str(G)]['nick'] == 'Anna_11' and 'editing' not in bot.pending[str(G)], "в очереди исправленная заявка")
(t, _), _ = press(G, 'edit_nick')
check(t and 'устарела' in t, "старая кнопка правки после отправки объясняет, что заявка устарела")
log = say(G, '/start')
check(not any('Жалоба' in x or 'аявк' in x for x in buttons(log, G)), "пока заявка ждёт, кнопок-ловушек в меню нет")
_, log = press(G, 'menu_apply')
check(any('уже есть активная' in x for x in sent_to(log, G)), "повторная подача: «уже есть заявка», а не таймер")

print("\n=== 6. Отказ и одобрение ===")
press(ADMIN, f'reject_{G}'); log = say(ADMIN, 'Нужен другой ник')
check(any('Нужен другой ник' in x and 'сразу' in x for x in sent_to(log, G)), "в отказе сказано, что новую заявку можно подать сразу")
_, log = press(G, 'menu_apply')
check(any('шаг 1' in x for x in sent_to(log, G)), "и её правда можно подать сразу")
say(G, 'Anna_12'); say(G, 'Str0ngPa55'); say(G, 'Пропустить'); press(G, 'confirm_yes'); press(G, 'rules_agree')
press(ADMIN, f'approve_{G}'); say(ADMIN, '-')
b = buttons(say(G, '/start'), G)
check(b[0] == '🎮 Как зайти' and 'Жалоба' in b[1] and b.index('📝 Заявка на другой ник') > 2, f"играющему: как зайти, связь с нами, подача ниже {b}")
_, log = press(G, 'menu_join')
check(any('.Anna_12' in x and '19132' in x and 'ru.totemcraft.net' in x and 'Забыли пароль' in x and 'Str0ngPa55' not in x for _, x in fakes.edited(log)),
      "«Как зайти»: адреса, порт, ник для телефона, забытый пароль; сам пароль не показан")
_, log = press(F, 'menu_join')
check(any('Главное меню' in x for _, x in fakes.edited(log)), "без одобренной заявки «Как зайти» ведёт в меню")
for lang, words in (('ru', 'только те, кто рядом'), ('uk', 'лише ті, хто поруч'), ('en', 'only players nearby')):
    body = bot.i18n.HANDBOOK[lang]['commands'][1]
    check(words in body and '/autolock' in body, f"{lang}: в командах есть ближний чат и автоприват")
_, log = press(G, 'menu_apply')
check(any('подождите' in x for x in sent_to(log, G)), "после одобрения ожидание 24 часа осталось")

print("\n=== 7. Справочник ===")
for lang, words in (('ru', ('Читы', 'Реклама')), ('uk', ('Чити', 'Реклама')), ('en', ('Cheats', 'Advertising'))):
    text = bot.i18n.HANDBOOK[lang]['rules'][1]
    check(all(w in text for w in words), f"{lang}: в правилах есть читы и реклама")
check(not [d for m, d in ctx.tg_errors if 'parse' in d or 'too long' in d or 'non-empty' in d], "нет ошибок разметки Telegram")
fakes.finish()
