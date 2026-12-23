/* Предпросмотр главной внутри админ-панели (/?preview): после каждой правки забирает страницу с черновиком и меняет блоки на месте, без мигания */
(function () {
	'use strict';
	var going = null, to = '';
	function show(id) {
		var x = id && document.querySelector('[data-b="' + CSS.escape(id) + '"]'); if (!x) return;
		var r = x.getBoundingClientRect(); if (r.top < 60 || r.top > innerHeight * .6) scrollTo({ top: Math.max(0, r.top + scrollY - 100), behavior: 'smooth' });
	}
	function load() {
		if (going) { going = 'again'; return; } going = 'now';
		fetch(location.href, { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (t) {
			var d = new DOMParser().parseFromString(t, 'text/html');
			['#tc-blocks', '.landing-tx1-heading', '.landing-tx2-heading'].forEach(function (s) { var a = document.querySelector(s), b = d.querySelector(s); if (a && b && a.innerHTML !== b.innerHTML) { a.innerHTML = b.innerHTML; if (s === '#tc-blocks') window.tcHome(); } });
			var tree = 'script[data-img="/img/ny/"]'; if (!document.querySelector(tree) !== !d.querySelector(tree)) return location.reload(); // ёлку включили или выключили
			window.tcOnline(); show(to);
		}).catch(function () {}).then(function () { var again = going === 'again'; going = null; if (again) load(); });
	}
	window.addEventListener('message', function (e) { if (e.origin !== location.origin || e.source !== parent || !e.data || e.data.tcSite !== 'draft') return; to = e.data.to; load(); });
	document.addEventListener('click', function (e) { if (e.target.closest('a')) e.preventDefault(); }, true); // ссылки в предпросмотре не уводят со страницы
})();
