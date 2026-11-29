// Стартовый экран (start.html, 29.11): одна сетка нейросетей - сайт и ключ равные способы одной нейросети. Нажали:
// один способ - сразу он (окно входа сайта или поле ключа), два - выбор «Через сайт / По ключу». Под способом входа
// на сайт - чем на нём правда можно войти (с самих страниц входа, main.js LOGIN_WAYS).
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
let LIST = [];
const logo = (x) => `<span class="lg">${x.icon ? `<img src="${esc(x.icon)}" alt="">` : esc(x.name[0])}</span>`;
const waysText = (x) => [x.site && 'сайт', x.key && 'ключ'].filter(Boolean).join(' · ');
function grid() {
  $('pick').hidden = true; $('main').hidden = false;
  $('grid').innerHTML = LIST.map((x) => `<button class="tile" data-id="${esc(x.id)}">${logo(x)}<span class="nm">${esc(x.name)}<span class="tag">${esc(waysText(x))}${x.key && x.keyNote === 'бесплатно' ? ' · бесплатно' : ''}</span></span></button>`).join('');
}
function choose(x) {
  $('main').hidden = true; $('pick').hidden = false;
  $('pickHead').innerHTML = `${logo(x)}<div><div class="pnm">${esc(x.name)}</div>${x.whose && x.whose !== x.name ? `<div class="tag">${esc(x.whose)}</div>` : ""}</div>`;
  $('opts').innerHTML = `
    <button class="opt" data-how="site"><span class="oi">${SVG.globe}</span><span><b>Через сайт</b><span class="od">Ваш аккаунт, бесплатно. Вход: ${esc(x.ways.join(', '))}</span></span></button>
    <button class="opt" data-how="key"><span class="oi">${SVG.key}</span><span><b>По ключу</b><span class="od">Без проверок «не робот», ответы быстрее${x.keyNote ? '. ' + esc(x.keyNote[0].toUpperCase() + x.keyNote.slice(1)) : ''}</span></span></button>`;
  $('opts').dataset.id = x.id;
  $('opts').querySelector('.opt').focus();
}
const SVG = {
  globe: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>',
  key: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/></svg>',
};
window.start.onShow((d) => { LIST = d.list || []; grid(); });
$('grid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-id]'); if (!b) return;
  const x = LIST.find((y) => y.id === b.dataset.id); if (!x) return;
  if (x.site && x.key) return choose(x);
  if (x.site) window.start.pick(x.site); else window.start.key(x.key);
});
$('opts').addEventListener('click', (e) => {
  const b = e.target.closest('[data-how]'); if (!b) return;
  const x = LIST.find((y) => y.id === $('opts').dataset.id); if (!x) return;
  if (b.dataset.how === 'site') window.start.pick(x.site); else window.start.key(x.key);
});
$('back').onclick = () => grid();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('pick').hidden) grid(); });
$('accs').onclick = () => window.start.go('accounts');
$('skip').onclick = () => window.start.skip();
