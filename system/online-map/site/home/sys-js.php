<?php /* Один свой скрипт вместо jquery, particles и ещё четырёх: они весили 140 КБ и нагружали процессор */ ?>
<script src="/lib/js/site.js?v=<?php echo (int) @filemtime(dirname(__DIR__, 2) . '/lib/js/site.js'); ?>" defer data-cfasync="false"></script>
