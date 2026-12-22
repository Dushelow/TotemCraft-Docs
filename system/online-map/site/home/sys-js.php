<?php /* Свои скрипты вместо jquery, particles и ещё четырёх: они весили 140 КБ и нагружали процессор */
foreach (['site', 'login'] as $tcF): ?>
<script src="/lib/js/<?php echo $tcF; ?>.js?v=<?php echo (int) @filemtime(dirname(__DIR__, 2) . "/lib/js/$tcF.js"); ?>" defer data-cfasync="false"></script>
<?php endforeach; ?>
