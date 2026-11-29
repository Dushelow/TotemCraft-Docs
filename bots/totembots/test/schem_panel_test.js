// Вкладка «Схемы» (рядом с «Бот / Вы»): открывается, библиотека по папкам, поиск в подпапках, 3D, слои по оси,
// материалы, поворот, картинка для библиотеки. Запуск: программа из исходников с --remote-debugging-port=9223 и
// TOTEMBOTS_DATA, в папке схем которой есть «Дома\домик.schem»; потом node test/schem_panel_test.js [снимок1.png] [снимок2.png]
(async () => {
  let page;
  for (let i = 0; i < 40 && !page; i++) { try { page = (await (await fetch('http://127.0.0.1:9223/json')).json()).find((t) => t.type === 'page' && t.url.includes('panel.html')); } catch {} if (!page) await new Promise((r) => setTimeout(r, 1000)); }
  if (!page) { console.log('НЕТ панели на 9223'); process.exitCode = 1; return; }
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const wait = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); } };
  const send = (method, params) => new Promise((res) => { wait.set(++id, res); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); const v = r.result && r.result.result; return v && (v.value ?? v.description); };
  const shot = async (f) => { if (!f) return; const r = await send('Page.captureScreenshot', { format: 'png' }); require('fs').writeFileSync(f, Buffer.from(r.result.data, 'base64')); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const results = []; const ok = (n, c, x = '') => { results.push(!!c); console.log(`${c ? 'да ' : 'НЕТ'} ${n}${x ? ' - ' + x : ''}`); };
  await ev(`document.getElementById('schemTab').click()`);
  await sleep(1500);
  ok('вкладка открыта отдельной кнопкой, полоса сайтов на месте', await ev(`!document.getElementById('schemPane').hidden && !document.getElementById('modeSeg').contains(document.getElementById('schemTab')) && getComputedStyle(document.getElementById('siteTabs')).visibility !== 'hidden'`));
  ok('папка «Дома» в библиотеке', /Дома/.test(await ev(`document.getElementById('spTree').innerText`)), await ev(`document.getElementById('spTree').innerText.slice(0, 80)`));
  await ev(`(() => { const s = document.getElementById('spSearch'); s.value = 'дом'; s.dispatchEvent(new Event('input')); })()`);
  await sleep(300);
  ok('поиск находит схему в подпапке', await ev(`document.querySelectorAll('#spTree .it').length`) >= 1);
  await ev(`document.querySelector('#spTree .it').click()`);
  await sleep(3000);
  ok('размер и материалы', /блоков/.test(await ev(`document.getElementById('spDims').textContent`)) && /cobblestone|oak/.test(await ev(`document.getElementById('spMats').innerText`)), await ev(`document.getElementById('spDims').textContent`));
  ok('картинка схемы в библиотеке (делается в фоне)', await ev(`!!document.querySelector('#spTree .it img')`));
  ok('без места «Построить» просит выбрать место', await ev(`(document.getElementById('spBuild').click(), new Promise((r) => setTimeout(() => r(/место|бота/i.test(document.getElementById('spMsg').textContent)), 300)))`));
  await shot(process.argv[2]);
  await ev(`(() => { const a = document.getElementById('spAxis'); a.value = 'x'; a.dispatchEvent(new Event('change')); const m = document.getElementById('spLayerMode'); m.value = 'below'; m.dispatchEvent(new Event('change')); const L = document.getElementById('spLayer'); L.value = 4; L.dispatchEvent(new Event('input')); })()`);
  await sleep(500);
  ok('срез по X: до 4 слоя', /^4 из/.test(await ev(`document.getElementById('spLayerN').textContent`)), await ev(`document.getElementById('spLayerN').textContent`));
  await ev(`document.getElementById('spRaw').click()`);
  await sleep(200);
  ok('в сырьё: доски -> брёвна', /log/.test(await ev(`document.getElementById('spMats').innerText`)), await ev(`document.getElementById('spMats').innerText.replace(/\\s+/g, ' ').slice(0, 120)`));
  await ev(`(() => { for (const [k, v] of [['spX', 10], ['spY', 64], ['spZ', 10]]) document.getElementById(k).value = v; document.getElementById('spRot').click(); })()`);
  await sleep(1500);
  ok('поворот 90°', /90/.test(await ev(`document.getElementById('spPlace').textContent`)));
  await shot(process.argv[3]);
  await ev(`document.querySelector('#modeSeg button[data-mode="work"]').click()`);
  await sleep(500);
  ok('«Бот» закрывает вкладку схем', await ev(`document.getElementById('schemPane').hidden`));
  ws.close();
  console.log(`--- схемы: ${results.filter(Boolean).length} из ${results.length}`);
  if (results.some((x) => !x)) process.exitCode = 1;
})();
