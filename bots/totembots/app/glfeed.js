// Данные для «Жизни» на видеокарте (29.11, владелец: «вид из глаз и восприятие - 60 кадров, плавно, оптимизированно»).
// Картинку рисует панель (WebGL, app/glview.js), а здесь, рядом с ботом, только дешёвая выдача того, что бот и так знает:
//   cam(body)     - где глаза, куда смотрит, время суток, кто рядом (32 бл.); панель спрашивает 20 раз в секунду и
//                   плавно дорисовывает промежутки до 60 кадров;
//   region(body)  - блоки вокруг (64x32x64) номерами по своей палитре и свет клеток; читается кусками по 4 мс между тиками
//                   бота (как eyeview.js), панель просит заново, только когда бот ушёл от центра или раз в 5 с;
//   tex(keys)     - текстуры граней 16x16 (PNG, трава и листва окрашены), один раз на вид блока.
// Раньше картинку «глазами» считал сам бот лучами: ~0,1 с на кадр дважды в секунду. Теперь эта работа у бота пропала.
const AIR = /^(air|cave_air|void_air|light|barrier|structure_void)$/;
const CROSS = /short_grass|tall_grass|fern|flower|poppy|dandelion|tulip|orchid|allium|bluet|daisy|cornflower|lily_of|rose|peony|lilac|sunflower|sapling|torch|mushroom$|fungus$|dead_bush|sugar_cane|wheat|carrots|potatoes|beetroots|sweet_berry|seagrass|kelp|cobweb|roots$|sprouts|pitcher|torchflower|bamboo_sapling|azalea$|cave_vines|weeping_vines|twisting_vines|glow_lichen|hanging_roots|spore_blossom|small_dripleaf/;
const FLAT = /rail$|pressure_plate|tripwire$|lily_pad|redstone_wire/;
const CUT = /glass|leaves|ice$|slime|honey_block|spawner|iron_bars|_pane/;
const EMIT = /torch|lantern|glowstone|sea_lantern|shroomlight|lamp|^lava$|magma|jack_o_lantern|campfire|fire$|end_rod|froglight|candle/;
const FULL = (s) => s.length === 1 && s[0][0] === 0 && s[0][1] === 0 && s[0][2] === 0 && s[0][3] === 1 && s[0][4] === 1 && s[0][5] === 1;
const SX = 64, SY = 32, SZ = 64, DOWN = 12;

class GlFeed {
  constructor(tex) { this.tex = tex; this.info = new Map(); this.Block = null; this.texCache = new Map(); this.jobs = new Map(); }

  /** Вид блока по номеру состояния: { name, kind: air|full|shape|cross|water|lava|none, shapes, cut, emit } */
  blockInfo(reg, id) {
    let v = this.info.get(id);
    if (v) return v;
    const bl = reg.blocksByStateId[id], name = bl ? bl.name : 'air';
    let shapes;
    try { if (!this.Block) this.Block = require('prismarine-block')(reg); shapes = this.Block.fromStateId(id, 0).shapes || []; } catch { shapes = bl && bl.boundingBox === 'empty' ? [] : [[0, 0, 0, 1, 1, 1]]; }
    shapes = shapes.map((s) => [s[0], s[1], s[2], s[3], Math.min(1, s[4]), s[5]].map((q) => +q.toFixed(4))).filter((s) => s[4] > s[1]);
    const kind = AIR.test(name) ? 'air' : /^water$|bubble_column/.test(name) ? 'water' : name === 'lava' ? 'lava'
      : shapes.length && FULL(shapes) ? 'full' : shapes.length ? 'shape' : CROSS.test(name) ? 'cross' : FLAT.test(name) ? 'flat' : 'none';
    const texName = /^potted_/.test(name) ? 'flower_pot' : name.replace(/(^|_)wall_(torch)$/, '$1$2');
    v = { name, tex: texName, kind: kind === 'flat' ? 'shape' : kind, shapes: kind === 'flat' ? [[0, 0, 0, 1, 0.0625, 1]] : kind === 'shape' ? shapes : [],
      cut: CUT.test(name) || kind === 'cross', emit: EMIT.test(name), low: /torch/.test(name) ? 0.625 : 1 };
    this.info.set(id, v);
    return v;
  }

  cam(body) {
    const b = body && body.bot, e = b && b.entity;
    if (!e) return null;
    const t = b.time ? ((b.time.timeOfDay % 24000) + 24000) % 24000 : 6000;
    const ents = [];
    for (const x of Object.values(b.entities)) {
      if (x === e || !x.position || x.position.distanceTo(e.position) > 32) continue;
      if (x.name === 'item' || x.type === 'orb' || x.type === 'projectile' || x.type === 'object') continue;
      ents.push({ id: x.id, p: x.type === 'player' ? 1 : 0, n: x.type === 'player' ? x.username || '' : String(x.name || ''), x: +x.position.x.toFixed(2), y: +x.position.y.toFixed(2), z: +x.position.z.toFixed(2), yaw: +(x.yaw || 0).toFixed(2), h: x.height || 1.8, w: x.width || 0.6 });
    }
    return { t: Date.now(), x: +e.position.x.toFixed(3), y: +e.position.y.toFixed(3), z: +e.position.z.toFixed(3), yaw: +e.yaw.toFixed(4), pitch: +e.pitch.toFixed(4), tod: t, dim: String(b.game.dimension || ''), ents };
  }

  /** Блоки вокруг бота. Промис: { ox, oy, oz, sx, sy, sz, ids (base64 Uint16), light (base64 Uint8, 0..15 - небо, 16.. - свой свет), pal } */
  region(name, body) {
    if (this.jobs.has(name)) return this.jobs.get(name);
    const b = body && body.bot, e = b && b.entity;
    if (!e) return Promise.resolve(null);
    const ox = Math.floor(e.position.x) - SX / 2, oy = Math.floor(e.position.y) - DOWN, oz = Math.floor(e.position.z) - SZ / 2;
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
              if (k === undefined) { k = pal.length; palIdx.set(sid, k); const v = this.blockInfo(b.registry, sid); pal.push({ n: v.name, t: v.tex, k: v.kind, s: v.shapes, c: v.cut ? 1 : 0, e: v.emit ? 1 : 0, l: v.low }); }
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
      const bmp = this.tex && this.tex.ready ? this.tex.bitmap(n, f || 'side') : null;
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

module.exports = { GlFeed, REGION: { SX, SY, SZ, DOWN } };
