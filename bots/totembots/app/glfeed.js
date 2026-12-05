// Данные для «Жизни» на видеокарте (29.11, владелец: «вид из глаз и восприятие - 60 кадров, плавно, оптимизированно»).
// Картинку рисует панель (WebGL, app/glview.js), а здесь, рядом с ботом, только дешёвая выдача того, что бот и так знает:
//   cam(body)     - где глаза, куда смотрит, время суток, кто рядом (32 бл.); панель спрашивает 20 раз в секунду и
//                   плавно дорисовывает промежутки до 60 кадров;
//   region(body)  - блоки вокруг (64x32x64) номерами по своей палитре и свет клеток; читается кусками по 4 мс между тиками
//                   бота (как eyeview.js), панель просит заново, только когда бот ушёл от центра или раз в 5 с;
//   tex(keys)     - текстуры граней 16x16 (PNG, трава и листва окрашены), один раз на вид блока.
// Раньше картинку «глазами» считал сам бот лучами: ~0,1 с на кадр дважды в секунду. Теперь эта работа у бота пропала.
const AIR = /^(air|cave_air|void_air|light|barrier|structure_void)$/;
const CROSS = /short_grass|tall_grass|fern|flower|poppy|dandelion|tulip|orchid|allium|bluet|daisy|cornflower|lily_of|rose|peony|lilac|sunflower|sapling|torch|mushroom$|fungus$|dead_bush|sugar_cane|wheat|carrots|potatoes|beetroots|sweet_berry|seagrass|kelp|cobweb|roots$|sprouts|pitcher|torchflower|bamboo_sapling|azalea$|cave_vines|weeping_vines|twisting_vines|hanging_roots|spore_blossom|small_dripleaf|nether_wart|attached_.*stem|^.*_stem$/;
// высокие из двух клеток: текстура верха и низа своя (дверь, высокая трава, подсолнух)
const TWO = /door$|tall_grass|large_fern|sunflower|lilac|rose_bush|peony|tall_seagrass|pitcher_plant/;
// полупрозрачные (цветное стекло, лёд, мёд, слизь) - рисуются после всего, сквозь них видно
const TRANS = /stained_glass|tinted_glass|^ice$|honey_block|slime_block/;
const POSE = { 1: 'fly', 2: 'sleep', 3: 'swim', 4: 'swim', 5: 'crouch', 7: 'dead' };
const FLAT = /rail$|pressure_plate|tripwire$|lily_pad|redstone_wire/;
const CUT = /glass|leaves|ice$|slime|honey_block|spawner|iron_bars|_pane/;
const EMIT = /torch|lantern|glowstone|sea_lantern|shroomlight|lamp|^lava$|magma|jack_o_lantern|campfire|fire$|end_rod|froglight|candle/;
const FULL = (s) => s.length === 1 && s[0][0] === 0 && s[0][1] === 0 && s[0][2] === 0 && s[0][3] === 1 && s[0][4] === 1 && s[0][5] === 1;
const SX0 = 64, SY0 = 32, SZ0 = 64, DOWN = 12;

class GlFeed {
  constructor(tex) { this.tex = tex; this.info = new Map(); this.Block = null; this.texCache = new Map(); this.jobs = new Map(); }

  /** Вид блока по номеру состояния: { name, kind: air|full|shape|cross|water|lava|none, shapes, cut, emit } */
  blockInfo(reg, id) {
    let v = this.info.get(id);
    if (v) return v;
    const bl = reg.blocksByStateId[id], name = bl ? bl.name : 'air';
    let shapes, props = {};
    try { if (!this.Block) this.Block = require('prismarine-block')(reg); const B = this.Block.fromStateId(id, 0); shapes = B.shapes || []; props = B.getProperties() || {}; } catch { shapes = bl && bl.boundingBox === 'empty' ? [] : [[0, 0, 0, 1, 1, 1]]; }
    // у части блоков нет формы столкновений, но вид есть: снег слоями, таблички, кнопки
    const FACE = { north: [0, 0, 0.875, 1, 1, 1], south: [0, 0, 0, 1, 1, 0.125], east: [0, 0, 0, 0.125, 1, 1], west: [0.875, 0, 0, 1, 1, 1] };
    if (!shapes.length && name === 'snow') shapes = [[0, 0, 0, 1, (+props.layers || 1) / 8, 1]];
    else if (!shapes.length && /_wall_(hanging_)?sign$/.test(name) && FACE[props.facing]) { const q = FACE[props.facing]; shapes = [[q[0], 0.28, q[2], q[3], 0.78, q[5]]]; }
    else if (!shapes.length && /_sign$/.test(name)) shapes = [[0.4375, 0, 0.4375, 0.5625, 0.5625, 0.5625], [0, 0.5625, 0.4375, 1, 1, 0.5625]];
    else if (!shapes.length && /_button$/.test(name)) { const q = props.face === 'floor' ? [0.3125, 0, 0.375, 0.6875, 0.125, 0.625] : props.face === 'ceiling' ? [0.3125, 0.875, 0.375, 0.6875, 1, 0.625] : ({ north: [0.3125, 0.375, 0.875, 0.6875, 0.625, 1], south: [0.3125, 0.375, 0, 0.6875, 0.625, 0.125], east: [0, 0.375, 0.3125, 0.125, 0.625, 0.6875], west: [0.875, 0.375, 0.3125, 1, 0.625, 0.6875] })[props.facing]; if (q) shapes = [q]; }
    shapes = shapes.map((s) => [s[0], s[1], s[2], s[3], Math.min(1, s[4]), s[5]].map((q) => +q.toFixed(4))).filter((s) => s[4] > s[1]);
    // лианы и светящийся лишайник - плоско на тех сторонах клетки, где держатся
    const wall = /^vine$|glow_lichen|sculk_vein|resin_clump/.test(name) ? ['north', 'south', 'east', 'west', 'up', 'down'].filter((k) => props[k] === true) : null;
    const kind = AIR.test(name) ? 'air' : /^water$|bubble_column/.test(name) ? 'water' : name === 'lava' ? 'lava' : wall ? 'wall'
      : shapes.length && FULL(shapes) ? 'full' : shapes.length ? 'shape' : CROSS.test(name) ? 'cross' : FLAT.test(name) ? 'flat' : 'none';
    // текстура: горшок с растением - горшок; настенный факел - факел; верх и низ высоких; табличка - доски своего
    // дерева; кровать - шерсть своего цвета; сундук - доски (у сундука и кровати в игре текстура не блочная)
    let texName = /^potted_/.test(name) ? 'flower_pot' : name.replace(/(^|_)wall_(torch)$/, '$1$2');
    if (TWO.test(name) && (props.half === 'upper' || props.half === 'lower')) texName = name + (props.half === 'upper' ? '_top' : '_bottom');
    if (/_sign$/.test(name)) texName = name.replace(/_(wall_)?(hanging_)?sign$/, '') + '_planks';
    if (/_bed$/.test(name)) texName = name.replace(/_bed$/, '_wool');
    if (/^(trapped_)?chest$|^barrel$/.test(name)) texName = name === 'barrel' ? 'barrel' : 'oak_planks';
    if (name === 'ender_chest') texName = 'obsidian';
    v = { name, tex: texName, kind: kind === 'flat' ? 'shape' : kind, shapes: kind === 'flat' ? [[0, 0, 0, 1, 0.0625, 1]] : kind === 'shape' ? shapes : [], wall,
      cut: CUT.test(name) || kind === 'cross', trans: TRANS.test(name), emit: EMIT.test(name), low: /torch/.test(name) ? 0.625 : 1,
      wet: props.waterlogged === true || /kelp|seagrass|bubble_column/.test(name) };
    this.info.set(id, v);
    return v;
  }

  cam(body) {
    const b = body && body.bot, e = b && b.entity;
    if (!e) return null;
    const t = b.time ? ((b.time.timeOfDay % 24000) + 24000) % 24000 : 6000;
    const ents = [], meta = (x, key) => { try { const keys = (b.registry.entitiesByName[x.name] || {}).metadataKeys; const i = keys ? keys.indexOf(key) : -1; if (i < 0 || !x.metadata) return undefined; const v = x.metadata[i]; return v && typeof v === 'object' && 'value' in v ? v.value : v; } catch { return undefined; } };
    for (const x of Object.values(b.entities)) {
      if (x === e || !x.position || x.position.distanceTo(e.position) > 32) continue;
      // предмет на земле: что лежит (значок рисует панель)
      if (x.name === 'item') {
        if (x.position.distanceTo(e.position) > 16 || ents.length > 80) continue;
        let it = ''; try { const d = x.getDroppedItem && x.getDroppedItem(); it = d ? d.name : ''; } catch {}
        ents.push({ id: x.id, it: it || 'stone', x: +x.position.x.toFixed(2), y: +x.position.y.toFixed(2), z: +x.position.z.toFixed(2) });
        continue;
      }
      if (x.type === 'orb' || x.type === 'projectile' || x.type === 'object') continue;
      // поза: присел, спит, плывёт или летит лёжа, мёртв; верхом - сидит
      const pose = POSE[meta(x, 'pose')] || (x.crouching ? 'crouch' : '');
      ents.push({ id: x.id, p: x.type === 'player' ? 1 : 0, n: x.type === 'player' ? x.username || '' : String(x.name || ''), x: +x.position.x.toFixed(2), y: +x.position.y.toFixed(2), z: +x.position.z.toFixed(2),
        yaw: +(x.yaw || 0).toFixed(2), hp: +(x.pitch || 0).toFixed(2), h: x.height || 1.8, w: x.width || 0.6, ps: pose || (x.vehicle ? 'sit' : ''), baby: meta(x, 'baby') === true ? 1 : 0 });
    }
    // взгляд - видимая голова (motion.js: она догоняет направление тела плавно, как у игрока), время - такт физики:
    // запрос раз в 50 мс то ловит один такт дважды, то пропускает, и по времени запроса картинка шла рывками
    const m = b._motion, head = m && m.yaw !== null;
    return { t: m && m.tickAt && Date.now() - m.tickAt < 200 ? m.tickAt : Date.now(), x: +e.position.x.toFixed(3), y: +e.position.y.toFixed(3), z: +e.position.z.toFixed(3), yaw: +(head ? m.yaw : e.yaw).toFixed(4), pitch: +(head ? m.pitch : e.pitch).toFixed(4), tod: t, dim: String(b.game.dimension || ''), ents };
  }

  /** Блоки вокруг бота. Промис: { ox, oy, oz, sx, sy, sz, ids (base64 Uint16), light (base64 Uint8, 0..15 - небо, 16.. - свой свет), pal } */
  // box - свой кусок мира (вкладка «Схемы», примерка на месте 29.11): { ox, oy, oz, sx, sy, sz }
  region(name, body, box) {
    if (this.jobs.has(name)) return this.jobs.get(name);
    const b = body && body.bot, e = b && b.entity;
    if (!e) return Promise.resolve(null);
    const SX = box ? box.sx : SX0, SY = box ? box.sy : SY0, SZ = box ? box.sz : SZ0;
    const ox = box ? box.ox : Math.floor(e.position.x) - SX / 2, oy = box ? box.oy : Math.floor(e.position.y) - DOWN, oz = box ? box.oz : Math.floor(e.position.z) - SZ / 2;
    const ids = new Uint16Array(SX * SY * SZ), light = new Uint8Array(SX * SY * SZ), palIdx = new Map(), pal = [];
    const job = new Promise((done) => {
      let x = 0;
      const step = () => {
        const t0 = Date.now();
        while (x < SX && Date.now() - t0 < 4) {
          for (let z = 0; z < SZ; z++) {
            const wx = ox + x, wz = oz + z, col = b.world.getColumn(wx >> 4, wz >> 4);
            for (let y = 0; y < SY; y++) {
              const i = (y * SZ + z) * SX + x;
              if (!col) { ids[i] = 0xffff; continue; }   // не прогружено
              const p = { x: wx & 15, y: oy + y, z: wz & 15 };
              let sid = 0; try { sid = col.getBlockStateId(p); } catch {}
              let k = palIdx.get(sid);
              if (k === undefined) { k = pal.length; palIdx.set(sid, k); const v = this.blockInfo(b.registry, sid); pal.push({ n: v.name, t: v.tex, k: v.kind, s: v.shapes, c: v.cut ? 1 : 0, e: v.emit ? 1 : 0, l: v.low, w: v.wall || undefined, tr: v.trans ? 1 : 0, wet: v.wet ? 1 : 0 }); }
              ids[i] = k;
              let sl = 15, bl = 0; try { sl = col.getSkyLight(p); bl = col.getBlockLight(p); } catch {}
              light[i] = sl | (bl << 4);
            }
          }
          x++;
        }
        if (x < SX) { setImmediate(step); return; }
        this.jobs.delete(name);
        done({ ox, oy, oz, sx: SX, sy: SY, sz: SZ, ids: Buffer.from(ids.buffer).toString('base64'), light: Buffer.from(light.buffer).toString('base64'), pal, at: Date.now() });
      };
      setImmediate(step);
    });
    this.jobs.set(name, job);
    return job;
  }

  /** Текстуры граней: ключи «текстура|top|side|bottom» -> data: URL PNG 16x16 (первый кадр, окрашено); нет - ''. */
  texs(keys) {
    const { nativeImage } = require('electron');
    const out = {};
    for (const k of (keys || []).slice(0, 400)) {
      if (this.texCache.has(k)) { out[k] = this.texCache.get(k); continue; }
      const [n, f] = String(k).split('|');
      let url = '';
      if (n.startsWith('item:')) { try { url = this.tex && this.tex.ready ? this.tex.icon(n.slice(5)) : ''; } catch {} this.texCache.set(k, url); out[k] = url; continue; }
      // ступени, полублоки, стены, заборы - текстура их материала (oak_stairs -> oak_planks, stone_brick_slab -> stone_bricks);
      // 30.11: в просмотре схем они были белыми
      let bmp = this.tex && this.tex.ready ? this.tex.bitmap(n, f || 'side') : null;
      if (!bmp && this.tex && this.tex.ready) {
        const base = n.replace(/_(stairs|slab|wall|fence|fence_gate|pressure_plate|button|trapdoor)$/, '');
        for (const c of [base, base + '_planks', base + 's', base + '_block', base.replace(/^(smooth_|cut_)/, ''), base.replace(/_brick$/, '_bricks')]) { if (c === n) continue; bmp = this.tex.bitmap(c, f || 'side'); if (bmp) break; }
      }
      if (bmp) {
        const W = 16, buf = Buffer.alloc(W * W * 4);
        for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
          const sx = Math.floor(x * bmp.w / W), sy = Math.floor(y * bmp.h / W), si = (sy * bmp.w + sx) * 4, di = (y * W + x) * 4;
          buf[di] = bmp.px[si + 2]; buf[di + 1] = bmp.px[si + 1]; buf[di + 2] = bmp.px[si]; buf[di + 3] = bmp.px[si + 3];
        }
        try { url = nativeImage.createFromBitmap(buf, { width: W, height: W }).toDataURL(); } catch {}
      }
      this.texCache.set(k, url); out[k] = url;
    }
    return out;
  }
}

module.exports = { GlFeed, REGION: { SX: SX0, SY: SY0, SZ: SZ0, DOWN } };
