<?php
/* Полоса с объявлением под шапкой сайта. Текст меняется в админ-панели. Подключает lib/module/sys-php.php */
require_once __DIR__ . '/map-store.php';
$tcNotice = tc_map_read('notice.json');
if (!empty($tcNotice['text']) && (empty($tcNotice['until']) || $tcNotice['until'] > time())):
	$tcKey = substr(md5($tcNotice['text'] . ($tcNotice['at'] ?? '')), 0, 10);
?>
<style>
.tc-notice { position: fixed; z-index: 90; top: 72px; left: 0; right: 0; display: flex; align-items: center; justify-content: center; gap: 12px; padding: 9px 12px 9px 20px; background: #f2c14e; color: #1b1c1e; font: 15px/21px Roboto-Bold, Arial, sans-serif; text-align: center; }
.tc-notice.is-warn { background: #c8483d; color: #fff; }
.tc-notice[hidden] { display: none; }
.tc-notice button { flex: none; width: 32px; height: 32px; border: 0; background: none; color: inherit; font: 24px/32px Arial, sans-serif; cursor: pointer; }
</style>
<div class="tc-notice<?php echo ($tcNotice['kind'] ?? '') === 'warn' ? ' is-warn' : ''; ?>" id="tc-notice" role="status" hidden>
	<span><?php echo htmlspecialchars($tcNotice['text'], ENT_QUOTES); ?></span><button type="button" aria-label="Закрыть объявление">×</button>
</div>
<script data-cfasync="false">
(function () {
	var n = document.getElementById('tc-notice'), key = 'tcNotice', id = '<?php echo $tcKey; ?>', closed = '';
	try { closed = localStorage.getItem(key); } catch (e) {}
	if (closed === id) return;
	function size() { document.documentElement.style.setProperty('--tc-notice', (n.hidden ? 0 : n.offsetHeight) + 'px'); }
	n.hidden = false; size(); window.addEventListener('resize', size);
	n.querySelector('button').addEventListener('click', function () { n.hidden = true; size(); try { localStorage.setItem(key, id); } catch (e) {} });
})();
</script>
<?php endif; ?>
