// Вкладка «Схемы» (29.11, владелец: «отдельная вкладка рядом с Бот / Вы, слева меню, справа предпросмотр»). Устроено по
// настоящим программам (docs/STATUS.md §Схемы): библиотека как браузер чертежей Axiom (папки, поиск и в подпапках,
// сортировка «дом2 < дом10», списком или картинками, перетаскивание файлов в окно), 3D как у Shulkr и Amulet (вокруг,
// полёт WASD, срез по оси), слои как в Litematica (все, до слоя, один, от слоя), материалы «надо / есть / нет» и в
// сырьё, размещение (угол, «где бот», поворот 90°, отражение), стройка ботом и её ход по миру.
// 3D - тот же EyeGL, что окно «Жизнь» (glview.js), с настоящими текстурами клиента; данные - schematics.js.
(function () {
  const T = window.totem, $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ico = (n, s = 14) => (window.icon ? window.icon(n, s) : '');
  const SKY = { day: [null, 6000], eve: [null, 12600], night: [null, 18000], dark: [[0.16, 0.165, 0.18], 6000], light: [[0.86, 0.87, 0.9], 6000] };
  let BG = null, TOD = 6000;
  function sky(v) { const s = SKY[v] || SKY.day; BG = s[0]; TOD = s[1]; for (const g of [S && S.gl, S && S.tgl]) if (g) g.bg = BG; }
  const S0 = {
    on: false, items: [], folder: '', open: new Set(JSON.parse(localStorage.schemOpen || '[]')), cur: null, data: null, gl: null,
    grid: localStorage.schemGrid === '1', rot: 0, mirror: false, mode: 'orbit',
    yaw: 0.7, pitch: -0.5, dist: 20, cx: 0, cy: 0, cz: 0, fly: null, keys: new Set(), raf: 0, prog: null,
  };
  const S = S0; sky(localStorage.schemSky || 'day');

  // ---------- вкладка: показать / убрать (окна сайтов на это время прячет главный процесс - panelFull)
  function show(on) {
    S.on = on;
    $('schemPane').hidden = !on;
    $('strip').classList.toggle('schem', on);
    $('schemTab').classList.toggle('on', on);
    if (on) document.querySelectorAll('#modeSeg button[data-mode]').forEach((b) => b.classList.remove('on'));
    try { T.panelFull(on); } catch {}
    if (on) { refresh(); bots(); progLoop(); setTimeout(redraw, 60); }
  }

  // вернуть картинку: после смены вкладок холст бывал 0 px или контекст WebGL терялся - чёрное окно (владелец 29.11)
  async function redraw() {
    if (!S.on || !S.cur) return;
    let lost = false; try { lost = !S.gl || S.gl.gl.g.isContextLost(); } catch { lost = true; }
    if (lost) { S.gl = null; await load(true); if (S.where === 'fit') await fit(); return; }
    draw();
  }

  // ---------- библиотека
  async function refresh() {
    const r = await T.schemList();
    if (r.error) { $('spTree').textContent = r.error; return; }
    S.dir = r.dir; S.items = r.items;
    tree();
    thumbs();
  }
  // картинки всем схемам без картинки - в фоне, по одной, своим невидимым 3D (владелец 29.11: «превью только после клика»)
  async function thumbs() {
    if (S.thumbBusy || !window.GLV || !GLV.ok) return;
    S.thumbBusy = true;
    try {
      if (!S.tgl) { const cv = document.createElement('canvas'); cv.style.cssText = 'position:fixed;left:-400px;top:0;width:192px;height:192px'; document.body.appendChild(cv); S.tcv = cv; S.tgl = new GLV.EyeGL(cv, T); S.tgl.noFog = true; S.tgl.far = 2000; S.tgl.bg = BG; }
      for (const it of S.items.filter((x) => !x.folder && !x.thumb && !x.noThumb)) {
        if (!S.on) break;
        const d = await T.schemLoad({ rel: it.rel });
        if (!d || d.error || d.tooBig) { it.noThumb = true; continue; }
        await S.tgl.setRegion(d.region);
        const f = [-Math.sin(0.7) * Math.cos(-0.5), Math.sin(-0.5), -Math.cos(0.7) * Math.cos(-0.5)], dist = Math.max(8, Math.hypot(d.sx, d.sy, d.sz) * 1.15);
        const c = { x: d.sx / 2 - f[0] * dist, y: d.sy / 2.5 - f[1] * dist - 1.62, z: d.sz / 2 - f[2] * dist, yaw: 0.7, pitch: -0.5, dim: 'overworld', tod: TOD, ents: [] };
        S.tgl.track = { at: () => c, push() {} };
        S.tgl.render(performance.now());
        const out = document.createElement('canvas'); out.width = 96; out.height = 96;
        out.getContext('2d').drawImage(S.tcv, 0, 0, S.tcv.width, S.tcv.height, 0, 0, 96, 96);
        it.thumb = out.toDataURL('image/png'); T.schemThumb({ rel: it.rel, png: it.thumb });
        tree();
        await new Promise((r) => setTimeout(r, 50));
      }
    } catch {} finally { S.thumbBusy = false; }
  }
  const sorters = { name: (a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }), date: (a, b) => b.at - a.at, size: (a, b) => b.size - a.size };
  function fileHtml(i) {
    const dims = i.dims ? i.dims.join('×') : i.ext;
    return `<button class="it${S.cur === i.rel ? ' on' : ''}" data-rel="${esc(i.rel)}" title="${esc(i.rel)}">${i.thumb ? `<img src="${i.thumb}" alt="">` : '<span class="ph"></span>'}<span class="nm">${esc(i.name)}</span><span class="meta">${esc(dims)}</span></button>`;
  }
  function tree() {
    const box = $('spTree'); box.classList.toggle('grid', S.grid);
    const q = $('spSearch').value.trim().toLowerCase(), sort = sorters[$('spSort').value] || sorters.name;
    const files = S.items.filter((i) => !i.folder);
    if (!files.length && !S.items.length) { box.innerHTML = '<div class="empty">Схем пока нет. Нажмите «Папка» и положите туда файлы .litematic или .schem, или перетащите их в это окно.</div>'; info(); return; }
    if (q) {   // поиск: в выбранной папке или во всех подпапках
      const deep = $('spDeep').checked, base = S.folder ? S.folder + '\\' : '';
      const hit = files.filter((i) => i.name.toLowerCase().includes(q) && (deep ? i.rel.startsWith(base) : (i.rel.slice(base.length).indexOf('\\') < 0 && i.rel.startsWith(base)))).sort(sort);
      box.innerHTML = `<div class="files">${hit.map(fileHtml).join('') || '<div class="empty">Ничего не нашлось</div>'}</div>`;
      info(); return;
    }
    const parentOf = (rel) => { const k = rel.lastIndexOf('\\'); return k < 0 ? '' : rel.slice(0, k); };
    const walk = (dir, depth) => {
      let h = '';
      for (const f of S.items.filter((i) => i.folder && parentOf(i.rel) === dir)) {
        const open = S.open.has(f.rel);
        h += `<div class="fold${S.folder === f.rel ? ' sel' : ''}" data-dir="${esc(f.rel)}" style="padding-left:${6 + depth * 12}px">${ico(open ? 'chevron-down' : 'chevron-right', 12)}${ico('folder-open', 13)}<span class="nm">${esc(f.name)}</span><span class="meta">${files.filter((x) => x.rel.startsWith(f.rel + '\\')).length}</span></div>`;
        if (open) h += walk(f.rel, depth + 1);
      }
      const fs = files.filter((i) => parentOf(i.rel) === dir).sort(sort);
      if (fs.length) h += `<div class="files" style="padding-left:${depth * 12}px">${fs.map(fileHtml).join('')}</div>`;
      return h;
    };
    box.innerHTML = walk('', 0);
    info();
  }
  function info() {
    const i = S.items.find((x) => x.rel === S.cur), box = $('spInfo');
    const folders = [''].concat(S.items.filter((x) => x.folder).map((x) => x.rel));
    if (!i) { box.innerHTML = S.folder ? `<div class="nm">${esc(S.folder)}</div><div class="acts"><button data-fa="renameDir">Имя</button><button data-fa="openDir">Открыть</button><button data-fa="trashDir">Удалить</button></div>` : ''; return; }
    const d = S.data && S.data.rel === i.rel ? S.data : null;
    box.innerHTML = `<div class="nm" title="${esc(i.name)}.${i.ext}">${esc(i.name)}.${i.ext}</div><div class="sp-meta">${d ? `${d.sx}×${d.sy}×${d.sz}, ${d.count} блоков` : ''}${d ? ' · ' : ''}${Math.max(1, Math.round(i.size / 1024))} КБ · ${new Date(i.at).toLocaleDateString('ru')}</div>
      <div class="acts"><button data-fa="rename" title="Переименовать">Имя</button><select data-fa="move" aria-label="Перенести в папку" title="Перенести в папку"><option value="">Папка</option>${folders.map((f) => `<option value="${esc(f)}">${f ? esc(f) : 'Корень'}</option>`).join('')}</select><button data-fa="trash" title="В корзину Windows">Удалить</button></div>`;
  }
  async function fileAct(a, val) {
    const err = (r) => { if (r && r.error) { alert(r.error); return true; } return false; };
    if (a === 'rename') { const n = prompt('Новое имя схемы', (S.items.find((x) => x.rel === S.cur) || {}).name || ''); if (!n) return; const r = await T.schemRename({ rel: S.cur, name: n }); if (!err(r)) S.cur = r; }
    if (a === 'move' && val !== undefined) { const r = await T.schemMove({ rel: S.cur, to: val }); if (!err(r)) S.cur = r; }
    if (a === 'trash') { if (!confirm('Убрать схему в корзину Windows? Её можно будет вернуть оттуда.')) return; if (!err(await T.schemTrash({ rel: S.cur }))) { S.cur = null; S.data = null; clear(); } }
    if (a === 'renameDir') { const n = prompt('Новое имя папки', S.folder.split('\\').pop()); if (!n) return; const r = await T.schemRename({ rel: S.folder, name: n }); if (!err(r)) S.folder = r; }
    if (a === 'openDir') T.schemFolder({ rel: S.folder });
    if (a === 'trashDir') { if (!confirm(`Убрать папку «${S.folder}» со всеми схемами в корзину Windows?`)) return; if (!err(await T.schemTrash({ rel: S.folder }))) S.folder = ''; }
    refresh();
  }

  // ---------- 3D
  function clear() { $('spDims').textContent = ''; $('spMats').innerHTML = ''; $('spHint').textContent = 'Выберите схему слева'; if (S.gl) { S.gl.region = null; try { const g = S.gl.gl.g; g.clearColor(...(BG || [0.55, 0.7, 0.9]), 1); g.clear(g.COLOR_BUFFER_BIT); } catch {} } }
  async function load(keepView) {
    if (!S.cur) return;
    $('spHint').textContent = 'Читаю схему...';
    const d = await T.schemLoad({ rel: S.cur, rot: S.rot, mirror: S.mirror, bot: $('spBot').value });
    if (d.error) { $('spHint').textContent = 'Не прочитать: ' + d.error; S.data = null; return; }
    S.data = d;
    $('spDims').textContent = `${d.sx}×${d.sy}×${d.sz} · ${d.count} блоков`;
    if ($('spX').value) $('spPlace').textContent = `Угол ${$('spX').value} ${$('spY').value} ${$('spZ').value}` + (S.rot ? `, поворот ${S.rot * 90}°` : '') + (S.mirror ? ', отражена' : '');
    mats(); info();
    if (d.tooBig) { $('spHint').textContent = 'Схема слишком большая для 3D, построить можно'; return; }
    if (!S.gl) {
      if (!window.GLV || !GLV.ok) { $('spHint').textContent = 'Нет WebGL2 - 3D недоступно'; return; }
      S.gl = new GLV.EyeGL($('spGl'), T); S.gl.noFog = true; S.gl.far = 2000; S.gl.bg = BG;
    }
    const b64 = (s, Ty) => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Ty(u.buffer); };
    S.ids0 = b64(d.region.ids, Uint16Array); S.light0 = b64(d.region.light, Uint8Array);
    if (!keepView) { S.yaw = 0.7; S.pitch = -0.5; S.dist = Math.max(8, Math.hypot(d.sx, d.sy, d.sz) * 1.2); S.cx = d.sx / 2; S.cy = d.sy / 2.5; S.cz = d.sz / 2; S.fly = null; }
    layerRange();
    await S.gl.setRegion(d.region);
    $('spHint').textContent = hint() + missingTex();
    cut();
  }
  const missingTex = () => { const m = S.gl && S.gl.missing ? [...S.gl.missing].map((k) => k.split('|')[0]).filter((v, i, a) => a.indexOf(v) === i) : []; return m.length ? `. Нет текстур (белые): ${m.slice(0, 6).join(', ')}${m.length > 6 ? '...' : ''}` : ''; };
  const hint = () => (S.mode === 'fly' ? 'WASD - лететь, пробел - вверх, Shift - вниз, мышь - смотреть' : S.mode === 'slice' ? 'Срез: ползунок внизу - слой за слоем' : 'Мышь - вращать, колесо - ближе, Shift + мышь - сдвиг');
  function layerRange() {
    if (!S.data) return;
    const ax = $('spAxis').value, n = { x: S.data.sx, y: S.data.sy, z: S.data.sz }[ax], L = $('spLayer');
    L.max = n; if (+L.value > n || !+L.value) L.value = n;
    if ($('spLayerMode').value === 'all') L.value = n;
  }
  // ---------- примерка на месте: мир вокруг глазами бота и схема поверх (schematics.js fit)
  const place = () => ({ rel: S.cur, bot: $('spBot').value, x: $('spX').value, y: $('spY').value, z: $('spZ').value, rot: S.rot, mirror: S.mirror });
  function setWhere(w) {
    S.where = w;
    document.querySelectorAll('#spWhere button').forEach((b) => b.classList.toggle('on', b.dataset.w === w));
    for (const id of ['spAxis', 'spLayerMode', 'spLayer']) $(id).disabled = w === 'fit';   // слои - только у схемы отдельно
  }
  async function fit() {
    if (!S.cur) { $('spMsg').textContent = 'Сначала выберите схему'; return false; }
    if (!$('spBot').value) { $('spMsg').textContent = 'Примерка на месте - глазами бота: запустите бота'; return false; }
    if ($('spX').value === '') { $('spMsg').textContent = 'Выберите место: «Где я стою» или «Где бот»'; return false; }
    $('spHint').textContent = 'Смотрю место глазами бота...';
    const r = await T.schemFit(place());
    if (!r || r.error) { $('spHint').textContent = (r && r.error) || 'Не вышло'; return false; }
    if (!S.gl) { if (!window.GLV || !GLV.ok) return false; S.gl = new GLV.EyeGL($('spGl'), T); S.gl.noFog = true; S.gl.far = 2000; S.gl.bg = BG; }
    setWhere('fit');
    await S.gl.setRegion(r.region);
    const s = r.site;
    if (!S.fitView || S.fitView !== S.cur) { S.yaw = 0.7; S.pitch = -0.55; S.dist = Math.max(14, Math.hypot(s.sx, s.sy, s.sz) * 1.6); S.fitView = S.cur; }
    S.cx = s.x + s.sx / 2; S.cy = s.y + s.sy / 3; S.cz = s.z + s.sz / 2; S.fly = null;
    S.fitInfo = r;
    $('spHint').textContent = `На месте: встанет ${r.put}, сломать ${r.clear} (красным)${r.same ? `, уже стоит ${r.same}` : ''}${r.unseen ? `, не видно ${r.unseen}` : ''}`;
    draw();
    return true;
  }
  function cut() {
    // слои по оси: что вне выбранного - не рисовать (0xffff - пустая клетка в EyeGL.build)
    const d = S.data; if (!d || !S.gl || d.tooBig || S.where === 'fit') return;
    const r = d.region, ax = $('spAxis').value, mode = $('spLayerMode').value, k = +$('spLayer').value - 1;
    const n = { x: r.sx, y: r.sy, z: r.sz }[ax];
    $('spLayerN').textContent = mode === 'all' ? `${n} из ${n}` : `${k + 1} из ${n}`;
    const keep = (v) => mode === 'all' || (mode === 'below' ? v <= k : mode === 'one' ? v === k : v >= k);
    const out = new Uint16Array(S.ids0);
    if (mode !== 'all') for (let y = 0; y < r.sy; y++) for (let z = 0; z < r.sz; z++) for (let x = 0; x < r.sx; x++) if (!keep(ax === 'x' ? x : ax === 'y' ? y : z)) out[(y * r.sz + z) * r.sx + x] = 0xffff;
    S.gl.build({ ...r, ids: out, light: S.light0 });
    draw(true);
  }
  function cam() {
    if (S.mode === 'fly' && S.fly) { const f = S.fly; return { x: f.x, y: f.y - 1.62, z: f.z, yaw: f.yaw, pitch: f.pitch, dim: 'overworld', tod: TOD, ents: [] }; }
    const f = [-Math.sin(S.yaw) * Math.cos(S.pitch), Math.sin(S.pitch), -Math.cos(S.yaw) * Math.cos(S.pitch)];
    return { x: S.cx - f[0] * S.dist, y: S.cy - f[1] * S.dist - 1.62, z: S.cz - f[2] * S.dist, yaw: S.yaw, pitch: S.pitch, dim: 'overworld', tod: TOD, ents: [] };
  }
  function draw(thumbAfter) {
    if (S.raf || !S.gl || !S.data || S.data.tooBig) return;
    S.raf = requestAnimationFrame(() => {
      S.raf = 0;
      if (S.mode === 'fly' && S.keys.size) { flyStep(); draw(); }
      const c = cam(); S.gl.track = { at: () => c, push() {} };
      try { S.gl.render(performance.now()); } catch {}
    });
  }
  function flyStep() {
    const f = S.fly, sp = Math.max(0.15, (S.data ? Math.hypot(S.data.sx, S.data.sz) : 20) / 120), fw = [-Math.sin(f.yaw), -Math.cos(f.yaw)], rt = [Math.cos(f.yaw), -Math.sin(f.yaw)];
    if (S.keys.has('KeyW')) { f.x += fw[0] * sp; f.z += fw[1] * sp; } if (S.keys.has('KeyS')) { f.x -= fw[0] * sp; f.z -= fw[1] * sp; }
    if (S.keys.has('KeyD')) { f.x += rt[0] * sp; f.z += rt[1] * sp; } if (S.keys.has('KeyA')) { f.x -= rt[0] * sp; f.z -= rt[1] * sp; }
    if (S.keys.has('Space')) f.y += sp; if (S.keys.has('ShiftLeft') || S.keys.has('ShiftRight')) f.y -= sp;
  }
  function setMode(m) {
    S.mode = m;
    document.querySelectorAll('#spMode button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
    if (m === 'fly' && !S.fly) { const c = cam(); S.fly = { x: c.x, y: c.y + 1.62, z: c.z, yaw: S.yaw, pitch: S.pitch }; }
    if (m === 'slice' && $('spLayerMode').value === 'all') { $('spLayerMode').value = 'one'; layerRange(); cut(); }
    $('spHint').textContent = S.data ? hint() : 'Выберите схему слева';
    if (m === 'fly') $('spGl').focus();
    draw();
  }

  // ---------- материалы, бот, стройка
  function mats() {
    const d = S.data; if (!d) return;
    const rows = $('spRaw').checked ? d.raw : d.mats, bot = $('spBot').value;
    const qty = (n) => (n >= 64 ? Math.floor(n / 64) + ' ст.' + (n % 64 ? ' ' + (n % 64) : '') : String(n));
    $('spMats').innerHTML = `<span class="hd">Блок</span><span class="hd r">Надо</span><span class="hd r">${bot ? 'Нет' : ''}</span>` +
      rows.map((m) => `<span title="${esc(m.n)}">${esc(m.n.replace(/_/g, ' '))}</span><span class="r">${qty(m.need)}</span><span class="r ${bot ? (m.miss ? 'bad' : 'ok') : ''}">${bot ? (m.miss ? qty(m.miss) : 'есть') : ''}</span>`).join('') +
      (d.unknown && d.unknown.length ? `<span class="muted" style="grid-column:1/-1">не знаю блоки: ${esc(d.unknown.join(', '))}</span>` : '');
  }
  async function bots() {
    const list = await T.schemBots(), sel = $('spBot'), was = sel.value;
    S.botList = list;
    sel.innerHTML = list.length ? list.map((b) => `<option value="${esc(b.name)}">${esc(b.name)} (${b.x} ${b.y} ${b.z})</option>`).join('') : '<option value="">нет ботов на сервере</option>';
    if (list.some((b) => b.name === was)) sel.value = was;
  }
  async function pendingCheck(bot) {
    const p = await T.schemPending({ bot }), box = $('spPending');
    if (!p || p.error || !p.rel) { box.hidden = true; return; }
    if (box.dataset.at === String(p.at) && !box.hidden) return;
    box.dataset.at = String(p.at); box.hidden = false;
    box.innerHTML = `<b>Примерка из чата</b><div>«${esc(p.name)}» у ${p.x} ${p.y} ${p.z}, ждёт «строй»</div><div class="row2"><button id="spPendShow">Показать</button><button id="spPendDrop">Отменить</button></div>`;
    $('spPendShow').onclick = async () => { S.cur = p.rel; S.rot = p.rot || 0; S.mirror = !!p.mirror; $('spX').value = p.x; $('spY').value = p.y; $('spZ').value = p.z; tree(); await load(true); await fit(); };
    $('spPendDrop').onclick = async () => { await T.schemPendingClear({ bot }); box.hidden = true; };
  }
  async function progLoop() {
    if (!S.on) return;
    const bot = $('spBot').value, box = $('spProg');
    if (bot) pendingCheck(bot);
    if (bot) {
      const p = await T.schemProgress({ bot });
      if (p && !p.error) {
        const pct = p.total ? Math.round((p.ok / p.total) * 100) : 0, st = { run: 'строит', done: 'закончил', stuck: 'застрял: ' + p.why, cancel: 'отменено' }[p.state] || p.state;
        box.innerHTML = `<b>${esc(p.file || 'стройка')}</b> у ${p.x} ${p.y} ${p.z} - ${esc(st)}<div class="bar"><i style="width:${pct}%"></i></div>стоит ${p.ok} из ${p.total}${p.wrong ? `, не тот блок ${p.wrong}` : ''}${p.none ? `, ещё нет ${p.none}` : ''}${p.unseen ? `, не видно ${p.unseen}` : ''}`;
      } else box.innerHTML = '';
    }
    setTimeout(progLoop, 3000);
  }

  // ---------- события
  function wire() {
    $('schemTab').addEventListener('click', () => show(!S.on));
    // любой другой элемент верхней полосы (Бот, Вы, сайты, профиль) - закрыть схемы; полосу не прячем (владелец 29.11)
    $('strip').addEventListener('click', (e) => { if (S.on && !e.target.closest('#schemTab')) show(false); }, true);
    $('spSearch').addEventListener('input', tree); $('spDeep').addEventListener('change', tree);
    $('spSort').addEventListener('change', tree);
    $('spView').addEventListener('click', () => { S.grid = !S.grid; localStorage.schemGrid = S.grid ? '1' : '0'; tree(); });
    $('spRefresh').addEventListener('click', () => { refresh(); bots(); });
    $('spOpen').addEventListener('click', () => T.schemFolder({ rel: S.folder }));
    $('spMkdir').addEventListener('click', async () => { const n = prompt(`Новая папка${S.folder ? ' в «' + S.folder + '»' : ''}`); if (!n) return; const r = await T.schemMkdir({ rel: S.folder, name: n }); if (r && r.error) alert(r.error); else { S.open.add(S.folder); refresh(); } });
    $('spTree').addEventListener('click', (e) => {
      const f = e.target.closest('.fold');
      if (f) { const d = f.dataset.dir; if (S.folder === d && S.open.has(d)) S.open.delete(d); else S.open.add(d); S.folder = d; localStorage.schemOpen = JSON.stringify([...S.open]); S.cur = null; tree(); return; }
      const b = e.target.closest('.it'); if (!b) return;
      S.cur = b.dataset.rel; S.rot = 0; S.mirror = false; setWhere('schem'); const k = S.cur.lastIndexOf('\\'); S.folder = k < 0 ? '' : S.cur.slice(0, k);
      tree(); load();
    });
    $('spInfo').addEventListener('click', (e) => { const b = e.target.closest('button[data-fa]'); if (b) fileAct(b.dataset.fa); });
    $('spInfo').addEventListener('change', (e) => { const s = e.target.closest('select[data-fa]'); if (s && s.value !== '') fileAct('move', s.value); });
    // перетаскивание файлов в окно - в выбранную папку
    const pane = $('schemPane');
    pane.addEventListener('dragover', (e) => { e.preventDefault(); pane.classList.add('drag'); });
    pane.addEventListener('dragleave', (e) => { if (e.target === pane) pane.classList.remove('drag'); });
    pane.addEventListener('drop', async (e) => {
      e.preventDefault(); pane.classList.remove('drag');
      const files = [...(e.dataTransfer.files || [])].map((f) => T.filePath(f)).filter(Boolean);
      const r = await T.schemImport({ files, to: S.folder });
      if (r && r.error) alert(r.error); else if (r && r.length) { S.cur = r[0]; await refresh(); load(); } else alert('Подходят только файлы .litematic, .schem, .schematic');
    });
    // 3D: мышь и клавиши
    const cv = $('spGl'); let drag = null;
    cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, pan: e.shiftKey }; cv.setPointerCapture(e.pointerId); cv.focus(); });
    cv.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
      if (S.mode === 'fly' && S.fly) { S.fly.yaw -= dx * 0.005; S.fly.pitch = Math.max(-1.5, Math.min(1.5, S.fly.pitch - dy * 0.005)); }
      else if (drag.pan) { const k = S.dist / 400; S.cx -= Math.cos(S.yaw) * dx * k; S.cz += Math.sin(S.yaw) * dx * k; S.cy += dy * k; }
      else { S.yaw -= dx * 0.01; S.pitch = Math.max(-1.5, Math.min(1.5, S.pitch - dy * 0.01)); }
      draw();
    });
    cv.addEventListener('pointerup', () => { drag = null; });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); if (S.mode === 'fly' && S.fly) { const f = S.fly, k = e.deltaY > 0 ? -1 : 1; f.x += -Math.sin(f.yaw) * Math.cos(f.pitch) * k; f.y += Math.sin(f.pitch) * k; f.z += -Math.cos(f.yaw) * Math.cos(f.pitch) * k; } else S.dist = Math.max(3, Math.min(800, S.dist * (e.deltaY > 0 ? 1.12 : 0.89))); draw(); }, { passive: false });
    cv.addEventListener('keydown', (e) => { if (S.mode !== 'fly') return; if (/^(KeyW|KeyA|KeyS|KeyD|Space|ShiftLeft|ShiftRight)$/.test(e.code)) { e.preventDefault(); S.keys.add(e.code); draw(); } });
    cv.addEventListener('keyup', (e) => S.keys.delete(e.code));
    cv.addEventListener('blur', () => S.keys.clear());
    new ResizeObserver(() => draw()).observe(cv);
    $('spSky').value = localStorage.schemSky || 'day';
    $('spSky').addEventListener('change', (e) => { localStorage.schemSky = e.target.value; sky(e.target.value); draw(); });
    $('spGl').addEventListener('webglcontextlost', (e) => { e.preventDefault(); setTimeout(redraw, 300); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(redraw, 100); });
    $('spMode').addEventListener('click', (e) => { const b = e.target.closest('button[data-m]'); if (b) setMode(b.dataset.m); });
    $('spWhere').addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-w]'); if (!b) return;
      if (b.dataset.w === 'fit') { await fit(); return; }
      setWhere('schem'); if (S.data) { await S.gl.setRegion(S.data.region); S.cx = S.data.sx / 2; S.cy = S.data.sy / 2.5; S.cz = S.data.sz / 2; S.dist = Math.max(8, Math.hypot(S.data.sx, S.data.sy, S.data.sz) * 1.2); $('spHint').textContent = hint(); cut(); }
    });
    $('spNudge').addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-n]'); if (!b) return;
      if ($('spX').value === '') { $('spMsg').textContent = 'Сначала выберите место'; return; }
      const [k, d] = b.dataset.n.split(','), el = $('sp' + k.toUpperCase()); el.value = +el.value + +d;
      $('spPlan').hidden = true; await fit();
    });
    $('spReset').addEventListener('click', () => { if (S.data) { S.yaw = 0.7; S.pitch = -0.5; S.dist = Math.max(8, Math.hypot(S.data.sx, S.data.sy, S.data.sz) * 1.2); S.cx = S.data.sx / 2; S.cy = S.data.sy / 2.5; S.cz = S.data.sz / 2; S.fly = null; setMode('orbit'); } });
    $('spAxis').addEventListener('change', () => { layerRange(); cut(); });
    $('spLayerMode').addEventListener('change', () => { layerRange(); cut(); });
    $('spLayer').addEventListener('input', () => { if ($('spLayerMode').value === 'all') $('spLayerMode').value = 'below'; cut(); });
    $('spRaw').addEventListener('change', mats);
    $('spBot').addEventListener('change', () => load(true));
    $('spRot').addEventListener('click', async () => { S.rot = (S.rot + 1) % 4; await load(true); if (S.where === 'fit') fit(); });
    $('spMirror').addEventListener('click', async () => { S.mirror = !S.mirror; await load(true); if (S.where === 'fit') fit(); });
    $('spHere').addEventListener('click', async () => { await bots(); const b = (S.botList || []).find((x) => x.name === $('spBot').value); if (!b) { $('spMsg').textContent = 'нет бота на сервере'; return; } $('spX').value = b.x + 2; $('spY').value = b.y; $('spZ').value = b.z + 2; fit(); });
    // «Где я стою»: угол и поворот по хозяину (стоит, где строить, смотрит туда) - как «поставить сюда» в Litematica
    $('spAtMe').addEventListener('click', async () => {
      if (!S.cur) { $('spMsg').textContent = 'Сначала выберите схему'; return; }
      if (!$('spBot').value) { $('spMsg').textContent = 'Нет бота на сервере: запустите бота'; return; }
      const r = await T.schemAtPlayer({ rel: S.cur, bot: $('spBot').value });
      if (r.error) { $('spMsg').textContent = r.error; return; }
      $('spX').value = r.x; $('spY').value = r.y; $('spZ').value = r.z; S.rot = r.rot; S.mirror = false; $('spMsg').textContent = '';
      await load(true);
      await fit();
      $('spPlace').textContent = `Перед ${r.who}, лицом к нему (смотрит на ${{ north: 'север', south: 'юг', east: 'восток', west: 'запад' }[r.dir]}). Угол ${r.x} ${r.y} ${r.z}`;
    });
    $('spClearXyz').addEventListener('click', () => { $('spX').value = $('spY').value = $('spZ').value = ''; S.rot = 0; S.mirror = false; $('spPlan').hidden = true; load(true); });
    // сводка перед стройкой (как подтверждение размещения): что будет, чего не хватает, где опасно; потом «Строить»
    $('spBuild').addEventListener('click', async () => {
      if (!S.cur) { $('spMsg').textContent = 'Сначала выберите схему'; return; }
      if (!$('spBot').value) { $('spMsg').textContent = 'Нет бота на сервере: запустите бота'; return; }
      if (!$('spX').value) { $('spMsg').textContent = 'Выберите место: «Где я стою» (встаньте в игре, где строить) или «Где бот»'; return; }
      const a = place();
      if (S.where !== 'fit' && !(await fit())) return;   // сначала посмотреть на месте, потом сводка
      $('spMsg').textContent = 'Смотрю место...';
      const p = await T.schemPlan(a);
      $('spMsg').textContent = '';
      if (!p || p.error) { $('spMsg').textContent = (p && p.error) || 'Не вышло посмотреть место'; return; }
      const qty = (n) => (n >= 64 ? Math.floor(n / 64) + ' ст.' + (n % 64 ? ' ' + (n % 64) : '') : String(n));
      const box = $('spPlan'); box.hidden = false;
      box.innerHTML = `<b>Перед стройкой</b>
        <div>${p.sx}×${p.sy}×${p.sz}, ${p.count} блоков${p.done ? `, уже стоит ${p.done}` : ''}, примерно ${p.minutes} мин</div>
        ${p.clear ? `<div>Расчистить ${p.clear} блоков (только природное, чужое не ломает)</div>` : '<div>Место свободно</div>'}
        ${p.missKinds ? `<div class="warn">Не хватает: ${p.miss.map(([n, c]) => esc(n.replace(/_/g, ' ')) + ' ' + qty(c)).join(', ')}${p.missKinds > p.miss.length ? '...' : ''}. Добудет сам</div>` : '<div>Материалы есть</div>'}
        ${p.foreign ? `<div class="bad">Рядом чужая постройка (${esc(p.foreign)}): вплотную к ней бот строить не будет</div>` : ''}
        ${p.unseen ? `<div class="warn">${p.unseen} клеток боту пока не видно - проверит на месте</div>` : ''}
        <div class="sp-meta">Проверьте примерку в 3D: полупрозрачное - встанет, красное - сломает. Двигать - кнопками X Z, Выше, Ниже</div>
        <div class="row2"><button class="pri" id="spGo">Строить</button><button id="spNo">Отмена</button></div>`;
      $('spNo').onclick = () => { box.hidden = true; };
      $('spGo').onclick = async () => {
        box.hidden = true; $('spMsg').textContent = 'Отдаю боту...'; T.schemPendingClear({ bot: a.bot }); $('spPending').hidden = true;
        const r = await T.schemBuild(a);
        $('spMsg').textContent = String((r && r.error) || r || '').slice(0, 200);
      };
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
})();
