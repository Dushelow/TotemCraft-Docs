// Приказы, которые держатся: «жди здесь» (пост) и патруль. 20.12, владелец: «за ожидание, за патруль».
// Было: «стой» только обнуляло дела. После толчка, боя или перезахода бот оставался там, куда его занесло, а патруля не было.
// Образец (docs/MECHANICS.md, «Спутник»): пост и погоня не дальше поводка, после боя назад (Sentinel, MineColonies),
// приказ держится, пока его не сменит другой (Skyrim, StraySpark). Короткие дела (поесть, глянуть, жест) пост не снимают.
const { goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');
const { standY, lookPick } = require('./stroll');
const rnd = (a, b) => a + Math.random() * (b - a);
const LEASH = 14;   // дальше от поста или маршрута за врагом не гнаться

class Duty {
  /** Встать на пост: точка или место, где стоит. guard - охранять (бить врагов, подошедших к посту). */
  async dutyHold(a) {
    const b = this.bot;
    let p = b.entity.position;
    if (a.there || a.x !== undefined) {
      const t = a.x !== undefined ? { x: +a.x, y: +(a.y ?? p.y), z: +a.z } : this.ownerAim && this.ownerAim(a.who, true);
      if (!t) throw new Error('не вижу, куда вы показываете: посмотрите на это место');
      const x = Math.floor(t.x), z = Math.floor(t.z), y = this.dutyFloor(x, z, Math.floor(t.y));
      if (y === null) throw new Error(`на ${x} ${z} негде встать`);
      p = new Vec3(x + 0.5, y, z + 0.5);
    } else if (/portal/.test((b.blockAt(p) || {}).name || '')) {
      const s = this.standSearch((x, y, z) => !/portal/.test((b.blockAt(new Vec3(x, y, z)) || {}).name || ''));   // в портале не ждут - затянет
      if (s) p = new Vec3(s.x + 0.5, s.y, s.z + 0.5);
    } else if (!b.entity.onGround || !this.standOk(Math.floor(p.x), Math.floor(p.y + 0.01), Math.floor(p.z))) {
      // «стой» в прыжке или на бегу по краю: пост там, где можно стоять, а не в воздухе
      const x = Math.floor(p.x), z = Math.floor(p.z), y = this.dutyFloor(x, z, Math.floor(p.y));
      if (y !== null) p = new Vec3(x + 0.5, y, z + 0.5);
    }
    this.dutySet({ kind: 'hold', x: p.x, y: p.y, z: p.z, yaw: b.entity.yaw, guard: !!a.guard });
    if (a.guard && this.guard) { this.guard.mode = 'defend'; this.guard.autoDefend = 0; }
    const at = `${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}`;
    return a.guard ? `охраняю это место: ${at}` : a.there || a.x !== undefined ? `иду на ${at} и жду там` : 'стою на месте и жду';
  }

  /** Высота пола у точки: ближайшая к y, до 6 бл. вверх и вниз; вода и воздух - null. */
  dutyFloor(x, z, y) { for (let k = 0; k <= 6; k++) for (const dy of k ? [-k, k] : [0]) if (this.standOk(x, y + dy, z)) return y + dy; return null; }

  /** Патруль: по точкам (a.pts, отмеченные «тут точка», названия мест) или кругом вокруг места (a.radius, по умолчанию 10). */
  async dutyPatrol(a) {
    const b = this.bot, o = a.who && this.player(a.who), me = b.entity.position;
    let pts = [];
    if (a.marked) { pts = (this._patrolMarks || []).slice(); if (pts.length < 2) throw new Error('отметьте хотя бы две точки: встаньте на место и скажите «тут точка»'); }
    else if (a.pts && a.pts.length) {
      for (const q of a.pts) {
        if (typeof q === 'object') { pts.push({ x: +q.x, y: q.y === undefined ? null : +q.y, z: +q.z }); continue; }
        const pl = this.memory && Object.values(this.memory.data.places || {}).find((v) => String(v.name).toLowerCase().includes(String(q).trim().toLowerCase()));
        if (!pl) throw new Error(`не знаю места «${q}»: встаньте там и скажите «тут точка»`);
        pts.push({ x: pl.x, y: pl.y, z: pl.z });
      }
      if (pts.length === 1) pts.push({ x: Math.floor(me.x), y: Math.floor(me.y), z: Math.floor(me.z) });   // «до X» - отсюда и обратно
    } else {
      // только туда, куда от середины дойти шагом: точка за стеной (чужой двор, дом) - не круг, а крюк через полгорода
      const c = o ? o.position : me, R = Math.max(4, Math.min(40, +a.radius || 10)), n = Math.max(6, Math.min(12, Math.round(R * 0.8)));
      const near0 = this.dutyFlood(c, R * 1.5);
      for (let i = 0; i < n; i++) {
        const ang = i / n * 2 * Math.PI;
        // место в круге занято (стена, вода, обрыв) - ближе к центру, пока не найдётся, где стоять
        for (const k of [1, 0.85, 0.7, 0.5]) {
          const x = Math.floor(c.x + Math.cos(ang) * R * k), z = Math.floor(c.z + Math.sin(ang) * R * k), y = standY(b, x, z, c.y);
          if (y === null || (near0.size > 8 && !near0.has(x + ',' + z)) || (this.harmlessSpot && !this.harmlessSpot(x, y, z)) || (this.zoneAt && /запрет|опасно/.test((this.zoneAt(x, z) || {}).kind || ''))) continue;
          if (!pts.some((q) => Math.hypot(q.x - x, q.z - z) < 2)) pts.push({ x, y, z });
          break;
        }
      }
      if (pts.length < 3) throw new Error('тут негде ходить кругом');
    }
    if (pts.length > 24) pts = pts.slice(0, 24);
    // начать с ближайшей точки, порядок прежний
    const near = pts.map((q, i) => [Math.hypot(q.x - me.x, q.z - me.z), i]).sort((x, y) => x[0] - y[0])[0][1];
    this._patrolMarks = null;
    this.dutySet({ kind: 'patrol', pts, i: near, lap: 0, seen: 0 });
    return `патрулирую: ${pts.length} точек` + (a.radius || (!a.marked && !(a.pts && a.pts.length)) ? ' по кругу' : '');
  }

  /** Клетки, куда от места p можно дойти шагом, не дальше R бл. по прямой (открытые двери - проход). */
  dutyFlood(p, R) {
    const y0 = this.dutyFloor(Math.floor(p.x), Math.floor(p.z), Math.floor(p.y + 0.01)), seen = new Set(); if (y0 === null) return seen;
    const q = [{ x: Math.floor(p.x), y: y0, z: Math.floor(p.z) }]; seen.add(q[0].x + ',' + q[0].z);
    for (let i = 0; i < q.length && i < 12000; i++) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c = q[i], x = c.x + dx, z = c.z + dz, k = x + ',' + z; if (seen.has(k) || Math.hypot(x - p.x, z - p.z) > R) continue;
      const y = this.stepY(x, c.y, z, c.x, c.z); if (y === null) continue;
      seen.add(k); q.push({ x, y, z });
    }
    return seen;
  }

  /** «Тут точка»: место хозяина - точка маршрута. */
  dutyMark(a) {
    const o = this.player(a.who) || this.bot.entity, p = o.position, M = (this._patrolMarks = this._patrolMarks || []);
    M.push({ x: Math.floor(p.x), y: Math.floor(p.y + 0.01), z: Math.floor(p.z) });
    return `точка ${M.length}: ${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}${M.length > 1 ? ' (скажите «патрулируй по точкам»)' : ''}`;
  }

  dutySet(d) {
    this.cancel();
    const rank = this._runSource === 'self' || this._runSource === 'life' ? 1 : this._runSource === 'player' ? 2 : 3;
    this._duty = { ...d, dim: String(this.bot.game.dimension || ''), rank, at: Date.now() };
    this._dutyS = { back: 0, fails: 0, until: 0 };
    this.mode = d.kind;
    this.dutySave();
  }
  dutyDrop() {
    if (!this._duty) return;
    this._duty = null; this._dutyS = null; this._dutyTok = (this._dutyTok || 0) + 1; this.dutyPace(false);
    this.dutySave();
  }
  /** Пост и маршрут - в памяти бота: перезаход, перезапуск программы и сервера их не снимают. */
  dutySave() { this._dutySaved = Date.now(); try { const m = this.memory && this.memory.bot(this.opts.name); if (m) { if (this._duty) m.duty = { ...this._duty }; else delete m.duty; this.memory.save(); } } catch (e) { this.log('пост не записался: ' + e.message); } }
  /** После входа в игру: пост из памяти. Вернёт, взялся ли за него. */
  dutyRestore() {
    let d = this._duty;
    try { const m = this.memory && this.memory.bot(this.opts.name); if (m && m.duty) d = m.duty; } catch {}
    if (!d || !d.kind || this.mode !== 'idle' && this.mode !== d.kind) return false;
    if (this._errandBusy || (this.errand && this.errand() && this.errand().state === 'run') || (this.goal && this.goal() && this.goal().state === 'run')) return false;
    this._duty = { ...d }; this._dutyS = { back: 0, fails: 0, until: 0 }; this.mode = d.kind;
    this.log(d.kind === 'hold' ? `снова в игре - мой пост ${Math.floor(d.x)} ${Math.floor(d.y)} ${Math.floor(d.z)}` : `снова в игре - продолжаю патруль с точки ${d.i + 1}`);
    return true;
  }

  /** Патруль - шагом, к врагу и назад к делу - как обычно. */
  dutyPace(walk) {
    const mv = this.bot && this.bot.pathfinder && this.bot.pathfinder.movements; if (!mv || !!this._dutyWalk === walk) return;
    this._dutyWalk = walk; mv.allowSprinting = !walk;
  }

  /** Как далеко враг от поста или маршрута: дальше поводка - не цель (guard.js), если не бьёт. */
  dutyFar(pos) {
    const d = this._duty; if (!d || this.mode !== d.kind) return false;
    if (d.kind === 'hold') return Math.hypot(pos.x - d.x, pos.z - d.z) > LEASH;
    // маршрут: отрезок, по которому идёт сейчас
    const A = d.pts[(d.i + d.pts.length - 1) % d.pts.length], B = d.pts[d.i], vx = B.x - A.x, vz = B.z - A.z, L2 = vx * vx + vz * vz || 1;
    const t = Math.max(0, Math.min(1, ((pos.x - A.x) * vx + (pos.z - A.z) * vz) / L2));
    return Math.hypot(pos.x - A.x - vx * t, pos.z - A.z - vz * t) > LEASH;
  }

  /** Раз в секунду (slowTick) и сразу после боя (guard.resume): стоит ли там, где велено. */
  dutyTick() {
    const b = this.bot, d = this._duty, S = this._dutyS = this._dutyS || { back: 0, fails: 0, until: 0 };
    if (!b || !b.entity) return;
    if (!d) return;
    // короткое дело (поел, глянул, показал) кончилось - пост тот же
    if (this.mode === 'idle' && !this.paused && !this._errandBusy) this.mode = d.kind;
    if (this.mode !== d.kind) { this.dutyPace(false); return; }
    const G = this.guard, fight = !!(G && (G.fighting || G.fleeing));
    this.dutyPace(d.kind === 'patrol' && !fight);
    if (fight || this.eating || b.isSleeping || this.busyLook || (this._dutyGo && this._dutyGo.token === this.token && this._dutyGo.tok === this._dutyTok)) return;
    if (d.dim !== String(b.game.dimension || '')) { if (!S.dimSaid) { S.dimSaid = 1; this.log('пост в другом измерении - жду здесь'); } return; }
    S.dimSaid = 0;
    if (b.vehicle) { if (!S.off) { S.off = 1; Promise.resolve(this.standUp ? this.standUp() : this.dismount()).catch(() => {}).finally(() => { S.off = 0; }); } return; }
    if (Date.now() < S.until) return;
    if (d.kind === 'hold') return this.dutyHoldTick(d, S);
    return this.dutyPatrolTick(d, S);
  }

  /** На месте ли: на своей клетке (по середине тела), на той же высоте. */
  dutyAt(p) { const me = this.bot.entity.position; return Math.hypot(me.x - p.x, me.z - p.z) < 0.75 && Math.abs(me.y - p.y) < 1.2; }

  dutyHoldTick(d, S) {
    const b = this.bot;
    if (this.dutyAt(d)) { if (S.back) { S.back = 0; S.fails = 0; this.log('снова на своём месте'); try { b.look(d.yaw || 0, 0, false); } catch {} } return; }
    // на моём месте кто-то стоит или как раз идёт через него - подождать, пока пройдёт (escort.js отошёл нарочно)
    if (Object.values(b.players).some((q) => q.entity && q.entity !== b.entity && Math.hypot(q.entity.position.x - d.x, q.entity.position.z - d.z) < 1.6 && Math.abs(q.entity.position.y - d.y) < 2)) return;
    if (this._yieldUntil > Date.now()) return;
    if (!S.back) { S.back = Date.now(); this.log(`сдвинули с места - возвращаюсь на ${Math.floor(d.x)} ${Math.floor(d.y)} ${Math.floor(d.z)}`); }
    const gx = Math.floor(d.x), gy = Math.floor(d.y + 0.01), gz = Math.floor(d.z);
    this.dutyWalkTo(new goals.GoalBlock(gx, gy, gz), 60000).then((ok) => {
      if (ok === null || this._duty !== d) return;
      if (ok) { S.fails = 0; return; }
      // место заложили блоком или к нему нет пути - встать рядом, пробовать снова всё реже (до раза в минуту)
      S.fails++; S.until = Date.now() + Math.min(60000, 3000 * 2 ** Math.min(5, S.fails));
      if (S.fails === 1) { this.event('не могу вернуться на своё место: пути нет, стою как можно ближе', true); this.dutyWalkTo(new goals.GoalNear(gx, gy, gz, 3), 20000); }
    });
  }

  dutyPatrolTick(d, S) {
    const b = this.bot, q = d.pts[d.i], now = Date.now();
    if (q.y === null || q.y === undefined) { const y = standY(b, q.x, q.z, b.entity.position.y); if (y !== null) q.y = y; }
    const goal = q.y === null || q.y === undefined ? new goals.GoalNearXZ(q.x, q.z, 1) : new goals.GoalNear(q.x, q.y, q.z, 1);
    if (goal.isEnd(b.entity.position.floored())) {
      // дошёл: постоять, оглядеться (2-4 с), дальше
      this.lookTarget = lookPick(b);
      q.miss = 0; d.seen = (d.seen || 0) + 1; this.log(`патруль: точка ${d.i + 1} из ${d.pts.length}`);
      this.dutyNext(d); S.until = now + rnd(1500, 3500); S.fails = 0;
      return;
    }
    if (q.skipTo > now) { this.dutyNext(d); return; }
    this.lookTarget = null;
    const L = Math.hypot(q.x - b.entity.position.x, q.z - b.entity.position.z);
    this.dutyWalkTo(goal, Math.max(15000, L * 1000)).then((ok) => {
      if (ok === null || this._duty !== d || d.pts[d.i] !== q || ok) return;
      // не дошёл: ещё раз, потом пропустить до следующего круга - остальные точки обходить, а не стоять у стены
      if (++S.fails < 2) { S.until = Date.now() + 1000; return; }
      S.fails = 0; q.miss = (q.miss || 0) + 1; q.skipTo = Date.now() + Math.min(600000, 20000 * q.miss);
      this.log(`патруль: к точке ${d.i + 1} не пройти - пропускаю, проверю на следующем круге`);
      if (q.miss === 1) this.event(`патруль: к точке ${Math.floor(q.x)} ${Math.floor(q.z)} не пройти, обхожу остальные`);
      this.dutyNext(d);
    });
  }
  dutyNext(d) { d.i = (d.i + 1) % d.pts.length; if (!d.i) d.lap = (d.lap || 0) + 1; if (Date.now() - (this._dutySaved || 0) > 60000) this.dutySave(); }   // запись - раз в минуту: каждая рассылает память

  /** Дойти по приказу, который держится: true - дошёл, false - не вышло, null - приказ сменили. */
  async dutyWalkTo(goal, ms) {
    const token = this.token, tok = (this._dutyTok = (this._dutyTok || 0) + 1), run = (this._dutyGo = { token, tok });
    try { await this.goto(goal, token, ms); return true; }
    catch (e) { if (token !== this.token || tok !== this._dutyTok) return null; this.log('на пост не прошёл: ' + String(e.message).slice(0, 90)); return false; }
    finally { if (this._dutyGo === run) this._dutyGo = null; }
  }
}

module.exports = { Duty, LEASH };
