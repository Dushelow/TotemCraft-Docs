// Сундуки: открыть (и под замком), взять, положить, отдать.
// Вынесено из bot.js (разбивка большого файла, 21.11.2026): методы подмешиваются в TotemBot, this - тело бота.
const { goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');
const { BUILT } = require('./skills');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);
const isCancel = (e) => e && e.constructor && e.constructor.name === 'Cancelled';

class Containers {
  matchItems(list, want) {
    const w = String(want || '').toLowerCase().replace(/^minecraft:/, '').trim();
    if (!w || w === 'all' || w === 'все' || w === 'всё') return list;
    return list.filter((i) => i.name === w || i.name.endsWith('_' + w) || i.name.startsWith(w + '_') || i.name.includes(w));
  }

  /** Луч из глаз к середине сундука первым упирается в сам сундук (или его вторую половину) и не дальше 4,5 бл. */
  chestVisible(block) {
    const b = this.bot, eye = b.entity.position.offset(0, b.entity.height ? b.entity.height * 0.9 : 1.62, 0), to = block.position.offset(0.5, 0.5, 0.5);
    const d = to.minus(eye), len = d.norm();
    if (len > 4.5) return false;
    let hit = null;
    try { hit = b.world.raycast(eye, d.normalize(), len + 0.5); } catch { return true; }
    if (!hit) return false;
    if (hit.position.equals(block.position)) return true;
    return hit.name === block.name && hit.position.distanceTo(block.position) <= 1;   // вторая половина двойного сундука
  }

  /**
   * К сундуку есть подход: хоть с одной из 6 сторон пустая клетка. Сундук в глубине ряда (за другими сундуками) ни
   * увидеть, ни открыть нельзя - путь «встать и видеть» к нему ищется до упора (05.12 akirei: 15 с стояла, «Took to
   * long to decide path», а сундук -3888 был за рядом сундуков -3887; координату дала сводка [карта] по куче сундуков).
   */
  chestOpenSide(p) {
    const b = this.bot; if (!b || typeof b.blockAt !== 'function') return true;
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]) { const n = b.blockAt(p.offset(dx, dy, dz)); if (!n || n.boundingBox === 'empty') return true; }   // не прогружено - не исключать
    return false;
  }

  /** Названный сундук закрыт соседними - ближайший открытый из той же кучи (до 3 бл.), иначе null. */
  reachableChest(p) {
    if (this.chestOpenSide(p)) return p;
    const lk = this.lockedChests || new Set(), me = this.bot.entity.position;
    return this.bot.findBlocks({ point: p, matching: (bl) => /^(chest|trapped_chest|barrel)$|shulker_box$/.test(bl.name), maxDistance: 3, count: 30 })
      .filter((v) => !lk.has(`${v.x},${v.y},${v.z}`) && this.chestOpenSide(v))
      .sort((u, v) => u.distanceTo(p) - v.distanceTo(p) || u.distanceTo(me) - v.distanceTo(me))[0] || null;
  }

  async openAt(x, y, z, tok) {
    const b = this.bot;
    const block = b.blockAt(new Vec3(x, y, z));
    if (!block) throw new Error(`блок ${x} ${y} ${z} не загружен (далеко)`);
    if (/chest|barrel|shulker_box/.test(block.name) && !this.chestOpenSide(block.position)) throw new Error(`сундук ${x} ${y} ${z} закрыт другими блоками со всех сторон - открыть нельзя`);
    await this.goto(new goals.GoalLookAtBlock(block.position, b.world, { reach: 4 }), tok);   // видеть сундук, а не открывать сквозь стену (16.11)
    // проверить своими глазами: модуль пути считает «видно» от клетки, а тело встаёт чуть иначе - и открывало сквозь
    // стену или стекло (22.11). Не видно - подойти вплотную; всё равно не видно - не открывать.
    if (!this.chestVisible(block)) {
      try { await this.goto(new goals.GoalNear(x, y, z, 1), tok, 20000); } catch (e) { if (isCancel(e)) throw e; }
      if (!this.chestVisible(block)) throw new Error(`сундук ${x} ${y} ${z} за препятствием - не открываю сквозь стену`);
    }
    this.busyLook = true;
    try {
      await b.lookAt(block.position.offset(0.5, 0.5, 0.5));
      const c = await b.openContainer(block);
      try { if (this.ownChest && this.ownChest({ x, y, z }) && this.noteChest) this.noteChest(x, y, z, c.containerItems()); } catch {}
      return c;
    } finally { this.busyLook = false; }
  }

  /**
   * Открыть сундук; под замком LWC сервер пишет «принадлежит другому игроку» и окно не открывается (ждали 20 с, а бот
   * думал, что сундуки «переполнены», 21.11). Такой сундук запоминается чужим и больше не выбирается.
   */
  async openLocked(x, y, z, tok) {
    const before = (this.lastSystem || []).length;
    try { return await this.openAt(x, y, z, tok); }
    catch (e) {
      const said = (this.lastSystem || []).slice(before).join(' ');
      if (/принадлежит другому|protected|locked|заблокирован/i.test(said) || /windowOpen did not fire/.test(e.message)) {
        (this.lockedChests = this.lockedChests || new Set()).add(`${x},${y},${z}`);
        throw new Error(`сундук ${x} ${y} ${z} чужой, под замком - класть туда нельзя, нужен свой сундук`);
      }
      throw e;
    }
  }

  // сундук не назван - ближайший (6 блоков)
  nearestChest(a) {
    if (!a.nearest && a.x !== undefined) return a;
    const lk = this.lockedChests || new Set();
    let k = this.bot.findBlocks({ matching: (bl) => /^(chest|trapped_chest|barrel)$|shulker_box$/.test(bl.name), maxDistance: 6, count: 20 }).map((p) => this.bot.blockAt(p)).find((x) => !lk.has(`${x.position.x},${x.position.y},${x.position.z}`));
    // в доме - и на другом этаже (16.11: «на втором этаже сундуки, подойди» - бот искал только в 6 блоках)
    if (!k && this.house()) { const h = this.house(); const free = h.chests.find((v) => !lk.has(`${v.x},${v.y},${v.z}`)); if (free) k = this.bot.blockAt(free); }
    if (!k) throw new Error('рядом нет сундука - нужны координаты: !takeFromChest(x, y, z, предмет, сколько)');
    return { ...a, x: k.position.x, y: k.position.y, z: k.position.z };
  }

  async take(a, tok) {
    // без координат - из своих хранилищ (obtain.js storageTake): предмет или всё, сколько скажут
    if (a.x === undefined || a.x === null || a.x === '') {
      const want = String(a.item || '').toLowerCase().replace(/^minecraft:/, '').trim();
      const r = await this.storageTake(want, a.count ? +a.count : Infinity, tok, { byOwner: true });
      if (!r.got) throw new Error(r.opened ? `в сундуках рядом нет ${want || 'ничего'} (открыла ${r.opened}${r.locked ? `, под замком ${r.locked}` : ''})` : this._runSource === 'master' ? 'ни своих сундуков, ни открытых сундуков рядом с хозяином (10 бл.) нет - нужны координаты: !takeFromChest(x, y, z, предмет, сколько)' : 'своих сундуков рядом нет (16 бл.): нужны координаты - !takeFromChest(x, y, z, предмет, сколько)');
      return `взяла из ${r.opened} сундуков ${r.got} шт.: ${Object.entries(r.kinds).slice(0, 6).map(([n, k]) => n + ' x' + k).join(', ')}${r.full ? ' (инвентарь полон)' : ''}`;
    }
    a = this.nearestChest(a);
    // названный сундук в глубине ряда - соседний открытый из той же кучи
    { const p = new Vec3(+a.x, +a.y, +a.z), r = this.bot.blockAt(p) ? this.reachableChest(p) : p;
      if (!r) throw new Error(`сундук ${a.x} ${a.y} ${a.z} закрыт другими блоками, а открытых рядом нет`);
      if (!r.equals(p)) { this.log(`сундук ${a.x} ${a.y} ${a.z} в глубине ряда - беру из соседнего ${r.x} ${r.y} ${r.z}`); a = { ...a, x: r.x, y: r.y, z: r.z }; } }
    // свой - брать можно всегда; чужой - только когда это дело хозяина (раньше правило было лишь в описании команды)
    if (this.ownChest && !this.ownChest({ x: +a.x, y: +a.y, z: +a.z }) && this._runSource !== 'master') throw new Error(`сундук ${a.x} ${a.y} ${a.z} не мой - брать из чужого только по просьбе хозяина`);
    const c = await this.openAt(+a.x, +a.y, +a.z, tok);
    let left = a.count ? +a.count : Infinity, got = 0;
    try {
      for (const it of this.matchItems(c.containerItems(), a.item)) {
        if (left <= 0) break;
        const n = Math.min(left, it.count);
        await c.withdraw(it.type, null, n);
        left -= n; got += n;
        await sleep(rnd(150, 400));
      }
      if (this.noteChest && this.ownChest && this.ownChest({ x: +a.x, y: +a.y, z: +a.z })) this.noteChest(+a.x, +a.y, +a.z, c.containerItems());
    } finally { c.close(); }
    if (!got) throw new Error(`в сундуке ${a.x} ${a.y} ${a.z} нет ${a.item}`);
    return `взял ${got} ${a.item} из ${a.x} ${a.y} ${a.z}`;
  }

  async put(a, tok) {
    a = this.nearestChest(a);
    const c = await this.openLocked(+a.x, +a.y, +a.z, tok);
    let left = a.count ? +a.count : Infinity, put = 0;
    try {
      for (const it of this.matchItems(this.bot.inventory.items(), a.item)) {
        if (left <= 0) break;
        const n = Math.min(left, it.count);
        await c.deposit(it.type, null, n);
        this.noteDeposit(a, it.name, n);
        left -= n; put += n;
        await sleep(rnd(150, 400));
      }
      if (put && this.noteChest) this.noteChest(+a.x, +a.y, +a.z, c.containerItems());   // что теперь лежит в своём сундуке (obtain.js)
    } finally { c.close(); }
    if (!put) throw new Error(`нет у меня ${a.item}`);
    try { const h = require('./life').home(this); if (!h || Math.hypot(h.x - a.x, h.z - a.z) > 24) this.autoMark('мои вещи в сундуке', { x: +a.x, y: +a.y, z: +a.z }, { kind: 'мои вещи', radius: 8, ttl: 7 * 86400000, note: `${put} ${a.item}` }); } catch {}
    return `положил ${put} ${a.item} в ${a.x} ${a.y} ${a.z}`;
  }

  /** Запомнить, что и куда положила (для «верни обратно»): последняя раскладка, 10 мин. */
  noteDeposit(v, name, n) {
    const now = Date.now();
    if (!this.lastDeposit || now - this.lastDeposit.at > 60000) this.lastDeposit = { at: now, list: [] };
    this.lastDeposit.at = now;
    const k = `${v.x},${v.y},${v.z}`;
    let e = this.lastDeposit.list.find((x) => x.k === k);
    if (!e) this.lastDeposit.list.push(e = { k, x: +v.x, y: +v.y, z: +v.z, items: {} });
    e.items[name] = (e.items[name] || 0) + n;
  }

  /** «Верни обратно»: забрать из сундуков то, что сама положила последней раскладкой (не старше 10 мин). */
  async undoPut(a, tok) {
    const d = this.lastDeposit;
    if (!d || Date.now() - d.at > 600000) throw new Error('нечего возвращать: в последние 10 минут я ничего не клала в сундуки');
    let got = 0;
    for (const e of d.list) {
      this.check(tok);
      const c = await this.openAt(e.x, e.y, e.z, tok);
      try {
        for (const [name, want] of Object.entries(e.items)) {
          let left = want;
          for (const it of c.containerItems().filter((i) => i.name === name)) {
            if (left <= 0) break;
            const n = Math.min(left, it.count);
            try { await c.withdraw(it.type, null, n); } catch { break; }   // инвентарь полон
            left -= n; got += n; e.items[name] -= n;
            await sleep(rnd(150, 350));
          }
        }
      } finally { c.close(); }
    }
    d.list = d.list.filter((e) => Object.values(e.items).some((n) => n > 0));
    if (!d.list.length) this.lastDeposit = null;
    if (!got) throw new Error('не вышло забрать: вещей уже нет в сундуках или инвентарь полон');
    return `забрала обратно ${got} шт.` + (this.lastDeposit ? ' (не всё поместилось)' : '');
  }

  async give(a, tok) {
    const b = this.bot;
    if (!this.player(a.who)) throw new Error(`не вижу ${a.who} (далеко или в другом измерении)`);
    // подойти вплотную (до 1,3 бл.): брошенное летит ~1,5 бл., а подбирают только вплотную (стенд 23.11: с 2 бл. хлеб
    // падал перед хозяином, и он его не поднимал)
    const close = async () => {
      for (let i = 0; i < 3; i++) {
        const t = this.player(a.who); if (!t) break;
        if (t.position.distanceTo(b.entity.position) <= 1.4) break;
        await this.goto(new goals.GoalNear(t.position.x, t.position.y, t.position.z, 1), tok);
      }
      const t = this.player(a.who);
      if (!t) throw new Error(`${a.who} ушёл, не вижу`);
      return t;
    };
    const toss = async (t, want) => {
      this.busyLook = true;
      try { await b.lookAt(t.position.offset(0, 0.4, 0), true); } catch {}   // в ноги - не перелетит
      let left = want, gave = 0;
      for (const it of this.matchItems(b.inventory.items(), a.item)) {
        if (left <= 0) break;
        const n = Math.min(left, it.count);
        await b.toss(it.type, null, n);
        left -= n; gave += n;
        await sleep(rnd(200, 400));
      }
      // отдал - шаг назад и не подбирать 30 с: иначе бот сам поднимает брошенное (29.11 23:33: «ну ты скинул и подобрал»)
      this.lootAt = Date.now() + 20000;
      if (gave) { try { b.setControlState('back', true); await sleep(350); } finally { b.setControlState('back', false); } }
      this.busyLook = false;
      return gave;
    };
    const lyingNear = () => Object.values(b.entities).filter((x) => x.name === 'item' && x.position.distanceTo(b.entity.position) < 5);
    const want = a.count ? +a.count : Infinity;
    let gave = await toss(await close(), want);
    if (!gave) throw new Error(`нет у меня ${a.item}`);
    // подобрал ли: через 2,5 с (раньше игрок поднять не может). Лежит - поднять и отдать ещё раз, ближе
    await sleep(2500);
    if (lyingNear().length) {
      try { await this.pickup({ radius: 5 }, tok); } catch (e) { if (this.isCancel(e)) throw e; }
      if (this.matchItems(b.inventory.items(), a.item).length) { await toss(await close(), gave); await sleep(2500); }
    }
    const lying = lyingNear();
    if (lying.length) { const q = lying[0].position; return `бросил ${a.who} ${gave} ${a.item}, но ${a.who} не подобрал: лежит на земле у ${Math.floor(q.x)} ${Math.floor(q.y)} ${Math.floor(q.z)} - не получилось отдать в руки`; }
    return `отдал ${a.who} ${gave} ${a.item}`;
  }


}

module.exports = { Containers };
