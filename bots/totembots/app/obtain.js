// Достать вещь с умом (22.11: «зачем с нуля брать, если можно спросить у меня, посмотреть в своих сундуках, купить у
// жителей»). Как человек: сначала своё (сундуки дома и где сама клала), потом купить у жителей (кого уже смотрела,
// а если жители рядом незнакомые - обойти), и только если нигде нет - сказать мозгу, чего нет и что дальше
// (попросить хозяина или добыть). Что лежит в своих сундуках - запоминается при каждом открытии, без повторных походов.
const { goals } = require('mineflayer-pathfinder');

const CHEST = /^(chest|trapped_chest|barrel)$/;
const fits = (name, want) => isAll(want) || name === want || name.endsWith('_' + want) || name.startsWith(want + '_') || name.includes(want);
// «всё», «ресы», «вещи» - всё подряд (29.11 akirei: «собери ресы» - obtain искал предмет «ресы», в сундуках его не было,
// и тело шло смотреть торговлю жителей по улице)
const ALL = /^(|all|everything|все|всё|ресы|ресурсы|вещи|лут|шмот|что есть|что там)$/;
function isAll(want) { return ALL.test(String(want || '').toLowerCase().trim()); }

class Obtain {
  /** Запомнить, что лежит в сундуке (свой: дома или куда сама клала). */
  noteChest(x, y, z, items) {
    const m = this.memory; if (!m) return;
    const C = (m.data.chests = m.data.chests || {});
    const sum = {};
    for (const it of items) sum[it.name] = (sum[it.name] || 0) + it.count;
    C[`${this.dimName()}:${x},${y},${z}`] = { x, y, z, dim: this.dimName(), items: sum, at: Date.now() };
    const ks = Object.keys(C); if (ks.length > 200) for (const k of ks.sort((a, b) => C[a].at - C[b].at).slice(0, ks.length - 200)) delete C[k];
    m.save();
  }

  /** Свой ли сундук: у своего дома (16 бл.) или туда клала сама. */
  ownChest(v) {
    const h = require('./life').home(this);
    if (h && h.dim === this.dimName() && Math.hypot(h.x - v.x, h.z - v.z) <= 16 && Math.abs(h.y - v.y) <= 12) return true;
    const C = (this.memory && this.memory.data.chests) || {};
    return !!C[`${this.dimName()}:${v.x},${v.y},${v.z}`];
  }

  invHave(want) { return this.bot.inventory.items().filter((i) => fits(i.name, want)).reduce((s, i) => s + i.count, 0); }

  /**
   * Хранилища (29.11, владелец: «чтобы он в принципе умел с ними грамотно взаимодействовать»). Одно правило для всего,
   * что берётся из сундуков: !takeFromChest без координат, !obtain, слова хозяина «собери, возьми из сундуков».
   * Какие: тот, по которому хозяин только что ударил (если просил он), и свои (у дома, куда клала сама, которые хозяин
   * назвал моими) в 16 бл.; по памяти - сначала где нужное лежит, потом не смотренные, где точно нет - не открывать.
   * Чужие под замком - никогда (запоминаются при отказе сервера). Что лежит - запоминается при каждом открытии.
   * want - предмет или «всё»; need - сколько (Infinity - до полного инвентаря). Возвращает { got, kinds, opened }.
   */
  async storageTake(want, need, tok, opts = {}) {
    const b = this.bot, lk = this.lockedChests || new Set(), me = b.entity.position;
    const C = (this.memory && this.memory.data.chests) || {}, dim = this.dimName();
    const known = (v) => C[`${dim}:${v.x},${v.y},${v.z}`];
    const list = [];
    const add = (v) => { if (v && !lk.has(`${v.x},${v.y},${v.z}`) && !list.some((q) => q.x === v.x && q.y === v.y && q.z === v.z)) list.push(v); };
    if (opts.byOwner) for (const n of this.opts.masters || []) { const gs = this.gestures && this.gestures.get(n); if (gs && gs.poke && Date.now() - gs.poke.at < 120000 && CHEST.test(gs.poke.name || '')) add(new (require('vec3').Vec3)(gs.poke.x, gs.poke.y, gs.poke.z)); }
    const score = (v) => { const e = known(v); return !e ? 0 : Object.keys(e.items).some((n) => fits(n, want)) ? 1 : -1; };
    // просит хозяин - и сундуки рядом с ним (10 бл.): «по сундукам разбросаны вещи, собери», «вот сундуки перед тобой»
    // (05.12 akirei: 18 сундуков в доме хозяина, а тело искало только «свои» и дважды отвечало «своих сундуков нет»;
    // по сундуку хозяин ударил уже после просьбы). Под замком сервер не откроет - такие запоминаются и не выбираются
    if (opts.byOwner && this._runSource === 'master') {
      const near = [];
      for (const n of this.opts.masters || []) {
        const o = this.player && this.player(n); if (!o || o.position.distanceTo(me) > 16) continue;
        for (const v of b.findBlocks({ point: o.position, matching: (bl) => CHEST.test(bl.name), maxDistance: 10, count: 60 })) if (v.distanceTo(me) <= 20) near.push(v);
      }
      near.sort((p, q) => score(q) - score(p) || p.distanceTo(me) - q.distanceTo(me)).forEach(add);
    }
    b.findBlocks({ matching: (bl) => CHEST.test(bl.name), maxDistance: 16, count: 40 }).filter((v) => this.ownChest(v))
      .sort((p, q) => score(q) - score(p) || p.distanceTo(me) - q.distanceTo(me)).forEach(add);
    const free = () => (b.inventory.emptySlotCount ? b.inventory.emptySlotCount() : 36 - b.inventory.items().length);
    let got = 0, opened = 0;
    const kinds = {};
    let locked = 0;
    for (const v of list.filter((q) => !this.chestOpenSide || this.chestOpenSide(q)).slice(0, 24)) {   // в глубине ряда - не подойти
      if (got >= need || free() <= 0) break;
      this.check(tok);
      const e = known(v);
      if (e && Date.now() - e.at < 3600000 && !Object.keys(e.items).some((n) => fits(n, want))) continue;   // точно нет
      let c;
      const own = this.ownChest(v);
      try { c = await this.openLocked(v.x, v.y, v.z, tok); } catch (er) { if (this.isCancel(er)) throw er; if (/под замком/.test(er.message)) locked++; continue; }
      opened++;
      try {
        for (const it of c.containerItems().filter((i) => fits(i.name, want))) {
          if (got >= need || free() <= 0) break;
          const n = Math.min(need - got, it.count);
          try { await c.withdraw(it.type, null, n); } catch { break; }
          got += n; kinds[it.name] = (kinds[it.name] || 0) + n;
          await new Promise((r) => setTimeout(r, 120 + Math.random() * 180));
        }
        if (own) this.noteChest(v.x, v.y, v.z, c.containerItems());   // чужой (хозяина) не запоминать: память сундуков = «свои»
      } finally { try { c.close(); } catch {} }
    }
    return { got, kinds, opened, locked, full: free() <= 0 };
  }

  /** Из своих сундуков рядом - сколько взяла (для obtain). */
  async takeFromOwn(want, need, tok) { return (await this.storageTake(want, need, tok)).got; }

  /** Для нейросети: свои хранилища рядом и что в них по памяти (строка [хранилища]). */
  storageText() {
    const b = this.bot; if (!b || !b.entity) return '';
    const C = (this.memory && this.memory.data.chests) || {}, dim = this.dimName(), me = b.entity.position;
    const own = b.findBlocks({ matching: (bl) => CHEST.test(bl.name), maxDistance: 16, count: 40 }).filter((v) => this.ownChest(v));
    if (!own.length) return '';
    const sum = {}; let seen = 0;
    for (const v of own) { const e = C[`${dim}:${v.x},${v.y},${v.z}`]; if (!e) continue; seen++; for (const [n, k] of Object.entries(e.items)) sum[n] = (sum[n] || 0) + k; }
    const top = Object.entries(sum).sort((p, q) => q[1] - p[1]).slice(0, 10).map(([n, k]) => `${n} x${k}`).join(', ');
    const lk = (this.lockedChests || new Set()).size;
    return `своих сундуков рядом ${own.length} (смотрела ${seen}${seen < own.length ? `, не смотрела ${own.length - seen}` : ''})${top ? ': ' + top : ''}` +
      `; взять - !takeFromChest(предмет или всё, сколько) без координат - тело само обойдёт свои${lk ? `; чужих под замком знаю ${lk} - их не трогать` : ''}`;
  }

  /** Шерсть с диких овец: ножницы (сделать из 2 железа, если есть), стадо по меткам или поиск, стричь; без ножниц - охота. */
  async woolFromSheep(want, need, tok) {
    const b = this.bot, me = () => b.entity.position, dim = this.dimName();
    let shears = b.inventory.items().some((i) => i.name === 'shears');
    if (!shears && this.invHave('iron_ingot') >= 2 && this.skills && this.skills.craft) { try { await this.skills.craft({ item: 'shears', count: 1 }, tok); shears = b.inventory.items().some((i) => i.name === 'shears'); } catch (e) { if (this.isCancel(e)) throw e; } }
    const wildNear = () => Object.values(b.entities).some((e) => e.name === 'sheep' && e.position.distanceTo(me()) < 32 && this.skills.wild(e));
    if (!wildNear()) {
      // стада из меток (овцы, 2 дня), дальше всего от построек; нет меток - идти в наименее застроенную сторону
      const herds = Object.values((this.memory && this.memory.data.places) || {}).filter((pl) => pl.dim === dim && (/^стадо sheep$/.test(pl.kind || '') || pl.name === 'овцы') && Math.hypot(pl.x - me().x, pl.z - me().z) < 1500)
        .filter((pl) => { try { return !this.skills.builtNear(new (require('vec3').Vec3)(Math.floor(pl.x), Math.floor(pl.y), Math.floor(pl.z)), 8); } catch { return true; } })
        .sort((p1, p2) => Math.hypot(p1.x - me().x, p1.z - me().z) - Math.hypot(p2.x - me().x, p2.z - me().z));
      if (herds[0]) { this.log(`за шерстью: к стаду у ${Math.round(herds[0].x)} ${Math.round(herds[0].z)}`); await this.walkTo({ x: herds[0].x, y: herds[0].y, z: herds[0].z }, tok, 240000); }
      else if (this.wander) { this.log('за шерстью: ищу диких овец подальше от построек'); try { await this.wander({ radius: 96 }, tok); } catch (e) { if (this.isCancel(e)) throw e; } }
    }
    if (!wildNear()) throw new Error('диких овец не нашла (в городе все чужие) - нужна метка стада или подальше от построек');
    const before = this.invHave(want);
    if (shears) { for (let i = 0; i < 6 && this.invHave(want) - before < need; i++) { try { await this.skills.shear({ count: 6 }, tok); } catch (e) { if (this.isCancel(e)) throw e; break; } } }
    else { try { await this.skills.hunt({ animal: 'sheep', count: Math.min(8, need) }, tok); } catch (e) { if (this.isCancel(e)) throw e; } }
    const got = this.invHave(want) - before;
    return `овцы: ${shears ? 'постригла' : 'добыла охотой (ножниц нет)'}, +${got} ${want}`;
  }

  /**
   * !obtain(предмет, сколько): своё в инвентаре -> свои сундуки (дома, где клала) -> купить у жителей.
   * Не вышло - ошибка со списком, где смотрела и что дальше (мозг просит хозяина или добывает сам).
   */
  async obtain(a, tok) {
    const b = this.bot, want = String(a.item || a.want || '').toLowerCase().replace(/^minecraft:/, '').trim();
    const count = Math.max(1, Math.min(2304, +a.count || 1));
    if (!want) throw new Error('что достать? например white_wool 64');
    if (isAll(want)) {
      const r = await this.storageTake('', Infinity, tok, { byOwner: true });
      if (!r.got) throw new Error(r.opened ? `в своих сундуках рядом пусто (открыла ${r.opened})` : 'своих сундуков рядом нет (16 бл.) - спроси хозяина, какие мои');
      return `взяла из своих сундуков ${r.got} шт.: ${Object.entries(r.kinds).slice(0, 6).map(([n, k]) => n + ' x' + k).join(', ')}${r.full ? ' (инвентарь полон)' : ''}`;
    }
    const start = this.invHave(want);
    if (start >= count) return `уже есть ${start} ${want}`;
    const looked = [];
    const left = () => count - this.invHave(want);
    const dim = this.dimName(), me = () => b.entity.position;
    // 1. свои сундуки: по памяти, где лежит нужное (до 300 бл.), потом дом
    const C = (this.memory && this.memory.data.chests) || {};
    const known = Object.values(C).filter((c) => c.dim === dim && Object.keys(c.items).some((n) => fits(n, want)) && Math.hypot(c.x - me().x, c.z - me().z) <= 300)
      .sort((p, q) => Math.hypot(p.x - me().x, p.z - me().z) - Math.hypot(q.x - me().x, q.z - me().z));
    for (const c of known.slice(0, 3)) {
      if (left() <= 0) break;
      this.check(tok);
      try { await this.goto(new goals.GoalNear(c.x, c.y, c.z, 3), tok, 120000); } catch (e) { if (this.isCancel(e)) throw e; continue; }
      const n = await this.takeFromOwn(want, left(), tok);
      looked.push(`сундук ${c.x} ${c.y} ${c.z}: ${n ? 'взято: ' + n : 'уже нет'}`);
    }
    const h = require('./life').home(this);
    if (left() > 0 && h && h.dim === dim && Math.hypot(h.x - me().x, h.z - me().z) <= 600) {
      try {
        if (Math.hypot(h.x - me().x, h.z - me().z) > 12) await this.goto(new goals.GoalNear(h.x, h.y, h.z, 3), tok, 180000);
        const n = await this.takeFromOwn(want, left(), tok);
        looked.push(`сундуки дома: ${n ? 'взято: ' + n : 'нет'}`);
      } catch (e) { if (this.isCancel(e)) throw e; looked.push('до дома не дойти: ' + e.message); }
    } else if (left() > 0 && !h) looked.push('своего дома не знаю');
    // 2. жители: кто продаёт (по памяти, до 200 бл.); незнакомые рядом - сначала посмотреть
    if (left() > 0) {
      const V = () => (this.memory && this.memory.data.villagers) || {};
      const sellers = () => Object.values(V()).filter((v) => v.dim === dim && Math.hypot(v.x - me().x, v.z - me().z) <= 200 && v.offers.some((o) => fits(o.out || '', want) && !o.off && o.left > 0))
        .sort((p, q) => Math.hypot(p.x - me().x, p.z - me().z) - Math.hypot(q.x - me().x, q.z - me().z));
      if (!sellers().length && this.villagersNear && this.villagersNear(48).length) { try { await this.lookTrades({ radius: 48 }, tok); } catch (e) { if (this.isCancel(e)) throw e; } }
      const s = sellers();
      if (!s.length) looked.push('жители: никто рядом не продаёт');
      for (const v of s.slice(0, 3)) {
        if (left() <= 0) break;
        this.check(tok);
        const o = v.offers.find((x) => fits(x.out || '', want));
        const per = Math.max(1, +String(o.get).split(' ')[0] || 1);
        try {
          await this.goto(new goals.GoalNear(v.x, v.y, v.z, 4), tok, 120000);
          const r = await this.doTrade({ want, times: Math.ceil(left() / per) }, tok);
          looked.push('жители: ' + r);
        } catch (e) { if (this.isCancel(e)) throw e; looked.push(`житель у ${v.x} ${v.z} (${o.give} -> ${o.get}): ${e.message}`); }
      }
    }
    // 3. шерсть: дикие овцы - по своим меткам стад (вдали от построек) или там, где меньше застроено; ножницы - из железа
    if (left() > 0 && /wool/.test(want)) {
      try { looked.push(await this.woolFromSheep(want, left(), tok)); } catch (e) { if (this.isCancel(e)) throw e; looked.push('овцы: ' + e.message); }
    }
    const have = this.invHave(want);
    if (have >= count) return `достала ${want}: теперь ${have} (${looked.join('; ')})`;
    throw new Error(`${want}: есть ${have} из ${count}. Где смотрела: ${looked.join('; ') || 'нигде'}. Дальше: попроси у хозяина или игроков рядом (say), или добудь сама`);
  }
}

module.exports = { Obtain, fits, isAll };
