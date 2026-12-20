// Транспорт (лодка, лошадь), выбросить всё, дуэль.
// Вынесено из bot.js (21.11.2026, разбивка большого файла): методы подмешиваются в TotemBot, this - тело бота.
const { goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');
const { BUILT } = require('./skills');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);
const isCancel = (e) => e && e.constructor && e.constructor.name === 'Cancelled';
// Вода для лодки: вода, пузырьковый столб, водоросли (kelp, seagrass) и затопленные (waterlogged) блоки без
// коробки - в игре это тоже вода, лодка по ней плывёт. Раньше водоросли считались пустотой: лодка над ними
// «проваливалась» вниз, сервер видел её под водой и через 3 с высаживал (19.12, стенд: «меня выкинуло из лодки»)
const boatWater = (k) => !!k && (/^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/.test(k.name) || k.boundingBox !== 'block' && String((k.getProperties && k.getProperties() || {}).waterlogged) === 'true');
const BP = require('./boatphys');
const RIDE_RE = /boat|raft|^(horse|donkey|mule|camel|pig|strider|llama|skeleton_horse|zombie_horse|minecart|happy_ghast)$/;

const HOOF = /^(horse|donkey|mule|camel|skeleton_horse|zombie_horse|pig|strider)$/;

class Vehicles {
  // --- транспорт: лодка, лошадь и прочее, на чём ездят (раньше команды не было: «не умею садиться в лодку», 15.11)

  /** Сесть: в лодку или на животное рядом; who - к этому игроку (в его лодку, свободное место). */
  async mount(a, tok) {
    const b = this.bot, RIDE = RIDE_RE;
    // сидит на ступеньке или полублоке (GSit: невидимое сиденье) - встать, а не «уже сижу» (22.11: «поставь лодку» -
    // так и сидел на фонарном столбе)
    if (b.vehicle && !RIDE.test(b.vehicle.name || '')) { await this.standUp(); for (let w = 0; w < 15 && b.vehicle; w++) await sleep(100); }
    if (b.vehicle) return 'уже сижу в ' + (b.vehicle.name || 'чём-то');
    const me = b.entity.position;
    // мозг пишет в «who» и ник, и название лодки (22.11: mount(pale_oak_boat) - сел в чужую лодку в стороне)
    let kind = String(a.what || '').toLowerCase();
    if (a.who && !this.player(a.who) && /boat|raft|horse|donkey|mule|camel|pig|strider|llama|лодк|лошад/i.test(a.who)) { kind = kind || String(a.who).toLowerCase(); a = { ...a, who: '' }; }
    let target = null;
    // без ника - сначала лодка хозяина рядом (в которой он сидит или у которой стоит), а не ближайшая к боту
    const owner = !a.who && !a.own && (this.opts.masters || [this.followName]).map((n) => n && this.player(n)).find((e) => e && e.position.distanceTo(me) < 24);
    const who = a.who ? this.player(a.who) : owner && (owner.vehicle || Object.values(b.entities).some((e) => RIDE.test(e.name || '') && e.position.distanceTo(owner.position) < 3)) ? owner : null;
    if (a.own) {   // следом за хозяином на своём (escort.js): эта лодка или лошадь, а нет её - поставить из инвентаря
      target = a.id && b.entities[a.id] || await this.placeBoat(tok);
      if (!target) throw new Error('ехать не на чем');
    } else if (who) {
      target = who.vehicle || Object.values(b.entities).filter((e) => RIDE.test(e.name || '') && e.position.distanceTo(who.position) < 4)
        .sort((x, y) => x.position.distanceTo(who.position) - y.position.distanceTo(who.position))[0];
      if (!target) throw new Error(`${a.who} ни на чём не сидит, и рядом с ним нет лодки`);
    } else {
      target = Object.values(b.entities).filter((e) => RIDE.test(e.name || '') && (!kind || (e.name || '').includes(kind)) && e.position.distanceTo(me) < 24)
        .sort((x, y) => x.position.distanceTo(me) - y.position.distanceTo(me))[0];
      if (!target && (!kind || /boat|raft/.test(kind))) target = await this.placeBoat(tok);
      if (!target) throw new Error(`рядом нет ${kind || 'лодки или животного'}, на что сесть`);
    }
    const seats = /boat|raft/.test(target.name || '') ? (/chest/.test(target.name) ? 1 : 2) : 1;
    if ((target.passengers || []).length >= seats) throw new Error(`в ${target.name} нет места`);
    for (let i = 0; i < 3 && !b.vehicle; i++) {
      this.check(tok);
      // подойти на 2 бл. к месту лодки и остановиться (за лодкой «следом» тело упиралось в неё и толкало - 22.11)
      if (target.position.distanceTo(b.entity.position) > 2.6) {
        try { await this.goto(new goals.GoalNear(target.position.x, target.position.y, target.position.z, 2), tok, 20000); } catch (e) { if (isCancel(e)) throw e; }
      }
      try { b.pathfinder.setGoal(null); b.clearControlStates(); } catch {}
      await sleep(150);
      const d = target.position.distanceTo(b.entity.position.offset(0, 1.6, 0));
      this.busyLook = true;
      let heard = '';
      try { await b.lookAt(target.position.offset(0, (target.height || 0.5) / 2, 0), true); heard = await this.interactEntity(target, () => !!b.vehicle); } finally { this.busyLook = false; }
      if (!b.vehicle) this.log(`в ${target.name} не сел (попытка ${i + 1}, до неё ${d.toFixed(1)} бл.; сервер прислал: ${heard || 'ничего'})`);
    }
    if (!b.vehicle) throw new Error(`не сел в ${target.name}${/horse|donkey|mule|camel/.test(target.name) ? ' (лошадь должна быть приручена и под седлом)' : ''}`);
    if (this.mode !== 'task') this.mode = 'ride';
    // на чём ездил - своё: за хозяином верхом сядет на эту же лошадь, а не на чужую (escort.js)
    if (HOOF.test(b.vehicle && b.vehicle.name || '') && b.vehicle.uuid && this.memory) { try { this.memory.bot(this.opts.name).steed = b.vehicle.uuid; this.memory.save(); } catch {} }
    // за рулём первый седок; игрок садится первым и в лодку, где уже сидит моб (Entity.addPassenger) - моб не рулит (19.12)
    await sleep(150);
    const pl = (b.vehicle && b.vehicle.passengers) || [];
    const driver = !pl.length || pl[0] === b.entity;
    return `сел в ${target.name}${driver ? ' (я за рулём: !drive(x, z))' : ' пассажиром'}`;
  }

  /**
   * Правый клик по существу (лодка, житель) как у клиента игры: присед отпущен, взгляд на середину тела, в тике физики
   * сначала «клик в точку» (interact_at), затем «клик» (interact) - mineflayer шлёт только второе и вне тика, и сервер
   * 26.3 молча не сажал в лодку и не открывал торговлю (22.11: по 3 попытки в 2 бл. - ничего). Возвращает, что
   * сервер прислал в ответ (для журнала), ждёт до 2 с, пока done() не станет true.
   */
  async interactEntity(target, done) {
    const b = this.bot, seen = [];
    const spy = (data, meta) => { if (/passengers|open_window|open_screen|trade_list|mount|entity_link|system_chat|action_bar/.test(meta.name) && seen.length < 8) seen.push(meta.name); };
    b._client.on('packet', spy);
    try {
      if (b.getControlState('sneak')) { b.setControlState('sneak', false); await sleep(150); }
      await new Promise((res) => { this._interactQ = { target, res }; setTimeout(res, 1500); });
      for (let w = 0; w < 20 && !(done && done()); w++) await sleep(100);
    } finally { b._client.removeListener('packet', spy); this._interactQ = null; }
    return seen.join(', ');
  }
  /** Своя ли лошадь: та, на которой бот ездил (номер существа в памяти бота). */
  mySteed(e) { try { return !!(e && e.uuid && this.memory && this.memory.bot(this.opts.name).steed === e.uuid); } catch { return false; } }
  /** Из тика физики (bot.js): отправить клик по существу, если ждёт. */
  interactTick() {
    const q = this._interactQ, b = this.bot;
    if (!q || !b.entity) return;
    this._interactQ = null;
    const t = q.target, hit = { x: 0, y: (t.height || 0.5) / 2, z: 0 };
    try {
      // 26.x: один пакет (рука, точка касания), удар - отдельный пакет; 1.21.11: «клик в точку» и «клик» (стенд 23.11:
      // на 26.1 жители не открывали торговлю - уходил старый формат)
      if (b.registry.version['>=']('26.1')) b._client.write('use_entity', { target: t.id, hand: 'main_hand', location: hit, sneaking: false });
      else {
        b._client.write('use_entity', { target: t.id, mouse: 2, sneaking: false, hand: 0, x: hit.x, y: hit.y, z: hit.z });
        b._client.write('use_entity', { target: t.id, mouse: 0, sneaking: false, hand: 0 });
      }
      b.swingArm('right');
    } catch (e) { this.log('клик по существу: ' + e.message); }
    q.res();
  }

  /**
   * Забрать лодку (выбить: несколько ударов, лодка выпадает предметом, кто в ней - выходит). Только по слову хозяина:
   * обычно в лодки сажают животных и мобов нарочно - перевезти или сохранить, это чужое (22.11, владелец). С игроком в
   * лодке - никогда. Какую: ближайшую к хозяину (он показывает, стоя рядом) или к точке x z.
   */
  async takeBoat(a, tok) {
    const b = this.bot;
    const near = a.x !== undefined ? new Vec3(+a.x, b.entity.position.y, +a.z) : (this.player(a.who) || b.entity).position;
    const boat = Object.values(b.entities).filter((e) => /boat|raft/.test(e.name || '') && e.position.distanceTo(near) < 8)
      .sort((x, y) => x.position.distanceTo(near) - y.position.distanceTo(near))[0];
    if (!boat) throw new Error('рядом нет лодки');
    if ((boat.passengers || []).some((p) => p.type === 'player')) throw new Error('в лодке игрок - не трогаю');
    const who = (boat.passengers || []).map((p) => p.name).join(', ');
    if (boat.position.distanceTo(b.entity.position) > 2.8) { try { await this.goto(new goals.GoalNear(boat.position.x, boat.position.y, boat.position.z, 2), tok, 20000); } catch (e) { if (isCancel(e)) throw e; } }
    for (let i = 0; i < 10 && b.entities[boat.id]; i++) {
      this.check(tok);
      try { await b.lookAt(boat.position.offset(0, 0.3, 0), true); b.attack(boat); } catch {}
      await sleep(300);
    }
    if (b.entities[boat.id]) throw new Error('лодку выбить не вышло');
    await sleep(400);
    try { const it = Object.values(b.entities).find((e) => e.name === 'item' && e.position.distanceTo(boat.position) < 4); if (it) await this.goto(new goals.GoalNear(it.position.x, it.position.y, it.position.z, 0.5), tok, 8000); } catch {}
    return `лодка забрана${who ? ' (в ней были: ' + who + ' - вышли)' : ''}`;
  }

  /** Поставить свою лодку на воду или лёд рядом (как игрок: лодка в руке, правый клик по блоку). */
  async placeBoat(tok) {
    const b = this.bot;
    const it = b.inventory.items().find((i) => /_boat$|_raft$/.test(i.name) && !/chest/.test(i.name)) || b.inventory.items().find((i) => /_boat$|_raft$/.test(i.name));
    if (!it) return null;
    const me = b.entity.position;
    // Лодка шире блока (1,375): у самого берега она задевает берег, и сервер её не ставит (стенд 23.11: целился в воду
    // вплотную к берегу - лодки нет). Место - где вокруг на 1 бл. тоже вода или лёд и сверху пусто; ближе 1,5 бл. - нет.
    const flat = (k) => k && /^(water|ice|packed_ice|blue_ice|frosted_ice)$/.test(k.name);
    const free = (k) => { const up = b.blockAt(k.position.offset(0, 1, 0)); return up && up.boundingBox === 'empty' && !/water/.test(up.name); };
    const roomy = (k) => { for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const n = b.blockAt(k.position.offset(dx, 0, dz)); if (!flat(n) || !free(n)) return false; } return true; };
    const eye = me.offset(0, 1.62, 0);
    const cand = b.findBlocks({ matching: (bl) => flat(bl), maxDistance: 5, count: 80 }).map((p) => b.blockAt(p))
      .filter((k) => free(k) && k.position.offset(0.5, 0.9, 0.5).distanceTo(eye) < 4.3)
      .sort((p, q) => p.position.distanceTo(me) - q.position.distanceTo(me));
    // куда плыть потом известно - ближе к той стороне (вода за спиной бывает другим водоёмом)
    const T = this._boatToward;
    if (T) cand.sort((p, q) => Math.hypot(p.position.x - T.x, p.position.z - T.z) - Math.hypot(q.position.x - T.x, q.position.z - T.z));
    const spot = cand.find((k) => roomy(k) && k.position.offset(0.5, 0, 0.5).distanceTo(me) > 1.5) || cand.find((k) => k.position.offset(0.5, 0, 0.5).distanceTo(me) > 1.5) || cand[0];
    if (!spot) throw new Error('лодку ставить некуда: рядом нет воды или льда');
    this.check(tok);
    await b.equip(it, 'hand');
    this.busyLook = true;
    // Как клиент: взгляд на воду и «использовать предмет» - сервер сам ищет лучом точку на воде или льду и ставит лодку.
    // (mineflayer placeEntity ждёт существо «boat», а с 1.21.2 лодки - «oak_boat», «birch_boat»...: лодка вставала,
    // а бот считал, что не вышло - «Failed to place entity», стенд 23.11)
    const before = new Set(Object.keys(b.entities));
    const isNew = (x) => !before.has(String(x.id)) && /boat|raft/.test(x.name || '') && x.position.distanceTo(spot.position) < 4;
    this.log(`ставлю лодку на ${spot.name} ${spot.position.x} ${spot.position.y} ${spot.position.z} (я у ${Math.floor(me.x)} ${Math.floor(me.y)} ${Math.floor(me.z)}, мест ${cand.length})`);
    let e = null;
    // до трёх раз: толкнули, снесло волной или зависла программа - взгляд ушёл с воды, и сервер лодку не ставил (стенд 20.12)
    for (let k = 0; k < 3 && !e; k++) {
      this.busyLook = true;
      try {
        await b.lookAt(spot.position.offset(0.5, 0.9, 0.5), true);
        await sleep(100);
        await b.lookAt(spot.position.offset(0.5, 0.9, 0.5), true);
        b.activateItem();
      } finally { this.busyLook = false; }
      for (let i = 0; i < 12 && !e; i++) { await sleep(100); e = Object.values(b.entities).find(isNew) || null; }
      this.check(tok);
      if (!e) this.log(`лодка не встала (попытка ${k + 1}): я ${b.entity.position.x.toFixed(1)} ${b.entity.position.y.toFixed(1)} ${b.entity.position.z.toFixed(1)}, взгляд ${(b.entity.yaw * 57.3).toFixed(0)} ${(b.entity.pitch * 57.3).toFixed(0)}, в руке ${b.heldItem && b.heldItem.name}`);
    }
    if (!e) throw new Error('лодка не встала (сервер её не поставил)');
    if (e) this.log(`поставил лодку на ${spot.position.x} ${spot.position.y} ${spot.position.z}`);
    return e || null;
  }

  async dismount() {
    const b = this.bot;
    if (!b.vehicle) return 'я ни на чём не сижу';
    const was = b.vehicle;
    // как игрок: «присесть» во вводе (rideTick шлёт shift), пока сервер не высадит. mineflayer.dismount шлёт прыжок -
    // на 1.21.2+ это не высаживает (стенд 23.11: «не смог слезть», потом бот считал, что всё ещё в лодке, и тонул подо льдом)
    this._wantOff = true;
    if (!this._rideTimer) { try { b._client.write('player_input', { inputs: { forward: false, backward: false, left: false, right: false, jump: false, shift: true, sprint: false } }); } catch {} }
    try { if (was && /boat|raft/.test(was.name || '')) this.autoMark('моя лодка', was.position, { kind: 'моя лодка', one: true, ttl: 3 * 86400000 }); } catch {}
    for (let w = 0; w < 20 && b.vehicle; w++) await sleep(100);
    this._wantOff = false;
    try { b._client.write('player_input', { inputs: { forward: false, backward: false, left: false, right: false, jump: false, shift: false, sprint: false } }); } catch {}
    if (this.mode === 'ride') this.mode = 'idle';
    return b.vehicle ? 'не смог слезть' : 'слез';
  }

  /** Вести лодку или лошадь к точке (x, z). Лошадь идёт по взгляду; лодку поворачивают «влево/вправо». */
  /**
   * Езда (22.11: сел в лодку - и стоит): пока бот на чём-то сидит, физика mineflayer выключена совсем - нет ни сигнала
   * «конец такта» (без него сервер 1.21.2+ не применяет ввод), ни движения лодки. А лодку в Minecraft двигает сам
   * водитель у себя и шлёт серверу её место (vehicle_move). Здесь это сделано как в клиенте (Boat.controlBoat и
   * floatBoat): вперёд +0,04 за такт, поворот ±1° за такт, трение воды 0,9 (лёд 0,98, синий лёд 0,989), стоп у берега.
   * Пассажир шлёт только «конец такта» и ввод.
   */
  vehiclesAttach(bot) {
    bot.on('mount', () => this.rideStart());
    bot.on('dismount', () => this.rideStop());
    // mineflayer снимает бота с лодки, только если лодка исчезла или пришло «-1»; а сервер при высадке (шифт, перенос,
    // смерть лодки рядом) шлёт «у лодки пассажиров: [без тебя]» - и bot.vehicle оставался навсегда (стенд 23.11: после
    // переноса бот «сидел в лодке» под водой, спасение от удушья молчало). Снять самим
    bot._client.on('set_passengers', ({ entityId, passengers }) => {
      try {
        const v = bot.vehicle;
        if (v && v.id === entityId && bot.entity && !passengers.includes(bot.entity.id)) {
          const i = (v.passengers || []).indexOf(bot.entity); if (i >= 0) v.passengers.splice(i, 1);
          bot.entity.vehicle = null; bot.vehicle = null; bot.emit('dismount', v);
        }
        // и для всех остальных: список седоков - ровно тот, что прислал сервер. mineflayer вышедшего не снимал, и хозяин
        // «сидел в лодке» вечно, а место в ней было «занято» (стенд 20.12: вышел на берег - бот остался в лодке)
        const veh = bot.entities[entityId];
        if (veh) { for (const e of Object.values(bot.entities)) if (e !== bot.entity && e.vehicle === veh && !passengers.includes(e.id)) e.vehicle = null; veh.passengers = passengers.map((id) => bot.entities[id]).filter(Boolean); for (const e of veh.passengers) e.vehicle = veh; }
      } catch {}
    });
  }
  rideStart() {
    this.rideStop();
    const b = this.bot;
    this._ride = { yawDeg: null, dRot: 0, vx: 0, vz: 0, t0: Date.now(), done: 0 };
    // Лодкой правит сам водитель: сервер рассылает её место всем (и нам), но с опозданием на пинг. Клиент игры такие
    // поправки для своей лодки не берёт (isControlledByLocalInstance), берёт только отказ сервера (vehicle_move).
    // Бот брал: каждые 0,15 с лодку откатывало назад, а курс - на старый (07.12 стенд: 6 бл./с вместо 8, руль вилял
    // на ±30°). Слушатели ставим здесь, после mineflayer: они возвращают наше место и курс сразу после его записи
    if (!b._tbBoatHold) {
      b._tbBoatHold = true;
      const hold = (pk) => {
        const R = this._ride, v = b.vehicle;
        if (!R || !R.own || !v || pk.entityId !== v.id) return;
        // настоящий перенос (команда, портал) - больше 8 бл. от нашего места: принять
        if (Math.hypot(v.position.x - R.own.x, v.position.z - R.own.z) > 8 || Math.abs(v.position.y - R.own.y) > 8) { R.own = v.position.clone(); R.yawDeg = 180 - (v.yaw || 0) * 180 / Math.PI; R.vx = R.vz = 0; return; }
        v.position.set(R.own.x, R.own.y, R.own.z); if (R.yawDeg !== null) v.yaw = (180 - R.yawDeg) * Math.PI / 180;
      };
      for (const ev of ['sync_entity_position', 'entity_teleport', 'rel_entity_move', 'entity_move_look', 'entity_look']) b._client.on(ev, hold);
      // отказ сервера («лодка двигалась неправильно») - встать, где сказал сервер
      // 3 с над пузырьковым столбом: сервер шлёт лодке событие 71 (вниз, над магмой) или 72 (вверх, песок душ), и клиент
      // сам толкает свою лодку (AbstractBoat.handleBubbleColumnEffect) - иначе бот видел бы другое, чем сервер (19.12)
      b._client.on('entity_status', (pk) => { const R = this._ride, v = b.vehicle; if (R && v && pk.entityId === v.id && (pk.entityStatus === 71 || pk.entityStatus === 72)) R.evt = pk.entityStatus; });
      b._client.on('vehicle_move', (pk) => { const R = this._ride, v = b.vehicle; if (!R || !v) return; const q = v.position, S = R.S; R.corr = (R.corr || 0) + 1; this.log(`езда: сервер вернул на ${pk.x.toFixed(2)} ${pk.y.toFixed(2)} ${pk.z.toFixed(2)}, у нас ${q.x.toFixed(2)} ${q.y.toFixed(2)} ${q.z.toFixed(2)}` + (S ? ` ${S.status} v${Math.hypot(S.vx, S.vz).toFixed(2)} vy${S.vy.toFixed(2)}` : '')); v.position.set(pk.x, pk.y, pk.z); R.own = v.position.clone(); R.vx = R.vz = 0; R.vy = 0; R.hvx = R.hvz = R.hvy = 0; });
    }
    // такты по часам, а не по таймеру: setInterval(50) в Windows отстаёт (стенд: 18-19 тактов в секунду вместо 20,
    // лодка на 5-10% медленнее игрока); отставшие такты догоняем, но не больше 3 за раз
    this._rideTimer = setInterval(() => {
      const R = this._ride; if (!R) return;
      const due = Math.floor((Date.now() - R.t0) / 50);
      if (due - R.done > 3) R.done = due - 3;
      while (this._ride === R && R.done < due) { R.done++; try { this.rideTick(); } catch (e) { this.log('езда: ' + e.message); break; } }
    }, 20);
    this.log('еду: ' + ((b.vehicle && b.vehicle.name) || 'что-то'));
  }
  /**
   * Руль у открытого края (лава, пустота) на льду - решение каждый такт. E - линия дороги: от x0,z0 к x,z, направление nx,nz.
   * Вбок - к линии, вдоль - не быстрее 4 м/с и так, чтобы погасить ход к точке. Возврат: курс, газ, «назад», разгон.
   */
  edgeSteer(R, S, E) {
    const { nx, nz } = E, vx = S.vx, vz = S.vz, v = Math.hypot(vx, vz);
    const off = (S.x - E.x0) * -nz + (S.z - E.z0) * nx, lat = vx * -nz + vz * nx, side = -Math.max(-0.05, Math.min(0.05, off * 0.035));
    // к точке поворота и к цели - сбросить ход заранее (накат и «назад» гасят ~0,007 за такт); проскочила - вернуться
    const rem = (E.x - S.x) * nx + (E.z - S.z) * nz, vg = Math.sign(rem) * Math.min(Math.abs(off) > 0.6 || Math.abs(lat) > 0.06 ? 0.08 : 0.2,   // снесло - сперва на линию
      Math.abs(rem) < 0.3 ? 0 : 0.01 + Math.sqrt(0.007 * Math.max(0, Math.abs(rem) - 0.3)));
    const al = vx * nx + vz * nz, dl = vg - al, deg = (hx, hz) => 180 - Math.atan2(-hx, -hz) * 180 / Math.PI;
    // почти стоит в стороне от линии - сперва вернуться на неё (нос поперёк, тихий ход), и только потом дальше; с
    // запоминанием: без него «к линии» и «назад» спорили, лодка качалась у края и сползала
    const key = [E.x, E.z, E.x0, E.z0].join(); if (R.edgeKey !== key) { R.edgeKey = key; R.toLine = false; }
    if (Math.abs(al) < 0.015 && v < 0.05 && Math.abs(off) > 0.6) R.toLine = true; else if (Math.abs(off) < 0.25) R.toLine = false;
    if (R.toLine) {
      const to = -Math.sign(off), lv = lat * to, need = Math.min(0.06, 0.015 + Math.abs(off) * 0.02);
      return { deg: deg(-nz * to, nx * to), go: lv < need - 0.02, back: lv > need + 0.02, push: false };
    }
    // нос - вдоль дороги, наклон к линии не больше 50° (поперёк - секунду разворачиваться, за неё сносит за край); лишний
    // ход и проскок - «назад», без разворота, как игрок (20.12, дорога без стен: 84 из 100 с разворотами). Перед углом и
    // целью сперва погасить ход: наклон носа с «вперёд» только разгонял бы за край
    const ds = Math.abs(rem) < 4 && dl < -0.02 && Math.abs(lat) < 0.08 && Math.abs(off) < 1.1 ? 0 : side - lat;
    const t90 = dl < -0.06, lim = t90 ? 1.4 : 0.87, an = Math.abs(ds) > 0.012 ? Math.max(-lim, Math.min(lim, Math.atan2(ds, t90 ? 0.01 : 0.05))) : 0, ca = Math.cos(an), sa = Math.sin(an);
    const go = dl > 0.03 || Math.abs(ds) > 0.02;
    return { deg: deg(nx * ca - nz * sa, nz * ca + nx * sa), go, back: !go && dl < -0.004 && Math.abs(an) < 0.6, push: dl > 0.05 && Math.abs(an) < 0.25 };
  }
  rideStop() { if (this._rideTimer) clearInterval(this._rideTimer); this._rideTimer = null; this._ride = null; }
  rideTick() {
    const b = this.bot, v = b && b.vehicle, R = this._ride;
    if (!b || !v || !R) { this.rideStop(); return; }
    R.n = (R.n || 0) + 1;
    b.entity.position.set(v.position.x, v.position.y + 0.2, v.position.z);   // тело там же, где лодка: иначе бот считал себя на берегу, где сел
    if (R.n % 2 && this.ridersTick) this.ridersTick();   // физики тела в седле нет - места других седоков держим отсюда
    const c = (k) => !!b.getControlState(k);
    const ps = v.passengers || [];
    const driver = /boat|raft/.test(v.name || '') && (!ps.length || ps[0] === b.entity);
    // верхом (лошадь, осёл, мул, верблюд, свинья, страйдер): правит первый седок - движение считает клиент (mechanics.js)
    const rider = !driver && /horse|donkey|mule|camel|^pig$|strider|llama/.test(v.name || '') && ps[0] === b.entity;
    // shift - слезть (с 1.21.2 сервер высаживает по «присесть» во вводе, а не по прыжку, как шлёт mineflayer.dismount)
    R.inp = null;
    if (driver) {
      if (R.yawDeg === null) R.yawDeg = 180 - (v.yaw || 0) * 180 / Math.PI;   // mineflayer: yaw = рад(180 - градусы игры)
      // 19.12: такт лодки как в клиенте игры 26.3 (boatphys.js): вода, лёд, земля, слизь, течение, пузырьки, гейзер,
      // столкновения по форме блоков (кувшинка, полублок), высота на воде 0,52 (было 0,9 - лодка висела над водой, цепляла
      // кувшинки и потолок тоннеля)
      const p = v.position, V = p.constructor;
      if (!R.S) R.S = BP.newState(p.x, p.y, p.z, R.yawDeg);
      const S = R.S;
      // в лодке приказ «идти» (pathfinder) не действует: после бегства от лавы он оставался, тело жало «вперёд», и лодка
      // сама уезжала с площадки (стенд 20.12)
      if (!this._driving && b.pathfinder && b.pathfinder.isMoving && b.pathfinder.isMoving()) { try { b.pathfinder.setGoal(null); } catch {} b.clearControlStates(); }
      S.x = p.x; S.y = p.y; S.z = p.z; S.vx = R.vx; S.vz = R.vz; S.vy = R.vy || 0; S.yaw = R.yawDeg; S.dRot = R.dRot;
      const inp = { forward: c('forward'), back: c('back'), left: c('left'), right: c('right') };
      // руль ведёт drive через цель курса (this._boatAim): решение каждый такт лодки. Лодка докручивает по инерции
      // dRot·f/(1-f) - на воде 9 своих поворотов, на льду 49, на синем 90: одно нажатие на льду = ~50° поворота, а
      // решение раз в 1-2 такта из drive раскручивало лодку на сотни градусов (стенд 19.12, ледяная дорога). Здесь -
      // как игрок: скорость поворота под нужный угол, лишнее гасит встречное нажатие в следующий такт
      const A = this._boatAim;
      if (A && this._driving) {
        const f = Math.min(Math.max(S.fr || 0.9, 0.05), 0.995);
        let back = false, push = false; const E = A.edge ? this.edgeSteer(R, S, A.edge) : null;
        if (E) { A.deg = E.deg; A.go = E.go; back = E.back; push = E.push; }
        if (!A.stop) R.stopNose = null;
        if (A.stop) {
          // остановиться на льду, как игрок: медленно едет носом вперёд - «назад» (-0,005 за такт); быстро или кормой -
          // нос против хода и «вперёд» (-0,04). Руль без «назад» сам толкает лодку на 0,005 - на синем льду так не встать
          const sp = Math.hypot(S.vx, S.vz), dirv = Math.atan2(-S.vx, S.vz) * 180 / Math.PI; let a = ((dirv - S.yaw) % 360 + 540) % 360 - 180;
          // каким концом тормозить - запомнить: едет ровно боком - решение менялось каждый такт, руль дрожал, 10 с катилась (затор 20.12)
          const nose = Math.abs(a) <= (R.stopNose === true ? 110 : R.stopNose === false ? 70 : 90); R.stopNose = nose;
          if (sp < 0.004) { A.deg = S.yaw; A.go = false; }
          else if (nose && sp <= 0.18) { A.deg = dirv; A.go = false; back = true; }
          else { A.deg = dirv + 180; A.go = Math.abs(a) > 140 && sp > 0.02; }
        }
        let need = A.deg - S.yaw; need = ((need % 360) + 540) % 360 - 180;
        // скорость поворота, с которой ещё успеем погасить вращение к нужному курсу: разгон и торможение по 1° за такт
        // -> sqrt(2·угол) (с запасом 0,8); на льду не больше 15° за такт (разворот для торможения ~1 с), на воде предел сам 10
        const rmax = f > 0.9 ? 15 : 10, rd = Math.sign(need) * Math.min(rmax, Math.sqrt(1.6 * Math.abs(need)));
        let best = 0, bd = Infinity;
        for (const u of [-1, 0, 1]) { const dd = Math.abs(S.dRot * f + u - rd); if (dd < bd - 1e-9) { bd = dd; best = u; } }
        inp.left = best < 0; inp.right = best > 0; inp.forward = !!A.go; inp.back = back;
        if (E && Math.abs(need) > 14) inp.forward = false;
        // руль без газа сам толкает лодку по носу (0,005 за такт - на льду 2-3 бл. сползания за разворот): у края поворачивать,
        // придерживая «назад», пока лодку несёт по носу
        if (E && !push && !inp.forward && inp.left !== inp.right) { const yr = S.yaw * Math.PI / 180; inp.back = S.vx * Math.sin(-yr) + S.vz * Math.cos(yr) > 0; }
        // «вперёд» - только если после этого такта лодка ещё успеет докатиться и встать у цели: путь накатом v·f/(1-f),
        // на льду один такт газа добавляет 2 бл. наката (стенд 19.12: решение в drive раз в 1-2 такта пролетало цель на 9 бл.)
        if (inp.forward && A.tx !== undefined && !A.brake) {
          const dist = Math.hypot(A.tx - S.x, A.tz - S.z), cf = f / (1 - f), sp = Math.hypot(S.vx, S.vz);
          const roll = (sp * f - (A.vEnd || 0)) * cf, left = dist + (A.after || 0);
          // последний отрезок: накатом встанет дальше 3 бл. от цели, а с одним нажатием - не дальше 1 бл. за ней: нажать
          // (стенд 19.12: на синем льду нажатие = 3,6 бл. наката, в 5 бл. от цели газ был запрещён, а «приплыла» - с 3,5: стояла)
          const last = !A.vEnd && !A.after && left - roll > 3 && roll + 0.04 * cf <= left + 1;
          if (!last && roll + 0.04 * cf > left - (A.slack === undefined ? 2 : A.slack)) inp.forward = false;
        }
      }
      // стоит над пузырьковым столбом и никуда не едет (0,3 с) - через 3 с сервер подбросит лодку или утянет (над магмой ещё и
      // высадит): отплыть с него, как сделал бы игрок
      if (S.aboveCol && !this._driving && !inp.forward && !inp.back) { R.colT = (R.colT || 0) + 1; if (R.colT > 6) R.autoFwd = 30; } else R.colT = 0;
      // съехала со столба - газ отпустить: раньше жала 14 тактов подряд и уплывала от цели на 10 бл. (пруд, 19.12)
      if (R.autoFwd > 0) { if (!S.aboveCol || this._driving) R.autoFwd = 0; else { R.autoFwd--; inp.forward = true; } }
      R.inp = inp;
      const evt = R.evt; R.evt = 0;
      BP.step(S, inp, (x, y, z) => b.blockAt(new V(x, y, z), false), evt, BP.solidEnts(b, p, 4));
      p.x = S.x; p.y = S.y; p.z = S.z;
      R.vx = S.vx; R.vz = S.vz; R.vy = S.vy; R.yawDeg = S.yaw; R.dRot = S.dRot;
      // упёрлась: столкновение вбок и почти не сдвинулась (скольжение вдоль стены тоннеля - не «упёрлась»)
      // (только с газом: разворот на месте у борта - не «упёрлась», 19.12 бассейн у стенки)
      if (inp.forward && (S.hx || S.hz) && S.moved < 0.03) { if (!R.blockedAt && S.hit) this.log(`лодка упёрлась: ${S.hit.name} ${S.hit.x} ${S.hit.y} ${S.hit.z}, лодка ${S.x.toFixed(2)} ${S.y.toFixed(2)} ${S.z.toFixed(2)}`); R.blockedAt = R.blockedAt || Date.now(); } else R.blockedAt = 0;
      v.yaw = (180 - R.yawDeg) * Math.PI / 180;
      R.own = p.clone();
      b._client.write('vehicle_move', { x: p.x, y: p.y, z: p.z, yaw: R.yawDeg, pitch: 0, onGround: !!S.onGround });
      try { b._client.write('steer_boat', { leftPaddle: S.paddle[0], rightPaddle: S.paddle[1] }); } catch {}
    }
    // ввод - серверу (у водителя лодки - те клавиши, что реально жал такт, включая руль из drive)
    { const I = R.inp || { forward: c('forward'), back: c('back'), left: c('left'), right: c('right') };
      try { b._client.write('player_input', { inputs: { forward: !!I.forward, backward: !!I.back, left: !!I.left, right: !!I.right, jump: false, shift: !!this._wantOff || c('sneak'), sprint: false } }); } catch {} }   // присед = встать с сиденья GSit (standUp)
    // взгляд седока - серверу (пока сидит, физика mineflayer молчит и поворот не уходил): вагонетка толкается «вперёд»
    // туда, куда смотрит игрок (стенд 23.11: смотрел вдоль рельсов, а сервер считал по старому взгляду - стояла)
    if (!driver && !rider) {
      const ny = 180 - b.entity.yaw * 180 / Math.PI, np = -b.entity.pitch * 180 / Math.PI;
      if (R.lookYaw === undefined || Math.abs(ny - R.lookYaw) > 0.5 || Math.abs(np - R.lookPitch) > 0.5) { R.lookYaw = ny; R.lookPitch = np; try { b._client.write('look', { yaw: ny, pitch: np, onGround: false, flags: { onGround: false, hasHorizontalCollision: false } }); } catch {} }
    }
    if (rider && this.horseTick) { try { this.horseTick(v, c); } catch (e) { if (!this._horseErr) { this._horseErr = 1; this.log('верхом: ' + e.message); } } }
    try { b._client.write('tick_end', {}); } catch {}
  }

  /**
   * Впереди по курсу лодки (до 6 бл.): первая преграда - { d, k } или { d, drop: 'лава' } (обрыв, под которым нет ни
   * воды, ни твёрдого в 24 бл., или лава/огонь). Преграда - блок с формой на высоте лодки (0,56) или на уровне глаз
   * седока (~1,45 над лодкой): в игре лодку держит только её коробка, а голова в блоке задыхается (19.12: раньше бралось
   * 2,4 бл. вверх целыми клетками - в ледяном тоннеле высотой 2 лодка «упиралась» в потолок). Кувшинка не преграда:
   * лодка её ломает, как в игре.
   */
  boatAhead(yaw) {
    const b = this.bot, v = b.vehicle ? b.vehicle.position : b.entity.position, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rows = [...new Set([Math.floor(v.y + 0.01), Math.floor(v.y + 0.5), Math.floor(v.y + 1.45)])];
    for (let t = 1; t <= 6; t += 0.5) {
      const x = Math.floor(v.x + fx * t), z = Math.floor(v.z + fz * t);
      for (const yy of rows) {
        const k = b.blockAt(new Vec3(x, yy, z), false);
        if (!k || k.boundingBox !== 'block' || k.name === 'lily_pad') continue;
        // форма блока должна заходить в высоту лодки или глаз (полублок внизу клетки под лодкой на льду - не преграда)
        const lo = v.y + 0.01, hi = v.y + 1.45;
        if ((k.shapes || [[0, 0, 0, 1, 1, 1]]).some((s) => yy + s[1] < hi && yy + s[4] > lo)) return { d: t, k };
      }
      // опора под лодкой: вода, лёд, твёрдое на её уровне; нет - что внизу
      const fl = b.blockAt(new Vec3(x, Math.floor(v.y - 0.05), z), false);
      if (fl && (boatWater(fl) || fl.boundingBox === 'block')) continue;
      let what = 'пустота';
      for (let dy = 1; dy <= 24; dy++) {
        const q = b.blockAt(new Vec3(x, Math.floor(v.y - 0.05) - dy, z), false); if (!q) break;
        if (/lava|fire|magma/.test(q.name)) { what = 'лава'; break; }
        if (boatWater(q) || q.boundingBox === 'block') { what = ''; break; }
      }
      if (what) return { d: t, drop: what };
    }
    return null;
  }
  /** Чем назвать преграду: постройка (корабль, причал) или берег. */
  obstacleName(k) {
    if (!k) return 'берег или стену';
    if (/_planks$|_log$|_wood$|_stairs$|_slab$|_fence|_wall$|wool|_door$|trapdoor|glass|bricks?$|terracotta|concrete|barrel|chest/.test(k.name)) {
      // много дерева и досок рядом над водой - корабль
      const b = this.bot, wood = b.findBlocks({ point: k.position, matching: (bl) => /_planks$|_log$|_stairs$|_slab$/.test(bl.name), maxDistance: 8, count: 60 }).length;
      return wood >= 40 ? 'корабль' : 'постройку';
    }
    return 'берег';
  }
  /**
   * Где лодке можно стоять: не над пузырьковым столбом (через 3 с сервер подбросит лодку или утянет вниз и высадит над
   * магмой) и не над гейзером (извергается раз в 15-60 с и подбрасывает). Точка цели над таким - ближайшая спокойная
   * вода в 4 бл. (19.12, проверка механик лодки).
   */
  boatRestSpot(x, z, y) {
    const b = this.bot, w = new BP.World((xx, yy, zz) => b.blockAt(new Vec3(xx, yy, zz), false));
    const yy = Math.floor(y);
    const calm = (cx, cz) => {
      for (let ix = Math.floor(cx - 0.69); ix <= Math.floor(cx + 0.69); ix++) for (let iz = Math.floor(cz - 0.69); iz <= Math.floor(cz + 0.69); iz++) {
        const k = w.at(ix, yy, iz); if (k && k.name === 'bubble_column') return false;
      }
      return !BP.geysersUnder(w, cx - 1.7, cx + 1.7, cz - 1.7, cz + 1.7, yy + 1, 8).length;
    };
    if (calm(x, z)) return null;
    for (let r = 1; r <= 4; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const cx = Math.floor(x) + dx + 0.5, cz = Math.floor(z) + dz + 0.5, k = w.at(Math.floor(cx), yy, Math.floor(cz));
      if (k && (boatWater(k) || /ice/.test(k.name) || k.name === 'air') && calm(cx, cz)) return { x: cx, z: cz };
    }
    return null;
  }

  async drive(a, tok) {
    const b = this.bot;
    if (!b.vehicle) throw new Error('я ни на чём не сижу - сначала !boardBoat');
    if (!RIDE_RE.test(b.vehicle.name || '')) throw new Error('сижу не в лодке и не на лошади (на сиденье) - сначала !boardBoat');
    // рулит тот, кто сел первым (так в игре): пассажир править не может (22.11: Loki сел к хозяину и «плыл» на месте)
    const ps = b.vehicle.passengers || [];
    if (ps.length && ps[0] !== b.entity) { const d = ps[0]; throw new Error(`рулит ${d.username || d.name || 'другой'}: я пассажир, править не могу - пусть рулит он, или он пересядет, и я сяду первым`); }
    let x = +a.x, z = +a.z;
    if (!isFinite(x) || !isFinite(z)) throw new Error('куда? нужны x и z');
    const boat = /boat|raft/.test(b.vehicle.name || '');
    if (!boat && HOOF.test(b.vehicle.name || '')) return this.hoofDrive(a, tok);
    if (boat && !a._leg) { const r = this.boatRestSpot(x, z, b.vehicle.position.y); if (r) { this.log(`цель над пузырьками или гейзером - встану рядом: ${r.x} ${r.z}`); x = r.x; z = r.z; } }
    // по прямой - суша (остров, мыс, берег реки с поворотом, стена ледяной дороги) или гейзер: путь по воде и льду,
    // плыть по точкам поворота
    if (boat && !a._leg && this.waterRoute) {
      const vp = b.vehicle.position.clone(), land0 = this.boatLine(vp, { x, z }, { t0: 0, side: 0.68 }) === null;
      // прямая свешивает борт за край дороги - сперва путь по середине
      const ls = this.boatLevels(); ls.strict = true; const land = land0 || this.boatLine(vp, { x, z }, { t0: 0, side: 0.68, lev: ls }) === null && !!(this._lineBreak && this._lineBreak.drop);
      // на пути чужая лодка или моб (твёрдые для лодки) - объехать; негде (узкая ледяная дорога) - ехать прямо и
      // раздвигать, как игрок
      const lv = this.boatLevels(true), busy = this.boatLine(vp, { x, z }, { t0: 0, side: 0.68, lev: lv }) === null;
      const round = busy ? this.waterRoute(vp, { x, z }, lv) : null;
      if (busy && !land && round) this.log('на пути чужая лодка или моб - объезжаю');
      if (land || round) {
        const route = round || this.waterRoute(vp, { x, z });
        if (route && route.length) {
          if (land0) this.log(`по прямой суша - плыву в обход: ${route.length} точек`);
          // точка на прямой (дальше в ту же сторону) - проезжать на ходу; скорость - такая, чтобы успеть сбросить её до
          // следующего поворота (10 м/с) или до цели (стоп): _after - сколько ещё прямой за точкой (19.12, лёд: на прямой
          // разгонялась до 25 м/с и пролетала цель)
          // последняя точка обхода - в 2,5 бл. от цели, обычно лишняя; но если от предыдущей к цели не чисто (угол дороги) - нужна
          const pre = route.length > 1 ? route[route.length - 2] : vp, keep = this.boatLine({ x: pre.x, y: vp.y, z: pre.z }, { x, z }, { t0: 0, end: 0, side: 0.68, lev: ls }) === null;
          const pts = [{ x: vp.x, z: vp.z }, ...(keep ? route : route.slice(0, -1)), { x, z }];
          const dirOf = (p0, p1) => Math.atan2(p1.z - p0.z, p1.x - p0.x);
          const turnAt = (i) => i >= pts.length - 1 ? Math.PI : Math.abs(((dirOf(pts[i], pts[i + 1]) - dirOf(pts[i - 1], pts[i])) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
          for (let i = 1; i < pts.length - 1; i++) {
            let after = 0, j = i;
            while (j < pts.length - 1 && turnAt(j) < 0.35) { after += Math.hypot(pts[j + 1].x - pts[j].x, pts[j + 1].z - pts[j].z); j++; }
            // лёд - скорость перед поворотом 10 м/с; вода - 3 м/с, накат вынесет на ~1,3 бл. (тесный проход между льдинами)
            const vSlow = j >= pts.length - 1 ? 0 : this._ride && this._ride.S && this._ride.S.fr > 0.9 ? 0.5 : 0.15;
            const r0 = await this.drive({ x: pts[i].x, z: pts[i].z, _leg: true, _from: pts[i - 1], _next: pts[i + 1], _after: after, _vEnd: vSlow, seconds: 60 }, tok); 
            // упёрлась по дороге (намёрз лёд, подвинулась чужая лодка) - путь заново с этого места
            if (/снесло/.test(r0) && (a._off || 0) < 12) return await this.drive({ ...a, x, z, _off: (a._off || 0) + 1 }, tok);
            if (/упёрлась/.test(r0) && (a._retry || 0) < 5) return await this.drive({ ...a, x, z, _retry: (a._retry || 0) + 1, _blk: r0 }, tok);
            if (/упёрлась|обрыв/.test(r0)) return r0;
          }
        } else if (!route && this.boatLine(vp, { x, z }, { t0: 0, end: 0, side: 0.68 }) === null && this._lineBreak && this._lineBreak.drop) {
          // пути нет, а на прямой - обрыв: не ехать совсем. 20.12 стенд: «напрямик, сколько выйдет» разгоняло лодку по льду
          // до 18 м/с, обрыв видно за 6 бл. - на льду не остановиться, лодка падала в лаву
          const br = this._lineBreak; b.clearControlStates(); this._driving = true;
          try { for (let i = 0; i < 160 && this._ride && Math.hypot(this._ride.vx, this._ride.vz) > 0.01; i++) { this.check(tok); this._boatAim = { deg: this._ride.yawDeg || 0, go: false, stop: true }; await sleep(50); } } finally { this._driving = false; this._boatAim = null; }
          return `впереди обрыв (${br.drop}) в ${Math.round(br.t)} бл. - в лодке туда не доехать (${Math.round(Math.hypot(x - vp.x, z - vp.z))} бл. до точки)`;
        } else if (!route && a._blk) return a._blk;
        else if (!route) this.log('по воде к цели не доплыть - плыву напрямик, сколько выйдет');
      }
    }
    const until = Date.now() + Math.min(600, +a.seconds || 180) * 1000;
    let flip = 1, lastErr = null, errAt = Date.now(), calmSince = 0, offAt = 0, stillAt = 0, nudge = 0, nearAt = 0;
    const line0 = a._from || a._line || { x: b.vehicle.position.x, z: b.vehicle.position.z };   // откуда едет: у края дороги держаться линии
    if (this._ride) this._ride.blockedAt = 0;   // новая попытка - отметка «упёрлась» от прежней не в счёт
    this.busyLook = true; this._driving = true; this._edgeNear = false;
    try {
      while (Date.now() < until) {
        this.check(tok);
        if (!b.vehicle) throw new Error('меня выкинуло из ' + (boat ? 'лодки' : 'седла'));
        const v = b.vehicle.position, d = Math.hypot(x - v.x, z - v.z);
        const R = this._ride, S = boat && R && R.S;
        const fr = S ? S.fr : 0.9, vx = R ? R.vx : 0, vz = R ? R.vz : 0, vNow = Math.hypot(vx, vz);
        // сколько лодка прокатится, если отпустить «вперёд»: скорость·f/(1-f) (вода 0,9 - ~3,5 бл., лёд 0,98 - до 100)
        // промежуточная точка пути (поворот дороги, обход острова) - проезжать на ходу, не быстрее vEnd (10 м/с): у
        // каждой точки вставала намертво, по льду с поворотом 45-60 с вместо 15 (стенд 19.12)
        const vEnd = a._leg ? (a._vEnd !== undefined ? a._vEnd : 0.5) : 0, after = a._after || 0;
        const roll = Math.max(0, vNow - vEnd) * BP.coastFactor(fr);
        // точка пути пройдена: ближе 3 бл. или уже за ней по ходу отрезка (на скорости окно «ближе 3» проскакивает)
        // на воде поворачивать к следующей точке, как только туда чисто с учётом наката (лодку ещё несёт v·f/(1-f), до
        // 3,6 бл.) - иначе срезала угол об лёд; снесло (толчок, течение) и к точке уже не чисто - путь заново
        const tight = a._leg && !a._open && boat && fr <= 0.9;
        if (tight) {
          const cf = BP.coastFactor(fr), st = { x: v.x + vx * cf, y: v.y, z: v.z + vz * cf }, lev = this.boatLevels();
          if (d < 0.8 || a._next && this.boatLine(v, st, { t0: 0, end: 0, lev }) !== null && this.boatLine(st, a._next, { t0: 0, end: 0.5, side: 0.8, lev }) !== null) break;
          if (this.boatLine(v, { x, z }, { t0: 0, end: 0.5, side: 0.68, lev }) === null) { if (!offAt) offAt = Date.now(); else if (Date.now() - offAt > 400) return 'снесло с пути'; } else offAt = 0;
        } else if (boat && !a._leg && (fr <= 0.9 || vNow < 0.12) && d > 4 && (a._off || 0) < 12) {   // и на льду, когда почти встала: снесло за угол - 8 с дрейфовала (19.12)
          if (this.boatLine(v, { x, z }, { t0: 0, side: 0.68 }) === null) { if (!offAt) offAt = Date.now(); else if (Date.now() - offAt > 400) return await this.drive({ ...a, x, z, _off: (a._off || 0) + 1 }, tok); } else offAt = 0;
        }
        if (a._leg && this._edgeNear && boat && fr > 0.9) { if (d < 1 && vNow < 0.025) break; }   // у края: сперва погасить ход (0,08 = ещё 4 бл. наката), потом поворачивать
        else if (a._leg && (d < 3 && !tight && (!boat || d < 1 || !a._next || this.boatLine(v, a._next, { t0: 0, end: 0.5, side: 0.68 }) !== null) || a._from && ((v.x - x) * (x - a._from.x) + (v.z - z) * (z - a._from.z)) > 0 && d < 6)) break;
        // у цели: где встанет накатом - над столбом или гейзером? Тогда не «приплыла», а подрулить к тихой точке цели
        // (пруд 19.12: встала в 1,5 бл. от неё, снесло на столб)
        const cfr = BP.coastFactor(fr), offCalm = boat && !a._leg && d < 6 && d > 0.6 && S && !!this.boatRestSpot(v.x + vx * cfr, v.z + vz * cfr, v.y);
        if (offCalm) nearAt = nearAt || Date.now();
        const creep = offCalm && Date.now() - nearAt < 12000;
        // у цели (и пока не отъехала дальше 6 бл. - иначе на льду руль снова «ехал к цели» и раскручивал лодку)
        // над пузырьковым столбом не останавливаться: через 3 с сервер подбросит или утянет лодку - плыть дальше к точке
        if (!a._leg && (d < 3 && !(this._edgeNear && vNow > 0.04) || calmSince && d < 6) && !(S && S.aboveCol) && !creep) {
          // у цели: на скользком дождаться остановки и погасить вращение (иначе укатится и докрутит сотни градусов)
          const still = fr > 0.9 ? roll < 0.8 && Math.abs(R ? R.dRot : 0) < 0.5 : roll < 1.5 && Math.abs(R ? R.dRot : 0) < 1.5;
          if (!boat || still || (calmSince && Date.now() - calmSince > 8000)) {
            if (!boat || d <= 3.5) break;
            if (nudge >= 8) { b.clearControlStates(); return `остановилась в ${Math.round(d)} бл. от цели - ближе не подъехать`; }   // было «доплыл» и за 5,6 бл. (затор 20.12)
            // остановилась, но дальше 3,5 бл. (проскользила) - подъехать ещё. Сразу дальше, к рулю: раньше тут же снова
            // включалось «стою», и все попытки сгорали за полсекунды (затор 20.12)
            nudge++; calmSince = 0;
            this._boatAim = null; await sleep(50); continue;
          }
          calmSince = calmSince || Date.now();
          // ждём, пока докатится: на скользком ещё едет - нос против хода и «вперёд» (торможение), иначе курс держать
          // (гасить вращение). 19.12 синий лёд: «доплыл» и укатился на 7-10 бл.
          if (S) {
            this._boatAim = { deg: S.yaw, go: false, stop: fr > 0.9 };   // на скользком остановку ведёт такт лодки
            await sleep(50); continue;
          }
        }
        // стоит на месте 2 с, а цель далеко (преграда перед носом, газ отпущен) - то же, что упёрлась
        if (boat && R && vNow < 0.03) { if (!stillAt) stillAt = Date.now(); else if (Date.now() - stillAt > 2000 && !R.blockedAt) R.blockedAt = Date.now() - 1501; } else stillAt = 0;
        // упёрлись (берег, борт) и стоим 1,5 с - дальше не жать: выйти, сказать, где
        if (R && R.blockedAt && Date.now() - R.blockedAt > 1500) { const left = Math.round(d); b.clearControlStates(); const ob = this.boatAhead(b.vehicle.yaw || 0), nm = this.obstacleName(ob && ob.k);
          const msg = left < 12 && !a._leg ? `приплыла: упёрлась в ${nm} у цели (${left} бл.)` : `упёрлась в ${nm} в ${left} бл. от цели - дальше по воде не проплыть`;
          if (boat && !a._leg && d > 4 && (a._retry || 0) < 5) return await this.drive({ ...a, x, z, _retry: (a._retry || 0) + 1, _blk: msg }, tok);
          return msg;
        }
        let want = Math.atan2(-(x - v.x), -(z - v.z));
        // скользко (лёд, f > 0,9): лодка едет не туда, куда нос, а куда несёт скорость. Рулим по вектору: нос туда, куда
        // надо добавить скорость (к цели минус снос вбок); несёт мимо цели быстрее, чем успеем остановиться, - нос
        // против хода, «вперёд» тормозит (так игроки останавливаются на льду). На воде курс как раньше (19.12)
        // узкий проход на воде: нос - с поправкой на снос вбок
        if (boat && fr <= 0.9 && d > (tight ? 0.5 : 2)) { const ux = (x - v.x) / d, uz = (z - v.z) / d, al = vx * ux + vz * uz; want = Math.atan2(-(ux * 0.3 - (vx - al * ux) * 1.5), -(uz * 0.3 - (vz - al * uz) * 1.5)); }
        let braking = false, slip = false, slipGo = false, edgeNear = null;
        if (boat && fr > 0.9) {
          // нужная скорость: к цели не быстрее, чем успеем погасить накатом до неё (vcap), вбок - ноль. Нос - туда, куда
          // надо её изменить (e = нужная - текущая, снос вбок вдвое важнее); e против хода - нос назад и «вперёд» тормозит
          slip = true;
          const ux = (x - v.x) / (d || 1), uz = (z - v.z) / (d || 1), along = vx * ux + vz * uz;
          const latx = vx - along * ux, latz = vz - along * uz;
          // рядом открытый край (лава, пустота) - не быстрее 3 м/с: снесёт вбок - успеть выправиться
          // (края помним 2 с: столбы по 25 блоков вниз каждый раз заново - решение руля шло раз в 190 мс вместо 50, стенд 20.12)
          let edge = false; { const yy = Math.floor(v.y + 0.01), ax = vx * 12, az = vz * 12;
            if (!this._edgeMap || Date.now() - this._edgeMap.at > 2000) this._edgeMap = { at: Date.now(), m: new Map() };
            const em0 = this._edgeMap.m; let lv = null;
            const drop = (cx, cz) => { const k = cx + ',' + cz + ',' + yy; let q = em0.get(k); if (q === undefined) { lv = lv || this.boatLevels(); q = !!lv.drop(cx, cz, yy); em0.set(k, q); } return q; };
            for (const [ox, oz] of [[0, 0], [ax, az]]) for (let i = -2; i <= 2 && !edge; i++) for (let j = -2; j <= 2 && !edge; j++) edge = drop(Math.floor(v.x + ox) + i, Math.floor(v.z + oz) + j); }
          const vcap = Math.min(99, Math.max(0.12, vEnd + Math.max(0, d + after - 2) / BP.coastFactor(fr)));
          const ex = ux * (Math.min(vcap, 3.6) - along) - latx * 2, ez = uz * (Math.min(vcap, 3.6) - along) - latz * 2, em = Math.hypot(ex, ez);
          braking = along > vcap + 0.1 && vNow > 0.15;
          // на малой скорости - просто к цели; мелкая поправка - курс не дёргать (на синем льду руль прыгал на 100° и
          // раскручивал лодку на сотни градусов, стенд 19.12)
          if (vNow > 0.12 && em > 0.05) want = Math.atan2(-ex, -ez);
          slipGo = em > 0.05;
          if (edge) {
            // у края drive даёт только линию пути, а руль и газ решает каждый такт лодки (edgeSteer): решение раз в 60-190 мс
            // и замирания программы уводили лодку за край (стенд 20.12: 5 из 10)
            const lx = x - line0.x, lz = z - line0.z, ll = Math.hypot(lx, lz), on = ll > 1;
            edgeNear = { x, z, x0: on ? line0.x : x, z0: on ? line0.z : z, nx: on ? lx / ll : ux, nz: on ? lz / ll : uz };
            want = Math.atan2(-edgeNear.nx, -edgeNear.nz); braking = true;
          }
        }
        await b.look(want, 0, true);
        // лодка могла исчезнуть, пока ждали поворота головы (сломали, высадил сервер): раньше падало «reading 'yaw'»
        const veh = b.vehicle; if (!veh) throw new Error('меня выкинуло из ' + (boat ? 'лодки' : 'седла'));
        let err = want - (veh.yaw || 0); while (err > Math.PI) err -= 2 * Math.PI; while (err < -Math.PI) err += 2 * Math.PI;
        // курс лодки считаем сами (rideTick), знак поворота известен - без «переворотов», от них лодка петляла и тормозила
        if (!boat && Date.now() - errAt > 2000) { if (lastErr !== null && Math.abs(err) > Math.abs(lastErr) + 0.2) flip = -flip; lastErr = err; errAt = Date.now(); }
        // руль с упреждением: лодка докручивает по инерции ещё dRot·f/(1-f) (вода - 9 своих поворотов за такт, лёд - 49,
        // синий лёд - 90) - считаем, куда встанет нос, если отпустить сейчас (07.12: без этого перекручивал и вилял на ±30°)
        const coast = boat && R ? R.dRot * BP.coastFactor(fr) * Math.PI / 180 : 0;
        const errEff = err + coast;
        const turn = boat && Math.abs(errEff) > 0.06 ? Math.sign(errEff) * flip : 0;
        // у цели - отпустить «вперёд» заранее: лодка катится по инерции (22.11: плыл, пока не упрётся в борт);
        // упёрлись у цели - приплыли
        if (boat && !slip && d < 4 && R && R.blockedAt) break;   // на льду стена тоннеля сбоку - не «приплыли»
        const ahead = boat ? this.boatAhead(veh.yaw || 0) : null;
        // обрыв по курсу к цели; при развороте нос смотрит куда попало - это не «еду в обрыв»
        // (20.12: и только если обрыв на самом пути к точке - на ледяной дороге без стен нос смотрит за край на каждом довороте)
        if (ahead && ahead.drop && Math.abs(err) < 0.6 && this.boatLine(v, { x, z }, { t0: 0, end: 0.5, side: 0.68 }) === null && this._lineBreak && this._lineBreak.drop) {
          if (a._leg) return 'снесло с пути';
          if ((a._off || 0) < 12) return await this.drive({ ...a, x, z, _off: (a._off || 0) + 1 }, tok);
          b.clearControlStates(); await sleep(600); return `впереди обрыв (${ahead.drop}) в ${ahead.d} бл. - дальше в лодке не еду (${Math.round(d)} бл. до точки)`;
        }
        // стена у цели по курсу - приплыли; только накатом (на ходу по льду правило срабатывало при развороте носом в
        // стену тоннеля, и лодка уезжала дальше цели на 17 бл., стенд 19.12)
        if (boat && !slip && ahead && ahead.d <= 4 && d < 12 && (d <= 4 || (a._off || 0) >= 12) && Math.abs(err) < 0.5 && d - ahead.d < 4 && vNow < 0.25 && this.boatLine(v, { x, z }, { t0: 0, side: 0.68 }) === null) { b.clearControlStates(); await sleep(600); return `приплыла к цели: у борта - ${this.obstacleName(ahead.k)} (${Math.round(d)} бл. до точки)`; }
        // цель внутри круга разворота - сбросить ход и довернуть почти на месте, как игрок. Руль с упреждением на полном
        // ходу поворачивает лодку ~3° за такт (след 19.12): круг радиусом v/3°, при 0,35 бл./такт ~6,7 бл. Цель ближе
        // двух радиусов и сбоку - лодка ходила вокруг неё по 40-60 с (испытание stress_boat, 4 заезда из 30)
        const inCircle = boat && !braking && fr <= 0.9 && Math.abs(err) > 0.6 && d < 2 * vNow / (3 * Math.PI / 180);
        // докатится до цели сама - «вперёд» не жать (на льду: без этого пролетала цель на десятки блоков)
        const enough = boat && !braking && roll > d + after - (tight ? 0.2 : 1.5);
        const go = slip ? slipGo && Math.abs(err) < (edgeNear ? 0.25 : 0.5) && !(ahead && ahead.d <= 2.5 && !braking) : Math.abs(err) < (boat ? 0.6 : 1.6) && !(boat && d < 4 && !a._leg && !(creep && vNow < 0.12)) && !inCircle && !enough && !(ahead && ahead.d <= 3 && (!tight || ahead.d < d) && Math.abs(err) < 0.5);   // преграда в 3 бл. по курсу - не таранить, накатом
        // на скользком курс меняется плавно, не больше 25° за шаг: скачки цели курса раскачивали лодку
        let aimDeg = 180 - want * 180 / Math.PI;
        this._edgeNear = !!edgeNear;
        if (boat && slip && !edgeNear && this._boatAim && isFinite(this._boatAim.deg)) { let dd = aimDeg - this._boatAim.deg; dd = ((dd % 360) + 540) % 360 - 180; aimDeg = this._boatAim.deg + Math.max(-25, Math.min(25, dd)); }
        if (boat) this._boatAim = { deg: aimDeg, go, tx: x, tz: z, brake: braking, edge: edgeNear, vEnd, after, slack: tight ? 0 : 2 };   // руль - в такте лодки (rideTick)
        else { b.setControlState('forward', go); b.setControlState('left', turn > 0); b.setControlState('right', turn < 0); }
        // лодку и лошадь ведёт rideTick по клавишам и взгляду (mechanics.js horseTick); прочее - по-старому
        if (!boat && !/horse|donkey|mule|camel|^pig$|strider|llama/.test(b.vehicle.name || '')) { try { b.moveVehicle(turn, go ? 1 : 0); } catch {} }
        await sleep(50);   // руль каждый такт лодки
      }
    } finally { b.clearControlStates(); try { b.moveVehicle(0, 0); } catch {} this.busyLook = false; this._driving = false; this._boatAim = null; }
    const v = b.vehicle ? b.vehicle.position : b.entity.position;
    return `доплыл/доехал до ${Math.floor(v.x)} ${Math.floor(v.z)}`;
  }

  /** Выбросить всё (и броню, и вторую руку), кроме keep: «выкинь всё, я тебя переодену». */
  async discardAll(a) {
    const b = this.bot;
    const keep = String(a.keep || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
    const kept = (n) => keep.some((k) => n.includes(k));
    for (const slot of ['head', 'torso', 'legs', 'feet', 'off-hand']) { try { await b.unequip(slot); await sleep(150); } catch {} }
    let n = 0;
    for (const it of b.inventory.items()) {
      if (kept(it.name)) continue;
      try { await b.tossStack(it); n += it.count; await sleep(120); } catch {}
    }
    this.handsAt = Date.now() + 120000;
    return n ? `выбросил всё (${n} шт.)${keep.length ? ', оставил ' + keep.join(', ') : ''}` : 'выбрасывать нечего';
  }

  /**
   * Дуэль с игроком: только по приказу хозяина (проверяет мозг), честным боем guard, не дольше 60 с;
   * своё здоровье 6 и меньше - сдаюсь. На !stop - сразу конец.
   */
  async duel(a, tok) {
    const b = this.bot, t = this.player(a.who);
    if (!t) throw new Error(`не вижу ${a.who} рядом`);
    if (!this.guard) throw new Error('бой выключен');
    const was = this.guard.mode; if (was === 'off') this.guard.mode = 'defend';
    this.guard.prey = t.id;
    const until = Date.now() + 60000;
    let why = 'время вышло';
    try {
      while (Date.now() < until) {
        this.check(tok);
        if (!t.isValid) { why = 'соперник выбыл'; break; }
        if (b.health <= 6) { why = 'у меня мало здоровья - сдаюсь'; break; }
        if (t.position.distanceTo(b.entity.position) > 2.5) { try { await this.goto(new goals.GoalFollow(t, 2), tok, 4000); } catch (e) { if (isCancel(e)) throw e; } }
        await sleep(250);
      }
    } finally { this.guard.prey = null; this.guard.mode = was; try { b.pathfinder.setGoal(null); } catch {} }
    return `дуэль с ${a.who} окончена: ${why}`;
  }

}

module.exports = { Vehicles, boatWater };
