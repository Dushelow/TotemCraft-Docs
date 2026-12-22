/* Значки мест: рисунки по клеткам. Общие для карты (map-ui.js) и админ-панели. */
(function () {
	'use strict';
	var COLORS = { w: '#ece9e0', g: '#9b9da0', d: '#5a5d63', b: '#9a6533', n: '#5f3c1c', y: '#f2c14e', o: '#cf8a24', r: '#c8483d', e: '#45c872', E: '#23814a', p: '#f4adc8', P: '#d9779f', v: '#a75be8', V: '#5d2b95', k: '#17181a', s: '#5aa0e6', S: '#2f6cab', c: '#6be3dd', C: '#2f9c99' };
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
		lighthouse: ['...rrrr...', '...yyyy...', '..dddddd..', '...wwww...', '...rrrr...', '...wwww...', '..rrrrrr..', '..wwwwww..', '..rrnnrr..', '.ddnnnndd.'],
		mill: ['w........w', 'ww.rrrr.ww', '.wwrrrrww.', '..wwrrww..', '..bwwwwb..', '..bwwwwb..', '..wwbbww..', '.wwbbbbww.', 'wwbbnnbbww', 'w.bbnnbb.w'],
		shop: ['..........', 'rrwwrrwwrr', 'rrwwrrwwrr', 'rrwwrrwwrr', 'b........b', 'b.yy..ee.b', 'bbbbbbbbbb', 'nbbnbbnbbn', 'nbbnbbnbbn', 'n........n'],
		tent: ['....bb....', '...yyoo...', '...yyoo...', '..yyyooo..', '..yykkoo..', '.yyykkooo.', '.yykkkkoo.', 'yyykkkkooo', 'yykkkkkkoo', 'bbbbbbbbbb'],
		bridge: ['..........', '..........', 'g.g.gg.g.g', 'gggggggggg', 'wggwggwggw', 'ggg....ggg', 'gg......gg', 'gg.ssss.gg', 'ssssssssss', 'SsSSsSSsSS'],
		pyramid: ['..........', '....yo....', '....yo....', '...yyoo...', '...yyoo...', '..yyyooo..', '..yyyooo..', '.yyyyoooo.', '.yyykkooo.', 'yyyykkoooo'],
		tree: ['...eeee...', '..eeEeee..', '.eeeeeEee.', '.eEeeeeee.', '.eeeeEeee.', '..eeeeee..', '....bn....', '....bn....', '....bn....', '...bbnn...'],
		spruce: ['....eE....', '...eeEE...', '..eeeEEE..', '...eeEE...', '..eeeEEE..', '.eeeeEEEE.', '..eeeEEE..', '.eeeeEEEE.', 'eeeeeEEEEE', '....nn....'],
		flower: ['...rrrr...', '..rrrrrr..', '..rryyrr..', '..rryyrr..', '..rrrrrr..', '...rrrr...', '....e.ee..', '.ee.eee...', '..eee.....', '....e.....'],
		mushroom: ['..........', '...rrrr...', '..rwrrrr..', '.rrrrrwwr.', '.rwwrrwwr.', 'rrwwrrrrrr', 'rrrrrrrrwr', '...wwww...', '...wgww...', '...wwww...'],
		mountain: ['..........', '....ww....', '...wwww...', '...wwgw...', '..ggwggd..', '..gggggd..', '.gggggddd.', '.ggggdddd.', 'gggggggddd', 'gggggggddd'],
		cactus: ['....eE....', '....eE..e.', '.e..eE..e.', '.e..eE.ee.', '.eeeeEeee.', '....eE....', '....eE....', '....eE....', '....eE....', '..yyyyyy..'],
		star: ['....yy....', '....yy....', '...yyyy...', 'yyyyyyyyyy', '.yyywwyyy.', '..yyyyyy..', '..yyyyyo..', '.yyyooyyo.', '.yyo..oyo.', '.o......o.'],
		heart: ['..........', '.rrr..rrr.', 'rrwrrrrrrr', 'rwwrrrrrrr', 'rrrrrrrrrr', 'rrrrrrrrrr', '.rrrrrrrr.', '..rrrrrr..', '...rrrr...', '....rr....'],
		crown: ['..........', 'y...yy...y', 'y...yy...y', 'yy.yyyy.yy', 'yyyyyyyyyy', 'yyyyyyyyyy', 'yryyssyyry', 'yryyssyyry', 'oooooooooo', '..........'],
		flag: ['.g........', '.grrrrr...', '.grrrrrrr.', '.grrrrrrr.', '.grrrrrrr.', '.g..rrrrr.', '.g........', '.g........', '.g........', 'ggg.......'],
		chest: ['..........', '.nnnnnnnn.', 'nbbbbbbbbn', 'nbbbbbbbbn', 'nnnnyynnnn', 'nbbbyybbbn', 'nbbbbbbbbn', 'nbbbbbbbbn', 'nbbbbbbbbn', '.nnnnnnnn.'],
		pickaxe: ['..cccc....', '...ccccnn.', '.....cnbn.', '.....nbcc.', '....nbncc.', '...nbn.cc.', '..nbn..cc.', '.nbn....c.', 'nbn.......', 'nn........'],
		diamond: ['..........', '..cccccc..', '.cwwcccCC.', 'cwwcccccCC', 'cccccccCCC', '.ccccccCC.', '..ccccCC..', '...ccCC...', '....cC....', '..........'],
		anvil: ['..........', 'gggggggggg', 'gddddddddg', '.ggggggggg', '...gggg...', '...gddg...', '...gddg...', '..gggggg..', '.gddddddg.', '.gggggggg.'],
		rail: ['bbgbbbbgbb', '..g....g..', '..g....g..', 'bbgbbbbgbb', '..g....g..', '..g....g..', 'bbgbbbbgbb', '..g....g..', '..g....g..', 'bbgbbbbgbb'],
		boat: ['..........', '....n.....', '....nww...', '....nwww..', '....nwwww.', '....n.....', 'bbbbbbbbbb', '.bbbbbbbb.', '..nnnnnn..', 'sssSSsssSS'],
		anchor: ['...gggg...', '...g..g...', '...gggg...', '....gg....', '..gggggg..', '....gg....', 'g...gg...g', 'gg..gg..gg', '.gggggggg.', '...gggg...'],
		sign: ['..........', '.bbbbbbbb.', '.bnnnnnnb.', '.bbbbbbbb.', '.bnnnnbbb.', '.bbbbbbbb.', '....nn....', '....nn....', '....nn....', '....nn....'],
		compass: ['..gggggg..', '.gkkkkkkg.', 'gkkkkkrkkg', 'gkkkkrrkkg', 'gkkkrrkkkg', 'gkkkwwkkkg', 'gkkwwkkkkg', 'gkkwkkkkkg', '.gkkkkkkg.', '..gggggg..'],
		eye: ['..........', '...EEEE...', '..EeeeeE..', '.EeekkeeE.', '.EeekkeeE.', '.EeekkeeE.', '.EeekkeeE.', '..EeeeeE..', '...EEEE...', '..........'],
		creeper: ['eeeeeeeeee', 'eEeeeeeeEe', 'eekkeekkee', 'eekkeekkee', 'eeeekkeeee', 'eeekkkkeee', 'eeekkkkeee', 'eeekeekeee', 'eeeeeeeeee', 'EeeeeeeeeE'],
		skull: ['..wwwwww..', '.wwwwwwww.', '.wwwwwwww.', '.wkkwwkkw.', '.wkkwwkkw.', '.wwwkkwww.', '..wwwwww..', '..wkwwkw..', '..wkwwkw..', '..........'],
		shield: ['..........', '.nnnnnnnn.', '.nbbwwbbn.', '.nbbwwbbn.', '.nwwwwwwn.', '.nbbwwbbn.', '.nbbwwbbn.', '..nbwwbn..', '...nbbn...', '....nn....'],
		bed: ['..........', '..........', '..........', 'nwwrrrrrr.', 'nwwrrrrrrr', 'nrrrrrrrrr', 'nbbbbbbbbb', 'nn......nn', 'n........n', '..........'],
		potion: ['....bb....', '...wwww...', '....ww....', '....ww....', '...wppw...', '..wppppw..', '.wpppPppw.', '.wppPpppw.', '.wppppppw.', '..wwwwww..'],
		lantern: ['....gg....', '...g..g...', '...gggg...', '..gyyyyg..', '..gyooyg..', '..gyooyg..', '..gyooyg..', '..gyyyyg..', '..gggggg..', '...gggg...'],
		bell: ['....oo....', '...yyyy...', '..yywyyy..', '..ywyyyy..', '..yyyyyy..', '..yyyyyy..', '.yyyyyyyy.', 'yyyyyyyyyy', 'oooooooooo', '....oo....'],
		note: ['...ssssss.', '...ssssss.', '...s....s.', '...s....s.', '...s....s.', '...s..sss.', '.sss.ssss.', 'ssss.sss..', 'sss.......', '..........'],
		mug: ['..........', '.wwwwww...', 'wwwwwwww..', 'byyyyyybb.', 'byoyoyyb.b', 'byoyoyyb.b', 'byoyoyyb.b', 'byoyoyybb.', 'byyyyyyb..', 'bbbbbbbb..'],
		cake: ['..........', '...r..r...', '.wwwwwwww.', 'wwrwwwrwww', 'wwwwwwwwww', 'bwbbwbbwbb', 'bbbbbbbbbb', 'bnbbnbbnbb', 'bbbbbbbbbb', '..........'],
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
	/* Что можно выбрать в форме. Тот же список держит сервер: TC_MAP_ICONS в map-store.php, совпадение сверяют тесты */
	window.tcIconGroups = [
		['Здания', { house: 'Дом', castle: 'Замок', church: 'Церковь', clock: 'Башня', lighthouse: 'Маяк', mill: 'Мельница', shop: 'Лавка', tent: 'Палатка', bridge: 'Мост', pyramid: 'Пирамида', statue: 'Статуя', torii: 'Ворота' }],
		['Природа', { tree: 'Дерево', spruce: 'Ёлка', cherry: 'Сакура', flower: 'Цветок', mushroom: 'Гриб', cactus: 'Кактус', wheat: 'Поле', mountain: 'Гора', island: 'Остров', fish: 'Рыба', snow: 'Снеговик', fire: 'Огонь', pit: 'Яма' }],
		['Дорога', { portal: 'Портал', eye: 'Портал в Энд', rail: 'Рельсы', boat: 'Лодка', anchor: 'Порт', sign: 'Табличка', compass: 'Компас', flag: 'Флаг' }],
		['Дела', { chest: 'Сундук', emerald: 'Изумруд', gold: 'Золото', diamond: 'Алмаз', pickaxe: 'Шахта', anvil: 'Кузница', potion: 'Зелья', book: 'Книги', swords: 'Мечи', shield: 'Щит', creeper: 'Крипер', skull: 'Череп' }],
		['Отдых', { mug: 'Таверна', cake: 'Торт', bed: 'Ночлег', note: 'Музыка', bell: 'Колокол', lantern: 'Фонарь', star: 'Звезда', heart: 'Сердце', crown: 'Корона' }]
	];
	/* Готовый выбор значка: сетка по разделам. Общая для формы игрока и админ-панели */
	window.tcIconPicker = function (chosen, pick) {
		var box = document.createElement('div'), all = []; box.className = 'tc-pick';
		window.tcIconGroups.forEach(function (g) {
			var cap = document.createElement('div'), row = document.createElement('div'); cap.className = 'tc-pick-cap'; cap.textContent = g[0]; row.className = 'tc-pick-row';
			Object.keys(g[1]).forEach(function (k) {
				var b = document.createElement('button'); b.type = 'button'; b.title = g[1][k]; b.setAttribute('aria-label', g[1][k]); b.innerHTML = icon(k, 24);
				b.setAttribute('aria-pressed', k === chosen); all.push(b); row.appendChild(b);
				b.addEventListener('click', function () { all.forEach(function (n) { n.setAttribute('aria-pressed', n === b); }); pick(k); });
			});
			box.appendChild(cap); box.appendChild(row);
		});
		return box;
	};
})();
