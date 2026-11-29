// Проверка панели: каждое «открыть» закрывается, «начать» отменяется (форма бота, карточка, «Жизнь», аккаунт,
// переименование, ключ, режим, раскрывающиеся блоки, всплывающие меню). Запуск: программа из исходников с
// --remote-debugging-port=9223, потом node test/panel_actions_test.js. OK - всё возвращается как было.
const run = async (part, expr) => {
  const list = await (await fetch('http://127.0.0.1:9223/json')).json();
  const page = list.find((t) => t.type === 'page' && t.url.includes(part));
  if (!page) return 'нет страницы ' + part;
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const wait = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); } };
  const r = await new Promise((res) => { wait.set(++id, res); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } })); });
  ws.close(); const v = r.result && r.result.result; return v && (v.value ?? v.description);
};
const panel = (code) => run('panel.html', `(async()=>{ const w=(ms)=>new Promise(r=>setTimeout(r,ms)); const $=(id)=>document.getElementById(id); const vis=(e)=>!!e && e.offsetParent!==null; const key=(k,el)=>(el||document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true})); ${code} })().catch(e=>'ОШИБКА '+e.message)`);
const popupEsc = () => run('popup.html', "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})), 1");
const popupOpen = () => run('popup.html', "!document.getElementById('m').hidden && document.getElementById('m').innerText.slice(0,40)");
(async () => {
  const out = [];
  const t = async (name, code) => { const r = await panel(code); out.push(`${r === true ? 'OK ' : 'ПЛОХО'} ${name}${r === true ? '' : ' -> ' + r}`); };
  await t('добавить бота: открыть и «Отмена»', `document.querySelector('#nav [data-sec=bots]').click(); await w(300); $('addToggle').click(); await w(200); if(!vis($('addBox'))) return 'не открылось'; $('addCancel').click(); await w(200); return !vis($('addBox')) && vis($('addToggle'));`);
  await t('добавить бота: Esc из поля характера', `$('addToggle').click(); await w(200); $('newPersona').focus(); key('Escape',$('newPersona')); await w(200); return !vis($('addBox'));`);
  await t('карточка бота: раскрыть и свернуть шапкой', `const c=()=>document.querySelector('.card.bot[data-name=Loki]'); c().querySelector('.bothead .nm').click(); await w(400); if(!c().classList.contains('sel')) return 'не раскрылась'; c().querySelector('.bothead .nm').click(); await w(400); return !c().classList.contains('sel');`);
  await t('карточка бота: свернуть Esc', `const c=()=>document.querySelector('.card.bot[data-name=Loki]'); c().querySelector('.bothead .nm').click(); await w(400); document.activeElement.blur(); key('Escape',document.body); await w(400); return !c().classList.contains('sel');`);
  await t('карточка бота: вкладки туда-обратно', `const c=()=>document.querySelector('.card.bot[data-name=Loki]'); c().querySelector('.bothead .nm').click(); await w(400); c().querySelector('[data-a=tab][data-v=behave]').click(); await w(300); c().querySelector('[data-a=tab][data-v=life]').click(); await w(300); const ok=c().querySelector('[data-a=tab].on').dataset.v==='life'; c().querySelector('.bothead .nm').click(); await w(300); return ok;`);
  await t('«Жизнь» бота: открыть и закрыть Esc', `const c=()=>document.querySelector('.card.bot[data-name=Loki]'); c().querySelector('.bothead .nm').click(); await w(400); const b=c().querySelector('[data-a=lifeOpen]'); if(!b) return 'нет кнопки'; b.click(); await w(500); const o=document.querySelector('.lifeov'); if(!o||!o.classList.contains('on')) return 'не открылась'; key('Escape',document.body); await w(500); const closed=!o.classList.contains('on'); c().querySelector('.bothead .nm').click(); await w(300); return closed;`);
  await t('окно «Новый профиль»: открыть и закрыть', `document.querySelector('#nav [data-sec=accounts]').click(); await w(300); if (pick.pid === '') { $('accAdd').click(); await w(200); } $('accAdd').click(); await w(200); if ($('accAddBox').hidden) return 'не открылось'; document.querySelector('[data-m=google]').click(); await w(200); document.querySelector('#accAddBox [data-a=pclose]').click(); await w(200); return $('accAddBox').hidden;`);
  await t('«Новый профиль» без способа - подсказка, ничего не начато', `$('accAdd').click(); await w(200); document.querySelector('#accAddBox [data-a=pgo]').click(); await w(200); const e=document.querySelector('#accAddBox .aerr'); const ok=!e.hidden && /Выберите/.test(e.textContent) && !pickRun; $('accAdd').click(); await w(200); return ok && $('accAddBox').hidden;`);
  await t('почта без сайтов - подсказка; «Выбрать все» отмечает доступные', `$('accAdd').click(); await w(200); document.querySelector('[data-m=mail]').click(); await w(100); pick.sites.clear(); accSig=''; renderAccounts(); document.querySelector('#accAddBox [data-a=pgo]').click(); await w(200); const ok=/хотя бы один сайт/.test(document.querySelector('#accAddBox .aerr').textContent) && !pickRun; document.querySelector('#accAddBox [data-a=pall]').click(); await w(200); const all=pick.sites.size === selectable('', 'mail').length && pick.sites.size > 0; $('accAdd').click(); await w(200); return ok && all;`);
  await t('аккаунт: переименовать и Esc - имя прежнее', `const nm=()=>document.querySelector('.acard .nm'); const before=nm().innerText; accEdit=document.querySelector('.acard').dataset.acc; accSig=''; renderAccounts(); await w(200); const i=document.querySelector('[data-f=accName]'); if(!i) return 'нет поля'; i.value='ЗЗЗ'; key('Escape',i); await w(400); return nm() && nm().innerText===before;`);
  await t('нейросеть: панель ключа открыть и закрыть', `document.querySelector('#nav [data-sec=brains]').click(); await w(400); const b=()=>document.querySelector('[data-b=groq] [data-a=key]'); b().click(); await w(300); if(!document.querySelector('[data-key=groq]')) return 'не открылась'; b().click(); await w(300); return !document.querySelector('[data-key=groq]');`);
  await t('режим «Бот / Вы» туда-обратно', `document.querySelector('#modeSeg [data-mode=mine]').click(); await w(600); document.querySelector('#modeSeg [data-mode=work]').click(); await w(600); return document.querySelector('#modeSeg .on').dataset.mode==='work';`);
  // настройки сайта под его строкой: Qwen - режимы, модели, проект; прочие - пояснение. Открыть и закрыть (как пункт «…» - «Настройки сайта»)
  await t('настройки сайта Qwen: открыть и закрыть', `document.querySelector('#nav [data-sec=brains]').click(); await w(300); siteOpen.add('qwen'); brainSig=''; renderBrainList(); await w(200);
    const sp=document.getElementById('sp-qwen'), inRow=!!sp.closest('#brainList') && sp.offsetParent!==null && !!document.getElementById('chatMode').offsetParent;
    siteOpen.delete('qwen'); brainSig=''; renderBrainList(); await w(200); return inRow && sp.closest('#siteSettings') && !!document.getElementById('chatMode');`);
  await t('настройки другого сайта: открыть и закрыть', `siteOpen.add('deepseek'); brainSig=''; renderBrainList(); await w(200); const ok=!!document.querySelector('[data-b=deepseekweb] + .spanel, [data-b=deepseekweb] ~ .spanel');
    siteOpen.delete('deepseek'); brainSig=''; renderBrainList(); await w(200); return ok && !document.querySelector('#brainList .spanel');`);
  await t('сайты и ключи в разных списках', `return [...document.querySelectorAll('#brainList .brow')].every((r)=>!isKey(r.dataset.b)) && [...document.querySelectorAll('#keyList .brow')].every((r)=>isKey(r.dataset.b)) && document.querySelectorAll('#keyList .brow').length>0;`);
  // голос: раскрыть настройки способа и свернуть; выбранный способ - один
  await t('голос: настройки Edge открыть и закрыть', `document.querySelector('#nav [data-sec=voice]').click(); await w(300); const r=document.querySelector('.vrow[data-p=edge]'); r.querySelector('[data-a=open]').click(); await w(150); const open=!document.querySelector('.vpanel[data-eng=edge]').hidden; r.querySelector('[data-a=open]').click(); await w(150); return open && document.querySelector('.vpanel[data-eng=edge]').hidden;`);
  await t('голос: ElevenLabs - поле ключа под его строкой', `const r=document.querySelector('.vrow[data-p=elevenlabs]'); r.querySelector('[data-a=open]').click(); await w(150); const p=document.querySelector('.vpanel[data-eng=cloud]'); const ok=!p.hidden && p.previousElementSibling===r && !!document.getElementById('vKey').offsetParent; r.querySelector('[data-a=open]').click(); await w(150); return ok && p.hidden;`);
  await t('голос: выбран ровно один', `return document.querySelectorAll('.vrow.picked').length===1;`);
  // всплывающие меню: открыть и Esc
  for (const [name, code] of [['меню «+» (другие сайты)', "$('moreSites').click();"], ['меню значка аккаунта', "document.querySelector('#siteTabs [data-site=grok]').click(); await w(1500); $('accPill').click();"],
    ['меню «…» у аккаунта', "document.querySelector('#nav [data-sec=accounts]').click(); await w(300); document.querySelector('.acard [data-a=menu]').click();"], ['меню «…» у нейросети', "document.querySelector('#nav [data-sec=brains]').click(); await w(300); document.querySelector('[data-b=grokweb] [data-a=menu]').click();"]]) {
    await panel(code + ' return 1;'); await new Promise((r) => setTimeout(r, 800));
    const open = await popupOpen(); await popupEsc(); await new Promise((r) => setTimeout(r, 400));
    const closed = await run('popup.html', "document.getElementById('m').hidden || 'видно'");
    out.push(`${open && open !== false ? 'OK ' : 'ПЛОХО'} ${name}: открылось${open ? '' : ' - НЕТ'}`);
  }
  console.log(out.join('\n'));
})();
