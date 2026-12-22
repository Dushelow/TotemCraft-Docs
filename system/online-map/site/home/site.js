/* Общий скрипт сайта: меню, кнопка с IP, прокрутка, искры на главной. Без библиотек. Подключает sys-js.php */
(function () {
	'use strict';
	var root = document.documentElement, $ = function (s) { return document.querySelector(s); };

	/* Прокрутка только переключает два класса, остальное делает site.css */
	function onScroll() {
		root.classList.toggle('tc-scrolled', window.scrollY >= 10);
		root.classList.toggle('tc-far', window.scrollY > 250);
	}
	window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
	var up = $('.menu-btn-backtotop');
	if (up) up.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });

	/* Меню телефона */
	var menu = $('.popup-mobilemenu'), openMenu = $('.toggle-mobilemenu');
	if (menu && openMenu) {
		var show = function (yes) { menu.style.display = yes ? 'block' : 'none'; };
		openMenu.addEventListener('click', function () { show(menu.style.display === 'none'); });
		menu.addEventListener('click', function () { show(false); });
		document.addEventListener('keydown', function (e) { if (e.key === 'Escape') show(false); });
	}

	/* Кнопка «Скопировать IP» */
	var note = $('.copy-notification'), hide;
	if (note) document.body.appendChild(note); // внутри первого экрана его закрывала чёрная полоса
	function copied() { if (!note) return; note.classList.add('show'); clearTimeout(hide); hide = setTimeout(function () { note.classList.remove('show'); }, 2200); }
	function byHand(text) {
		var t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;left:-9999px';
		document.body.appendChild(t); t.select(); if (document.execCommand('copy')) copied(); t.remove();
	}
	document.addEventListener('click', function (e) {
		var ip = e.target.closest && e.target.closest('.copy-ip-button'); if (!ip) return;
		var text = ip.dataset.ip || 'play.totemcraft.net';
		if (navigator.clipboard) navigator.clipboard.writeText(text).then(copied, function () { byHand(text); }); else byHand(text);
	});

	/* Искры на первом экране. Рисуются, только пока он на виду, и не чаще 30 раз в секунду */
	var box = $('#object-particles'), landing = $('.landing-con-main');
	if (!landing) return;
	var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches, seen = true, dots = [], frame = 0, c, g;
	function size() { c.width = box.clientWidth; c.height = box.clientHeight; }
	function draw(t) {
		frame = 0; if (!seen || document.hidden) return;
		// таймер, а не каждый кадр: на экране 144 Гц скрипт просыпался впустую
		frame = setTimeout(function () { requestAnimationFrame(draw); }, 33);
		g.clearRect(0, 0, c.width, c.height); g.fillStyle = '#fff';
		dots.forEach(function (d) {
			d.x += d.vx; d.y += d.vy;
			if (d.x < -6) d.x = c.width + 6; if (d.x > c.width + 6) d.x = -6;
			if (d.y < -6) d.y = c.height + 6; if (d.y > c.height + 6) d.y = -6;
			var wave = (Math.sin(t / d.speed + d.phase) + 1) / 2;
			g.globalAlpha = wave; g.beginPath(); g.arc(d.x, d.y, .5 + d.r * wave, 0, 7); g.fill();
		});
	}
	function run() { if (c && !frame) frame = requestAnimationFrame(draw); }
	if (box && !calm) {
		c = document.createElement('canvas'); g = c.getContext('2d'); box.appendChild(c); size();
		for (var i = 0; i < Math.min(40, Math.round(c.width * c.height / 24000)); i++)
			dots.push({ x: Math.random() * c.width, y: Math.random() * c.height, vx: Math.random() - .5, vy: Math.random() - .5, r: 1 + Math.random() * 4, speed: 700 + Math.random() * 900, phase: Math.random() * 7 });
		window.addEventListener('resize', size); document.addEventListener('visibilitychange', run); run();
	}
	if (window.IntersectionObserver) new IntersectionObserver(function (e) {
		seen = e[e.length - 1].isIntersecting; root.classList.toggle('tc-away', !seen); if (seen) run();
	}).observe(landing);
})();
