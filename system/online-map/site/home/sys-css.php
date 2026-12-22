<?php /* Стили сайта. Метка ?v= меняется вместе с файлом, поэтому браузер хранит их долго и не показывает старое */
$tcRoot = dirname(__DIR__, 2);
$tcV = fn(string $f) => '/lib/' . $f . '?v=' . (int) @filemtime("$tcRoot/lib/$f"); ?>
<link rel="preload" href="/lib/font/Roboto-Regular.woff" as="font" type="font/woff" crossorigin>
<link rel="preload" href="/lib/font/Roboto-Bold.woff" as="font" type="font/woff" crossorigin>
<?php foreach (['anim', 'main', 'scale', 'site', 'login'] as $tcF): ?>
<link rel="stylesheet" href="<?php echo $tcV("css/$tcF.css"); ?>">
<?php endforeach; ?>
