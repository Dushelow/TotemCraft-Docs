package net.totemcraft.authmeaddon;

import fr.xephi.authme.api.v3.AuthMeApi;
import fr.xephi.authme.events.AuthMeTeleportEvent;
import fr.xephi.authme.events.LoginEvent;
import org.bukkit.Location;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerTeleportEvent;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Жемчуг Края, сработавший во время входа, переносит игрока, а не «тепает и возвращает».
 * <p>
 * Жемчуг из стазис-камеры возвращается в мир сразу при входе (см. {@link KeepEnderPearlsFeature}).
 * Если он долетает раньше, чем AuthMe закончил вход, игра переносит игрока к жемчугу, а AuthMe следом
 * возвращает его туда, где он вышел (SaveQuitLocation). Жемчуг при этом уже потрачен.
 * <p>
 * Опасное окно длиннее, чем «пароль ещё не введён»: AuthMe сначала отмечает игрока вошедшим, а переносит
 * на место выхода чуть позже. Поэтому запоминаем жемчуг от захода на сервер до секунды после LoginEvent и
 * подменяем только один телепорт: перенос AuthMe на место выхода. Остальные телепорты не трогаем.
 */
final class PearlTeleportBeforeLoginFeature implements Listener {

    /** Сколько тиков после LoginEvent ещё ждём перенос AuthMe. */
    private static final long WINDOW_TICKS = 20L;

    private final JavaPlugin plugin;
    private final boolean log;
    private final Map<UUID, Joining> joining = new HashMap<>();

    /** Игрок, который сейчас входит на сервер. */
    private static final class Joining {
        /** Куда перенёс жемчуг. */
        Location pearl;
        /** Жемчуг сработал, когда игрок ещё не вошёл: AuthMe мог отменить перенос. */
        boolean beforeLogin;
        /** Куда собирался перенести AuthMe (место выхода). */
        Location authMeTarget;
    }

    PearlTeleportBeforeLoginFeature(JavaPlugin plugin, boolean log) {
        this.plugin = plugin;
        this.log = log;
    }

    @EventHandler(priority = EventPriority.LOWEST)
    public void onJoin(PlayerJoinEvent event) {
        Player player = event.getPlayer();
        Joining state = new Joining();
        joining.put(player.getUniqueId(), state);
        if (isAuthenticated(player)) {
            closeLater(player, state);
        }
    }

    /** Без ignoreCancelled: перенос жемчугом до входа может быть отменён, но место нам нужно. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onPearlTeleport(PlayerTeleportEvent event) {
        if (event.getCause() != PlayerTeleportEvent.TeleportCause.ENDER_PEARL) {
            return;
        }
        Player player = event.getPlayer();
        Joining state = joining.get(player.getUniqueId());
        boolean authenticated = isAuthenticated(player);
        // После входа отменённый жемчуг (например, приватом) игрока не переносит: запоминать нечего.
        if (state == null || (authenticated && event.isCancelled())) {
            return;
        }
        state.pearl = event.getTo().clone();
        state.beforeLogin = !authenticated;
        if (log) {
            plugin.getLogger().info("Жемчуг перенёс " + player.getName() + " во время входа: " + describe(state.pearl));
        }
    }

    /** AuthMe решил перенести игрока на место выхода: если жемчуг уже сработал, ведём к жемчугу. */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onAuthMeTeleport(AuthMeTeleportEvent event) {
        Player player = event.getPlayer();
        Joining state = joining.get(player.getUniqueId());
        if (state == null || event.getTo() == null || !isAuthenticated(player)) {
            return;
        }
        state.authMeTarget = event.getTo().clone();
        if (state.pearl != null) {
            event.setTo(state.pearl.clone());
            done(player, state);
        }
    }

    /** Жемчуг успел сработать между решением AuthMe и самим переносом: подменяем уже сам перенос. */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onTeleport(PlayerTeleportEvent event) {
        if (event.getCause() == PlayerTeleportEvent.TeleportCause.ENDER_PEARL) {
            return;
        }
        Joining state = joining.get(event.getPlayer().getUniqueId());
        if (state != null && state.pearl != null && near(event.getTo(), state.authMeTarget)) {
            event.setTo(state.pearl.clone());
            done(event.getPlayer(), state);
        }
    }

    @EventHandler
    public void onLogin(LoginEvent event) {
        Player player = event.getPlayer();
        Joining state = joining.get(player.getUniqueId());
        if (state == null) {
            return;
        }
        // AuthMe отменил жемчуг до входа и сам игрока никуда не переносил: переносим мы.
        plugin.getServer().getScheduler().runTaskLater(plugin, () -> {
            if (joining.get(player.getUniqueId()) == state && state.pearl != null && state.beforeLogin
                    && state.authMeTarget == null && player.isOnline()) {
                Location to = state.pearl.clone();
                done(player, state);
                player.teleport(to);
            }
        }, 2L);
        closeLater(player, state);
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        joining.remove(event.getPlayer().getUniqueId());
    }

    private void done(Player player, Joining state) {
        joining.remove(player.getUniqueId(), state);
        if (log) {
            plugin.getLogger().info("После входа " + player.getName() + " отправлен к жемчугу: " + describe(state.pearl));
        }
    }

    private void closeLater(Player player, Joining state) {
        plugin.getServer().getScheduler().runTaskLater(plugin,
                () -> joining.remove(player.getUniqueId(), state), WINDOW_TICKS);
    }

    private static boolean isAuthenticated(Player player) {
        AuthMeApi authMe = AuthMeApi.getInstance();
        return authMe != null && authMe.isAuthenticated(player);
    }

    private static boolean near(Location a, Location b) {
        return a != null && b != null && a.getWorld() == b.getWorld() && a.distanceSquared(b) < 1.0;
    }

    private static String describe(Location l) {
        return l.getWorld().getName() + " " + l.getBlockX() + " " + l.getBlockY() + " " + l.getBlockZ();
    }
}
