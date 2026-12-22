<?php
/* Вошедшему кнопка ведёт в админ-панель, остальным открывает окно входа (login.js) */
require_once __DIR__ . '/map-store.php';
$tcIn = tc_session() !== '';
$tcAttr = $tcIn ? 'href="/admin"' : 'href="/?login" data-login';
$tcName = $tcIn ? 'Админ-панель' : 'Вход';
?>
<style>
.menu-btn-login { position: absolute; top: 14px; right: -50px; display: flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 4px; color: #fff; opacity: .85; transition: opacity .15s, background .15s; }
.menu-btn-login:hover, .menu-btn-login:focus-visible { opacity: 1; background: rgba(255,255,255,.12); }
@media screen and (max-width: 800px) { .menu-btn-login { display: none; } }
</style>
<div class="menu-btn-backtotop">
</div>
<div class='menu-con-container'>
	<div class="menu-con-backdrop darkmode-menu">
	</div>
	<div class="menu-con-outer">
		<div class="menu-con-inner">
			<div class="menu-con-logo">
				<a href='/'>
				<div class="menu-ico-logo">
				</div>
				</a>
			</div>
			<div class="mobile-menu-btn-open toggle-mobilemenu">
			</div>
			<a href="/">
			<div class="menu-btn-select">
				<span>Главная</span>
			</div>
			<div class="menu-con-divider">
			</div>
			</a>
			<a href="/map">
			<div class="menu-btn-select">
				<span>Онлайн-карта</span>
			</div>
			</a>
 			<a href='https://wiki.totemcraft.net' target="_blank">
			<div class="menu-btn-select">
				<span>Wiki</span>
			</div>
			</a>
			<a href='https://discord.gg/MWeUjNWJG3' target="_blank">
			<div class="menu-btn-select">
				<span>Discord</span>
			</div>
			</a>
			<a href='https://t.me/totemcraftnet' target="_blank">
			<div class="menu-btn-select">
				<span>Чат в Telegram</span>
			</div>
			</a>
<?php if ($tcIn): ?>
			<details class="tc-acc">
				<summary class="menu-btn-login" title="Аккаунт" aria-label="Аккаунт"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#f2c14e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg></summary>
				<div class="tc-acc-menu"><a href="/admin" rel="nofollow">Админ-панель</a><button type="button" data-logout>Выйти</button></div>
			</details>
<?php else: ?>
			<a <?php echo $tcAttr; ?> class="menu-btn-login" rel="nofollow" title="Вход" aria-label="Вход"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg></a>
<?php endif; ?>
		</div>
	</div>
</div>
<div class='mobile-menu-con-container popup-mobilemenu' style="display:none;">
	<div class="menu-con-backdrop-2">
	</div>
	<div class='mobile-menu-con-scroll'>
		<div class="mobile-menu-con-outter">
			<div class="mobile-menu-con-inner" style="overflow: hidden !important;">
				<div class='mobile-menu-tx1-group'>
					<span>Меню</span>
				</div>
				<div class='mobile-menu-con-divider'>
				</div>
				<a href="/">
				<div class='mobile-menu-btn-icon'>
				</div>
				<div class='mobile-menu-btn-select'>
					<span>Главная</span>
				</div>
				</a>
				<a href="/map">
				<div class='mobile-menu-btn-icon'>
				</div>
				<div class='mobile-menu-btn-select'>
					<span>Онлайн-карта</span>
				</div>
				</a>
 				<a href="https://wiki.totemcraft.net" target="_blank">
				<div class='mobile-menu-btn-icon'>
				</div>
				<div class='mobile-menu-btn-select'>
					<span>Wiki</span>
				</div>
				</a>
				<a href="https://discord.gg/MWeUjNWJG3" target="_blank">
				<div class='mobile-menu-btn-icon'>
				</div>
				<div class='mobile-menu-btn-select'>
					<span>Discord</span>
				</div>
				</a>
				<a href="https://t.me/totemcraftnet" target="_blank">
				<div class='mobile-menu-btn-icon'>
				</div>
				<div class='mobile-menu-btn-select'>
					<span>Чат в Telegram</span>
				</div>
				</a>
				<a <?php echo $tcAttr; ?> rel="nofollow">
				<div class='mobile-menu-btn-icon'>
				</div>
				<div class='mobile-menu-btn-select'>
					<span><?php echo $tcName; ?></span>
				</div>
				</a>
<?php if ($tcIn): ?>
				<a href="/" data-logout>
				<div class='mobile-menu-btn-icon'>
				</div>
				<div class='mobile-menu-btn-select'>
					<span>Выйти</span>
				</div>
				</a>
<?php endif; ?>
				<div class='mobile-menu-btn-spacer'>
				</div>
			</div>
		</div>
	</div>
</div>