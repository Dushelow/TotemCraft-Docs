/* Значки мест: рисунки по клеткам. Общие для карты (map-ui.js) и кабинета. */
(function () {
	'use strict';
	var COLORS = { w: '#ece9e0', g: '#9b9da0', d: '#5a5d63', b: '#9a6533', n: '#5f3c1c', y: '#f2c14e', o: '#cf8a24', r: '#c8483d', e: '#45c872', E: '#23814a', p: '#f4adc8', P: '#d9779f', v: '#a75be8', V: '#5d2b95', k: '#17181a', s: '#5aa0e6', S: '#2f6cab' };
	var ART = {
		ship: ['....b.....', '..wwbww...', '.wwwbwww..', '.wwwbwwww.', '.wwwbwwww.', '....b.....', 'nbbbbbbbbn', '.nbbbbbbn.', '..nnnnnn..', 'ss.ss.ss.s'],
		house: ['....rr....', '...rrrr...', '..rrrrrr..', '.rrrrrrrr.', 'rrwwwwwwrr', '..wswwsw..', '..wwwwww..', '..wwnnww..', '..wwnnww..', '..wwnnww..'],
		portal: ['.kkkkkkkk.', '.kvvVvvVk.', '.kvVvvVvk.', '.kVvvVvvk.', '.kvvVvvVk.', '.kvVvvVvk.', '.kVvvVvvk.', '.kvvVvvVk.', '.kvVvvVvk.', '.kkkkkkkk.'],
		swords: ['w........w', 'ww......ww', '.ww....ww.', '..ww..ww..', '...wwww...', '....ww....', 'y..wwww..y', '.yww..wwy.', '..yy..yy..', '.b.y..y.b.'],
		church: ['....y.....', '...yyy....', '....y.....', '...ddd....', '..ddddd...', '..wwwww...', '..wswwnnnn', '..wwwnnnnn', '..wnwwwsww', '..wnwwwwww'],
		castle: ['w.w....w.w', 'www....www', 'wkw....wkw', 'www.ww.www', 'wwwwwwwwww', 'gwwwwwwwwg', 'gwwwnnwwwg', 'gwwnnnnwwg', 'gwwnnnnwwg', 'gwwnnnnwwg'],
		clock: ['....dd....', '...dddd...', '..dddddd..', '..gggggg..', '..gwwkwg..', '..gwkkwg..', '..gwwwwg..', '..gggggg..', '..ggnngg..', '..ggnngg..'],
		wheat: ['.y..y..y..', 'yoyyoyyoy.', '.y..y..y..', 'yoyyoyyoy.', '.y..y..y..', '.e..e..e..', '.ee.ee.ee.', '.e..e..e..', 'bbbbbbbbbb', 'nnnnnnnnnn'],
		fish: ['..........', '...SSSS..s', '..ssssss.s', '.sssssssss', 'sksssssss.', 'ssssssssss', '.wwwwsss.s', '..wwww...s', '..........'],
		emerald: ['...eeee...', '..eewweE..', '.eewweeeE.', '.eeweeeeE.', '.eeeeeeeE.', '.eeeeeeEE.', '.eeeeeeEE.', '..eeeeEE..', '...EEEE...'],
		gold: ['..........', '..yyyyyy..', '.yywwyyyo.', '.ywyyyyyoo', 'yyyyyyyyoo', 'yyyyyyyyoo', 'oooooooooo', '.ooooooooo', '..........'],
		cherry: ['..pp..pp..', '.pppppppp.', '.ppPppPpp.', '..ppyypp..', 'pppyyyyppp', 'ppPyyyyPpp', '.pppyyppp.', '..pPppPp..', '.pppppppp.', '..pp..pp..'],
		torii: ['rrrrrrrrrr', '.rrrrrrrr.', '..k....k..', '.rrrrrrrr.', '..r....r..', '..r....r..', '..r....r..', '..r....r..', '..r....r..', '.kk....kk.'],
		statue: ['....gg....', '....gg....', 'w..gggg..w', 'ww.gggg.ww', 'wwwggggwww', '.wwggggww.', '...gggg...', '...gggg...', '..dddddd..', '.dddddddd.'],
		island: ['..ee.ee...', '.eeEeEee..', '.e.Enn.e..', '....nn....', '....nn....', '...ynn....', '..yyyyyy..', '.yyyyyyyy.', 'ssyyyyyyss', '.ssssssss.'],
		snow: ['...oooo...', '..oookoo..', '..okookk..', '...wwww...', '...wwww...', '.n.wwww.n.', '..nwwwwn..', '..wwwwww..', '..wwwwww..', '..wwwwww..'],
		book: ['..........', '.rrrr.rrrr', '.rwwwrwwwr', '.rwgwrwgwr', '.rwwwrwwwr', '.rwgwrwgwr', '.rwwwrwwwr', '.rwwwrwwwr', '.rrrrrrrrr', '..........'],
		fire: ['....r.....', '....rr....', '..r.rrr...', '..rrror...', '.rrroorr..', '.rrooorr..', '.rrooyor..', '.rroyyor..', '..rryyrr..', '...rrrr...'],
		pit: ['..gggggg..', '.gddddddg.', 'gddkkkkddg', 'gdkkkkkkdg', 'gdkkkkkkdg', 'gdkkkkkkdg', 'gdkkkkkkdg', 'gddkkkkddg', '.gddddddg.', '..gggggg..'],
		pin: ['..rrrrrr..', '.rrrrrrrr.', '.rrwwwwrr.', '.rrwwwwrr.', '.rrwwwwrr.', '.rrrrrrrr.', '..rrrrrr..', '...rrrr...', '....rr....', '....rr....']
	};
	function icon(name, size) {
		var rows = ART[name] || ART.house, out = '';
		rows.forEach(function (row, y) {
			for (var x = 0; x < row.length; x++) {
				var c = row[x], n = 1;
				if (c === '.') continue;
				while (row[x + n] === c) n++;
				out += '<rect x="' + x + '" y="' + y + '" width="' + n + '" height="1" fill="' + COLORS[c] + '"/>';
				x += n - 1;
			}
		});
		return '<svg width="' + size + '" height="' + size + '" viewBox="0 ' + (rows.length - 10) / 2 + ' 10 10" shape-rendering="crispEdges" aria-hidden="true">' + out + '</svg>';
	}
	window.tcIcon = icon;
	/* Что можно выбрать в форме */
	window.tcIconNames = { house: 'Дом', castle: 'Замок', church: 'Церковь', clock: 'Башня', statue: 'Статуя', torii: 'Ворота', island: 'Остров', swords: 'Мечи', emerald: 'Изумруд', gold: 'Золото', portal: 'Портал', wheat: 'Поле', fish: 'Рыба', cherry: 'Сакура', snow: 'Снеговик', book: 'Книги', fire: 'Огонь', pit: 'Яма' };
})();
