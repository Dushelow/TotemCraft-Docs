// Компаньон без нейросети (22.11, по докладу владельца о Серане из Skyrim и Элизабет из BioShock Infinite): живое
// поведение в паузах делает тело за миллисекунды, а не мозг за 10-30 с. Нейросеть остаётся для разговоров и больших дел.
//
// 0) Спокойствие (23.12, владелец: «бегает всё время, суетится»): хозяин остановился рядом - бот стоит, смотрит на него и
//    ждёт (hostNear, gazePick); занят делом - хозяин, что прошёл мимо, его не тормозит и не отвлекает (escort.js).
// 1) Песочница (sandboxing Сераны): хозяин стоит рядом дольше CALM - бот подходит к
//    «точке возможности» рядом с ним (костёр, верстак, книжные полки, варочная стойка, наковальня, колокол,
//    животное, житель) и занимается ею: смотрит, «работает» рукой, греется, поглядывает на хозяина. Хозяин пошёл -
//    сразу назад следом. Без хозяина и без дел (idle) - то же самое у своих мест, недалеко.
// 2) Внимание (как взгляд Элли): смотрит не по случайной точке, а на интересное - на хозяина (зрительный контакт),
//    куда смотрит хозяин (общее внимание), на звук, на того, кто заговорил, на движение рядом.
// 3) Жесты: хозяин присел два раза - присесть в ответ (приветствие игроков).
// 4) Короткие реплики по шаблонам (бантеры BG3/Fallout): стемнело, дождь, крипер, ранена, деревня. Редко: не
//    чаще раза в 4 мин и только при хозяине рядом; одна тема - не чаще раза в 20 мин.
const { goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');

// [что за блок, чем занята (для журнала и мозга), вес, жест рукой]
const OPP = [
  [/^(campfire|soul_campfire)$/, 'греюсь у костра', 3, false],
  [/^(enchanting_table|lectern|chiseled_bookshelf|bookshelf)$/, 'разглядываю книги', 2, false],
  [/^(brewing_stand|cauldron|water_cauldron)$/, 'смотрю на варочную стойку', 1.5, true],
  [/^(crafting_table|smithing_table|fletching_table|cartography_table|loom|stonecutter|grindstone)$/, 'вожусь у верстака', 1.4, true],
  [/^(anvil|chipped_anvil|damaged_anvil)$/, 'стучу по наковальне', 1, true],
  [/^(furnace|smoker|blast_furnace)$/, 'грею руки у печи', 1.2, false],
  [/^(bell|jukebox|note_block)$/, 'разглядываю колокол', 1, false],
  [/^(flower_pot|potted_.*|poppy|dandelion|cornflower|allium|azure_bluet|oxeye_daisy|lily_of_the_valley|.*_tulip|blue_orchid)$/, 'нюхаю цветы', 0.8, false],
];
const PETS = /^(cat|wolf|parrot|fox|rabbit|sheep|cow|pig|chicken|horse|donkey|llama|axolotl|goat|frog|bee|turtle|allay|camel|armadillo)$/;
const BARKS = {
  ночь: ['темнеет. может, к дому?', 'ночь скоро, мобы полезут', 'солнце садится'],
  дождь: ['о, дождь пошёл', 'дождь... ну отлично'],
  гроза: ['гроза! осторожнее'],
  крипер: ['крипер!', 'осторожно, крипер рядом'],
  ранена: ['ай... мне бы подлечиться', 'больно, надо поесть'],
  деревня: ['о, деревня', 'жители! можно поторговать'],
};
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const CALM = 90000;   // столько рядом со стоящим хозяином просто ждать, без своих занятий

class Companion {
  /** Хозяин, который остановился рядом (1,5+ с в пределах 1,5 бл.): за кем иду или ближайший из своих. Мимо идущий - не он. */
  hostNear(now = Date.now()) {
    const b = this.bot, H = (this._host = this._host || { name: '', pos: null, since: 0 }), me = b.entity.position;
    let who = null, bd = Infinity;
    for (const n of this.followName ? [this.followName] : (this.opts && this.opts.masters) || []) {
      const e = this.player(n); if (!e || !e.position || Math.abs(e.position.y - me.y) > 6) continue;   // на крыше или под ней - тоже рядом
      // по земле, высота отдельно; кто уже был рядом - ещё 2 бл. запаса, чтобы не мигало на границе
      const d = Math.hypot(e.position.x - me.x, e.position.z - me.z), max = (this.followName ? 10 : 8) + (H.pos && H.name === e.username ? 2 : 0);
      if (d < max && d < bd) { bd = d; who = e; }
    }
    if (!who) { H.pos = null; return null; }
    if (!H.pos || H.name !== who.username || who.position.distanceTo(H.pos) > 1.5) { H.name = who.username; H.pos = who.position.clone(); H.since = now; }
    return now - H.since >= 1500 ? who : null;
  }
  /** Свободен и хозяин стоит рядом - ждать его спокойно (первые 5 мин: дальше он, видно, отошёл от компьютера). */
  waitingFor(now = Date.now()) {
    const h = this.hostNear(now); if (!h || now - this._host.since > 300000) return null;
    return /^(follow|idle|hold)$/.test(this.mode) && !this._errandBusy && !this.travelling && !(this.guard && (this.guard.fighting || this.guard.fleeing)) ? h : null;
  }

  /** Раз в секунду (slowTick): хозяин стоит - песочница; жесты; реплики; idle - свои места. */
  companionTick() {
    const b = this.bot;
    if (!b || !b.entity || this.status !== 'online') return;
    const now = Date.now();
    const C = (this.comp = this.comp || { stillSince: now, last: null, spots: [], barkAt: 0, topic: {}, crouchSeen: 0 });
    const owner = this.followName ? this.player(this.followName) : null;
    // хозяин стоит? (сдвинулся меньше чем на 1,5 бл. от места остановки)
    if (owner) {
      if (!C.stop || owner.position.distanceTo(C.stop) > 1.5) { C.stop = owner.position.clone(); C.stillSince = now; }
    } else C.stop = null;
    this.gestureTick(owner, now);
    this.barkTick(owner, now);
    if (this.presenceTick) this.presenceTick(owner, now);
    if (this.moodTick) this.moodTick(owner, now);   // оси настроения и реплики по месту, как у Сераны (mood.js)   // тихий шаг, личное место, помощь, комментарии (presence.js)
    // сидит рядом с хозяином (gestures.js): хозяин встал и пошёл - встать и следом
    // сам присел посидеть дома (life.js «посидеть»): сидеть, пока не время вышло и нет дела; хозяин рядом - как обычно
    if (this.seat && this.seat.chill && !owner) {
      if (Date.now() > this.seat.chill || this.mode !== 'idle' || !b.vehicle) { this.seat.chill = 0; this.standUp().catch(() => {}); }
      return;
    }
    if (this.seat) {
      const up = !owner || now - C.stillSince < 1500 || owner.position.distanceTo(b.entity.position) > 8 || this.mode !== 'follow';
      if (up || !b.vehicle) { this.standUp().then(() => { if (this.mode === 'follow' && owner) try { b.pathfinder.setGoal(this.followGoal(owner), true); } catch {} }).catch(() => {}); }
      return;
    }
    // хозяин сидит (на ступеньке, подушке, у костра) - сесть рядом скоро, без жеребьёвки; жест «сел» мог не
    // засчитаться (бот подходил, был далеко), поэтому смотрим и сами
    if (owner && this.mode === 'follow' && this.sitNear && !this.sandbox && owner.vehicle && !/boat|raft|horse|donkey|mule|camel|pig|strider|llama|ghast|minecart/.test(owner.vehicle.name || '') && owner.position.distanceTo(b.entity.position) < 12) {
      C.ownerSatAt = C.ownerSatAt || now;
      if (now - C.ownerSatAt > 2000 && now - (C.sitTry || 0) > 12000) { C.sitTry = now; this.sitNear(owner.position).catch(() => {}); }
    } else if (owner && !owner.vehicle) C.ownerSatAt = 0;
    // хозяин стоит давно (60+ с) - иногда присесть рядом на ступеньку или подушку, как по РП
    if (owner && this.mode === 'follow' && this.sitNear && !this.sandbox && now - C.stillSince > 60000 && now - (C.sitTry || 0) > 180000 && Math.random() < 0.1) {
      C.sitTry = now; this.sitNear(owner.position).catch(() => {});
    }
    const busy = this.mode === 'task' || this.mode === 'life' || this.mode === 'hold' || this.mode === 'patrol' || this._errandBusy || this.travelling || this.eating || b.isSleeping || b.vehicle
      || (this.guard && (this.guard.fighting || this.guard.fleeing)) || (this.threat && this.threat().level === 'опасно') || b.entity.isInWater;
    // «осторожно» занятиям не мешает: туда попадают мобы в пещерах под ногами и ночь (22.11: в городе у спавна
    // криперы на глубине 30 бл. держали её «насторожённой», и она стояла истуканом); враг рядом и виден - не время
    const foeNear = Object.values(b.entities).some((e) => e.position && e !== b.entity && this.guard && this.guard.isHostile && this.guard.isHostile(e) && e.position.distanceTo(b.entity.position) < 12 && Math.abs(e.position.y - b.entity.position.y) < 5);
    const sb = this.sandbox;
    if (sb) {
      // конец занятия: хозяин пошёл, отошли далеко, пришло дело, время вышло
      const gone = owner && (owner.position.distanceTo(C.stop || owner.position) > 1.5 || now - C.stillSince < 1000 || owner.position.distanceTo(b.entity.position) > 14);
      if (!owner && this.waitingFor(now)) { this.sandboxEnd('хозяин рядом'); return; }   // своё от скуки - бросить, подошёл хозяин
      if (busy || sb.token !== this.token || gone || now > sb.until || (this.mode === 'follow' && !owner)) { this.sandboxEnd(gone ? 'хозяин пошёл' : ''); return; }
      if (sb.phase === 'go' && b.entity.position.distanceTo(sb.spot) < 1.3) { sb.phase = 'at'; this.task = sb.what; if (!sb.hops) this.log('своё: ' + sb.what); }
      if (sb.phase === 'go' && now - sb.at > 12000) { this.sandboxEnd('не дошла'); return; }
      if (sb.phase === 'at') {
        if (this.propOn) this.propOn(sb).catch(() => {});
        if (this.opportunityAct) this.opportunityAct(sb).catch(() => {});
        // смотреть на дело, иногда на хозяина; рукой - у верстака и наковальни
        // осматривается: по очереди на точки интереса, по 2-3 с; иногда на хозяина
        if (sb.looks) {
          if (!sb.lookAt || now - sb.lookAt > 1400 + Math.random() * 1200) { sb.li = (sb.li || 0) + 1; sb.cur = sb.looks[sb.li % sb.looks.length]; sb.lookAt = now; }
          // не стоять столбом: после 2-3 взглядов - пара шагов к другому месту рядом и снова смотреть (22.11: «стоит слишком долго»)
          if (sb.li >= 2 + (sb.hops || 0) * 3 && (sb.hops || 0) < 3 && this.lookSpot) {
            const ns = this.lookSpot(sb.center, sb.spot);
            if (ns) { sb.hops = (sb.hops || 0) + 1; sb.spot = ns; sb.phase = 'go'; sb.at = now; try { b.pathfinder.setGoal(new goals.GoalNear(ns.x, ns.y, ns.z, 0.6)); } catch {} }
          }
        }
        this.lookTarget = owner && Math.random() < 0.15 ? owner.position.offset(0, 1.6, 0) : (sb.looks ? sb.cur : sb.look);
        if (sb.hand && Math.random() < 0.35) { try { b.swingArm('right'); } catch {} }
      }
      return;
    }
    if (busy || foeNear) return;
    // рядом с хозяином - ждать спокойно; занятие (костёр, верстак), только если он стоит давно, и не чаще раза в 3 мин
    // (было: через 4 с ожидания, с переходами с места на место - «всё время суетится», владелец 23.12)
    const ownerStill = owner && this.mode === 'follow' && now - C.stillSince > CALM && now - (C.endAt || 0) > 180000 && owner.position.distanceTo(b.entity.position) < 10;
    const idle = !owner && this.mode === 'idle' && !this.waitingFor(now) && now - (this.lastRunAt || 0) > 15000 && now - (C.endAt || 0) > 8000;
    if (!(ownerStill || idle) || Math.random() > (ownerStill ? 0.1 : 0.2)) return;
    const center = ownerStill ? owner.position : b.entity.position;
    const o = this.findOpportunity(center, ownerStill ? 9 : 10, ownerStill);
    if (o) this.sandboxStart(o, owner);
  }

  /** Точки возможностей рядом с центром: блоки-занятия и животные/жители. Взвешенный случайный выбор, без повторов. */
  findOpportunity(center, r = 9, still = false) {
    const b = this.bot, C = this.comp || { spots: [] }, out = [];
    const recent = (p) => C.spots.some((s) => s.x === p.x && s.y === p.y && s.z === p.z);
    let pts = [];
    try { pts = b.findBlocks({ point: center, matching: (bl) => OPP.some(([re]) => re.test(bl.name)), maxDistance: r, count: 30 }); } catch {}
    for (const p of pts) {
      if (Math.abs(p.y - center.y) > 4 || recent(p)) continue;
      const bl = b.blockAt(p);
      const o = bl && OPP.find(([re]) => re.test(bl.name));
      if (!o) continue;
      if (/campfire/.test(bl.name) && bl.getProperties && bl.getProperties().lit === false) continue;
      const spot = this.standNear(p);
      if (spot) out.push({ w: o[2], what: o[1], hand: o[3], look: p.offset(0.5, 0.6, 0.5), spot, key: p });
    }
    for (const e of Object.values(b.entities)) {
      if (!e.position || e === b.entity || e.position.distanceTo(center) > r) continue;
      if (PETS.test(e.name || '') || e.name === 'villager') {
        const p = e.position.floored();
        if (recent(p)) continue;
        out.push({ w: e.name === 'villager' ? 1 : 1.2, what: e.name === 'villager' ? 'разглядываю жителя' : `смотрю на ${e.name}`, hand: false, look: e.position.offset(0, (e.height || 1) * 0.8, 0), spot: null, ent: e, key: p });
      }
    }
    if (this.moreOpportunities) try { out.push(...this.moreOpportunities(center, r, recent, !!(this.followName && this.player(this.followName)))); } catch {}
    if (still) out.splice(0, out.length, ...out.filter((o) => !o.looks && !o.ent));   // рядом с хозяином - не бродить и не ходить за животными
    if (!out.length) return null;
    let t = Math.random() * out.reduce((s, o) => s + o.w, 0);
    for (const o of out) { t -= o.w; if (t <= 0) return o; }
    return out[0];
  }

  /** Соседнее место для осмотра: 3-6 бл. от прошлого, не дальше 9 от центра (хозяина), безопасное. */
  lookSpot(center, prev) {
    for (let k = 0; k < 14; k++) {
      const a = Math.random() * Math.PI * 2, d = 3 + Math.random() * 3, x = Math.floor(prev.x + Math.cos(a) * d), z = Math.floor(prev.z + Math.sin(a) * d);
      if (Math.hypot(x + 0.5 - center.x, z + 0.5 - center.z) > 9) continue;
      for (const dy of [0, 1, -1]) { const y = Math.floor(prev.y) + dy; if (this.standOk && this.standOk(x, y, z) && !(this.narrowAt && this.narrowAt(x, y, z)) && this.harmlessSpot(x, y, z)) return new Vec3(x + 0.5, y, z + 0.5); }
    }
    return null;
  }

  /** Своё занятие - по эту сторону двери и узкого прохода: бот ходил осматриваться туда-сюда через дверь, у которой стоит
   *  хозяин, и загораживал её (стенд 23.12, комната). Уже стою в проходе - выйти из него можно. */
  sameRoom(spot) {
    if (!this.narrowAt || !this.pathNow) return true;
    const r = this.pathNow(new goals.GoalNear(spot.x, spot.y, spot.z, 0.6), 80); if (r.status !== 'success') return false;
    let out = false;
    for (const n of r.path) { const nar = this.narrowAt(Math.floor(n.x), Math.floor(n.y + 0.01), Math.floor(n.z)); if (nar && out) return false; if (!nar) out = true; }
    return true;
  }

  /** Свободная клетка рядом с блоком (1-2 бл.), где можно стоять. */
  standNear(p) {
    if (!this.standOk) return null;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
      for (const dy of [0, 1, -1]) if (this.standOk(p.x + dx, p.y + dy, p.z + dz) && !(this.narrowAt && this.narrowAt(p.x + dx, p.y + dy, p.z + dz)) && this.harmlessSpot(p.x + dx, p.y + dy, p.z + dz)) return new Vec3(p.x + dx + 0.5, p.y + dy, p.z + dz + 0.5);
    }
    return null;
  }

  /**
   * Встать сюда ничего не сломает и не включит: под ногами не пашня и не механизм, в клетке нет нажимной плиты,
   * растяжки, рельса, урожая; рядом нет датчика скалка (сработает от шагов).
   */
  harmlessSpot(x, y, z) {
    const b = this.bot, at = (dy) => b.blockAt(new Vec3(x, y + dy, z));
    const f = at(0), u = at(-1);
    if (f && /pressure_plate|tripwire|string|rail|redstone|repeater|comparator|lever|button|_crop|wheat|carrots|potatoes|beetroots|sweet_berry|sapling|turtle_egg|sniffer_egg|frogspawn|flower_pot|potted_|candle|sea_pickle/.test(f.name)) return false;
    if (u && /farmland|note_block|observer|piston|target|hopper|dropper|dispenser|sculk_sensor|daylight_detector|tnt|composter|scaffolding/.test(u.name)) return false;
    try { if (b.findBlock({ point: new Vec3(x, y, z), matching: (bl) => /sculk_sensor|calibrated_sculk_sensor/.test(bl.name), maxDistance: 8 })) return false; } catch {}
    // рядом жжётся (костёр, огонь, магма, лава) - не вставать вплотную (22.11: «греюсь у печи» - и горела)
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const dy of [-1, 0]) { const k = b.blockAt(new Vec3(x + dx, y + dy, z + dz)); if (k && /fire|campfire|magma_block|lava/.test(k.name) && !(k.getProperties && k.getProperties().lit === false && /campfire/.test(k.name) && (dx || dz))) return false; }
    return true;
  }

  sandboxStart(o, owner) {
    const b = this.bot, C = this.comp;
    // присесть, прилечь - не когда хозяин только что о чём-то попросил или идёт квест (23.11: хозяин попросил еды,
    // бот дошёл до дома, «присела отдохнуть» и так и сидела)
    const q = this.errand && this.errand();
    if ((o.lay || /присел|присяд|отдохн|прилег|прилёг/.test(o.what || '')) && (Date.now() - (this.ownerAskAt || 0) < 5 * 60000 || (q && /run|stuck|pause/.test(q.state)))) return;
    const spot = o.spot || (o.ent ? o.ent.position.clone() : null);
    if (!spot) return;
    // занятие рядом с хозяином - на его ярусе (±1,5): не уходить в трюм или с палубы вниз (23.11)
    if (owner && owner.position && Math.abs(spot.y - owner.position.y) > 1.5) return;
    if (owner && !o.ent && !this.sameRoom(spot)) return;
    C.spots.push(o.key); if (C.spots.length > 5) C.spots.shift();
    this.sandbox = { phase: 'go', spot, look: o.look, what: o.what, hand: o.hand, token: this.token, at: Date.now(), until: Date.now() + (o.looks ? rnd(14000, 24000) : /костр|рыбач|присела/.test(o.what) ? rnd(14000, 28000) : /верстак|наковальн|печ|варочн/.test(o.what) ? rnd(4000, 8000) : rnd(6000, 12000)), hops: 0, center: (owner ? owner.position : this.bot.entity.position).clone(), ent: o.ent || null, water: o.water || null, chest: o.chest || null, lay: !!o.lay, looks: o.looks || null };
    try { b.pathfinder.setGoal(o.ent ? new goals.GoalFollow(o.ent, 1.5) : new goals.GoalNear(spot.x, spot.y, spot.z, 0.6), !!o.ent); } catch { this.sandbox = null; }
  }

  sandboxEnd(why) {
    const b = this.bot, sb = this.sandbox;
    this.sandbox = null;
    if (this.comp) this.comp.endAt = Date.now();
    if (!sb) return;
    if (this.propOff) this.propOff(sb).catch(() => {});
    if (sb.lay && this.pose) this.poseEnd();
    if (this.task === sb.what) this.task = '';
    if (why) this.log(`закончено: ${sb.what} (${why})`);
    if (sb.token !== this.token) return;   // пришло новое дело - его цель не трогать
    try {
      if (this.mode === 'follow' && this.followName) { const e = this.player(this.followName); if (e) b.pathfinder.setGoal(this.followGoal(e), true); }
      else if (this.mode === 'idle') b.pathfinder.setGoal(null);
    } catch {}
  }

  /** Хозяин присел дважды за 2 с - присесть в ответ. */
  gestureTick(owner, now) {
    const C = this.comp, b = this.bot;
    if (!owner || !this.gestures) return;
    const gs = this.gestures.get(this.followName);
    if (!gs) return;
    const n = gs.crouch.filter((t) => now - t < 2500 && t > C.crouchSeen).length;
    if (n >= 2 && owner.position.distanceTo(b.entity.position) < 10) {
      C.crouchSeen = now;
      this.attend(this.followName, 3000);
      let k = 0;
      const step = () => { try { b.setControlState('sneak', k % 2 === 0); } catch {} if (++k < 4) setTimeout(step, 220); else try { b.setControlState('sneak', false); } catch {} };
      setTimeout(step, 300);
    }
  }

  /** Посмотреть на игрока (заговорил, позвал) на ms миллисекунд - раньше, чем ответит мозг. */
  attend(name, ms = 5000) {
    const e = this.player && this.player(name);
    if (!e) return;
    this.attendUntil = Date.now() + ms;
    this.attendTo = name;
    this.lookTarget = e.position.offset(0, 1.6, 0);
  }

  /**
   * Куда смотреть (раз в секунду вместо случайной точки): кто заговорил; звук; куда смотрит хозяин; движение рядом;
   * хозяин. Возвращает точку или null (оставить как есть).
   */
  gazePick() {
    const b = this.bot, now = Date.now(), me = b.entity.position;
    if ((this.privacyUntil || 0) > now) return null;   // хозяин в сундуке - не подглядывать
    if (this.attendUntil > now) { const e = this.player(this.attendTo); if (e) return e.position.offset(0, 1.6, 0); }
    if (this.sandbox && this.sandbox.phase === 'at') return null;   // занята делом - смотрит на дело
    if (this.heardPrime && now - this.heardPrime.at < 2500 && this.heardPrime.pos) return this.heardPrime.pos.offset ? this.heardPrime.pos.offset(0, 1, 0) : null;
    const host = this.waitingFor(now);
    if (host) return this.calmGaze(host, now);
    const owner = this.followName ? this.player(this.followName) : null, busy = /^(life|patrol)$/.test(this.mode) || this._errandBusy;
    const r = Math.random();
    if (owner && r < 0.25) {
      // общее внимание: куда смотрит хозяин (блок по лучу его взгляда до 16 бл.)
      try {
        const eye = owner.position.offset(0, 1.62, 0), yaw = owner.yaw, pitch = owner.pitch;
        const dir = new Vec3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
        const hit = b.world.raycast(eye, dir, 16);
        if (hit && hit.position) return hit.position.offset(0.5, 0.5, 0.5);
      } catch {}
    }
    if (r < 0.5) {
      // движение рядом: ближайшее живое, что сейчас идёт (не стоит)
      let best = null, bd = 12;
      for (const t of (this.tracks || new Map()).values()) {
        const sp = Math.hypot(t.vx || 0, t.vz || 0);
        if (busy && b.players && b.players[t.name]) continue;   // занят - на прохожих не отвлекаться
        if (sp > 0.6 && t.d < bd && t.name !== (owner && owner.username)) { bd = t.d; best = t; }
      }
      if (best) return best.pos.offset(0, 1.2, 0);
    }
    if (owner) return owner.position.offset(0, 1.6, 0);
    if (r < 0.8) return me.offset(rnd(-8, 8), rnd(0, 3), rnd(-8, 8));
    return null;
  }

  /** Ждёт хозяина: смотрит на него, раз в 9-18 с на пару секунд отводит взгляд - туда, куда смотрит он, или на движение. */
  calmGaze(host, now) {
    const b = this.bot, C = (this._calm = this._calm || { next: 0, until: 0, at: null });
    if (C.at && now < C.until) return C.at;
    C.at = null;
    if (!C.next || now - C.next > 30000) C.next = now + rnd(9000, 18000);
    if (now >= C.next) {
      C.next = now + rnd(9000, 18000); C.until = now + rnd(1500, 2500);
      try {
        const c = Math.cos(host.pitch), hit = b.world.raycast(host.position.offset(0, 1.62, 0), new Vec3(-Math.sin(host.yaw) * c, Math.sin(host.pitch), -Math.cos(host.yaw) * c), 16);
        if (hit && hit.position) C.at = hit.position.offset(0.5, 0.5, 0.5);
      } catch {}
      let bd = 12; for (const t of (this.tracks || new Map()).values()) if (Math.hypot(t.vx || 0, t.vz || 0) > 0.6 && t.d < bd && t.name !== host.username) { bd = t.d; C.at = t.pos.offset(0, 1.2, 0); }
      if (C.at) return C.at;
    }
    return host.position.offset(0, host.crouching ? 1.3 : 1.6, 0);
  }

  /** Короткая реплика по шаблону: редко, только при хозяине рядом. */
  barkTick(owner, now) {
    const b = this.bot, C = this.comp;
    if (!owner || owner.position.distanceTo(b.entity.position) > 16 || now - C.barkAt < 240000) return;
    const say = (topic) => {
      if (now - (C.topic[topic] || 0) < 20 * 60000) return false;
      C.topic[topic] = now; C.barkAt = now;
      try { this.say(pick(BARKS[topic]), 'local'); this.log(`сказано самим (${topic})`); } catch {}
      return true;
    };
    const t = b.time && b.time.timeOfDay, over = /overworld/.test(b.game.dimension || '');
    if (over && t !== undefined) { if (C.prevT !== undefined && C.prevT < 12300 && t >= 12300 && t < 13500 && say('ночь')) { C.prevT = t; return; } C.prevT = t; }
    // дождь - по силе дождя (флаг isRaining через ViaVersion залипает) и только при смене: при входе в игру не «пошёл»
    // (22.11: зашла на сервер - «о, дождь пошёл», а дождя нет)
    const rain = !!(this.precip && this.precip());
    if (C.wasRain === undefined || now - (this.onlineAt || 0) < 20000) C.wasRain = rain;
    else if (rain && !C.wasRain) { C.wasRain = true; if (say((b.thunderState || 0) > 0.3 ? 'гроза' : (this.precip && this.precip() === 'снег') ? 'снег' : 'дождь')) return; }
    else if (!rain) C.wasRain = false;
    if (b.health <= 8 && (C.prevHp || 20) > 8 && say('ранена')) { C.prevHp = b.health; return; }
    C.prevHp = b.health;
    const cr = Object.values(b.entities).find((e) => e.name === 'creeper' && e.position.distanceTo(b.entity.position) < 10 && (!this.seesEntity || this.seesEntity(e)));
    if (cr && say('крипер')) return;
    try {
      const v = this.worldMap && this.worldMap.settlements ? this.worldMap.settlements(this, 64).find((s) => s.inside) : null;
      if (v && /деревн/.test(v.kind || v.name || '') && say('деревня')) return;
    } catch {}
  }
}

module.exports = { Companion, OPP, BARKS };
