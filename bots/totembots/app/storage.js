// Раскладка по сундукам (05.12, владелец: «нужен навык разложить вещи по сундукам»; игра друга 05.12 - склад из 18
// сундуков, где вещи «разбросаны»). Два вида:
// - по видам: каждый вид вещей (руда и слитки, дерево, камень, еда, инструменты...) - в свои сундуки; дом вида - тот
//   сундук, где этого вида уже больше всего (как сделал бы человек: не перекладывать то, что лежит на месте);
// - в один сундук: всё из остальных - в тот, по которому хозяин ударил рукой, названный координатами или ближний к нему.
// Какие сундуки: свои в 16 бл. (у своего дома, куда клала сама); по просьбе хозяина - и в 10 бл. от него. Под замком
// сервер не откроет - такие пропускаются. Сундук в глубине ряда (ни одной открытой стороны) - тоже. Двойной сундук -
// один (обе половины открывают одно окно). Свои вещи из инвентаря бот не выкладывает: переносит только взятое.
const { Vec3 } = require('vec3');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CHEST = /^(chest|trapped_chest|barrel)$/;
const TOOLS = /(_pickaxe|_axe|_shovel|_hoe|_sword|^bow$|crossbow|trident|mace|shield|shears|fishing_rod|flint_and_steel|_helmet|_chestplate|_leggings|_boots|elytra|totem_of_undying|_horse_armor|brush|spyglass)$/;
const REDSTONE = /(repeater|comparator|piston|observer|hopper|dropper|dispenser|lever|_button|pressure_plate|rail$|tripwire|daylight_detector|^target$|redstone_lamp|note_block|redstone_torch|redstone_block)/;
const ORE = /(_ore$|^raw_|_ingot$|_nugget$|^diamond$|^emerald$|lapis_lazuli|^redstone$|^coal$|^charcoal$|^quartz$|netherite_scrap|amethyst_shard|_block$(?<=(iron|gold|diamond|emerald|copper|coal|lapis|netherite|raw_iron|raw_gold|raw_copper)_block))/;
const WOOD = /(_log$|_wood$|_planks$|_stem$|_hyphae$|^stick$|_sapling$|^bamboo|_slab$(?<=(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|bamboo|crimson|warped)_slab)|_stairs$(?<=(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|bamboo|crimson|warped)_stairs))/;
const STONE = /(stone|cobble|deepslate|andesite|diorite|granite|tuff|calcite|brick|blackstone|basalt|netherrack|obsidian|terracotta|concrete|prismarine|quartz_block|purpur|dripstone)/;
const EARTH = /(dirt|grass_block|^sand$|red_sand|gravel|clay|^mud|soul_sand|soul_soil|^snow|^ice$|packed_ice|blue_ice|moss_block|podzol|mycelium|rooted_dirt)/;
const MOB = /(rotten_flesh|^bone|^string$|spider_eye|gunpowder|^arrow$|ender_pearl|slime_ball|^leather$|^feather$|blaze_|ghast_tear|phantom_membrane|ink_sac|rabbit_hide|^egg$|_wool$|^cobweb$|^honeycomb$|scute|^shulker_shell$|ender_eye)/;
const PLANT = /(seeds|^wheat$|sugar_cane|_flower|tulip|poppy|dandelion|orchid|allium|bluet|daisy|cornflower|lily|kelp|cactus|vine|leaves|mushroom|pumpkin$|^melon$|cocoa_beans|nether_wart|fern|^short_grass|^tall_grass|dead_bush|azalea|bamboo_sapling|sweet_berries|glow_berries|hay_block)/;

/** Вид вещи для раскладки. foods - registry.foodsByName. */
function kindOf(name, foods = {}) {
  if (TOOLS.test(name)) return 'инструменты, оружие, броня';
  if (foods[name]) return 'еда';
  if (REDSTONE.test(name)) return 'редстоун';
  if (ORE.test(name)) return 'руда и слитки';
  if (WOOD.test(name)) return 'дерево';
  if (STONE.test(name)) return 'камень';
  if (EARTH.test(name)) return 'земля и песок';
  if (MOB.test(name)) return 'с мобов';
  if (PLANT.test(name)) return 'растения и семена';
  return 'прочее';
}

// вторая половина двойного сундука: как в игре - левая половина соединена по часовой от взгляда, правая - против
const CW = { north: [1, 0], east: [0, 1], south: [-1, 0], west: [0, -1] };
function chestKey(block) {
  const p = block.position; let pr = {};
  try { pr = block.getProperties ? block.getProperties() : {}; } catch {}
  if (block.name === 'barrel' || !pr.type || pr.type === 'single' || !CW[pr.facing]) return `${p.x},${p.y},${p.z}`;
  const [dx, dz] = CW[pr.facing], s = pr.type === 'left' ? 1 : -1, q = [p.x + dx * s, p.y, p.z + dz * s];
  return [[p.x, p.y, p.z], q].sort((a, b) => a[0] - b[0] || a[2] - b[2]).map((v) => v.join(',')).join('|');
}

/**
 * План: какой вид в какие сундуки. chests: [{ key, cap, items: [{ name, count }] }] - слотов cap, items по слотам.
 * Вид - туда, где его уже больше всего; не влез - в следующий, где он есть, потом в пустые, потом куда есть место.
 * Возвращает { homes: { вид: [key...] } }.
 */
function planKinds(chests, kind) {
  const need = {}, have = {};
  // место - в ячейках, «где больше» - в штуках (одна стопка 40 брёвен весит больше стопки 16 досок)
  for (const c of chests) for (const it of c.items) { const k = kind(it.name); need[k] = (need[k] || 0) + 1; ((have[k] = have[k] || {})[c.key] = (have[k][c.key] || 0) + it.count); }
  const free = Object.fromEntries(chests.map((c) => [c.key, c.cap])), used = new Set(), homes = {};
  for (const k of Object.keys(need).sort((a, b) => need[b] - need[a])) {
    let left = need[k]; homes[k] = [];
    const mine = (key) => (have[k] && have[k][key]) || 0;
    const order = [...chests].sort((a, b) => mine(b.key) - mine(a.key) || (used.has(a.key) ? 1 : 0) - (used.has(b.key) ? 1 : 0));
    for (const c of order) {
      if (left <= 0) break;
      if (free[c.key] <= 0) continue;
      if (!mine(c.key) && used.has(c.key) && order.some((o) => !used.has(o.key) && free[o.key] > 0)) continue;   // чужой вид - только если пустых нет
      const n = Math.min(left, free[c.key]); free[c.key] -= n; left -= n; homes[k].push(c.key); used.add(c.key);
    }
  }
  return { homes };
}

class Storage {
  /** Сундуки для раскладки: свои в 16 бл. и (по просьбе хозяина) в 10 бл. от него; открытые, не под замком; двойной - один. */
  storageChests() {
    const b = this.bot, me = b.entity.position, lk = this.lockedChests || new Set(), out = new Map();
    const pos = b.findBlocks({ matching: (bl) => CHEST.test(bl.name), maxDistance: 16, count: 80 }).filter((v) => this.ownChest(v));
    if (this._runSource === 'master') for (const n of this.opts.masters || []) {
      const o = this.player && this.player(n); if (!o || o.position.distanceTo(me) > 16) continue;
      for (const v of b.findBlocks({ point: o.position, matching: (bl) => CHEST.test(bl.name), maxDistance: 10, count: 80 })) if (v.distanceTo(me) <= 20) pos.push(v);
    }
    for (const v of pos) {
      const bl = b.blockAt(v); if (!bl || lk.has(`${v.x},${v.y},${v.z}`)) continue;
      const key = chestKey(bl), prev = out.get(key);
      const open = !this.chestOpenSide || this.chestOpenSide(v);
      if (!prev || (!prev.open && open)) out.set(key, { key, x: v.x, y: v.y, z: v.z, open });   // половина с подходом
    }
    return [...out.values()].filter((c) => c.open).sort((p, q) => new Vec3(p.x, p.y, p.z).distanceTo(me) - new Vec3(q.x, q.y, q.z).distanceTo(me));
  }

  /**
   * !sortChests(вид): «kinds» - по видам, «one» - всё в один сундук (x y z, или по которому хозяин ударил, или ближний к
   * нему). Обходит сундуки, лишнее берёт в руки (свободных ячеек - сколько есть), относит в сундук своего вида.
   */
  async sortChests(a, tok) {
    const b = this.bot, foods = b.registry.foodsByName || {}, kind = (n) => kindOf(n, foods);
    const chests = this.storageChests();
    if (chests.length < 2) throw new Error(chests.length ? 'рядом один сундук - раскладывать не по чему' : (this._runSource === 'master' ? 'ни своих сундуков, ни открытых рядом с хозяином (10 бл.) нет' : 'своих сундуков рядом нет (16 бл.) - чужие только по просьбе хозяина'));
    const freeSlots = () => (b.inventory.emptySlotCount ? b.inventory.emptySlotCount() : 36 - b.inventory.items().length);
    if (freeSlots() < 3) throw new Error('руки заняты: свободно меньше 3 ячеек - сначала выложи своё (!stash)');
    const own0 = this.invCounts ? this.invCounts() : {};   // своё в инвентаре не выкладывать
    const carried = () => { const now = this.invCounts ? this.invCounts() : {}; return Object.entries(now).map(([n, k]) => [n, k - (own0[n] || 0)]).filter(([, k]) => k > 0); };
    const open = async (c) => this.openLocked(c.x, c.y, c.z, tok);
    const keyOf = Object.fromEntries(chests.map((c) => [c.key, c]));

    // 1) осмотр: что где лежит и сколько слотов
    const seen = [];
    for (const c of chests.slice(0, 20)) {
      this.check(tok);
      let w; try { w = await open(c); } catch (e) { if (this.isCancel(e)) throw e; continue; }
      try { seen.push({ key: c.key, cap: w.inventoryStart || 27, items: w.containerItems().map((i) => ({ name: i.name, count: i.count })) }); } finally { try { w.close(); } catch {} }
      await sleep(150);
    }
    if (seen.length < 2) throw new Error('открыть получилось меньше двух сундуков (под замком или не подойти)');
    const one = a.mode === 'one' ? this.sortTarget(a, seen.map((s) => keyOf[s.key])) : null;
    const homes = one ? {} : planKinds(seen, kind).homes;
    const homeOf = (k) => (one ? [one.key] : homes[k] || []);
    const misplaced = (key, name) => !homeOf(kind(name)).includes(key);
    const todo = seen.filter((s) => s.items.some((i) => misplaced(s.key, i.name)));
    if (!todo.length) return a.mode === 'one' ? 'всё и так в одном сундуке' : 'всё уже лежит по видам';

    // 2) перенос: взять лишнее (пока есть ячейки), отнести в сундук своего вида; повторять, пока есть что
    let moved = 0, trips = 0, stuck = [];
    const deliver = async () => {
      const load = carried(); if (!load.length) return;
      trips++;
      const byKind = {}; for (const [n, k] of load) (byKind[kind(n)] = byKind[kind(n)] || []).push([n, k]);
      for (const [k, list] of Object.entries(byKind)) {
        for (const key of [...homeOf(k), ...(one ? [] : seen.map((s) => s.key))]) {   // свой сундук полон - любой с местом
          const rest = list.filter(([n]) => carried().some(([m]) => m === n)); if (!rest.length) break;
          this.check(tok);
          let w; try { w = await open(keyOf[key]); } catch (e) { if (this.isCancel(e)) throw e; continue; }
          try {
            let full = false;
            for (const [n] of rest) {
              // несите стопками, пока есть что нести: взятое из разных сундуков лежит в руках несколькими стопками
              // пока сундук открыт, свои ячейки - в окне сундука (w.items()), а bot.inventory обновится только после
              // закрытия: по нему «ничего не убыло» = «сундук полон», и следующая стопка шла в соседний сундук, а итог
              // говорил «перенесла 0 шт.» (playtest 05.12 на стенде)
              const mine = () => (w.items ? w.items() : b.inventory.items()).filter((i) => i.name === n);
              const left = () => Math.max(0, mine().reduce((s, i) => s + i.count, 0) - (own0[n] || 0));
              for (let g = 0; g < 12 && !full; g++) {
                const k2 = left(), it = mine()[0];
                if (!k2 || !it) break;
                const was = k2;
                try { await w.deposit(it.type, null, Math.min(k2, it.count)); } catch { full = true; }   // сундук полон
                const now = left(); moved += was - now;
                if (now >= was) full = true;
                await sleep(120 + Math.random() * 150);
              }
              if (full) break;
            }
            if (this.noteChest && this.ownChest({ x: keyOf[key].x, y: keyOf[key].y, z: keyOf[key].z })) this.noteChest(keyOf[key].x, keyOf[key].y, keyOf[key].z, w.containerItems());
          } finally { try { w.close(); } catch {} }
        }
      }
      await sleep(400);   // после закрытия окна инвентарь приходит с сервера не сразу
      stuck = carried();
    };
    for (let pass = 0; pass < 8; pass++) {
      let took = 0;
      for (const s of todo) {
        this.check(tok);
        if (freeSlots() <= 1) { await deliver(); if (stuck.length) break; }
        let w; try { w = await open(keyOf[s.key]); } catch (e) { if (this.isCancel(e)) throw e; continue; }
        try {
          for (const it of w.containerItems().filter((i) => misplaced(s.key, i.name))) {
            if (freeSlots() <= 1) break;
            try { await w.withdraw(it.type, null, it.count); took += it.count; } catch { break; }
            await sleep(120 + Math.random() * 150);
          }
        } finally { try { w.close(); } catch {} }
      }
      await deliver();
      if (stuck.length || !took) break;
    }
    const left = stuck.length ? `; не поместилось и осталось у меня: ${stuck.slice(0, 5).map(([n, k]) => n + ' x' + k).join(', ')}` : '';
    if (one) { const t = one; return `сложила в один сундук ${t.x} ${t.y} ${t.z}: перенесла ${moved} шт. за ${trips} ходок${left}`; }
    const map = Object.entries(homes).filter(([, ks]) => ks.length).slice(0, 8).map(([k, ks]) => `${k} - ${ks.map((q) => { const c = keyOf[q]; return `${c.x} ${c.y} ${c.z}`; }).join(', ')}`).join('; ');
    return `разложила по видам (${seen.length} сундуков, перенесла ${moved} шт. за ${trips} ходок): ${map}${left}`;
  }

  /** Куда складывать всё: названный, по которому хозяин ударил (2 мин), ближний к хозяину, ближний к себе. */
  sortTarget(a, list) {
    const at = (x, y, z) => list.find((c) => c.key.split('|').includes(`${x},${y},${z}`));
    if (a.x !== undefined && a.x !== '' && a.x !== null) { const c = at(+a.x, +a.y, +a.z); if (c) return c; throw new Error(`сундука ${a.x} ${a.y} ${a.z} нет среди тех, что могу открыть`); }
    for (const n of this.opts.masters || []) {
      const gs = this.gestures && this.gestures.get(n);
      if (gs && gs.poke && Date.now() - gs.poke.at < 120000 && CHEST.test(gs.poke.name || '')) { const c = at(gs.poke.x, gs.poke.y, gs.poke.z); if (c) return c; }
      const o = this.player && this.player(n);
      if (o) return [...list].sort((p, q) => o.position.distanceTo(new Vec3(p.x, p.y, p.z)) - o.position.distanceTo(new Vec3(q.x, q.y, q.z)))[0];
    }
    return list[0];
  }
}

module.exports = { Storage, kindOf, planKinds, chestKey };
