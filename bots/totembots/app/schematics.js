// Схемы для стройки (29.11): вкладка «Схемы» рядом с «Бот / Вы». Главный процесс: библиотека файлов .litematic /
// .schem / .schematic по папкам (как браузер чертежей Axiom: поиск, в подпапках, сортировка по-человечески, картинки),
// действия с файлами (папка, переименовать, перенести, в корзину, добавить перетаскиванием), чтение схемы в кусок мира
// для 3D (тот же EyeGL, что «Жизнь»), поворот и отражение (как размещение Litematica), материалы с «есть / нет» по
// инвентарю и сундукам бота и разложением в сырьё (как дополнение Litematica RawMaterials), ход стройки по миру.
// Свой GlFeed: кэш форм блоков не мешается с живыми ботами.
const fs = require('fs');
const path = require('path');
const { parseSchematic, transformBlocks } = require('./goals');

const EXT = /\.(litematic|schem|schematic)$/i;
const MAX_CELLS = 6e6;   // больше - предпросмотр слишком тяжёл, стройке это не мешает
const THUMBS = '.thumbs2';   // 30.11: старые картинки были с голубым фоном - переснять
const coll = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });   // «дом10» после «дом2»
// сырьё: дальше не раскладывать
const BASE = /(_log|_stem|^cobblestone|^cobbled_deepslate|^sand|^red_sand|^gravel|^dirt|^clay_ball|_ingot|^diamond|^emerald|^coal|^redstone|^lapis_lazuli|^quartz|_wool|^string|^bone_meal|_dye|^slime_ball|^glowstone_dust|^stone|^netherrack|^blackstone|^end_stone|^obsidian|^ice|^snowball|^nether_wart|^prismarine_shard|^prismarine_crystals|^amethyst_shard|^copper_ingot|^honeycomb|^leather|^paper|^sugar_cane|^wheat|^kelp|^bamboo)$/;

class Schematics {
  constructor(dir, mcTex) { this.dir = dir; this.feed = new (require('./glfeed').GlFeed)(mcTex); this.reg = null; this.cache = new Map(); }
  ensure() { try { fs.mkdirSync(this.dir, { recursive: true }); } catch {} return this.dir; }
  safe(rel) { const root = path.resolve(this.dir), f = path.resolve(root, String(rel || '')); if (f !== root && !f.startsWith(root + path.sep)) throw new Error('файл вне папки схем'); return f; }
  thumbOf(rel) { return path.join(this.dir, THUMBS, String(rel).replace(/[\\/:]/g, '__') + '.png'); }

  /** Папки и схемы: [{ rel, name, folder, depth, ext, size, at, dims, thumb }]. */
  list() {
    this.ensure();
    const out = [];
    const walk = (d, depth) => {
      let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      ents = ents.filter((e) => !e.name.startsWith('.')).sort((a, b) => (b.isDirectory() - a.isDirectory()) || coll.compare(a.name, b.name));
      for (const e of ents) {
        const f = path.join(d, e.name), rel = path.relative(this.dir, f);
        if (e.isDirectory() && depth < 6) { out.push({ rel, name: e.name, folder: true, depth }); walk(f, depth + 1); }
        else if (EXT.test(e.name)) {
          let st = {}; try { st = fs.statSync(f); } catch {}
          const c = this.cache.get(rel), th = this.thumbOf(rel);
          let thumb = ''; try { if (fs.existsSync(th) && fs.statSync(th).mtimeMs >= (st.mtimeMs || 0)) thumb = 'data:image/png;base64,' + fs.readFileSync(th).toString('base64'); } catch {}
          out.push({ rel, name: e.name.replace(EXT, ''), ext: e.name.match(EXT)[1].toLowerCase(), size: st.size || 0, at: st.mtimeMs || 0, depth, dims: c && c.at === st.mtimeMs ? c.dims : null, thumb });
        }
      }
    };
    walk(this.dir, 0);
    return out;
  }

  // ---------- действия с файлами (всё внутри папки схем; удаление - в корзину Windows, можно вернуть)
  mkdir(rel, name) { const n = String(name || '').replace(/[\\/:*?"<>|]/g, '').trim(); if (!n) throw new Error('пустое имя'); const f = this.safe(path.join(rel || '', n)); fs.mkdirSync(f, { recursive: true }); return path.relative(this.dir, f); }
  rename(rel, name) {
    const f = this.safe(rel), n = String(name || '').replace(/[\\/:*?"<>|]/g, '').trim(); if (!n) throw new Error('пустое имя');
    const ext = fs.statSync(f).isDirectory() ? '' : (path.extname(f));
    const to = this.safe(path.join(path.dirname(rel), n.replace(EXT, '') + ext));
    if (fs.existsSync(to)) throw new Error('такое имя уже есть');
    fs.renameSync(f, to); return path.relative(this.dir, to);
  }
  move(rel, folderRel) {
    const f = this.safe(rel), to = this.safe(path.join(folderRel || '', path.basename(f)));
    if (fs.existsSync(to)) throw new Error('там уже есть файл с таким именем');
    fs.renameSync(f, to); return path.relative(this.dir, to);
  }
  async trash(rel) { await require('electron').shell.trashItem(this.safe(rel)); try { fs.unlinkSync(this.thumbOf(rel)); } catch {} return true; }
  importFiles(files, folderRel) {
    const out = [];
    for (const src of files || []) {
      if (!EXT.test(src) || !fs.existsSync(src)) continue;
      let to = this.safe(path.join(folderRel || '', path.basename(src)));
      for (let i = 2; fs.existsSync(to); i++) to = this.safe(path.join(folderRel || '', path.basename(src).replace(EXT, ` (${i}).$1`)));
      fs.copyFileSync(src, to); out.push(path.relative(this.dir, to));
    }
    return out;
  }
  saveThumb(rel, dataUrl) {
    const m = /^data:image\/png;base64,(.+)$/.exec(String(dataUrl || '')); if (!m) return false;
    this.safe(rel); fs.mkdirSync(path.join(this.dir, THUMBS), { recursive: true });
    fs.writeFileSync(this.thumbOf(rel), Buffer.from(m[1], 'base64')); return true;
  }

  registry(liveReg) {
    if (liveReg) return liveReg;
    if (!this.reg) {
      const md = require('minecraft-data');
      const v = (md.versions.pc.find((x) => md(x.minecraftVersion) && md(x.minecraftVersion).blocksByName) || {}).minecraftVersion || '1.21.4';
      this.reg = require('prismarine-registry')(v);
    }
    return this.reg;
  }

  async blocksOf(rel) {
    const f = this.safe(rel), st = fs.statSync(f), c = this.cache.get(rel);
    if (c && c.at === st.mtimeMs) return c.blocks;
    const blocks = (await parseSchematic(fs.readFileSync(f))).blocks;
    const dims = blocks.length ? [0, 1, 2].map((k) => Math.max(...blocks.map((b) => [b.x, b.y, b.z][k])) + 1) : [0, 0, 0];
    this.cache.set(rel, { at: st.mtimeMs, blocks, dims });
    if (this.cache.size > 20) this.cache.delete(this.cache.keys().next().value);
    return blocks;
  }

  /** Предмет для блока (стена-факел - факел, вода - ведро). */
  itemOf(n) { return { wall_torch: 'torch', redstone_wall_torch: 'redstone_torch', water: 'water_bucket', lava: 'lava_bucket', redstone_wire: 'redstone', tripwire: 'string' }[n] || n.replace(/_wall_(sign|banner|head|skull)$/, '_$1'); }
  /** В сырьё по первому рецепту игры: ступени -> доски -> брёвна (до 5 шагов, без петель). */
  rawOf(reg, mats) {
    const out = {};
    const add = (name, n, depth, seen) => {
      const it = reg.itemsByName[name], recs = it && reg.recipes && reg.recipes[it.id];
      if (!it || !recs || !recs.length || depth > 5 || BASE.test(name) || seen.has(name)) { out[name] = (out[name] || 0) + n; return; }
      // рецепт попроще: из дуба и угля, а не из вишни и древесного угля (факел раскладывался в «cherry log, charcoal»)
      const nm = (c) => { const id = c && typeof c === 'object' ? c.id : c; return id === null || id === undefined || id < 0 ? '' : ((reg.items[id] || {}).name || ''); };
      const score = (r) => (r.inShape ? r.inShape.flat() : r.ingredients || []).map(nm).reduce((s, n) => s + (/^oak_|^coal$|^cobblestone$|^stick$/.test(n) ? 2 : /_(planks|log)$|^charcoal$/.test(n) ? -2 : 0), 0);
      const r = recs.slice().sort((x, y) => score(y) - score(x))[0], per = (r.result && r.result.count) || 1, times = Math.ceil(n / per), ing = {};
      const cells = r.inShape ? r.inShape.flat() : r.ingredients || [];
      for (const c of cells) { const id = c && typeof c === 'object' ? c.id : c; if (id === null || id === undefined || id < 0) continue; const nm = reg.items[id] && reg.items[id].name; if (nm) ing[nm] = (ing[nm] || 0) + 1; }
      if (!Object.keys(ing).length) { out[name] = (out[name] || 0) + n; return; }
      const s2 = new Set(seen).add(name);
      for (const [nm, k] of Object.entries(ing)) add(nm, k * times, depth + 1, s2);
    };
    for (const [n, c] of Object.entries(mats)) add(n, c, 0, new Set());
    return out;
  }

  /** Схема -> кусок мира для EyeGL.setRegion, размер, материалы (надо / есть у бота / нет), сырьё. */
  async load(rel, o = {}) {
    const blocks = transformBlocks(await this.blocksOf(rel), +o.rot || 0, !!o.mirror);
    if (!blocks.length) throw new Error('в схеме нет блоков');
    const sx = Math.max(...blocks.map((b) => b.x)) + 1, sy = Math.max(...blocks.map((b) => b.y)) + 1, sz = Math.max(...blocks.map((b) => b.z)) + 1;
    const reg = this.registry(o.reg);
    const mats = {};
    for (const b of blocks) { const it = this.itemOf(b.name); mats[it] = (mats[it] || 0) + 1; }
    const have = o.have || {};
    const rows = (m) => Object.entries(m).sort((a, b) => b[1] - a[1]).map(([n, c]) => ({ n, need: c, have: have[n] || 0, miss: Math.max(0, c - (have[n] || 0)) }));
    const info = { rel, name: path.basename(rel).replace(EXT, ''), sx, sy, sz, count: blocks.length, mats: rows(mats), raw: rows(this.rawOf(reg, mats)) };
    if (sx * sy * sz > MAX_CELLS) return { ...info, tooBig: true };
    const ids = new Uint16Array(sx * sy * sz).fill(0xffff), light = new Uint8Array(sx * sy * sz).fill(15), pal = [], palIdx = new Map(), unknown = new Set();
    // состояние блока по свойствам из схемы (ступени, люки, полублоки смотрят как в схеме, а не по умолчанию)
    if (!this.Blk || this.BlkReg !== reg) { this.Blk = require('prismarine-block')(reg); this.BlkReg = reg; }
    const stateOf = (bl, props) => {
      if (!props) return bl.defaultState;
      try { const p = { ...props }; if ((bl.states || []).some((s) => s.name === 'waterlogged') && p.waterlogged === undefined) p.waterlogged = 'false'; return this.Blk.fromProperties(bl.id, p, 0).stateId; } catch { return bl.defaultState; }
    };
    for (const b of blocks) {
      const key = b.props ? b.name + JSON.stringify(b.props) : b.name;
      let k = palIdx.get(key);
      if (k === undefined) {
        const bl = reg.blocksByName[b.name];
        if (!bl) { unknown.add(b.name); palIdx.set(key, -1); continue; }
        const v = this.feed.blockInfo(reg, stateOf(bl, b.props));
        k = pal.length; palIdx.set(key, k);
        pal.push({ n: v.name, t: v.tex, k: v.kind, s: v.shapes, c: v.cut ? 1 : 0, e: v.emit ? 1 : 0, l: v.low, w: v.wall || undefined, tr: v.trans ? 1 : 0, wet: v.wet ? 1 : 0 });
      }
      if (k < 0) continue;
      ids[(b.y * sz + b.z) * sx + b.x] = k;
    }
    return { ...info, unknown: [...unknown], region: { ox: 0, oy: 0, oz: 0, sx, sy, sz, pal, ids: Buffer.from(ids.buffer).toString('base64'), light: Buffer.from(light.buffer).toString('base64'), at: Date.now() } };
  }

  /**
   * Сводка перед стройкой (29.11, как подтверждение размещения): размер, чего не хватает, сколько расчистить, нет ли
   * рядом чужой постройки (там бот строить не станет), сколько не видно (чанки не загружены), примерное время.
   */
  async plan(rel, body, o) {
    const { Vec3 } = require('vec3');
    const blocks = transformBlocks(await this.blocksOf(rel), +o.rot || 0, !!o.mirror), b = body.bot;
    const want = new Map(blocks.map((k) => [`${k.x},${k.y},${k.z}`, k.name]));
    const sx = Math.max(...blocks.map((k) => k.x)) + 1, sy = Math.max(...blocks.map((k) => k.y)) + 1, sz = Math.max(...blocks.map((k) => k.z)) + 1;
    let clear = 0, unseen = 0, done = 0;
    if (sx * sy * sz <= 200000) for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
      const k = b.blockAt(new Vec3(o.x + x, o.y + y, o.z + z)), w = want.get(`${x},${y},${z}`);
      if (!k) { unseen++; continue; }
      if (w && k.name === w) done++;
      else if (k.boundingBox === 'block') clear++;
    }
    const mats = {}; for (const k of blocks) { const it = this.itemOf(k.name); mats[it] = (mats[it] || 0) + 1; }
    const have = o.have || {}, miss = Object.entries(mats).map(([n, c]) => [n, Math.max(0, c - (have[n] || 0))]).filter(([, c]) => c > 0).sort((a, c) => c[1] - a[1]);
    let foreign = null;
    try { foreign = body.skills.builtNear(new Vec3(o.x + Math.floor(sx / 2), o.y, o.z + Math.floor(sz / 2)), Math.min(12, Math.ceil(Math.max(sx, sz) / 2) + 2)); } catch {}
    const minutes = Math.max(1, Math.round(((blocks.length - done) * 0.7 + clear * 0.9) / 60));
    return { sx, sy, sz, count: blocks.length, done, clear, unseen, miss: miss.slice(0, 8), missKinds: miss.length, foreign: foreign ? `${foreign.name} у ${foreign.position.x} ${foreign.position.y} ${foreign.position.z}` : '', minutes };
  }

  /** Состояние блока по свойствам из схемы (ступени, люки, полублоки - как в схеме) для реестра reg. */
  stateOf(reg, bl, props) {
    if (!props) return bl.defaultState;
    if (!this.Blk2 || this.Blk2Reg !== reg) { this.Blk2 = require('prismarine-block')(reg); this.Blk2Reg = reg; }
    try { const p = { ...props }; if ((bl.states || []).some((s) => s.name === 'waterlogged') && p.waterlogged === undefined) p.waterlogged = 'false'; return this.Blk2.fromProperties(bl.id, p, 0).stateId; } catch { return bl.defaultState; }
  }

  /**
   * Примерка на месте (29.11, владелец: «не строить, пока не увижу, как и где встанет»): настоящий мир вокруг места глазами
   * бота (feed - GlFeed живых ботов, тот же реестр) и схема поверх полупрозрачно: g = 1 - встанет сюда, g = 2 - здесь
   * сейчас другой блок, придётся сломать (красным); где уже стоит нужный - мир как есть.
   */
  async fit(rel, body, feed, o) {
    const blocks = transformBlocks(await this.blocksOf(rel), +o.rot || 0, !!o.mirror), reg = body.bot.registry;
    const sx = Math.max(...blocks.map((k) => k.x)) + 1, sy = Math.max(...blocks.map((k) => k.y)) + 1, sz = Math.max(...blocks.map((k) => k.z)) + 1;
    const M = 6, box = { ox: o.x - M, oy: o.y - 3, oz: o.z - M, sx: Math.min(96, sx + 2 * M), sy: Math.min(64, sy + 6), sz: Math.min(96, sz + 2 * M) };
    if (sx + 2 * M > 96 || sz + 2 * M > 96 || sy + 6 > 64) return { error: 'схема слишком большая для примерки на месте (больше 84 блоков)' };
    const r = await feed.region('fit:' + body.opts.name, body, box);
    if (!r) return { error: 'бот не на сервере' };
    const ids = new Uint16Array(Buffer.from(r.ids, 'base64').buffer.slice(0)), pal = r.pal.slice(), ghost = new Map();
    let put = 0, clear = 0, same = 0, unseen = 0;
    for (const k of blocks) {
      const X = k.x + M, Y = k.y + 3, Z = k.z + M;
      if (X >= box.sx || Y >= box.sy || Z >= box.sz) continue;
      const i = (Y * box.sz + Z) * box.sx + X, cur = ids[i] === 0xffff ? null : pal[ids[i]];
      if (ids[i] === 0xffff) unseen++;
      if (cur && cur.n === k.name) { same++; continue; }
      const solid = cur && cur.k !== 'air' && cur.k !== 'none' && cur.k !== 'water' && cur.k !== 'cross';
      const bl = reg.blocksByName[k.name]; if (!bl) continue;
      const key = `${k.name}${JSON.stringify(k.props || {})}|${solid ? 2 : 1}`;
      let gi = ghost.get(key);
      if (gi === undefined) { const v = feed.blockInfo(reg, this.stateOf(reg, bl, k.props)); gi = pal.length; ghost.set(key, gi); pal.push({ n: v.name, t: v.tex, k: v.kind, s: v.shapes, c: v.cut ? 1 : 0, e: 1, l: v.low, w: v.wall || undefined, tr: 0, wet: 0, g: solid ? 2 : 1 }); }
      ids[i] = gi; if (solid) clear++; else put++;
    }
    return { region: { ...r, ids: Buffer.from(ids.buffer).toString('base64'), pal }, site: { x: o.x, y: o.y, z: o.z, sx, sy, sz }, put, clear, same, unseen };
  }

  /** Ход стройки по миру (как в Litematica: стоит / не тот блок / ещё нет) - только где чанки у бота загружены. */
  progress(body) {
    const g = body && body.goal && body.goal();
    if (!g || g.kind !== 'build') return null;
    const b = body.bot, a = g.args, Vec3 = require('vec3').Vec3;
    let ok = 0, wrong = 0, none = 0, unseen = 0;
    for (const bl of a.blocks || []) {
      const k = b && b.blockAt(new Vec3(+a.x + bl.x, +a.y + bl.y, +a.z + bl.z));
      if (!k) unseen++; else if (k.name === bl.name) ok++; else if (k.boundingBox === 'empty' && !/water|lava/.test(k.name)) none++; else wrong++;
    }
    return { file: a.file, state: g.state, why: g.why || '', ok, wrong, none, unseen, total: (a.blocks || []).length, x: a.x, y: a.y, z: a.z };
  }
}

module.exports = { Schematics };
