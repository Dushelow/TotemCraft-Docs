# Свои плагины TotemCraft

Каждая папка - самостоятельный проект Maven со своим `README.md`, `config.yml` и `.gitignore`:
его можно вынести в отдельный репозиторий как есть. Аддон - наше дополнение к одному базовому
плагину; внутри механики, которые к нему относятся, каждая включается отдельно в `config.yml`.

| Плагин | Дополняет | Что делает |
|---|---|---|
| [TotemLWCAddon](TotemLWCAddon) | LWC | `/autolock`; сообщение у чужого «защищенного от кражи» |
| [TotemAuthMeAddon](TotemAuthMeAddon) | AuthMe | жемчуг Края в стазис-камерах не пропадает при перезаходе, а сработавший во время входа переносит игрока |
| [TotemSimpleClansAddon](TotemSimpleClansAddon) | SimpleClans | теги кланов в чате видят только клановые и админы |
| [TotemEssentialsAddon](TotemEssentialsAddon) | EssentialsChat | ближний чат `!`, `/l`, `/g`; «Рядом никого нет»; ближнее не уходит в Discord; строка слежки |
| [TotemMobRules](TotemMobRules) | свой (WorldGuard по желанию) | поведение мобов: временный огонь, взрывы без разрушений, правила урона (кто от кого не получает урон и где) |
| [TotemVoiceAddon](TotemVoiceAddon) | Plasmo Voice | голос ботов TotemBots звучит в мире у бота (канал `totem:voice`, только ники из списка) |
| [TotemWipeBorder](TotemWipeBorder) | свой | сообщения на границе центра мира (зоны вайпа) |
| [TotemPacketEventsAddon](TotemPacketEventsAddon) | PacketEvents | принтер Litematica без кика за лишние пакеты движения |
| [TotemAdvancedBanX](TotemAdvancedBanX) | AdvancedBanX | своя сборка 3.1.0: сообщения снова видны на 26.x |
| [TotemVulcanAddon](TotemVulcanAddon) | Vulcan | наказание по экспериментальным проверкам при устойчиво высоком VL |
| [TotemFishClaim](TotemFishClaim) | свой | рыбалка: мифические рыбы (Fish NFT) |

Общее для всех: Java 21, только стабильный API Paper (без NMS), группа `net.totemcraft`, версия в
`pom.xml` подставляется в `plugin.yml`. Команды и права сохранены от прежних плагинов, чтобы ничего
не перевыдавать в LuckPerms.

## История

До 09.11.2026 были: ClanTagView (теги кланов и ближний чат), AutoLock, RegionRules, TotemGuard, FishClaim.
14.11.2026 TotemWorldGuardAddon (бывший RegionRules) разделён на TotemMobRules и TotemWipeBorder: механики про
мобов и сообщения границы - разные темы, а WorldGuard стал необязательным.
Переход - скрипт [tools/migrate-to-totem-addons.sh](tools/migrate-to-totem-addons.sh): старые jar и папки
данных уходят в копию, данные (`players.txt` /autolock, журнал TotemGuard, адрес бота рыбалки) переносятся.
