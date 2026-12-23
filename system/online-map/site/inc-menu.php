<?php
/* Кто вошёл, лежит в data-acc: лицо и меню вошедшего рисует login.js. data-game: включён ли вход игроков (есть ли ключ, см. who.php) */
require_once __DIR__ . '/who.php';
$tcMe = tc_me();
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
			<a href="/records">
			<div class="menu-btn-select">
				<span>Рекорды</span>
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
			<div data-acc="<?php echo htmlspecialchars(json_encode($tcMe, JSON_UNESCAPED_UNICODE)); ?>" data-game="<?php echo tc_game_key() !== '' ? 1 : 0; ?>">
<?php if (!$tcMe): ?>
				<a href="/?login" data-login class="menu-btn-login" rel="nofollow" title="Вход" aria-label="Вход"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg></a>
<?php endif; ?>
			</div>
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
				<a href="/records">
				<div class='mobile-menu-btn-icon'>
				</div>
				<div class='mobile-menu-btn-select'>
					<span>Рекорды</span>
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
				<div data-acc-rows>
				<a href="/?login" data-login rel="nofollow">
				<div class='mobile-menu-btn-icon'>
				</div>
				<div class='mobile-menu-btn-select'>
					<span>Вход</span>
				</div>
				</a>
				</div>
				<div class='mobile-menu-btn-spacer'>
				</div>
			</div>
		</div>
	</div>
</div>