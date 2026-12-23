// Сопровождение: не мешать пройти, не стоять в дверях и в другом боте, ехать вместе с хозяином. 20.12, владелец: «за движение,
// за сопровождение хозяина». Было: «шаг в сторону» смотрел на скорость игрока из пакетов, а она всегда 0, - бот не отходил
// никогда; хозяин садился в лодку - бот садился на ближайшую ступеньку.
// Образец (docs/MECHANICS.md, «Спутник»): Uncharted 4 и The Last of Us - места проверяются проходом, спутник уступает место,
// куда идёт игрок. Правило общее: поиск по клеткам вокруг тела, а не случаи «дверь», «коридор», «лестница».
const { goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');
const { speedOf, GoalFollowCalm } = require('./motion');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DOOR = /_door$|_gate$|trapdoor$/;
const flatD = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
const CARRY = /boat|raft|^(camel|happy_ghast)$/;   // на чём есть место второму
const HOOF = /^(horse|donkey|mule|camel|skeleton_horse|zombie_horse|pig|strider)$/;

class Escort {
  /** Узкое место: дверь или калитка, либо проход в одну клетку (с двух противоположных сторон не пройти). */
  narrowAt(x, y, z) {
    const b = this.bot, at = (dx, dy, dz) => b.blockAt(new Vec3(x + dx, y + dy, z + dz));
    const here = at(0, 0, 0); if (here && DOOR.test(here.name)) return true;
    const shut = (dx, dz) => { const f = at(dx, 0, dz), h = at(dx, 1, dz); return !f || !h || (f.boundingBox === 'block' && !DOOR.test(f.name)) || (h.boundingBox === 'block' && !DOOR.test(h.name)); };
    if ((shut(1, 0) && shut(-1, 0)) || (shut(0, 1) && shut(0, -1))) return true;
    // порог: рядом дверь - стоящий перед ней закрывает проход
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = at(dx, 0, dz); if (k && DOOR.test(k.name) && !/trapdoor/.test(k.name)) return true; }
    return false;
  }

  /**
   * Клетки вокруг тела, куда можно дойти шагом (поиск вширь, до steps шагов), не проходя сквозь людей. ok(x,y,z,n) - годится
   * ли место, score - чем меньше, тем лучше (по умолчанию - ближе идти). Возвращает { x, y, z, n } или null.
   */
  standSearch(ok, score = (x, y, z, n) => n, steps = 8, block = null) {
    const b = this.bot, p = b.entity.position, y0 = Math.floor(p.y + 0.01);
    const q = [{ x: Math.floor(p.x), y: y0, z: Math.floor(p.z), n: 0 }], seen = new Set([q[0].x + ',' + q[0].z + ',' + y0]);
    let best = null, bs = Infinity;
    for (let i = 0; i < q.length && i < 400; i++) {
      const c = q[i];
      if (c.n && ok(c.x, c.y, c.z, c.n)) { const s = score(c.x, c.y, c.z, c.n); if (s < bs) { bs = s; best = c; } }
      if (c.n >= steps) continue;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = c.x + dx, z = c.z + dz, k0 = b.blockAt(new Vec3(x, c.y, z));
        // открытая дверь - проход
        const y = k0 && /_door$|_gate$/.test(k0.name) && String((k0.getProperties && k0.getProperties() || {}).open) === 'true' ? c.y : this.stepY(x, c.y, z, c.x, c.z);
        if (y === null) continue;
        const k = x + ',' + z + ',' + y; if (seen.has(k)) continue; seen.add(k);
        if (block && block(x, y, z)) continue;
        q.push({ x, y, z, n: c.n + 1 });
      }
    }
    return best;
  }

  /**
   * Куда уйти с дороги идущих who: место, до которого бот успеет, не попав под них. Поиск вширь с диагоналями; для каждой
   * клетки - когда бот там будет (5 бл/с) и где тогда идущий. Наискось уйти успевает, под прямым углом - терял ход прямо
   * перед хозяином (стенд 20.12, выход из коридора). Нет места в стороне - дальше всего по проходу (away).
   */
  yieldSpot(who, clear, free) {
    const b = this.bot, p = b.entity.position, x0 = Math.floor(p.x), z0 = Math.floor(p.z), y0 = this.dutyFloor(x0, z0, Math.floor(p.y + 0.01)); if (y0 === null) return null;
    const walk = who.map((o) => ({ x: o.position.x, z: o.position.z, dx: o._tbSpd.dx, dz: o._tbSpd.dz, v: Math.max(4.3, Math.min(6, speedOf(o))) }));
    const gapAt = (x, z, t) => Math.min(...walk.map((w) => Math.hypot(x + 0.5 - w.x - w.dx * w.v * t, z + 0.5 - w.z - w.dz * w.v * t)));
    const open = [{ x: x0, y: y0, z: z0, n: 0, hit: 0, c: 0 }], seen = new Map([[x0 + ',' + z0, 0]]); let best = null, bs = Infinity, far = null, fs = -Infinity;
    for (let k = 0; open.length && k < 500; k++) {
      let m = 0; for (let i = 1; i < open.length; i++) if (open[i].c < open[m].c) m = i;
      const q = open[m]; open[m] = open[open.length - 1]; open.pop();
      if (q.c > seen.get(q.x + ',' + q.z)) continue;
      if (q.n) {
        const narrow = this.narrowAt(q.x, q.y, q.z);
        if (clear(q.x, q.z) && free(q.x, q.z) && !DOOR.test((b.blockAt(new Vec3(q.x, q.y, q.z)) || {}).name || '')) { const s = q.c + (narrow ? 3 : 0); if (s < bs) { bs = s; best = q; } }
        const s = Math.min(...walk.map((w) => Math.hypot(q.x + 0.5 - w.x, q.z + 0.5 - w.z))) - q.hit * 4; if (s > fs) { fs = s; far = q; }
        if (best && q.c > bs) break;
      }
      if (q.n >= 20) continue;
      const step = (x, z) => { const k0 = b.blockAt(new Vec3(x, q.y, z)); return k0 && /_door$|_gate$/.test(k0.name) && String((k0.getProperties && k0.getProperties() || {}).open) === 'true' ? q.y : this.stepY(x, q.y, z, q.x, q.z); };
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        if (!i && !j) continue;
        const x = q.x + i, z = q.z + j, y = step(x, z); if (y === null || (i && j && (step(x, q.z) !== q.y || step(q.x, z) !== q.y || y !== q.y))) continue;
        const n = q.n + (i && j ? 1.41 : 1), g = gapAt(x, z, 0.15 + n / 5), hit = q.hit + (g < 0.9 ? 1 : 0), c = n + hit * 8, key = x + ',' + z;
        if (seen.has(key) && seen.get(key) <= c) continue;
        seen.set(key, c); open.push({ x, y, z, n, hit, c });
      }
    }
    return best ? { x: best.x, y: best.y, z: best.z, away: false } : far ? { x: far.x, y: far.y, z: far.z, away: true } : null;
  }

  /** Люди и боты рядом (без себя), до r бл. по горизонтали и 2,5 по высоте. */
  folkNear(r) {
    const b = this.bot, p = b.entity.position;
    return Object.values(b.players).map((q) => q.entity).filter((e) => e && e !== b.entity && e.position && Math.abs(e.position.y - p.y) < 2.5 && Math.hypot(e.position.x - p.x, e.position.z - p.z) < r);
  }

  /** Занять место рядом, не бросая «за мной»: цель следования сама держит место, пока хозяин не уйдёт (motion.js GoalFollowCalm.spot). */
  holdSpot(s, ms) {
    const b = this.bot, g = b.pathfinder.goal;
    if (this.mode === 'follow') {
      const o = this.player(this.followName); if (!o) return false;
      let f = g; if (!(f instanceof GoalFollowCalm)) { f = this.followGoal(o); b.pathfinder.setGoal(f, true); }
      f.stay(s, ms); return true;
    }
    b.pathfinder.setGoal(new goals.GoalBlock(s.x, s.y, s.z)); return true;
  }

  /** На чём едет: лодка или животное, которое есть в мире сейчас (а не забытое после выхода), иначе null. */
  rideOf(o) { const v = o && o.vehicle, b = this.bot; return v && b.entities[v.id] === v && (v.passengers || []).includes(o) ? v : null; }
  /** Седоков сервер по местам не рассылает - только то, на чём едут. Место хозяина в лодке застывало там, где он сел,
   * и своё тоже: бот мерил до хозяина от берега, где садился (стенд 20.12). */
  ridersTick() {
    for (const q of Object.values(this.bot.players)) { const e = q.entity; if (!e || !e.vehicle) continue; const v = this.rideOf(e); if (v) e.position.set(v.position.x, v.position.y + 0.2, v.position.z); else if (this.bot.entities[e.vehicle.id] !== e.vehicle) e.vehicle = null; }
  }

  /**
   * Каждый такт: кто-то идёт на бота, и бот на его пути - уступить: место в стороне от линии хода, а в узком проходе -
   * отойти назад до места, где разминуться. Пост (duty.js) после этого занимается снова.
   */
  yieldTick() {
    const b = this.bot; if (!b || !b.entity) return;
    this.ridersTick();
    for (const q of Object.values(b.players)) if (q.entity && q.entity !== b.entity) speedOf(q.entity);   // скорость людей - по смещению
    const G = this.guard, now = Date.now();
    if (this.mode === 'task' || this.mode === 'ride' || this.mode === 'paused' || b.vehicle || b.isSleeping || this.busyLook || this._mechBusy || this.portalTask || (G && (G.fighting || G.fleeing)) || b.entity.isInWater) return;   // в воздухе (ударили) - уже решать: приземлился и сразу пошёл
    // сам идёт - разойдутся на ходу, по какому бы делу ни шёл: хозяин, что прошёл мимо, сбивал путь патрулю и своим делам
    // (23.12, владелец: «просто мимо него пройти - не надо чтобы это тормозило»). Занят своим делом стоя - не отвлекать
    if ((b.pathfinder.isMoving() && !(this._yieldUntil > now)) || this.mode === 'life' || this._errandBusy) return;
    const p = b.entity.position;
    const inWay = (x, z, o) => { const s = o._tbSpd, rx = x - o.position.x, rz = z - o.position.z, al = rx * s.dx + rz * s.dz; return { al, side: Math.abs(rx * s.dz - rz * s.dx) }; };
    // тронулся только что: скорость считается по 0,25 с, а рванувший с двух блоков за это время уже в боте (стенд 20.12)
    const dash = (o) => { const h = o._tbTrack || [], n = h[h.length - 1]; let i = h.length - 1; while (i > 0 && n.t - h[i - 1].t <= 160) i--; const a = h[i]; if (!n || a === n) return null; const dx = n.x - a.x, dz = n.z - a.z, L = Math.hypot(dx, dz); return L > 0.2 ? { dx: dx / L, dz: dz / L } : null; };
    const who = this.folkNear(5).filter((o) => { const s = o._tbSpd; if (!s) return false; if (speedOf(o) < 1.2) { const q = dash(o); if (!q) return false; s.dx = q.dx; s.dz = q.dz; } if (s.dx === undefined) return false; const w = inWay(p.x, p.z, o); return w.al > 0.2 && w.al < 4.5 && w.side < 0.9; });
    if (!who.length) return;
    const cur = this._yieldTo;
    const clear = (x, z) => who.every((o) => { const w = inWay(x + 0.5, z + 0.5, o); return w.side >= 1.2 || w.al < -0.5; });
    // уже иду в сторону, и место годится - не передумывать
    // (и отходя по проходу: новый поиск каждые 0,25 с сбрасывал путь, бот топтался, и хозяин проходил сквозь него)
    if (cur && now - cur.at < (cur.away ? 900 : 1500) && (cur.away || clear(cur.x, cur.z)) && b.pathfinder.isMoving()) { this._yieldUntil = now + 2500; return; }
    if (now - (this._yieldAt || 0) < 250) return; this._yieldAt = now;
    const others = this.folkNear(8).filter((o) => !who.includes(o));
    const free = (x, z) => others.every((o) => Math.hypot(x + 0.5 - o.position.x, z + 0.5 - o.position.z) > 0.9);
    const s = this.yieldSpot(who, clear, free);
    if (!s) return;
    if (!(this._yieldUntil > now)) this.log(`уступаю дорогу: ${who[0].username || 'игрок'} идёт сюда`);
    if (this.sandbox && this.sandboxEnd) this.sandboxEnd('уступаю дорогу');
    this._yieldTo = { ...s, at: now }; this._yieldUntil = now + 2500;
    this.holdSpot(s, 2500);
  }

  /**
   * Раз в секунду: хозяин стоит, бот стоит рядом - не в дверях, не в узком проходе и не в другом игроке или боте. Есть место
   * лучше в пределах своей дистанции - перейти туда один раз.
   */
  settleTick(owner, now) {
    const b = this.bot;
    if (!owner || this.mode !== 'follow' || (this.sandbox && this.sandbox.phase === 'go') || this.seat || b.vehicle || b.pathfinder.isMoving() || !b.entity.onGround || this._yieldUntil > now || speedOf(owner) > 0.6 || now - (this._settleAt || 0) < 2500) return;
    const p = b.entity.position, x0 = Math.floor(p.x), y0 = Math.floor(p.y + 0.01), z0 = Math.floor(p.z), far = this.followDist() + 2.5;
    const folk = this.folkNear(10), me = String(this.opts.name);
    // двое стоят друг в друге: отходит тот, чьё имя дальше по списку (иначе отошли бы оба); от человека - бот
    const mates = new Set(this.mates ? this.mates().map((t) => t.opts.name) : []);
    const crowd = folk.some((o) => Math.hypot(o.position.x - p.x, o.position.z - p.z) < 1.1 && (!mates.has(o.username) || o.username < me));
    // тело шире точки: стоит в соседней клетке, а плечом закрывает проём (стенд 20.12, комната)
    let narrow = false; for (const ox of [-0.3, 0.3]) for (const oz of [-0.3, 0.3]) narrow = narrow || this.narrowAt(Math.floor(p.x + ox), y0, Math.floor(p.z + oz));
    if (!crowd && !narrow) return;
    if (this._settleBad && this._settleBad.k === `${x0},${z0}` && now - this._settleBad.at < 20000 && !crowd) return;   // лучше места нет - стоять
    this._settleAt = now;
    const s = this.standSearch((x, y, z) => !this.narrowAt(x, y, z) && Math.abs(y - owner.position.y) < 2.5 && Math.hypot(x + 0.5 - owner.position.x, z + 0.5 - owner.position.z) <= far && folk.every((o) => Math.hypot(x + 0.5 - o.position.x, z + 0.5 - o.position.z) >= 1.5),
      (x, y, z, n) => n + ([-1, 0, 1].some((i) => [-1, 0, 1].some((j) => this.narrowAt(x + i, y, z + j))) ? 2.5 : 0), 7,
      (x, y, z) => Math.hypot(x + 0.5 - owner.position.x, z + 0.5 - owner.position.z) < 0.8);
    if (!s) { this._settleBad = { k: `${x0},${z0}`, at: now }; return; }
    if (this.sandbox && this.sandboxEnd) this.sandboxEnd('отхожу');
    this.log(narrow ? 'стою в проходе - отхожу в сторону' : 'тесно - встаю рядом, а не вплотную');
    this.holdSpot(s, 0);
  }

  /**
   * Враг идёт к хозяину, а хозяин на него не смотрит - сказать (The Last of Us: спутница предупреждает о том, чего игрок не
   * видит). Про одного моба - один раз, не чаще раза в 20 с; говорит только о том, кого бот видит сам.
   */
  warnTick(owner, now) {
    const b = this.bot, W = (this._warned = this._warned || new Map());
    if (!owner || this.mode !== 'follow' || now - (this._warnAt || 0) < 20000 || !this.guard) return;
    const o = owner.position, fx = -Math.sin(owner.yaw), fz = -Math.cos(owner.yaw);
    for (const e of Object.values(b.entities)) {
      if (!e.position || W.has(e.id) || !this.guard.isHostile(e) || Math.abs(e.position.y - o.y) > 4) continue;
      const dx = e.position.x - o.x, dz = e.position.z - o.z, d = Math.hypot(dx, dz); if (d > 12 || d < 0.5) continue;
      const cos = (dx * fx + dz * fz) / d; if (cos > 0.3) continue;   // у него перед глазами - сам видит
      if (this.seesEntity && !this.seesEntity(e)) continue;
      const n = { zombie: 'зомби', skeleton: 'скелет', creeper: 'крипер', spider: 'паук', witch: 'ведьма', drowned: 'утопленник', husk: 'кадавр', stray: 'зимогор', phantom: 'фантом', pillager: 'разбойник', vindicator: 'поборник', slime: 'слизень', blaze: 'ифрит', piglin_brute: 'брутальный пиглин' }[e.name] || 'моб';
      W.set(e.id, now); if (W.size > 60) W.delete(W.keys().next().value);
      this._warnAt = now; if (this.comp) this.comp.barkAt = now;
      try { this.say(`${cos < -0.5 ? 'сзади' : 'сбоку'} ${n}!`, 'local'); } catch {}
      this.log(`предупреждаю хозяина: ${e.name} в ${Math.round(d)} бл. ${cos < -0.5 ? 'сзади' : 'сбоку'}`);
      return;
    }
  }

  // ---------- вместе с хозяином верхом и в лодке
  /** Раз в секунду: хозяин сел в лодку - к нему на свободное место или следом в своей; вышел - выйти и снова следом. */
  escortTick(owner, now) {
    const b = this.bot, E = this._escort;
    if (E && this.mode !== 'ride') { this._escort = null; return; }   // новый приказ
    if (E) return this.escortRide(E, now);
    if (!owner || this.mode !== 'follow' || b.vehicle || this.seat || this._escortBusy || now < (this._escortWait || 0)) return;
    const v = this.rideOf(owner), vn = v && v.name || '';
    if (!v || !(CARRY.test(vn) || HOOF.test(vn))) { this._escortSince = 0; return; }
    this._escortSince = this._escortSince || now; if (now - this._escortSince < 700) return;   // сел по-настоящему, а не задел
    const seats = /boat|raft/.test(vn) ? (/chest/.test(vn) ? 1 : 2) : vn === 'camel' ? 2 : vn === 'happy_ghast' ? 4 : 1;
    const full = (v.passengers || []).length >= seats, name = this.followName, d = v.position.distanceTo(b.entity.position);
    const mate = this.mates ? this.mates().some((t) => t._escortBusy === v.id) : false;   // туда уже садится другой бот
    const water = /boat|raft/.test(vn);
    const ownAt = Object.values(b.entities).filter((e) => e !== v && (water ? /boat|raft/ : HOOF).test(e.name || '') && !(e.passengers || []).length && e.position.distanceTo(b.entity.position) < 10
      && (water || (this.mySteed && this.mySteed(e)))).sort((x, y) => x.position.distanceTo(b.entity.position) - y.position.distanceTo(b.entity.position))[0];
    const ownItem = water && b.inventory.items().some((i) => /(boat|raft)$/.test(i.name));
    const how = !full && !mate && d < 16 ? 'seat' : ownAt || ownItem ? 'own' : '';
    if (!how) { if (!this._escortSaid) { this._escortSaid = 1; this.log(`${name} едет (${vn}), места нет и ехать не на чем - бегу следом`); } return; }
    this._escortSaid = 0; this._escortBusy = how === 'seat' ? v.id : -1;
    const tok = this.token;
    this.log(how === 'seat' ? `${name} в ${vn} - сажусь рядом` : `${name} в ${vn} - следом на своём`);
    (async () => {
      try {
        try { b.pathfinder.setGoal(null); } catch {}
        await this.mount(how === 'seat' ? { who: name } : { own: true, id: ownAt && ownAt.id }, tok);
        if (tok !== this.token) return;
        this.mode = 'ride'; this._escort = { name, own: how === 'own', tok, offAt: 0 };
      } catch (e) {
        if (tok !== this.token) return;
        this._escortWait = Date.now() + 6000; this.log('сесть следом не вышло: ' + String(e.message).slice(0, 80));
        const o = this.player(name); if (o && this.mode === 'follow') b.pathfinder.setGoal(this.followGoal(o), true);
      } finally { this._escortBusy = 0; }
    })();
  }

  escortRide(E, now) {
    const b = this.bot, o = this.player(E.name), ov = this.rideOf(o), same = ov && b.vehicle && ov.id === b.vehicle.id;
    const back = () => { this._escort = null; this._escortWait = Date.now() + 1500; if (E.tok === this.token) this.log(this.follow(E.name)); };
    if (!b.vehicle) { back(); return; }   // высадило
    if (E.own ? o && !ov : !same) { E.offAt = E.offAt || now; } else E.offAt = 0;
    if (E.own) {
      if (o) { if (E.last && flatD(o.position, E.last) > 1) E.dir = { x: (o.position.x - E.last.x) / flatD(o.position, E.last), z: (o.position.z - E.last.z) / flatD(o.position, E.last) }; E.last = o.position.clone(); E.on = 0; }
      const t = E.last, d = t ? Math.hypot(t.x - b.entity.position.x, t.z - b.entity.position.z) : 0;
      if (E.driving || E.leaving) return;
      // уплыл из виду - дальше туда же, куда он шёл, до трёх раз по 24 бл. (скорости равны, отставший на старте его не видит)
      if (!o && t && d < 8) { if (E.dir && E.on < 3) { E.on++; E.last = t.offset(E.dir.x * 24, 0, E.dir.z * 24); } else if (!E.lostAt) E.lostAt = now; else if (now - E.lostAt > 20000) E.offAt = E.offAt || now; return; }
      if (t && d > 6) {
        // к месту в 3 бл. позади него; он плывёт дальше - следующий отрезок
        // до него не подъехать (он спешился у постройки, залез выше) - пешком, а не биться в стену
        if (E.lastD !== undefined && d > E.lastD - 2) E.dull = (E.dull || 0) + 1; else E.dull = 0; E.lastD = d;
        if (E.dull >= 3 && (o && !ov || !o)) { E.leaving = true; this._escortWait = now + 15000; this.log(`до ${E.name} ${HOOF.test(b.vehicle.name || '') ? 'верхом' : 'в лодке'} не добраться - дальше пешком`); this.dismount().catch(() => {}).then(() => sleep(300)).then(() => { if (E.tok === this.token) back(); }); return; }
        const k = (d - 3) / d, x = b.entity.position.x + (t.x - b.entity.position.x) * k, z = b.entity.position.z + (t.z - b.entity.position.z) * k;
        E.driving = true; const how = HOOF.test(b.vehicle.name || '') ? 'верхом' : 'в лодке'; this.log(`следом ${how}: до ${E.name} ${Math.round(d)} бл.`);
        this.drive({ x, z, seconds: 60 }, E.tok).then((r) => this.log(`следом ${how}: ` + r)).catch((e) => { if (E.tok === this.token) this.log(`следом ${how}: ` + String(e.message).slice(0, 80)); }).finally(() => { E.driving = false; });
        return;
      }
    }
    if (E.offAt && now - E.offAt > 900 && !E.leaving) { E.leaving = true; this.log(`${E.name} вышел - выхожу следом`); this.dismount().catch(() => {}).then(() => sleep(300)).then(() => { if (E.tok === this.token) back(); }); }
  }
}

module.exports = { Escort };
