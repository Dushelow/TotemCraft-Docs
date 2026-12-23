"""TotemCraftCore: замена закрывшейся Лакуны на сервере TotemCraft.

Пять задач:
1. Галочка в «регистрации» выдаёт роли Verified и «Игрок сервера».
2. Журнал событий Дискорда в «логи-дискорда» (кроме изменений каналов ботами).
3. Личные голосовые комнаты: заход в «войсчат» создаёт комнату игрока.
4. Галерея: тред под постом и реакция 👍.
5. Ивенты: тред под анонсом.
6. Задачи админ-чата: /dushelow, /totemcraft, /adminbot, /admin (одно и то же) записывают задачу в базу.
   Команды скрыты от всех без права «Отправка в тайм-аут», писать могут модератор и выше и владелец.
   Задачи разбирает ИИ-ассистент в 06:00 и 21:00 (срочные сразу) и отвечает в админ-чат.
7. Защита от спама, рекламы и запрещённого (правила в guard.py): явное наказывает сам, о подозрительном зовёт модераторов.
"""
import asyncio
import io
import json
import os
import time
from datetime import datetime, timedelta, timezone

import aiohttp
import discord
from discord import app_commands
from discord.ext import tasks
from dotenv import load_dotenv

import feed
import guard
import lexicon
import logic
from storage import Storage

load_dotenv(os.getenv("TOTEMCRAFTCORE_ENV", "/home/totemcraftcore/.env"))


def _id(name: str) -> int:
    return int(os.environ[name])


BOT_TOKEN          = os.environ["BOT_TOKEN"]
SERVER_BOT_TOKEN   = os.getenv("SERVER_BOT_TOKEN", "")  # настоящий бот «TotemCraft | Ванильный сервер», с ролями
GUILD_ID           = _id("GUILD_ID")
LOG_CHANNEL_ID     = _id("LOG_CHANNEL_ID")
VERIFY_CHANNEL_ID  = _id("VERIFY_CHANNEL_ID")
VERIFY_EMOJI       = os.getenv("VERIFY_EMOJI", "✅")
VERIFY_ROLE_IDS    = [int(x) for x in os.environ["VERIFY_ROLE_IDS"].split(",") if x.strip()]
GALLERY_CHANNEL_ID = _id("GALLERY_CHANNEL_ID")
GALLERY_REACTION   = os.getenv("GALLERY_REACTION", "👍")
EVENTS_CHANNEL_ID  = _id("EVENTS_CHANNEL_ID")
VOICE_HUB_ID       = _id("VOICE_HUB_CHANNEL_ID")
VOICE_CATEGORY_ID  = _id("VOICE_CATEGORY_ID")
DB_PATH            = os.getenv("DB_PATH", "/home/totemcraftcore/totemcraftcore.db")
MESSAGE_KEEP_DAYS  = int(os.getenv("MESSAGE_KEEP_DAYS", "30"))
ADMIN_CHAT_ID      = int(os.getenv("ADMIN_CHAT_ID", "1454170538095153252"))
SERVER_BOT_ID      = int(os.getenv("SERVER_BOT_ID", "1559465125055037540"))  # «TotemCraft | Ванильный сервер»
SERVER_BOT_NAME    = "TotemCraft | Ванильный сервер"
DUTY_DIR           = os.getenv("DUTY_DIR", "/var/lib/tcclaude")  # ИИ-ассистент (служба tcclaude-duty)

REPORT_CHANNEL_ID  = int(os.getenv("REPORT_CHANNEL_ID", "1454170538095153249"))   # «отчёты»
GENERAL_CHANNEL_ID = int(os.getenv("GENERAL_CHANNEL_ID", "1454170538326102214"))  # «общий-чат»
# хроника и рыбалка для чата на сайте (feed.py): каналы, куда DiscordSRV шлёт карточки, и сам бот DiscordSRV
FEED_FILE          = os.getenv("FEED_FILE", "/var/lib/tc-events/events.json")
FEED_CHANNEL_IDS   = [int(x) for x in os.getenv("FEED_CHANNEL_IDS", "1511120208054583327,1507088501974372496").split(",") if x.strip()]
FEED_CHAT_ID       = int(os.getenv("FEED_CHAT_ID", "1459214192539205696"))  # общий чат, тот же, что видят в игре; 0: не показывать
FEED_BOT_ID        = int(os.getenv("FEED_BOT_ID", "1454174423547383929"))
GUARD_ON           = os.getenv("GUARD_ON", "1") == "1"
# Кого звать: роли Модератор и Администратор (&номер) и люди с доступом в админ-чат без роли (просто номер)
GUARD_PING         = os.getenv("GUARD_PING", "&1454170537113681967,&1454170537113681968,1010967551343349820")
# Полезные чужие серверы: приглашения туда не реклама (tmcc: TMC Catalogue, каталог схем ферм)
GUARD_INVITES_OK   = os.getenv("GUARD_INVITES_OK", "tmcc")
GUARD_PUBLIC       = {"invite": "реклама запрещена", "promo": "реклама запрещена", "scam": "мошеннические ссылки запрещены",
                      "porn": "такие ссылки запрещены", "illegal": "запрещённые темы", "politics": "политика запрещена",
                      "nazi": "нацистские отсылки запрещены", "family": "оскорбление родных запрещено"}  # остальное: «спам запрещён»

GREEN, RED, ORANGE = 0x43B581, 0xF04747, 0xFAA61A

intents = discord.Intents.default()
intents.members = True
intents.message_content = True


def log(text: str):
    print(f"[TotemCraftCore] {text}", flush=True)


def who(user) -> str:
    if user is None:
        return "неизвестно"
    return f"{user.mention} ({user.name})"


def embed(title: str, color: int, description: str | None = None,
          fields: list[tuple[str, str, bool]] = (), footer: str | None = None) -> discord.Embed:
    e = discord.Embed(title=title, color=color, description=description,
                      timestamp=datetime.now(timezone.utc))
    for name, value, inline in fields:
        e.add_field(name=name, value=logic.truncate(value or "-", logic.FIELD_MAX), inline=inline)
    if footer:
        e.set_footer(text=footer)
    return e


class TotemCraftCore(discord.Client):
    def __init__(self):
        super().__init__(intents=intents)
        self.store = Storage(DB_PATH)
        self.feed = feed.Feed(FEED_FILE)
        self._room_lock = asyncio.Lock()
        self.tree = app_commands.CommandTree(self)
        self.guard = guard.Guard(x.strip() for x in GUARD_INVITES_OK.split(",") if x.strip())
        self._punished: dict[int, float] = {}  # автор → до какого времени удаляем его опоздавшие сообщения

    # ── служебное ────────────────────────────────────────────────
    async def setup_hook(self):
        self._prune_loop.start()
        self._feed_loop.start()
        if os.path.isdir(os.path.join(DUTY_DIR, "outbox")):
            self._duty_loop.start()
        for name in logic.TASK_COMMANDS:
            cmd = app_commands.Command(name=name, description="Поставить задачу ИИ-ассистенту",
                                       callback=self._task_command)
            cmd.default_permissions = discord.Permissions(moderate_members=True)  # игрокам команды не видны
            cmd.guild_only = True
            self.tree.add_command(cmd, guild=discord.Object(id=GUILD_ID))
        await self.tree.sync(guild=discord.Object(id=GUILD_ID))

    async def on_ready(self):
        log(f"Запущен как {self.user}")
        await self._cleanup_rooms()
        await self._load_invites()
        await self._feed_catch_up()

    @tasks.loop(hours=6)
    async def _prune_loop(self):
        removed = self.store.prune_messages(MESSAGE_KEEP_DAYS)
        if removed:
            log(f"Забыто старых сообщений: {removed}")
        if self.is_ready():
            await self._load_invites()

    # ── 8. хроника и рыбалка для чата на сайте ───────────────────
    def _feed_take(self, message: discord.Message) -> bool:
        if message.channel.id not in FEED_CHANNEL_IDS or message.author.id != FEED_BOT_ID or not message.embeds:
            return False
        try:
            return self.feed.add(message.id, message.created_at.timestamp(), message.embeds[0])
        except Exception as ex:  # странная карточка не должна мешать остальной работе бота
            log(f"Хроника для сайта: не разобрал {message.id}: {type(ex).__name__}")
            return False

    def _feed_talk(self, message: discord.Message) -> bool:
        """Сообщение человека в общем чате. Боты не берутся: чат игры, ачивки и рыбалка у сайта уже есть."""
        if message.channel.id != FEED_CHAT_ID or message.author.bot or message.type not in (discord.MessageType.default, discord.MessageType.reply):
            return False
        return self.feed.talk(message.id, message.created_at.timestamp(), message.author.display_name, message.clean_content, len(message.attachments))

    def _feed_write(self):
        try:
            self.feed.write()
        except OSError as ex:
            log(f"Хроника для сайта не записалась: {ex}")

    async def _feed_catch_up(self):
        """После перезапуска бота: что пришло, пока он не работал."""
        for channel_id in [*FEED_CHANNEL_IDS, FEED_CHAT_ID]:
            try:
                channel = self.get_channel(channel_id)
                if channel:  # в общем чате почти всё пишет бот игры, поэтому людей ищем глубже
                    async for message in channel.history(limit=300 if channel_id == FEED_CHAT_ID else 40):
                        self._feed_take(message) or self._feed_talk(message)
            except discord.HTTPException as ex:
                log(f"Хроника для сайта: не прочитал канал {channel_id}: {ex}")
        self._feed_write()

    @tasks.loop(seconds=60)
    async def _feed_loop(self):
        if self.is_ready():
            self._feed_write()

    # ── 6. задачи админ-чата ─────────────────────────────────────
    @app_commands.describe(задача="Что сделать; можно ссылки на темы и сообщения")
    async def _task_command(self, interaction: discord.Interaction, задача: str):
        user = interaction.user
        role_ids = [r.id for r in getattr(user, "roles", [])]
        if not logic.may_give_task(role_ids, user.id, interaction.guild.owner_id if interaction.guild else 0):
            await interaction.response.send_message("Команда для модераторов, администрации и владельца.", ephemeral=True)
            return
        if interaction.channel_id != ADMIN_CHAT_ID:
            await interaction.response.send_message(f"Команда работает только в <#{ADMIN_CHAT_ID}>.", ephemeral=True)
            return
        task_id = self.store.add_task(user.id, user.display_name, interaction.channel_id, задача)
        waiting = self.store.open_tasks()
        await interaction.response.send_message(logic.task_ack(task_id, задача, waiting), ephemeral=True)
        # саму задачу видят все в админ-чате: карточка от «TotemCraft | Ванильный сервер»
        urgent = logic.is_urgent(задача) or logic.is_summary(задача)  # сводку по запросу ассистент начинает сразу
        duty = urgent and os.path.isdir(os.path.join(DUTY_DIR, "inbox"))
        who = logic.author_label(user.id, interaction.guild.owner_id)
        card_id = await self._as_server(interaction.channel, embed=logic.task_card(task_id, who, задача, duty))
        if card_id:
            self.store.set_task_message(task_id, int(card_id))  # ответ ассистента придёт ответом на эту карточку
        if urgent:
            if duty:
                try:
                    await self._to_duty(task_id, user, задача, interaction.channel)
                except Exception as ex:  # ассистент недоступен: задача остаётся до ближайшего разбора
                    log(f"Срочная задача #{task_id} ассистенту не передана: {ex}")

    async def _to_duty(self, task_id, user, text, channel):
        """Задача ассистенту: текст, последние сообщения админ-чата и темы по ссылкам (картинки отдельно)."""
        pics = os.path.join(DUTY_DIR, "files", str(task_id))
        os.makedirs(pics, exist_ok=True)
        parts, saved = [], 0

        async def dump(ch, limit, title):
            nonlocal saved
            lines = []
            async for m in ch.history(limit=limit):
                line = f"[{m.created_at:%Y-%m-%d %H:%M} UTC] {m.author.display_name}: {m.content}"
                for a in m.attachments:
                    if a.filename.lower().endswith((".png", ".jpg", ".jpeg", ".webp")) and saved < 6 and a.size < 8_000_000:
                        saved += 1
                        name = f"{saved}_{os.path.basename(a.filename)}"
                        await a.save(os.path.join(pics, name))
                        line += f" [картинка {name}]"
                    else:
                        line += f" [вложение {a.filename}]"
                lines.append(line)
            parts.append(f"== {title}\n" + "\n".join(reversed(lines)))

        await dump(channel, 10, "последние сообщения админ-чата")
        for ch_id in logic.linked_channels(text, GUILD_ID):
            ch = self.get_channel(ch_id) or await self.fetch_channel(ch_id)
            await dump(ch, 100, f"#{getattr(ch, 'name', ch_id)}")
        task = {"id": task_id, "author_id": user.id, "author_name": user.display_name, "text": text,
                "when": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M"), "context": "\n\n".join(parts)}
        tmp = os.path.join(DUTY_DIR, "inbox", f".{task_id}.json")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(task, f, ensure_ascii=False)
        os.replace(tmp, os.path.join(DUTY_DIR, "inbox", f"{task_id}.json"))

    @tasks.loop(seconds=10)
    async def _duty_loop(self):
        """Готовые ответы ассистента: публикуем в админ-чат от имени бота сервера и закрываем задачу."""
        folder = os.path.join(DUTY_DIR, "outbox")
        for name in sorted(n for n in os.listdir(folder) if n.endswith(".json") and not n.startswith(".")):
            path = os.path.join(folder, name)
            try:
                with open(path, encoding="utf-8") as f:
                    res = json.load(f)
                if res.get("kind") == "limit":  # кончился лимит подписки: только в закрытый журнал
                    await self.send_log(embed("Лимит ИИ-ассистента", ORANGE, "Работа не выполнена: кончился лимит подписки Claude. "
                                              "Плановую проверку повторяем раз в час, игрокам и в админ-чат ничего не пишем.",
                                              fields=[("Ответ Claude", str(res.get("answer"))[:300], False)]))
                    continue
                if res.get("kind") == "routine":  # сводка: по расписанию или по запросу (тогда id — номер задачи)
                    asked = self.store.get_task(res["id"]) if isinstance(res.get("id"), int) else None
                    channel = self.get_channel(ADMIN_CHAT_ID)
                    if channel is not None:
                        await self._as_server(channel, embed=logic.routine_card(res.get("title"), res.get("ok"), res.get("answer")),
                                              reply_to=(asked or {}).get("message_id"))
                    if asked and res.get("ok"):
                        self.store.set_task_status(res["id"], "done")
                    continue
                if res.get("kind") == "app":  # заявка Telegram, которую ассистент оставил людям
                    channel = self.get_channel(ADMIN_CHAT_ID)
                    if channel is not None:
                        await self._as_server(channel, embed=logic.app_card(res.get("nick") or "?", res.get("answer")))
                    continue
                task = self.store.get_task(int(res["id"])) or {}
                guild = self.get_guild(GUILD_ID)
                who = logic.author_label(task["author_id"], guild.owner_id if guild else 0) if task.get("author_id") else "?"
                channel = self.get_channel(ADMIN_CHAT_ID)
                if channel is not None:
                    # автора тегаем текстом над карточкой (упоминание внутри карточки уведомления не даёт); владельца не тегаем
                    await self._as_server(channel, text=who if who.startswith("<@") else None,
                                          embed=logic.answer_card(int(res["id"]), who, res.get("ok"), res.get("answer")),
                                          reply_to=task.get("message_id"), ping=True)
                if res.get("ok"):
                    self.store.set_task_status(int(res["id"]), "done")
            except Exception as ex:
                log(f"Ответ ассистента {name} не опубликован: {ex}")
            finally:
                os.remove(path)

    @_duty_loop.before_loop
    async def _before_duty_loop(self):
        await self.wait_until_ready()

    async def _as_server(self, channel, text: str | None = None, embed: dict | None = None, reply_to: int | None = None,
                         ping: bool = False):
        """Сообщение в канал от бота «TotemCraft | Ванильный сервер»: сам бот (с ролями), если есть его ключ,
        иначе вебхук Core с его именем и аватаркой. reply_to — ответом на это сообщение. Возвращает id сообщения."""
        if SERVER_BOT_TOKEN:
            body = {"allowed_mentions": {"parse": ["users"] if ping else []}}  # ping: тегать людей из text
            if reply_to:
                body["message_reference"] = {"message_id": str(reply_to), "fail_if_not_exists": False}
            if text:
                body["content"] = text
            if embed:
                body["embeds"] = [embed]
            try:
                async with aiohttp.ClientSession() as http:
                    async with http.post(f"https://discord.com/api/v10/channels/{channel.id}/messages", json=body,
                                         headers={"Authorization": "Bot " + SERVER_BOT_TOKEN}) as r:
                        if r.status < 300:
                            return (await r.json()).get("id")
                        log(f"Бот сервера не смог написать: {r.status} {(await r.text())[:200]}")
            except Exception as ex:
                log(f"Бот сервера не смог написать: {ex}")
        try:
            hook = next((h for h in await channel.webhooks() if h.name == SERVER_BOT_NAME and h.user == self.user), None)
            if hook is None:
                server_bot = await self.fetch_user(SERVER_BOT_ID)
                hook = await channel.create_webhook(name=SERVER_BOT_NAME, avatar=await server_bot.display_avatar.read(),
                                                    reason="Ответы на задачи админ-чата от имени бота сервера")
            msg = await hook.send(text or discord.utils.MISSING, embed=discord.Embed.from_dict(embed) if embed else discord.utils.MISSING,
                                  allowed_mentions=discord.AllowedMentions(users=True) if ping else discord.AllowedMentions.none(), wait=True)
            return msg.id
        except discord.HTTPException as ex:
            log(f"Не удалось написать от имени бота сервера: {ex}")

    def _ours(self, guild) -> bool:
        return guild is not None and guild.id == GUILD_ID

    async def send_log(self, e: discord.Embed):
        channel = self.get_channel(LOG_CHANNEL_ID)
        if channel is None:
            log("Канал журнала не найден")
            return
        try:
            await channel.send(embed=e)
        except discord.HTTPException as ex:
            log(f"Не удалось записать в журнал: {ex}")

    async def audit(self, guild: discord.Guild, action: discord.AuditLogAction, target_id: int):
        """Запись журнала аудита про это действие: кто сделал и почему.

        Дискорд пишет аудит с небольшой задержкой, поэтому ждём секунду.
        """
        await asyncio.sleep(1.0)
        now = datetime.now(timezone.utc)
        try:
            async for entry in guild.audit_logs(limit=10, action=action):
                if getattr(entry.target, "id", None) == target_id and (now - entry.created_at).total_seconds() < 30:
                    return entry
        except discord.Forbidden:
            log("Нет права на просмотр журнала аудита")
        return None

    # ── 1. роли по галочке ───────────────────────────────────────
    async def on_raw_reaction_add(self, payload: discord.RawReactionActionEvent):
        if payload.guild_id != GUILD_ID or payload.channel_id != VERIFY_CHANNEL_ID:
            return
        if str(payload.emoji) != VERIFY_EMOJI or payload.member is None or payload.member.bot:
            return
        member = payload.member
        have = {r.id for r in member.roles}
        roles = [member.guild.get_role(rid) for rid in VERIFY_ROLE_IDS if rid not in have]
        roles = [r for r in roles if r is not None]
        if not roles:
            return
        try:
            await member.add_roles(*roles, reason="Подтвердил правила в регистрации")
            log(f"Выданы роли {', '.join(r.name for r in roles)} игроку {member}")
        except discord.HTTPException as ex:
            log(f"Не удалось выдать роли {member}: {ex}")

    # ── 4, 5. галерея и ивенты; память сообщений ─────────────────
    async def on_message(self, message: discord.Message):
        if not self._ours(message.guild):
            return
        if message.author.bot:
            if self._feed_take(message):
                self._feed_write()
            await self._guard_app(message)
            return
        if message.channel.id != LOG_CHANNEL_ID:
            self.store.save_message(message.id, message.channel.id, message.author.id,
                                    message.author.name, message.content, len(message.attachments))
        if await self._guard_message(message, message.author):
            return  # сообщение удалено, тред под ним не нужен
        if self._feed_talk(message):
            self._feed_write()
        if message.channel.id == GALLERY_CHANNEL_ID and (message.attachments or message.embeds):
            await self._thread_for(message, "Комментарии", GALLERY_REACTION)
        elif message.channel.id == EVENTS_CHANNEL_ID:
            await self._thread_for(message, "Обсуждение ивента", None)

    async def _thread_for(self, message: discord.Message, fallback: str, reaction: str | None):
        try:
            await message.create_thread(name=logic.thread_title(message.content, fallback))
            if reaction:
                await message.add_reaction(reaction)
        except discord.HTTPException as ex:
            log(f"Не удалось создать тред в #{message.channel}: {ex}")

    # ── 2. журнал: сообщения ─────────────────────────────────────
    async def on_raw_message_delete(self, payload: discord.RawMessageDeleteEvent):
        if payload.guild_id != GUILD_ID or payload.channel_id == LOG_CHANNEL_ID:
            return
        if self.feed.drop([payload.message_id]):
            self._feed_write()
        saved = self.store.get_message(payload.message_id)
        if saved is None:
            return  # сообщение бота или слишком старое: показать нечего
        self.store.forget_message(payload.message_id)
        await self.send_log(embed("Сообщение удалено", RED, fields=[
            ("Автор сообщения", f"<@{saved['author_id']}> ({saved['author_name']})", True),
            ("Канал", f"<#{payload.channel_id}>", True),
            ("Содержимое сообщения", logic.message_body(saved["content"], saved["attachments"]), False),
        ], footer=f"MID: {payload.message_id}"))

    async def on_raw_bulk_message_delete(self, payload: discord.RawBulkMessageDeleteEvent):
        if payload.guild_id != GUILD_ID or payload.channel_id == LOG_CHANNEL_ID:
            return
        if self.feed.drop(payload.message_ids):
            self._feed_write()
        lines = []
        for mid in sorted(payload.message_ids):
            saved = self.store.get_message(mid)
            if saved:
                self.store.forget_message(mid)
                body = logic.message_body(saved["content"], saved["attachments"]).replace("\n", " ")
                lines.append(f"{saved['author_name']}: {logic.truncate(body, 150)}")
        await self.send_log(embed("Массовое удаление сообщений", RED, fields=[
            ("Количество сообщений", str(len(payload.message_ids)), True),
            ("Канал", f"<#{payload.channel_id}>", True),
            ("Сообщения", "\n".join(lines) or "нет в памяти", False),
        ]))

    async def on_raw_message_edit(self, payload: discord.RawMessageUpdateEvent):
        if payload.guild_id != GUILD_ID or payload.channel_id == LOG_CHANNEL_ID:
            return
        data = payload.data
        if "content" not in data or data.get("author", {}).get("bot"):
            return
        saved = self.store.get_message(payload.message_id)
        new = data["content"]
        if saved is not None and saved["content"] == new:
            return  # поменялось только превью ссылки
        author = data.get("author", {})
        if saved is not None:
            self.store.update_content(payload.message_id, new)
        await self.send_log(embed("Сообщение изменено", ORANGE, fields=[
            ("Автор сообщения", f"<@{author.get('id')}> ({author.get('username', '?')})", True),
            ("Канал", f"<#{payload.channel_id}>", True),
            ("До изменения", saved["content"] if saved else "нет в памяти", False),
            ("После изменения", new or "-", False),
        ], footer=f"MID: {payload.message_id}"))
        await self._guard_edit(payload.channel_id, payload.message_id, int(author.get("id") or 0), new, len(data.get("mentions") or ()))

    # ── 7. защита от спама, рекламы и запрещённого ───────────────
    async def _load_invites(self):
        """Свои приглашения рекламой не считаем."""
        guild = self.get_guild(GUILD_ID)
        try:
            self.guard.own_invites |= {i.code.lower() for i in await guild.invites()}
        except Exception as ex:
            log(f"Приглашения сервера не прочитаны: {ex}")

    async def on_invite_create(self, invite: discord.Invite):
        if self._ours(invite.guild):
            self.guard.own_invites.add(invite.code.lower())

    def _is_staff(self, member) -> bool:
        guild = member.guild
        return (member.id == guild.owner_id or member.guild_permissions.moderate_members
                or logic.may_give_task([r.id for r in member.roles], member.id, guild.owner_id))

    async def _guard_text(self, message: discord.Message) -> tuple[str, bool]:
        """Всё, что видят люди: текст, название темы форума, опрос и пересланное сообщение. Второе: переслано ли."""
        parts, forwarded = [], False
        if isinstance(message.channel, discord.Thread) and message.id == message.channel.id:
            parts.append(message.channel.name)  # первое сообщение темы: реклама бывает в названии
        parts.append(message.content or "")
        poll = getattr(message, "poll", None)
        if poll is not None:
            parts += [str(getattr(poll.question, "text", None) or poll.question or "")] + [str(a.text or "") for a in poll.answers]
        if message.flags.value & (1 << 14):  # пересланное: библиотека его не показывает, берём у Discord напрямую
            forwarded = True
            try:
                raw = await self.http.get_message(message.channel.id, message.id)
                for snap in raw.get("message_snapshots") or []:
                    inner = snap.get("message") or {}
                    parts += [inner.get("content") or ""] + [e.get("url") or "" for e in inner.get("embeds") or []]
            except Exception as ex:
                log(f"Защита: пересланное {message.id} не прочитано: {ex!r}")
        return "\n".join(p for p in parts if p), forwarded

    async def _guard_app(self, message: discord.Message):
        """Сообщение приложения, которого нет на сервере: отвечает тот, кто его запустил."""
        meta = message.interaction_metadata
        if meta is None or message.guild.get_member(message.author.id) is not None:
            return  # свой бот или вебхук
        member = message.guild.get_member(meta.user.id)
        if member is not None:
            await self._guard_message(message, member, foreign_app=True)

    async def _guard_edit(self, channel_id, message_id, author_id, text, mentions):
        guild = self.get_guild(GUILD_ID)
        member = guild.get_member(author_id) if guild else None
        if not GUARD_ON or member is None or member.bot or channel_id in (ADMIN_CHAT_ID, LOG_CHANNEL_ID, REPORT_CHANNEL_ID):
            return
        try:
            m = self._guard_msg(member, message_id, channel_id, text, mentions, edited=True)
            verdict = self.guard.check(m)
            if verdict:
                await self._guard_act(member, verdict, [m])
        except Exception as ex:
            log(f"Защита: ошибка на правке {message_id}: {ex!r}")

    def _guard_msg(self, member, message_id, channel_id, text, mentions, files=(), foreign_app=False, edited=False) -> guard.Msg:
        now = time.time()
        return guard.Msg(id=message_id, channel=channel_id, author=member.id, ts=now, text=text or "", mentions=mentions,
                         files=tuple(files), joined=member.joined_at.timestamp() if member.joined_at else now,
                         created=member.created_at.timestamp(), known=self.store.count_messages(member.id),
                         staff=self._is_staff(member), foreign_app=foreign_app, edited=edited)

    async def _guard_message(self, message: discord.Message, member, foreign_app: bool = False) -> bool:
        """True, если сообщение удалено. Ошибка в защите не должна мешать остальным делам бота."""
        if not GUARD_ON or message.channel.id in (ADMIN_CHAT_ID, LOG_CHANNEL_ID, REPORT_CHANNEL_ID) \
                or not isinstance(member, discord.Member):
            return False
        try:
            if self._punished.get(member.id, 0) > time.time():  # мут уже выдан, это долетели отправленные раньше
                await self._guard_delete([(message.channel.id, message.id)])
                return True
            text, forwarded = await self._guard_text(message)
            m = self._guard_msg(member, message.id, message.channel.id, text,
                                len({u.id for u in message.mentions}) + len(message.role_mentions),
                                [f"{a.filename}:{a.size}" for a in message.attachments], foreign_app)
            m.pushed = forwarded
            verdict = self.guard.check(m)
            if verdict is None:
                return False
            seen = [x[0] for x in self.guard.seen.get(member.id, ())]
            if verdict.level != guard.ALERT:
                self._punished[member.id] = time.time() + 60  # до первого await: соседние сообщения не начнут второе наказание
                self.guard.forget(member.id)
            await self._guard_act(member, verdict, seen)
            return (message.channel.id, message.id) in verdict.delete
        except Exception as ex:
            log(f"Защита: ошибка на сообщении {message.id}: {ex!r}")
            return False

    async def _guard_delete(self, places) -> int:
        """Удаляет сообщения пачками по каналам. Возвращает, сколько удалено."""
        by, done = {}, 0
        for channel_id, message_id in places:
            by.setdefault(channel_id, []).append(discord.Object(id=message_id))
        for channel_id, items in by.items():
            channel = self.get_channel(channel_id) or await self.fetch_channel(channel_id)
            for i in range(0, len(items), 100):
                part = items[i:i + 100]
                try:
                    await channel.delete_messages(part, reason="Защита от спама")
                    done += len(part)
                except discord.NotFound:
                    pass  # уже удалили
                except discord.HTTPException as ex:
                    log(f"Защита: не удалось удалить в {channel_id}: {ex}")
        return done

    async def _guard_act(self, member, verdict: guard.Verdict, seen):
        """Мут, удаление, бан, отчёт и карточка в админ-чат."""
        level, reason, failed = verdict.level, "Защита: " + verdict.reason, []
        done, deleted = [], 0
        if level != guard.ALERT:
            try:  # сначала мут: он останавливает сразу
                await member.timeout(timedelta(seconds=verdict.mute), reason=reason[:500])
                done.append(f"мут {guard.term(verdict.mute)}")
            except discord.HTTPException as ex:
                failed.append(f"мут не выдан ({ex.status})")
            deleted = await self._guard_delete(verdict.delete)
            if level == guard.BAN:
                try:
                    await member.ban(reason=reason[:500], delete_message_seconds=3600)
                    done = ["бан навсегда"]
                except discord.HTTPException as ex:
                    failed.append(f"бан не выдан ({ex.status})")
            if deleted:
                done.append(f"удалено сообщений: {deleted}")
        log(f"Защита: {level} {member} ({member.id}): {verdict.reason}; {', '.join(done + failed) or 'только сигнал'}")
        await self._guard_card(member, verdict, seen, done, failed)
        if done:
            await self._guard_report(member, verdict, seen, done, failed)

    async def _guard_card(self, member, verdict, seen, done, failed):
        channel = self.get_channel(ADMIN_CHAT_ID)
        if channel is None:
            return
        now = time.time()
        last = seen[-1] if seen else None
        title = {guard.BAN: "Бот забанил спамера", guard.MUTE: "Бот выдал мут", guard.ALERT: "Подозрительно, посмотрите"}[verdict.level]
        fields = [("Кто", who(member), True),
                  ("На сервере", guard.age(now - member.joined_at.timestamp()) if member.joined_at else "?", True),
                  ("Аккаунту", guard.age(now - member.created_at.timestamp()), True),
                  ("Что не так", verdict.reason, False)]
        if last and last.text:
            fields.append(("Сообщение", logic.truncate(last.text, 300), False))
        if last and verdict.level == guard.ALERT:
            fields.append(("Где", f"https://discord.com/channels/{GUILD_ID}/{last.channel}/{last.id}", False))
        if done or failed:
            fields.append(("Сделано", "; ".join(done + failed), False))
        view = discord.ui.View(timeout=None)
        buttons = {guard.BAN: (("unban", "Разбанить"),), guard.MUTE: (("ban", "Забанить"), ("unmute", "Снять мут")),
                   guard.ALERT: (("mute", "Мут 24 ч"), ("ban", "Забанить"), ("ok", "Всё в порядке"))}[verdict.level]
        for act, label in buttons:
            style = discord.ButtonStyle.danger if act == "ban" else discord.ButtonStyle.secondary
            view.add_item(discord.ui.Button(label=label, style=style, custom_id=f"guard:{act}:{member.id}"))
        ping = " ".join(f"<@{x.strip()}>" for x in GUARD_PING.split(",") if x.strip())
        try:
            await channel.send(ping, embed=embed(title, ORANGE if verdict.level == guard.ALERT else RED, fields=fields), view=view,
                               allowed_mentions=discord.AllowedMentions(everyone=False, users=True, roles=True))
        except discord.HTTPException as ex:
            log(f"Защита: карточка не отправлена: {ex}")

    async def _guard_report(self, member, verdict, seen, done, failed):
        """Отчёт как у админов, дословный журнал файлом в закрытый канал, строка в общий чат о муте."""
        msk = lambda ts: datetime.fromtimestamp(ts, timezone(timedelta(hours=3))).strftime("%d.%m %H:%M:%S")
        where = ", ".join(f"<#{c}>" for c in dict.fromkeys(m.channel for m in seen))
        text = [f"**{member.name}** (<@{member.id}>): {'; '.join(done + failed)}. Выдал бот.", f"Причина: {verdict.reason}."]
        if seen:
            quote = logic.truncate(seen[-1].text.replace("`", "'").replace("\n", " "), 200) or "вложение"
            text += [f"Журнал: {msk(seen[0].ts)} - {msk(seen[-1].ts)} МСК, {where}. Текст: `{quote}`"]
        report = self.get_channel(REPORT_CHANNEL_ID)
        if report is not None:
            await self._as_server(report, text="\n".join(text))
        lines = [f"{msk(m.ts)} МСК | канал {m.channel} | id {m.id} | {m.text} {' '.join(m.files)}".rstrip() for m in seen]
        journal = self.get_channel(LOG_CHANNEL_ID)
        if journal is not None and lines:
            try:
                await journal.send(f"Защита: сообщения {member.name} ({member.id}) дословно",
                                   file=discord.File(io.BytesIO("\n".join(lines).encode("utf-8")), f"guard_{member.id}.txt"),
                                   allowed_mentions=discord.AllowedMentions.none())
            except discord.HTTPException as ex:
                log(f"Защита: журнал не отправлен: {ex}")
        general = self.get_channel(GENERAL_CHANNEL_ID)
        if general is not None and verdict.level == guard.MUTE and any(d.startswith("мут") for d in done):
            await self._as_server(general, text=f"<@{member.id}> выдан мут {guard.term(verdict.mute)}, {GUARD_PUBLIC.get(verdict.rule, 'спам запрещён')}." + (" " + verdict.note if verdict.note else ""), ping=True)

    async def on_interaction(self, interaction: discord.Interaction):
        """Кнопки карточки защиты. Работают и после перезапуска бота: всё нужное записано в самой кнопке."""
        custom = (interaction.data or {}).get("custom_id", "") if interaction.type == discord.InteractionType.component else ""
        if not custom.startswith("guard:") or not self._ours(interaction.guild):
            return
        _, act, uid = custom.split(":")
        guild, user, target = interaction.guild, interaction.user, discord.Object(id=int(uid))
        if not logic.may_give_task([r.id for r in getattr(user, "roles", [])], user.id, guild.owner_id):
            await interaction.response.send_message("Кнопки для модераторов и выше.", ephemeral=True)
            return
        await interaction.response.defer()
        why = f"Кнопка защиты, нажал {user.name}"
        try:
            member = guild.get_member(target.id)
            if act in ("mute", "unmute") and member is None:
                result = "человек уже вышел с сервера"
            elif act in ("mute", "ban") and member is not None and self._is_staff(member):
                result = "это член команды, бот его не наказывает"
            elif act == "mute":
                await member.timeout(timedelta(days=1), reason=why)
                result = "мут 24 ч"
            elif act == "unmute":
                await member.timeout(None, reason=why)
                result = "мут снят"
            elif act == "ban":
                await guild.ban(target, reason=why, delete_message_seconds=3600)
                result = "бан навсегда, сообщения за час удалены"
            elif act == "unban":
                await guild.unban(target, reason=why)
                result = "разбанен"
            else:
                result = "всё в порядке"
        except discord.HTTPException as ex:
            await interaction.followup.send(f"Не получилось: {ex.text or ex.status}", ephemeral=True)
            return
        self._punished.pop(target.id, None)
        self.guard.forget(target.id)
        card = interaction.message.embeds[0] if interaction.message.embeds else discord.Embed()
        card.add_field(name="Решение", value=f"{result}, {user.mention}", inline=False)
        await interaction.message.edit(embed=card, view=None)
        if act in ("mute", "ban", "unmute", "unban") and (report := self.get_channel(REPORT_CHANNEL_ID)) is not None:
            await self._as_server(report, text=f"<@{uid}>: {result}. Решение по карточке защиты: {user.name}.")

    async def on_member_join(self, member: discord.Member):
        if not GUARD_ON or not self._ours(member.guild) or member.bot:
            return
        count = self.guard.join(time.time())
        channel = self.get_channel(ADMIN_CHAT_ID)
        hit = lexicon.check(f"{member.name} | {member.global_name or ''}")
        if hit and hit.level != lexicon.DOUBT:  # лозунг в имени: сам не наказываем, показываем людям
            await self._guard_card(member, guard.Verdict(guard.ALERT, "politics", f"зашёл с именем «{member.global_name or member.name}»: {hit.reason}"), [], [], [])
        if count and channel is not None:
            ping = " ".join(f"<@{x.strip()}>" for x in GUARD_PING.split(",") if x.strip())
            await channel.send(ping, embed=embed("Похоже на налёт", ORANGE, f"За 3 минуты зашли {count} новых участников. Последний: {who(member)}"),
                               allowed_mentions=discord.AllowedMentions(everyone=False, users=True, roles=True))

    # ── 2. журнал: ветки ─────────────────────────────────────────
    async def on_thread_create(self, thread: discord.Thread):
        if not self._ours(thread.guild) or thread.owner_id == self.user.id:
            return
        await self.send_log(embed("Ветка создана", GREEN,
            description=f"<@{thread.owner_id}> создаёт ветку {thread.mention}",
            fields=[("Канал", thread.parent.mention if thread.parent else "-", True),
                    ("Время автоархивации", logic.format_archive(thread.auto_archive_duration), True)],
            footer=f"TID: {thread.id}"))

    async def _guard_title(self, thread: discord.Thread):
        """Тему переименовали: реклама и лозунг в новом названии."""
        member = thread.guild.get_member(thread.owner_id or 0)
        if GUARD_ON and member is not None and not member.bot:
            try:
                m = self._guard_msg(member, thread.id, thread.id, thread.name, 0, edited=True)
                verdict = self.guard.check(m)
                if verdict:
                    verdict.delete = []  # саму тему бот не удаляет: решают люди
                    await self._guard_act(member, verdict, [m])
            except Exception as ex:
                log(f"Защита: ошибка на названии темы {thread.id}: {ex!r}")

    async def on_raw_thread_delete(self, payload: discord.RawThreadDeleteEvent):
        if payload.guild_id != GUILD_ID:
            return
        guild = self.get_guild(GUILD_ID)
        name = payload.thread.name if payload.thread else str(payload.thread_id)
        entry = await self.audit(guild, discord.AuditLogAction.thread_delete, payload.thread_id)
        await self.send_log(embed("Ветка удалена", RED,
            description=f"{who(entry.user) if entry else 'Кто-то'} удаляет ветку **{name}**",
            footer=f"TID: {payload.thread_id}"))

    async def on_thread_update(self, before: discord.Thread, after: discord.Thread):
        if not self._ours(after.guild) or before.name == after.name:
            return
        entry = await self.audit(after.guild, discord.AuditLogAction.thread_update, after.id)
        await self.send_log(embed("Ветка изменена", ORANGE,
            description=f"{who(entry.user) if entry else 'Кто-то'} изменяет название ветки {after.mention}",
            fields=[("До изменения", before.name, True), ("После изменения", after.name, True)],
            footer=f"TID: {after.id}"))
        await self._guard_title(after)

    # ── 2. журнал: каналы ────────────────────────────────────────
    async def on_guild_channel_create(self, channel):
        if not self._ours(channel.guild):
            return
        entry = await self.audit(channel.guild, discord.AuditLogAction.channel_create, channel.id)
        await self.send_log(embed("Канал создан", GREEN,
            description=f"{who(entry.user) if entry else 'Кто-то'} создаёт канал {channel.mention}",
            fields=[("Категория канала", channel.category.name if channel.category else "-", True),
                    ("Позиция канала", str(channel.position), True)],
            footer=f"CID: {channel.id}"))

    async def on_guild_channel_delete(self, channel):
        if not self._ours(channel.guild):
            return
        self.store.remove_room(channel.id)  # хозяин мог удалить комнату сам
        entry = await self.audit(channel.guild, discord.AuditLogAction.channel_delete, channel.id)
        await self.send_log(embed("Канал удалён", RED,
            description=f"{who(entry.user) if entry else 'Кто-то'} удаляет канал **#{channel.name}**",
            footer=f"CID: {channel.id}"))

    async def on_guild_channel_update(self, before, after):
        if not self._ours(after.guild):
            return
        fields = ("name", "topic", "user_limit", "slowmode_delay", "nsfw", "bitrate")
        changes = logic.channel_changes({f: getattr(before, f, None) for f in fields},
                                        {f: getattr(after, f, None) for f in fields})
        if not changes:
            return
        entry = await self.audit(after.guild, discord.AuditLogAction.channel_update, after.id)
        if entry is not None and entry.user is not None and entry.user.bot:
            return  # изменения от ботов (например, счётчик онлайна) не пишем
        out = []
        for label, b, a in changes:
            out += [(f"{label}: до", b, True), (f"{label}: после", a, True)]
        await self.send_log(embed("Канал изменён", ORANGE,
            description=f"{who(entry.user) if entry else 'Кто-то'} изменяет канал {after.mention}",
            fields=out, footer=f"CID: {after.id}"))

    # ── 2. журнал: участники ─────────────────────────────────────
    async def on_member_update(self, before: discord.Member, after: discord.Member):
        if not self._ours(after.guild):
            return
        added, removed = logic.role_diff({r.id for r in before.roles}, {r.id for r in after.roles})
        if added or removed:
            entry = await self.audit(after.guild, discord.AuditLogAction.member_role_update, after.id)
            actor = who(entry.user) if entry else "Кто-то"
            if added:
                await self.send_log(embed("Роль добавлена", GREEN,
                    description=f"{actor} добавляет роли пользователю {who(after)}",
                    fields=[("Роли", ", ".join(f"<@&{r}>" for r in added), False)],
                    footer=f"UID: {after.id}"))
            if removed:
                await self.send_log(embed("Роль убрана", RED,
                    description=f"{actor} убирает роли пользователя {who(after)}",
                    fields=[("Роли", ", ".join(f"<@&{r}>" for r in removed), False)],
                    footer=f"UID: {after.id}"))
        if before.nick != after.nick:
            entry = await self.audit(after.guild, discord.AuditLogAction.member_update, after.id)
            await self.send_log(embed("Участник изменён", ORANGE,
                description=f"{who(entry.user) if entry else 'Кто-то'} изменяет отображаемое имя участника {who(after)}",
                fields=[("До изменения", before.nick or "-", True), ("После изменения", after.nick or "-", True)],
                footer=f"UID: {after.id}"))
        change = logic.timeout_change(before.timed_out_until, after.timed_out_until, datetime.now(timezone.utc))
        if change:
            entry = await self.audit(after.guild, discord.AuditLogAction.member_update, after.id)
            fields = [("Пользователь", who(after), True),
                      ("Модератор", who(entry.user) if entry else "неизвестно", True),
                      ("Причина", (entry.reason if entry else None) or "-", False)]
            if change == "given":
                fields.insert(2, ("До", discord.utils.format_dt(after.timed_out_until, "f"), True))
            await self.send_log(embed("Заглушение выдано" if change == "given" else "Заглушение убрано",
                                      RED if change == "given" else GREEN, fields=fields,
                                      footer=f"UID: {after.id}"))

    async def on_user_update(self, before: discord.User, after: discord.User):
        if before.name == after.name:
            return
        guild = self.get_guild(GUILD_ID)
        if guild is None or guild.get_member(after.id) is None:
            return
        await self.send_log(embed("Пользователь изменён", ORANGE,
            description=f"{who(after)} изменяет своё имя пользователя",
            fields=[("До изменения", before.name, True), ("После изменения", after.name, True)],
            footer=f"UID: {after.id}"))

    async def on_member_ban(self, guild: discord.Guild, user):
        if not self._ours(guild):
            return
        entry = await self.audit(guild, discord.AuditLogAction.ban, user.id)
        await self.send_log(embed("Блокировка выдана", RED, fields=[
            ("Пользователь", who(user), True),
            ("Модератор", who(entry.user) if entry else "неизвестно", True),
            ("Причина", (entry.reason if entry else None) or "-", False),
        ], footer=f"UID: {user.id}"))

    async def on_member_unban(self, guild: discord.Guild, user):
        if not self._ours(guild):
            return
        entry = await self.audit(guild, discord.AuditLogAction.unban, user.id)
        await self.send_log(embed("Блокировка убрана", GREEN, fields=[
            ("Пользователь", who(user), True),
            ("Модератор", who(entry.user) if entry else "неизвестно", True),
            ("Причина", (entry.reason if entry else None) or "-", False),
        ], footer=f"UID: {user.id}"))

    # ── 2. журнал: роли сервера ──────────────────────────────────
    async def on_guild_role_create(self, role: discord.Role):
        if not self._ours(role.guild):
            return
        entry = await self.audit(role.guild, discord.AuditLogAction.role_create, role.id)
        await self.send_log(embed("Роль создана", GREEN,
            description=f"{who(entry.user) if entry else 'Кто-то'} создаёт роль {role.mention}",
            fields=[("Цвет роли", f"`{role.color}`", True), ("Позиция роли", str(role.position), True)],
            footer=f"RID: {role.id}"))

    async def on_guild_role_delete(self, role: discord.Role):
        if not self._ours(role.guild):
            return
        entry = await self.audit(role.guild, discord.AuditLogAction.role_delete, role.id)
        await self.send_log(embed("Роль удалена", RED,
            description=f"{who(entry.user) if entry else 'Кто-то'} удаляет роль **@{role.name}**",
            footer=f"RID: {role.id}"))

    async def on_guild_role_update(self, before: discord.Role, after: discord.Role):
        if not self._ours(after.guild):
            return
        changes = []
        if before.name != after.name:
            changes.append(("название", before.name, after.name))
        if before.color != after.color:
            changes.append(("цвет", str(before.color), str(after.color)))
        if before.permissions != after.permissions:
            changes.append(("права", "изменены", "см. настройки роли"))
        if not changes:
            return  # сдвиг позиции при создании другой роли не пишем
        entry = await self.audit(after.guild, discord.AuditLogAction.role_update, after.id)
        out = []
        for label, b, a in changes:
            out += [(f"{label}: до", b, True), (f"{label}: после", a, True)]
        await self.send_log(embed("Роль изменена", ORANGE,
            description=f"{who(entry.user) if entry else 'Кто-то'} изменяет роль {after.mention}",
            fields=out, footer=f"RID: {after.id}"))

    # ── 3. голосовые комнаты ─────────────────────────────────────
    async def on_voice_state_update(self, member: discord.Member, before: discord.VoiceState,
                                    after: discord.VoiceState):
        if not self._ours(member.guild):
            return
        if after.channel is not None and after.channel.id == VOICE_HUB_ID and not member.bot:
            await self._open_room(member)
        if before.channel is not None and before.channel != after.channel:
            await self._close_if_empty(before.channel)

    async def _open_room(self, member: discord.Member):
        async with self._room_lock:
            rooms = self.store.rooms()
            # у игрока уже есть комната: возвращаем его туда
            for channel_id, (owner_id, _) in rooms.items():
                channel = member.guild.get_channel(channel_id)
                if owner_id == member.id and channel is not None:
                    await member.move_to(channel)
                    return
            category = member.guild.get_channel(VOICE_CATEGORY_ID)
            number = logic.next_room_number({n for _, n in rooms.values()})
            overwrites = dict(category.overwrites) if category else {}
            overwrites[member] = discord.PermissionOverwrite(
                connect=True, manage_channels=True, move_members=True)
            try:
                channel = await member.guild.create_voice_channel(
                    logic.room_name(number, member.name), category=category,
                    overwrites=overwrites, reason=f"Комната игрока {member.name}")
                self.store.add_room(channel.id, member.id, number)
                await member.move_to(channel)
                log(f"Создана комната #{number} для {member}")
            except discord.HTTPException as ex:
                log(f"Не удалось создать комнату для {member}: {ex}")

    async def _close_if_empty(self, channel):
        if channel.id not in self.store.rooms() or channel.members:
            return
        self.store.remove_room(channel.id)
        try:
            await channel.delete(reason="Комната опустела")
        except discord.NotFound:
            pass
        except discord.HTTPException as ex:
            log(f"Не удалось удалить комнату {channel}: {ex}")

    async def _cleanup_rooms(self):
        """После перезапуска удаляем пустые комнаты и забываем удалённые вручную."""
        guild = self.get_guild(GUILD_ID)
        if guild is None:
            return
        for channel_id in list(self.store.rooms()):
            channel = guild.get_channel(channel_id)
            if channel is None:
                self.store.remove_room(channel_id)
            else:
                await self._close_if_empty(channel)


if __name__ == "__main__":
    TotemCraftCore().run(BOT_TOKEN)
