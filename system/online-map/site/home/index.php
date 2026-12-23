<?php
/* Главная страница. Тексты, картинки и порядок блоков правят в админ-панели, раздел «Сайт». ?preview: черновик, только для вошедшего */
require_once __DIR__ . '/lib/module/home-store.php';
require_once __DIR__ . '/lib/module/home-blocks.php';
require_once __DIR__ . '/lib/module/year-store.php';
require_once __DIR__ . '/lib/module/ny-store.php';
$tcBand = tc_year_banner();
$tcPreview = isset($_GET['preview']) && tc_session() !== '';
$tcDoc = tc_site_clean(($tcPreview ? tc_site_draft() : tc_site_live())['doc']);
if ($tcPreview) define('TC_EDIT', true);
$tcHero = tc_block($tcDoc, 'hero');
if ($tcPreview) header('Cache-Control: no-store');
$tcAsset = fn(string $f) => '/lib/' . $f . '?v=' . (int) @filemtime(__DIR__ . '/lib/' . $f);
?>
<!doctype html>
<html lang="ru-RU">
<head>
<title>TotemCraft - Ванильный сервер Minecraft</title>
<meta charset="utf-8">
<meta name="description" content="TotemCraft - ванильный сервер Minecraft 26.3 без вайпа, доната, приватов и лишних плагинов.">
<meta name="keywords" content="minecraft, server, ванильный, сервер, майнкрафт, без привата, без доната, без вайпов, без сезонов, открытый, бесплатный">
<?php include 'lib/module/sys-meta.php';?>
<meta property="og:title" content="TotemCraft - Ванильный сервер Minecraft" />
<meta property="og:description" content="TotemCraft - ванильный сервер Minecraft 26.3 без вайпа, доната, приватов и лишних плагинов." />
<meta property="og:image" content="https://totemcraft.net/img/meta/mobile/1200.png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:url" content="https://totemcraft.net" />
<meta property="og:locale" content="ru_RU"/>
<meta property="og:type" content="website" />
<meta property="og:site_name" content="TotemCraft" />
<?php include 'lib/module/sys-css.php';?>
<?php include 'lib/module/sys-js.php';?>
<link rel="stylesheet" href="<?php echo $tcAsset('css/home.css'); ?>">
<link rel="stylesheet" href="<?php echo $tcAsset('css/news.css'); ?>">
<?php if ($tcBand !== ''): ?><link rel="stylesheet" href="<?php echo $tcAsset('css/year.css'); ?>">
<script src="<?php echo $tcAsset('js/year.js'); ?>" defer data-cfasync="false"></script>
<?php endif; ?><script src="<?php echo $tcAsset('js/news.js'); ?>" defer data-cfasync="false"></script>
<script src="<?php echo $tcAsset('js/home.js'); ?>" data-podium="<?php echo $tcAsset('js/podium.js'); ?>" defer data-cfasync="false"></script>
<?php echo tc_tree_tags($tcDoc); ?>
<?php if ($tcPreview): ?><script src="<?php echo $tcAsset('js/home-preview.js'); ?>" defer data-cfasync="false"></script><?php endif; ?>

</head>
<body>
<?php include 'lib/module/sys-php.php';?>
<?php echo $tcBand; ?>
<div class="page-con-content landing-con-override">
	<div class="wavebar-con-container-master">
		<div class="wavebar-con-wrap">
			<div class="wavebar-svg-object">
			</div>
			<div class="wavebar-svg-object">
			</div>
		</div>
	</div>
	<div class='landing-ico-scrolldown'>
	</div>
	<div class="landing-con-main" data-b="hero">
		<div class="main-img-backdrop">
		</div>
		<div id="object-particles">
		</div>
		<div class="content-con-backdrop darkmode-header">
		</div>
		<div class="content-con-outside">
			<div class="content-con-inside">
				<div class='landing-con-left content-expand '>
					<div class="landing-con-container scale-content-txt-1 fade-in-onload">
						<div class='landing-ico-logo'>
						</div>
						<div class='landing-tx1-heading pulsate'>
							<h1<?php echo tc_k($tcHero, 'h'); ?>><?php echo str_replace("\n", "<br>\n", tc_e($tcHero['h'])); ?></h1>
						</div>
						<div class='landing-tx2-heading'>
							<div<?php echo tc_k($tcHero, 't'); ?>><?php echo tc_prose($tcHero['t']); ?></div>
							<div class='landing-btn-container'>
							  <div class="build-btn-button copy-ip-button" data-ip="<?php echo tc_e($tcHero['ip']); ?>">
							    <div class="build-ico-button">
							      <div class="build-ico-os">
							        <img alt="Windows" src="/img/icons/os/windows.png" style='height: 100%; width: 100%; object-fit: contain'/>
							      </div>
							    </div>
							    <div class="build-tx1-button">
							      <span>Скопировать IP: <?php echo tc_e($tcHero['ip']); ?></span>
							    </div>
							  </div>
							  <?php if (!empty(tc_block($tcDoc, 'join')['show'])): ?><a class="tc-how" href="#join">Как зайти</a><?php endif; ?>
							  <?php if (!empty(tc_block($tcDoc, 'online')['show'])): ?><div class="tc-online" data-b="online" role="status"></div><?php endif; ?>
							</div>
						</div>
					</div>
				</div>
				<div class='landing-con-right content-remove '>
					<img class="tc-hero" src="/img/site/hero-main.webp" width="760" height="760" alt="" fetchpriority="high">
				</div>
			    <div class="copy-notification">
				  <span>IP скопирован в буфер обмена!</span>
				</div>
			</div>
		</div>
	</div>
	<div class="custom-banner-con-container darkmode-header">
	</div>
	<div class="page-con-container">
		<div class="page-in-container">
			<div id="tc-blocks"><?php echo tc_blocks($tcDoc); ?></div>
			<div class='container-con-block darkmode-block'>
			</div>
		</div>
	</div>
</div>
</body>
</html>
