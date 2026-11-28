// Проверка перетаскивания в «Нейросетях»: настоящей мышью первую строку на 2 вниз - строка едет, плашка «Не сохранено: 1»,
// «Отменить» возвращает порядок. Программа из исходников с --remote-debugging-port=9223, потом node test/panel_drag_test.js.
(async () => {
  const list = await (await fetch('http://127.0.0.1:9223/json')).json();
  const page = list.find((t) => t.type === 'page' && t.url.includes('panel.html'));
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const wait = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); return r.result.result.value; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await ev("document.querySelector('#nav [data-sec=brains]').click(); document.querySelector('main').scrollTop = 0; 1");
  await sleep(600);
  const before = await ev("[...document.querySelectorAll('#brainList .brow[data-on=\"1\"]')].slice(0,4).map(r=>r.dataset.b).join(',')");
  const g = await ev("(()=>{ const rows=[...document.querySelectorAll('#brainList .brow[data-on=\"1\"]')]; const g=rows[0].querySelector('" + (process.argv[2] === 'name' ? '.bn' : '.grip') + "').getBoundingClientRect(); const h=rows[0].getBoundingClientRect().height; return {x:g.left+g.width/2, y:g.top+g.height/2, h} })()");
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: g.x, y: g.y, button: 'left', buttons: 1, clickCount: 1 });
  for (let k = 1; k <= 10; k++) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: g.x, y: g.y + (g.h * 2.1) * k / 10, button: 'left', buttons: 1 }); await sleep(30); }
  const mid = await ev("(()=>{ const r=document.querySelector('#brainList .brow.lift'); return r ? 'едет: ' + r.style.transform : 'нет поднятой строки' })()");
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: g.x, y: g.y + g.h * 2.1, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(700);
  const after = await ev("[...document.querySelectorAll('#brainList .brow[data-on=\"1\"]')].slice(0,4).map(r=>r.dataset.b).join(',')");
  const fab = await ev("document.getElementById('fab').classList.contains('on') + ' ' + document.getElementById('fabN').textContent");
  await send('Page.captureScreenshot', { format: 'png' }).then((r) => r);
  await ev("document.getElementById('fabCancel').click(), 1"); await sleep(600);
  const back = await ev("[...document.querySelectorAll('#brainList .brow[data-on=\"1\"]')].slice(0,4).map(r=>r.dataset.b).join(',') + ' плашка ' + document.getElementById('fab').classList.contains('on')");
  console.log('было:', before); console.log(mid); console.log('стало:', after, '| плашка:', fab); console.log('после «Отменить»:', back);
  ws.close();
})();
