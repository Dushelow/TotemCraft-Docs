package net.totemcraft.authmeaddon;

import fr.xephi.authme.api.v3.AuthMeApi;
import fr.xephi.authme.events.AuthMeTeleportEvent;
import fr.xephi.authme.events.LoginEvent;
import org.bukkit.Location;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerTeleportEvent;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Жемчуг Края, сработавший до ввода пароля, переносит игрока, а не «тепает и возвращает».
 * <p>
 * Жемчуг из стазис-камеры возвращается в мир сразу при входе (см. {@link KeepEnderPearlsFeature}).
 * Если камера срабатывает раньше, чем игрок ввёл пароль (или до входа по сессии), игра переносит игрока
 * к жемчугу, но AuthMe отменяет этот перенос (allowMovement: false; PlayerTeleportEvent для Bukkit - вид
 * PlayerMoveEvent), а после входа возвращает игрока туда, где он вышел (SaveQuitLocation). Жемчуг при этом
 * уже потрачен: игрок видит, что его перенесло, и сразу оказывается на старом месте.
 * <p>
 * Здесь запоминаем место, куда игрока перенёс жемчуг до входа, и после входа отправляем его туда:
 * подменяем точку телепорта AuthMe, а если AuthMe игрока не переносил, телепортируем сами.
 */
final class PearlTeleportBeforeLoginFeature implements Listener {

    private final JavaPlugin plugin;
    private final boolean log;
    private final Map<UUID, Location> pending = new HashMap<>();

    PearlTeleportBeforeLoginFeature(JavaPlugin plugin, boolean log) {
        this.plugin = plugin;
        this.log = log;
    }

    /** Без ignoreCancelled: AuthMe (onPlayerMove, телепорт для Bukkit тоже движение) отменяет перенос до входа. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onPearlTeleport(PlayerTeleportEvent event) {
        if (event.getCause() != PlayerTeleportEvent.TeleportCause.ENDER_PEARL || event.getTo() == null) {
            return;
        }
        AuthMeApi authMe = AuthMeApi.getInstance();
        if (authMe == null || authMe.isAuthenticated(event.getPlayer())) {
            return;
        }
        pending.put(event.getPlayer().getUniqueId(), event.getTo().clone());
        if (log) {
            plugin.getLogger().info("Жемчуг перенёс " + event.getPlayer().getName() + " до входа: " + describe(event.getTo()));
        }
    }

    /** AuthMe после входа переносит игрока на место выхода: вместо этого ведём к жемчугу. */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onAuthMeTeleport(AuthMeTeleportEvent event) {
        Location to = pending.remove(event.getPlayer().getUniqueId());
        if (to != null) {
            event.setTo(to);
            if (log) {
                plugin.getLogger().info("После входа " + event.getPlayer().getName() + " отправлен к жемчугу: " + describe(to));
            }
        }
    }

    /** Если AuthMe игрока не переносил (например, вход по сессии), переносим сами. */
    @EventHandler
    public void onLogin(LoginEvent event) {
        Player player = event.getPlayer();
        plugin.getServer().getScheduler().runTaskLater(plugin, () -> {
            Location to = pending.remove(player.getUniqueId());
            if (to != null && player.isOnline()) {
                player.teleport(to);
                if (log) {
                    plugin.getLogger().info("После входа " + player.getName() + " перенесён к жемчугу: " + describe(to));
                }
            }
        }, 2L);
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        pending.remove(event.getPlayer().getUniqueId());
    }

    private static String describe(Location l) {
        return l.getWorld().getName() + " " + l.getBlockX() + " " + l.getBlockY() + " " + l.getBlockZ();
    }
}
