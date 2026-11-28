// Всплывающее меню (popup.html): main.js присылает место и пункты, выбранный пункт (или ничего) уходит обратно.
// Пункт: { id, label, sub, color, letter, plus, on, muted, sep, title }. plus - кружок с «+» на месте аватарки («Добавить аккаунт»).
const m = document.getElementById('m');
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const CHECK = '<svg class="ck" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const PLUS = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
let done = false;
const pick = (id) => { if (done) return; done = true; window.popup.pick(id); };
window.popup.onOpen(({ x, y, items, align, w: W, h: H }) => {
  done = false;
  m.innerHTML = items.map((it) => it.sep ? '<hr>' : it.title ? `<div class="t">${esc(it.title)}</div>`
    : `<button role="menuitem" data-id="${esc(it.id)}" class="${it.on ? 'on' : ''} ${it.muted ? 'mu' : ''}">${it.plus ? `<span class="av plus">${PLUS}</span>` : ''}${it.color ? `<span class="av" style="background:${esc(it.color)}">${esc((it.letter || it.label || '?')[0].toUpperCase())}</span>` : ''}<span class="tx">${esc(it.label)}${it.sub ? `<div class="sub">${esc(it.sub)}</div>` : ''}</span>${it.on ? CHECK : ''}</button>`).join('');
  m.hidden = false;
  // размер окна - из main.js: innerWidth в этот миг ещё старый (слой только что растянут), меню прижималось к краю
  const w = m.offsetWidth, h = m.offsetHeight, vw = W || innerWidth, vh = H || innerHeight;
  m.style.left = Math.max(4, Math.min(align === 'right' ? x - w : x, vw - w - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, vh - h - 4)) + 'px';
  const first = m.querySelector('button'); if (first) first.focus();
});
m.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) pick(b.dataset.id); });
document.addEventListener('mousedown', (e) => { if (!m.contains(e.target)) pick(null); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') pick(null);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const bs = [...m.querySelectorAll('button')], i = bs.indexOf(document.activeElement);
    bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length].focus(); e.preventDefault();
  }
});
