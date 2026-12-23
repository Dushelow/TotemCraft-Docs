/* Новогодняя ёлка в углу: сколько дней до Нового года, огни, подарки и тотем, который выглядывает и машет.
   Живёт сама с 1 декабря по 8 января (конец каникул), год нигде не вписан. Считаем по часам посетителя: Новый год у каждого свой.
   Подключает ny-store.php, выключается в админ-панели. Картинки рисует draw/draw.mjs.
   tcTree({img: файл -> адрес, now: () => время, at: куда, free: что нельзя закрывать}) рисует ёлку и возвращает функцию, которая её убирает, или null, если не сезон. */
(function () {
	'use strict';
	var FROM = 1, TO = 8, DAY = 864e5, KEY = 'tc-tree';
	function el(tag, cls, kids) { var e = document.createElement(tag); if (cls) e.className = cls; (kids || []).forEach(function (k) { e.appendChild(k); }); return e; }
	function word(n, a, b, c) { var x = n % 100, y = n % 10; return x > 10 && x < 20 ? c : y === 1 ? a : y > 1 && y < 5 ? b : c; }
	function two(n) { return (n < 10 ? '0' : '') + n; }
	/* [год, крупно, мелко] или null, если не сезон */
	function say(t) {
		var d = new Date(t), y = d.getFullYear(), m = d.getMonth(), left;
		if (m === 0 && d.getDate() <= TO) return [y, String(y), 'С Новым годом!'];
		if (m !== 11 || d.getDate() < FROM) return null;
		left = new Date(y + 1, 0, 1) - t; var n = Math.floor(left / DAY), s = Math.floor(left / 1000);
		return [y + 1, n ? n + ' ' + word(n, 'день', 'дня', 'дней') : two(Math.floor(s / 3600)) + ':' + two(Math.floor(s / 60) % 60) + ':' + two(s % 60), 'до Нового года'];
	}
	var draft = /[?&]preview\b/.test(location.search); // предпросмотр в админ-панели: крестик там ничего не запоминает
	function memory(v) { if (draft) return null; try { if (v === undefined) return localStorage.getItem(KEY); localStorage.setItem(KEY, v); } catch (e) { return null; } }
	window.tcTree = function (o) {
		var now = o.now || Date.now, first = say(now()); if (!first || memory() === String(first[0])) return null;
		function pic(name, cls) { var i = el('img', cls); i.src = o.img(name); i.alt = ''; i.draggable = false; return i; }
		var big = el('b'), small = el('span'), hand = pic('ny-hand.webp', 'ny-h'), totem = el('div', 'ny-m', [hand, pic('ny-totem.webp')]), hit = el('button', 'ny-b'), off = el('button', 'ny-x'), last = '', hide;
		var tree = el('div', 'ny-t', [pic('ny-tree.webp')].concat([1, 2, 3].map(function (n) { return pic('ny-light-' + n + '.webp', 'ny-l l' + n); })));
		var box = el('aside', 'ny', [totem, tree, hit, el('p', 'ny-d', [big, small]), off]);
		box.setAttribute('aria-label', 'Новогодняя ёлка'); hit.type = off.type = 'button'; hit.setAttribute('aria-label', 'Позвать тотема'); off.setAttribute('aria-label', 'Убрать ёлку'); off.title = 'Убрать ёлку'; off.textContent = '×';
		function wave(ms) { box.classList.add('on'); clearTimeout(hide); hide = setTimeout(function () { box.classList.remove('on'); }, ms); }
		/* На телефоне кнопка «Скопировать IP» во всю ширину: пока она под ёлкой, ёлка стоит над ней */
		var wait = 0;
		function dodge() {
			wait = 0; var free = document.querySelector(o.free || '.copy-ip-button'), b = free && free.getBoundingClientRect(), up = 0;
			if (b && b.width) { var h = box.offsetHeight, foot = innerHeight - parseFloat(getComputedStyle(box).bottom); if (b.right > innerWidth - box.offsetWidth - 16 && b.top < foot && b.bottom > foot - h) up = Math.ceil(foot - b.top + 6); }
			box.style.transform = up ? 'translateY(-' + up + 'px)' : '';
		}
		function moved() { if (!wait) wait = requestAnimationFrame(dodge); }
		function stop() { removeEventListener('scroll', moved); removeEventListener('resize', moved); clearInterval(timer); clearTimeout(hide); box.remove(); document.documentElement.classList.remove('tc-tree'); }
		function tick() {
			var s = say(now()); if (!s) return stop(); if (s[1] + s[2] === last) return;
			if (last && s[2] !== small.textContent) wave(8000); // пробило двенадцать
			last = s[1] + s[2]; big.textContent = s[1]; small.textContent = s[2];
		}
		var timer = setInterval(tick, 1000); tick();
		function mouse(e) { return e.pointerType === 'mouse'; }
		box.addEventListener('pointerover', function (e) { if (mouse(e)) { clearTimeout(hide); box.classList.add('on'); } });
		box.addEventListener('pointerout', function (e) { if (mouse(e) && !box.contains(e.relatedTarget)) wave(250); });
		hit.addEventListener('click', function (e) { if (e.pointerType !== 'mouse') wave(3500); });
		off.addEventListener('click', function () { memory(String(say(now())[0])); stop(); });
		(o.at || document.body).appendChild(box); document.documentElement.classList.add('tc-tree');
		addEventListener('scroll', moved, { passive: true }); addEventListener('resize', moved); addEventListener('load', moved); moved(); return stop;
	};
	window.tcTree.say = say;
	var me = document.currentScript, dir = me && me.dataset.img; if (dir) window.tcTree({ img: function (f) { return dir + f + '?v=' + me.dataset.v; } });
})();
