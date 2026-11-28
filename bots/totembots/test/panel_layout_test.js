// Проверка размеров панели по всем разделам: в одной строке поле и кнопка одной высоты, ничего не вылезает за свою
// карточку, расстояния между карточками одинаковые, у выпадающих списков текст не залезает на стрелку.
// Запуск: программа из исходников с --remote-debugging-port=9223, потом node test/panel_layout_test.js.
const run = async (expr) => {
  const list = await (await fetch('http://127.0.0.1:9223/json')).json();
  const page = list.find((t) => t.type === 'page' && t.url.includes('panel.html'));
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const wait = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); } };
  const r = await new Promise((res) => { wait.set(++id, res); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } })); });
  ws.close(); const v = r.result && r.result.result; return v && (v.value ?? v.description);
};
(async () => {
  const out = await run(`(async () => {
    const w = (ms) => new Promise((r) => setTimeout(r, ms)), res = [];
    const vis = (e) => e.offsetParent !== null && e.getBoundingClientRect().width > 0;
    const name = (e) => (e.id ? '#' + e.id : e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '')) + ' «' + (e.innerText || e.value || '').trim().slice(0, 18) + '»';
    const check = (where) => {
      const main = document.querySelector('main');
      // 1. поле/список и обычная кнопка в одном ряду - одной высоты
      for (const row of main.querySelectorAll('.row, .setrow')) {
        if (!vis(row)) continue;
        const ctl = [...row.children].filter((c) => vis(c) && /^(INPUT|SELECT)$/.test(c.tagName) && c.type !== 'checkbox' && c.type !== 'range');
        const btn = [...row.children].filter((c) => vis(c) && c.tagName === 'BUTTON' && !/\\b(sm|icon|mini|pick)\\b/.test(c.className));
        for (const a of ctl) for (const b of btn) { const ha = Math.round(a.getBoundingClientRect().height), hb = Math.round(b.getBoundingClientRect().height); if (ha !== hb) res.push(where + ': разная высота ' + name(a) + ' ' + ha + ' и ' + name(b) + ' ' + hb); }
      }
      // 2. ничего не вылезает за карточку
      for (const card of main.querySelectorAll('.card')) {
        if (!vis(card)) continue; const cr = card.getBoundingClientRect();
        for (const e of card.querySelectorAll('*')) { if (!vis(e) || e.closest('.tabs2')) continue; const r = e.getBoundingClientRect(); if (r.right > cr.right + 1 || r.left < cr.left - 1) { res.push(where + ': вылезает ' + name(e)); break; } }
      }
      // 3. одинаковые расстояния между карточками раздела
      const cards = [...main.querySelectorAll('section.on > .card, section.on > details.card, section.on > #bots > .card')].filter(vis);
      const gaps = new Set(); for (let i = 1; i < cards.length; i++) gaps.add(Math.round(cards[i].getBoundingClientRect().top - cards[i - 1].getBoundingClientRect().bottom));
      if (gaps.size > 1) res.push(where + ': разные расстояния между карточками ' + [...gaps].join(', '));
      // 4. у выпадающего списка текст не залезает на стрелку (отступ справа >= 28)
      for (const s of main.querySelectorAll('select')) if (vis(s) && parseFloat(getComputedStyle(s).paddingRight) < 28) res.push(where + ': стрелка списка без отступа ' + name(s));
    };
    for (const sec of ['bots', 'brains', 'accounts', 'voice', 'settings']) {
      document.querySelector('#nav [data-sec=' + sec + ']').click(); await w(500);
      document.querySelectorAll('section.on details').forEach((d) => d.open = true); await w(300);
      check(sec);
      if (sec === 'voice') for (const p of ['silero', 'edge', 'google', 'piper', 'rhvoice', 'system', 'elevenlabs', 'openai', 'yandex']) { const s = document.getElementById('vProvider'); const was = s.value; s.value = p; s.dispatchEvent(new Event('input')); window.showEng && showEng(); await w(150); check('voice/' + p); s.value = was; }
    }
    document.querySelector('#nav [data-sec=bots]').click(); await w(300);
    const card = () => document.querySelector('.card.bot'); if (card() && !card().classList.contains('sel')) { card().querySelector('.bothead .nm').click(); await w(400); }
    for (const t of ['life', 'log', 'brainv', 'behave', 'persona', 'map', 'server']) { const b = document.querySelector('.card.bot.sel [data-a=tab][data-v=' + t + ']'); if (!b) continue; b.click(); await w(400); check('бот/' + t); }
    if (card()) card().querySelector('.bothead .nm').click();
    document.querySelectorAll('details').forEach((d) => d.open = false);
    return res.length ? res.join('\\n') : 'всё ровно';
  })()`);
  console.log(out);
})();
