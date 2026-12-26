// Плавность тела, как у игрока (05.12, владелец: «дёргается как робот, пусть как игрок плавно поворачивает голову
// и двигается»). Три правила для всех навыков сразу, без правки каждого места:
// 1) Голова. mineflayer показывает поворот головы с постоянной скоростью 172°/с, а «принудительный» взгляд
//    (lookAt(..., true) - его зовут 50+ мест: бой, механизмы, осмотр) - мгновенно. Теперь направление тела меняется
//    сразу (физика, лучи, выбор блока - как раньше), а голова, которую видят сервер и игроки, догоняет его плавно:
//    быстро в начале большого поворота и мягко в конце (разгон и торможение, как рука с мышью).
// 2) Честный прицел. Удар, копание, установка блока, использование предмета уходят на сервер, только когда видимая
//    голова смотрит туда же: иначе пакет ждёт ближайший поворот (до одного такта), а голова доворачивается. Античит
//    видит то же, что и раньше (взгляд и действие совпадают).
// 3) Следом за хозяином. Рядом с ним - шагом (бегом только отстав или когда он сам бежит); остановился рядом - не
//    срываться от каждого его шага: снова идти, только когда он отошёл заметно дальше (гистерезис), а не
//    «бег - встал - бег» (журнал 29.11 20:36: полный бег 5,6 бл/с и остановка за такт по несколько раз в минуту).
const { goals } = require('mineflayer-pathfinder');

const TAU = Math.PI * 2;
const wrap = (a) => { a %= TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };
const DT = 0.05;              // такт физики, с
const K = 9;                  // доля оставшегося поворота за секунду (мягкое торможение в конце)
const MAX = 15;               // предел скорости головы, рад/с (~860°/с - быстрый поворот игрока)
const MIN = 0.9;              // нижний предел: последние градусы доходят, а не ползут
const ACC = 110;              // разгон, рад/с² (до полной скорости ~0,14 с)
const SETTLED = 2 * Math.PI / 180;   // «смотрит туда же» - расхождение меньше 2°
const AIM = /^(block_dig|block_place|use_item|use_entity)$/;    // пакеты, где важно, куда смотрит голова
const MOVE = /^(position|position_look|look|flying)$/;

/** Подключить к боту после входа (bot.look есть только после загрузки модулей mineflayer). tb - тело (TotemBot). */
function install(bot, tb) {
  if (bot._motion) return bot._motion;
  const st = bot._motion = { yaw: null, pitch: null, vy: 0, vp: 0, queue: null, holdT: null, waiters: [], snap: false };
  const fromYaw = (deg) => Math.PI - deg * Math.PI / 180;
  const fromPitch = (deg) => -deg * Math.PI / 180;
  const raw = bot._client.write.bind(bot._client);
  const off = () => (st.yaw === null || !bot.entity ? 0 : Math.max(Math.abs(wrap(bot.entity.yaw - st.yaw)), Math.abs((bot.entity.pitch || 0) - st.pitch)));
  const flush = () => { clearTimeout(st.holdT); st.holdT = null; const q = st.queue; st.queue = null; if (q) for (const [n, p] of q) raw(n, p); };
  bot._client.write = (name, params) => {
    if (MOVE.test(name)) {
      if (params && typeof params.yaw === 'number') { st.yaw = fromYaw(params.yaw); st.pitch = fromPitch(params.pitch); }
      const r = raw(name, params);
      if (st.queue && off() < SETTLED) flush();
      return r;
    }
    if (st.queue) { st.queue.push([name, params]); return; }   // ждём поворота - порядок пакетов сохраняется
    if (AIM.test(name) && bot.entity && bot._client.state === 'play' && off() >= SETTLED) {
      // действие раньше, чем голова довернулась: довернуть в ближайшем такте и только потом отправить
      st.queue = [[name, params]];
      st.snap = true;   // в ближайшем такте голова доворачивается целиком (look(..., true) к той же точке mineflayer пропускает)
      st.holdT = setTimeout(flush, 150);   // физика стоит (смерть, выгруженный чанк) - не держать дольше
      return;
    }
    return raw(name, params);
  };

  // любой взгляд - плавно; «принудительный» ждёт, пока голова почти довернётся (не дольше ~0,35 с), чтобы следующее
  // действие шло уже в нужную сторону
  const look0 = bot.look.bind(bot);
  bot.look = (yaw, pitch, force) => {
    const p = look0(yaw, pitch, false); p.catch(() => {});
    if (!force) return p;
    const deg = off() * 180 / Math.PI;
    if (deg < 2) return Promise.resolve();
    const ms = Math.min(350, 60 + deg * 2.5);
    return new Promise((res) => { st.waiters.push({ res, until: Date.now() + ms }); setTimeout(res, ms + 60); });   // физика встала - не ждать вечно
  };

  bot.prependListener('path_update', (r) => { joinPath(bot, st, r); keepCourse(bot, st, r); });
  bot.on('path_reset', (why) => { if (!/^(goal_moved|chunk_loaded)$/.test(why)) st.path = null; });   // застрял, блок сменился - прежняя дорога не годится

  // новый путь на ходу: модуль пути строит его от клетки под ногами, а тело уже за её серединой - первая точка оказывалась
  // сбоку или позади, бот доворачивал к ней и терял ход (рывки «за мной»: вперёд и бег нажаты, упора нет, а за 0,3 с
  // смещения почти нет, через 0,1-0,3 с после нового пути - стенд 13.12). Точку позади, если следующая впереди и рядом
  // (до 1,6 бл.) на той же высоте, - выбросить, как модуль пути делает сам для пути, досчитанного по частям
  bot.on('path_update', (r) => {
    const e = bot.entity, P = r && r.path;
    st.path = P;   // тот же массив, что ведёт модуль пути (для бега на прямой - smoothFollow)
    if (!e || !P || P.length < 2 || e.isInWater) return;
    // в своём прыжке (st.hop) - по направлению и высоте прыжка: новый путь в полёте тоже начинался позади
    if (st.hop && !e.onGround) { prune(P, e.position, st.hop.ux, st.hop.uz, st.hop.y, 0.65); return; }
    if (!e.onGround) return;
    const v = e.velocity, sp = Math.hypot(v.x, v.z); if (sp < 0.1) return;   // медленнее ~2 бл/с - и так довернёт
    prune(P, e.position, v.x / sp, v.z / sp, e.position.y, 0.3);
  });

  // пока бот сам ведёт тело на ровной прямой (drive), модуль пути в своём такте не трогает «вперёд», бег и прыжок: иначе он
  // гасил их, а мы включали, - бег мигал, и на сервер шли пакеты «начал/кончил бег» дважды за такт
  const setCS = bot.setControlState.bind(bot);
  bot.setControlState = (c, v) => { if (st.drive && st.inTick && (c === 'forward' || c === 'sprint' || c === 'jump')) return; return setCS(c, v); };
  st.setCS = setCS;
  // ход тела до модуля пути в этом такте (см. keepRunning): слушатель встаёт первым
  bot.prependListener('physicsTick', () => {
    st.inTick = true;
    const e = bot.entity; if (!e) return;
    st.pre = { vx: e.velocity.x, vz: e.velocity.z, x: e.position.x, z: e.position.z, fwd: bot.getControlState('forward'), sprint: bot.getControlState('sprint') };
  });

  // скорость головы на этот такт (тик тела идёт раньше отправки положения в том же такте)
  bot.on('physicsTick', () => {
    st.inTick = false;   // модуль пути свой такт отработал (его слушатель стоит раньше)
    st.tickAt = Date.now();   // когда тело сдвинулось - окно «Жизнь» сглаживает по этому времени, а не по времени запроса
    const e = bot.entity; if (!e || st.yaw === null) return;
    const dy = Math.abs(wrap(e.yaw - st.yaw)), dp = Math.abs((e.pitch || 0) - st.pitch);
    const ease = (d, v) => Math.min(MAX, Math.max(MIN, d * K), v + ACC * DT);
    st.vy = dy < 1e-3 ? 0 : ease(dy, st.vy);
    st.vp = dp < 1e-3 ? 0 : ease(dp, st.vp);
    // на бегу голова не отстаёт от хода больше чем на ~60°: бег боком или спиной вперёд античит считает нечестным
    if (bot.getControlState('sprint') && dy > 1) st.vy = Math.max(st.vy, dy * 0.6 / DT);
    if (st.snap) { st.snap = false; st.vy = st.vp = 1e4; }
    bot.physics.yawSpeed = Math.max(MIN, st.vy);   // mineflayer: шаг за такт = DT * скорость
    bot.physics.pitchSpeed = Math.max(MIN, st.vp);
    if (st.waiters.length) {
      const ok = off() < SETTLED, now = Date.now();
      st.waiters = st.waiters.filter((w) => { if (ok || now > w.until) { w.res(); return false; } return true; });
    }
    // своё занятие рядом с хозяином («осматриваюсь») - хозяин пошёл: бросить в этот же такт. Проверка занятий раз в
    // секунду (companion.js) трогала с места на секунду позже, и бот рывком догонял (замер «за мной» 12.12)
    if (tb && tb.sandbox && tb.mode === 'follow' && tb.comp && tb.comp.stop && tb.sandboxEnd) {
      const o = tb.followName && tb.player && tb.player(tb.followName);
      if (o && o.position.distanceTo(tb.comp.stop) > 1.5) tb.sandboxEnd('хозяин пошёл');
    }
    // в прыжке на бегу модуль пути не засчитывает точки (засчитывает, только когда тело ниже точки на 1+ бл.) и повернул бы
    // назад к пройденной: снимать точки, которые пройдены или будут пройдены за этот такт, и смотреть на следующую
    if (st.hop) {
      if (e.onGround && !bot.getControlState('jump')) st.hop = null;
      else {
        if (st.path) prune(st.path, e.position, st.hop.ux, st.hop.uz, st.hop.y, 0.65);
        // смотреть по одобренному направлению, а не на точку пути: модуль пути доворачивал к ней в полёте, и бот задевал
        // то, чего в расчёте не было (ход падал до 2,5 бл/с, стенд 13.12)
        if (!e.onGround) bot.look(Math.atan2(-st.hop.ux, -st.hop.uz), 0).catch(() => {});
        // модуль пути в воздухе проверяет «дойду ли по прямой» с места в полёте, не находит и отпускает «вперёд» и бег:
        // бот терял ход в каждом прыжке (2-3 бл/с посреди прыжка, стенд 13.12). Прыжок одобрен физикой до приземления -
        // держать ход, как игрок держит клавиши
        if (!e.onGround && !e.isInWater && bot.pathfinder.isMoving()) { setCS('forward', true); setCS('sprint', true); }
      }
    }
    keepRunning(bot, tb, st);
    softCentre(bot, st);
    smoothFollow(bot, tb);
  });
  return st;
}

/** Хозяин сорвался в бег прочь от бота (дальше 1,5 бл., ход от бота под углом до ~70°): игрок за другом бежит сразу, а не
 *  ждёт, пока тот отойдёт за дистанцию. Бот трогался, когда бегущий был уже в 3,3+ бл., и разрыв на старте доходил до
 *  6-7 бл. (стенд 13.12). От шагов хозяина рядом не срабатывает: нужен бег. */
function bolting(o, p) {
  if (!o || !o.position || !p || !ownerRunning(o)) return false;
  const s = o._tbSpd, rx = o.position.x - p.x, rz = o.position.z - p.z, d = Math.hypot(rx, rz);
  return !!s && s.dx !== undefined && d > 1.5 && (rx * s.dx + rz * s.dz) / d > 0.3;
}

/** Снять с начала пути точки позади тела (впереди не дальше ahead по ходу ux,uz), если следующая дальше по ходу и рядом (до
 *  1,6 бл.), все на высоте y, без ломки и стройки. Вернёт, снято ли что-нибудь. */
function prune(P, p, ux, uz, y, ahead) {
  let any = false;
  while (P.length > 1) {
    const n = P[0], m = P[1];
    if (n.toBreak.length || n.toPlace.length || m.toBreak.length || m.toPlace.length || Math.abs(n.y - y) > 0.6 || Math.abs(m.y - n.y) > 0.6) break;
    const a = (n.x - p.x) * ux + (n.z - p.z) * uz, b2 = (m.x - p.x) * ux + (m.z - p.z) * uz;
    if (a > ahead || b2 <= a || Math.hypot(m.x - p.x, m.z - p.z) > 1.6) break;
    P.shift(); any = true;
  }
  return any;
}

/** Положения сущности за последние ~0,6 с (не чаще раза в 40 мс): скорость по скользящему окну, а не ступеньками. */
function track(o) {
  const now = Date.now(), h = (o._tbTrack = o._tbTrack || []), l = h[h.length - 1];
  if (!l || now - l.t >= 40) { h.push({ t: now, x: o.position.x, z: o.position.z }); while (h.length > 2 && now - h[0].t > 600) h.shift(); }
  return h;
}
/** Скорость сущности, бл/с, по смещению за последние ~0,25 с: скорость игроков из пакетов не приходит (o.velocity почти
 *  всегда 0). Было окно 0,3 с ступеньками: новое значение раз в 0,3 с, и бег хозяина бот замечал на 0,3-0,6 с позже. */
function speedOf(o) {
  if (!o || !o.position) return 0;
  const h = track(o), n = h[h.length - 1], s = (o._tbSpd = o._tbSpd || { v: 0 });
  let i = h.length - 1; while (i > 0 && n.t - h[i - 1].t <= 260) i--;
  const a = h[i], dt = (n.t - a.t) / 1000;
  if (dt < 0.12) return s.v;   // мало точек - прежнее значение
  const dx = n.x - a.x, dz = n.z - a.z, L = Math.hypot(dx, dz);
  s.v = L / dt; if (L > 0.05) { s.dx = dx / L; s.dz = dz / L; }
  s.since = s.v >= 2.5 ? s.since || n.t : s.v < 1.5 ? 0 : s.since;   // с какого времени идёт (2,5+ бл/с); сброс - только остановка
  return s.v;
}
/** Хозяин бежит. Клиент игрока сообщает бег серверу, и тот рассылает его флагом сущности (бит 0x08) - видно сразу; флага
 *  нет (не все клиенты его шлют) - по скорости: шаг до ~4,3 бл/с, бег ~5,6. */
function ownerRunning(o) {
  const v = speedOf(o), f = o.metadata && o.metadata[0];
  const flag = typeof f === 'number' && (f & 0x08) !== 0, now = Date.now();
  // включить сразу; выключить, только если 0,4 с подряд медленнее 3,6: пакеты положения приходят пачками, и замер на такт
  // проваливался до 2,5 при беге 5,4 - бот на такт переставал бежать (стенд 13.12)
  if (flag || v >= 4.6) { o._tbRun = true; o._tbSlow = 0; } else if (o._tbRun && v < 3.6) { if (!o._tbSlow) o._tbSlow = now; else if (now - o._tbSlow >= 400) o._tbRun = false; } else o._tbSlow = 0;
  return !!o._tbRun;
}

/** Прямая часть пути от тела: самая дальняя точка (до 8-й, не дальше far бл.), от которой все точки до неё на высоте тела,
 *  без ломки и стройки и лежат у одной линии с телом (в tol бл.). Диагональный путь по клеткам - зигзаг с поворотами
 *  по 45°, но идёт по прямой: считать его прямым. Вернёт длину L, направление ux,uz и число точек k. */
function lineRun(P, p, tol, far = 99) {
  const r = { L: 0, ux: 0, uz: 0, k: 0 };
  for (let k = 0; P && k < P.length && k < 8; k++) {
    const n = P[k]; if (n.toBreak.length || n.toPlace.length || Math.abs(n.y - p.y) > 0.6) break;
    const dx = n.x - p.x, dz = n.z - p.z, D = Math.hypot(dx, dz); if (D < 0.2) continue;
    if (D > far && r.k) break;
    const vx = dx / D, vz = dz / D;
    let ok = true; for (let j = 0; j < k; j++) if (Math.abs((P[j].x - p.x) * vz - (P[j].z - p.z) * vx) > tol) { ok = false; break; }
    if (!ok) break;
    r.L = D; r.ux = vx; r.uz = vz; r.k = k + 1;
  }
  return r;
}
/** Бежать можно: путь впереди прямой на ~3 бл. или весь (к бегущему хозяину он бывает в одну-две точки). */
function straight(P, p) {
  const r = lineRun(P, p, 0.6, 4);
  return r.k > 0 && (r.L >= 3 || r.k === P.length);
}

/**
 * Прыжок на бегу, как игрок догоняет: бег с прыжками быстрее простого бега (~7 бл/с против ~5,6). Прыгать, только если
 * физика (та же, что у тела) показывает: прыжок вдоль хорды пути (`chord`), приземление на той же высоте, не дальше 0,4 бл.
 * до её конца и не дальше 0,6 бл. от неё, без удара о стену и потолок, не в воду. Иначе - бег без прыжков.
 * Пройденные в воздухе точки пути снимает тик в install (st.hop).
 */
function jumpAhead(bot, r) {
  const e = bot.entity, p = e.position; if (!r || r.L < 3) return null;
  const { L, ux, uz } = r;
  const { PlayerState } = require('prismarine-physics'), W = { getBlock: (q) => bot.blockAt(q, false) };
  const st = new PlayerState(bot, { forward: true, back: false, left: false, right: false, jump: true, sprint: true, sneak: false });
  st.yaw = Math.atan2(-ux, -uz);
  const y0 = p.y; let top = y0, air = false;
  for (let t = 0; t < 16; t++) {
    bot.physics.simulatePlayer(st, W); st.control.jump = false;
    if (st.isCollidedHorizontally || st.isInWater || st.isInLava) return null;
    top = Math.max(top, st.pos.y);
    if (!st.onGround) { air = true; continue; }
    if (!air) continue;
    const rx = st.pos.x - p.x, rz = st.pos.z - p.z, along = rx * ux + rz * uz, side = Math.abs(rx * uz - rz * ux);
    return Math.abs(st.pos.y - y0) < 0.01 && top > y0 + 1 && along < L - 0.4 && side < 0.6 ? { ux, uz, y: y0 } : null;
  }
  return null;
}

/**
 * Дойти до цели. Как goto модуля пути, но пустой «частичный» ответ - это «ещё ищу» (модуль думает по 40 мс за такт), а не
 * «дошёл»: длинный обход ищется секунды, goto кончался сразу, бот начинал поиск заново и стоял у стены (стенд 20.12,
 * патруль). Дольше PATIENCE ничего не нашлось - отдать как раньше: goto в bot.js сам проверит цель и попробует механизм.
 */
const PATIENCE = 5000;
function gotoPath(bot, goal, patience = PATIENCE) {
  return new Promise((resolve, reject) => {
    let since = 0;
    const err = (name, msg) => Object.assign(new Error(msg), { name });
    const onPath = (r) => {
      if (!r.path.length) { if (r.status === 'partial') { since = since || Date.now(); if (Date.now() - since < patience) return; } done(); return; }
      since = 0;
      if (r.status === 'noPath') done(err('NoPath', 'No path to the goal!')); else if (r.status === 'timeout') done(err('Timeout', 'Took to long to decide path to goal!'));
    };
    const onGoal = (g) => { if (g !== goal) done(err('GoalChanged', 'The goal was changed before it could be completed!')); };
    const onStop = () => done(err('PathStopped', 'Path was stopped before it could be completed! Thus, the desired goal was not reached.'));
    const onReached = () => done();
    function done(e) {
      bot.removeListener('goal_reached', onReached); bot.removeListener('path_update', onPath); bot.removeListener('goal_updated', onGoal); bot.removeListener('path_stop', onStop);
      setTimeout(() => (e ? reject(e) : resolve()), 0);   // дать модулю пути закончить такт
    }
    bot.on('path_stop', onStop); bot.on('goal_reached', onReached); bot.on('path_update', onPath); bot.on('goal_updated', onGoal);
    bot.pathfinder.setGoal(goal);
  });
}

/**
 * Путь, к началу которого отсюда не пройти. Поиск идёт несколько тактов, и бот уже идёт по неполному пути; готовый путь
 * построен от старого места, а модуль пути цеплял к нему тело в ближайшей по прямой точке - хоть за стеной. Бот стоял у стены:
 * «путь есть, а стою», «проход закрыт» (стенд 20.12, патруль к точке за стеной; так же в старых журналах). Между телом и первой
 * точкой стена - путь заново от места, где бот стоит; до 3 раз за 5 с, чтобы не искать по кругу.
 */
function joinPath(bot, st, r) {
  const e = bot.entity, n = r && r.path && r.path[0]; if (!e || !n || e.isInWater || Math.hypot(n.x - e.position.x, n.z - e.position.z) < 1.6) return false;
  if (n.toBreak.length || n.toPlace.length || !walledOff(bot, e.position, n)) return false;
  if (r.status === 'partial') { r.path.length = 0; return true; }   // ищет дальше
  const now = Date.now(), J = (st.rejoin = (st.rejoin || []).filter((t) => now - t < 5000)); if (J.length >= 3) return false;
  J.push(now); r.path.length = 0; r.status = 'partial';
  bot.pathfinder.setMovements(bot.pathfinder.movements);   // сброс поиска, цель та же: следующий такт считает от клетки под ногами
  return true;
}
/**
 * Пока поиск не закончен, не бросать дорогу, по которой уже идёт. Модуль пути отдаёт «лучшее на сейчас» каждые 40 мс, и лучшее
 * прыгает между двумя выходами: бот долез до верха лестницы, спрыгнул в яму и пошёл к другой (стенд 26.12), ходил туда-сюда
 * по дому три минуты (игра 24.12). Сменить - если новая начинается с прежней или ближе к цели не меньше чем на половину своей
 * длины. Прошёл прежнюю до конца или поиск закончен - берёт новую.
 */
function keepCourse(bot, st, r) {
  const C = st.path, g = bot.pathfinder && bot.pathfinder.goal; if (!r || r.status !== 'partial' || !C || !C.length || C === r.path || !g || !g.heuristic) return false;
  const last = C[C.length - 1], same = (n) => Math.floor(n.x) === Math.floor(last.x) && Math.floor(n.z) === Math.floor(last.z) && Math.abs(n.y - last.y) < 1;
  if (r.path.some(same)) return false;
  if (r.path.length && g.heuristic(last) - g.heuristic(r.path[r.path.length - 1]) > r.path.length * 0.5) return false;
  const keep = C.slice(); r.path.length = 0; r.path.push(...keep); return true;
}
/** Стена между телом и точкой: на прямой есть клетка, занятая и у ног, и у головы (дверь и калитка - не стена). */
function walledOff(bot, p, n) {
  const V = require('vec3').Vec3, L = Math.hypot(n.x - p.x, n.z - p.z), y = Math.floor(Math.max(p.y, n.y) + 0.01), k = Math.ceil(L / 0.25);
  const full = (x, yy, z) => { const q = bot.blockAt(new V(x, yy, z), false); return !!q && q.boundingBox === 'block' && !/door|gate/.test(q.name); };
  for (let i = 1; i < k; i++) { const x = Math.floor(p.x + (n.x - p.x) * i / k), z = Math.floor(p.z + (n.z - p.z) * i / k); if (full(x, y, z) && full(x, y + 1, z)) return true; }
  return false;
}

/**
 * В середину клетки - шагом, а не прыжком. Модуль пути на остановке переставлял тело в середину сразу, до 0,3 бл. сверх
 * шага этого же такта: 0,56 бл. за такт, Vulcan Speed E (стенд 20.12, двое копали рядом; отметки были и 14.11, и 19.12).
 * Игрок подшагивает: не больше 0,1 бл. за такт, до 6 тактов, пока не нажаты клавиши.
 */
function softCentre(bot, st) {
  const e = bot.entity, pre = st.pre; if (!pre) return;
  const sx = e.position.x - pre.x, sz = e.position.z - pre.z, half = (v) => Math.abs(v - Math.floor(v) - 0.5) < 1e-6;
  if ((sx || sz) && Math.abs(sx) <= 0.31 && Math.abs(sz) <= 0.31 && (!sx || half(e.position.x)) && (!sz || half(e.position.z))) {
    st.centre = { x: sx ? e.position.x : null, z: sz ? e.position.z : null, n: 6 };
    e.position.x = pre.x; e.position.z = pre.z;
  }
  const C = st.centre; if (!C) return;
  if (!C.n-- || ['forward', 'back', 'left', 'right', 'jump'].some((k) => bot.getControlState(k))) { st.centre = null; return; }
  const to = (c, v) => (c === null ? 0 : Math.max(-0.1, Math.min(0.1, c - v))), dx = to(C.x, e.position.x), dz = to(C.z, e.position.z);
  if (Math.abs(dx) + Math.abs(dz) < 0.005) { st.centre = null; return; }
  e.velocity.x = dx; e.velocity.z = dz;
}

/**
 * Не вставать на конце пути за идущим хозяином. Модуль пути, дойдя до последней точки, делает «полную остановку»: обнуляет
 * скорость и ставит тело в середину клетки (сдвиг до 0,3 бл.). Путь к идущему хозяину кончается каждые 1-2 с, и бот
 * каждый раз разгонялся с нуля - провалы до 0,8-1,3 бл/с при нажатых «вперёд» и беге (стенд 13.12, главная причина
 * отставания). Хозяин идёт прочь (или он дальше дистанции и идёт не на бота) - вернуть ход и место, держать клавиши и сразу строить
 * новый путь; нового пути нет 3 такта - отпустить клавиши.
 */
function keepRunning(bot, tb, st) {
  if (!bot.pathfinder) return;
  const e = bot.entity, pre = st.pre, g = bot.pathfinder.goal;
  // «вперёд» нажал этот модуль (здесь или в smoothFollow), а пути нет 3 такта подряд (хозяин уже рядом, путь пустой) -
  // отпустить клавиши: не идти вслепую. Модуль пути снова ведёт - клавиши его
  if (bot.pathfinder.isMoving() && !st.drive) st.ourFwd = false;
  st.idle = st.ourFwd && bot.getControlState('forward') && !bot.pathfinder.isMoving() && !st.hop && !st.drive ? (st.idle || 0) + 1 : 0;
  if (st.idle >= 3) { st.setCS('forward', false); st.setCS('sprint', false); st.setCS('jump', false); st.ourFwd = false; st.idle = 0; }
  if (!pre || !pre.fwd || !(g instanceof GoalFollowCalm) || g.spot || !tb || tb.mode !== 'follow' || bot.pathfinder.isMoving()) return;
  if (e.velocity.x !== 0 || e.velocity.z !== 0 || (!pre.vx && !pre.vz) || e.isInWater) return;
  const o = g.entity, sp = o && o._tbSpd; if (!o || !o.position || speedOf(o) < 1 || !sp || sp.dx === undefined) return;
  const rx = o.position.x - e.position.x, rz = o.position.z - e.position.z, d = Math.hypot(rx, rz);
  const dot = (rx * sp.dx + rz * sp.dz) / d;
  // дальше дистанции - если хозяин идёт не на бота (и вбок - на повороте); ближе (до 1,5 бл.) - если уходит прочь: путь к
  // точке впереди него кончался в 2-3 бл., бот вставал и трогался снова (рывки, стенд 13.12)
  if (d <= 1.5 || (d <= Math.sqrt(g.rangeSq) + 0.5 ? dot <= 0.3 : dot < -0.3)) return;
  e.velocity.x = pre.vx; e.velocity.z = pre.vz; e.position.x = pre.x; e.position.z = pre.z;
  st.setCS('forward', true); if (pre.sprint) st.setCS('sprint', true);
  g.renew = true;   // в следующем такте - новый путь от места, где тело на самом деле
  st.ourFwd = true;
}

/** По прямой от тела на L бл. проходит всё тело (ширина 0,6: центр и оба края, через каждые 0,25): пол под ногами
 *  и пусто на уровне тела и головы. По одному центру бот срезал угол и упирался краем тела в блок (стенд 13.12). */
function clearLine(bot, p, ux, uz, L) {
  const v = new (require('vec3').Vec3)(0, 0, 0), y = Math.floor(p.y + 0.01), seen = new Set();
  const at = (x, yy, z) => { v.x = x; v.y = yy; v.z = z; return bot.blockAt(v, false); };
  for (const w of [0, 0.31, -0.31]) {
    const ox = -uz * w, oz = ux * w;
    for (let t = 0.25; t <= L + 0.3; t += 0.25) {
      const x = Math.floor(p.x + ox + ux * t), z = Math.floor(p.z + oz + uz * t), k = x + ',' + z;
      if (seen.has(k)) continue; seen.add(k);
      const a = at(x, y, z); if (!a || a.boundingBox !== 'empty') return false;
      const h = at(x, y + 1, z); if (!h || h.boundingBox !== 'empty') return false;
      if (w === 0) { const f = at(x, y - 1, z); if (!f || f.boundingBox !== 'block') return false; }
    }
  }
  return true;
}

/** Куда вести тело по пути, как игрок: самая дальняя точка пути не дальше maxD бл., до которой все точки на высоте тела,
 *  без ломки и стройки, а по прямой к ней (хорда) есть пол и свободно. Путь по клеткам на холмах и по диагонали идёт
 *  лесенкой - хорда срезает её, если это безопасно. Вернёт длину L и направление ux,uz или null. */
function chord(bot, P, p, maxD) {
  const c = [];
  for (let i = 0; P && i < P.length && i < 12; i++) {
    const n = P[i]; if (n.toBreak.length || n.toPlace.length || Math.abs(n.y - p.y) > 0.6) break;
    const D = Math.hypot(n.x - p.x, n.z - p.z); if (D > maxD) break;
    c.push([n, D]);
  }
  for (let j = c.length - 1; j >= 0; j--) {
    const [n, D] = c[j]; if (D < 1) break;
    const ux = (n.x - p.x) / D, uz = (n.z - p.z) / D;
    if (clearLine(bot, p, ux, uz, D)) return { L: D, ux, uz };
  }
  return null;
}
/** Снять с начала пути точки, от которых телу уже нечего ждать: до следующей точки тело не дальше, чем она сама (срезал
 *  угол или прошёл). Иначе модуль пути, получив управление назад, повернул бы к оставшейся сбоку или позади точке. */
function dropPassed(P, p) {
  while (P.length > 1) {
    const n = P[0], m = P[1];
    if (n.toBreak.length || n.toPlace.length || m.toBreak.length || m.toPlace.length || Math.abs(n.y - p.y) > 0.6 || Math.abs(m.y - n.y) > 0.6) break;
    if (Math.hypot(m.x - p.x, m.z - p.z) > Math.hypot(m.x - n.x, m.z - n.z)) break;
    P.shift();
  }
}

/**
 * Следом за хозяином. Хозяин идёт, бот дальше своей дистанции, а впереди по пути ровно (точки на высоте тела, без ломки
 * и стройки) - бот ведёт тело сам, как игрок: смотрит на самую дальнюю точку пути (до 6 бл.), до которой прямо проходит
 * всё тело и есть пол (`chord`), держит «вперёд», бежит, если хозяин бежит или бот отстал, прыгает на бегу, если прыжок
 * одобрила физика (`jumpAhead`). Модуль
 * пути решал это каждый такт по точке через блок: бег мигал, он прыгал сам без нужды и в прыжке отпускал «вперёд» -
 * провалы хода до 1-3 бл/с, разрыв 8-10 бл. (стенд 13.12). Ступеньки, вода, ломка, повороты - ведёт модуль пути, а бег
 * поверх него, как раньше. Рядом с хозяином - шагом.
 */
function smoothFollow(bot, tb) {
  const st = bot._motion, was = st.drive, pf = bot.pathfinder || { isMoving: () => false }; st.drive = false;
  const end = () => { if (was && !pf.isMoving()) { st.setCS('forward', false); st.setCS('sprint', false); st.setCS('jump', false); } };
  if (!tb || tb.mode !== 'follow' || !tb.followName) return end();
  const o = tb.player && tb.player(tb.followName), g = pf.goal; if (!o || (g && g.spot)) return end();
  const e = bot.entity, d = o.position.distanceTo(e.position), run = ownerRunning(o), P = st.path;
  const fd = +(tb.opts && tb.opts.followDist) || 3, range = g instanceof GoalFollowCalm ? Math.sqrt(g.rangeSq) : fd;
  const sprint0 = bot.getControlState('sprint');
  // бег: хозяин бежит и бот дальше дистанции + 1, или бот отстал на 5+ бл. (гистерезис: бежит - до дистанции + 1)
  const bolt = bolting(o, e.position);   // сорвался в бег прочь - бежать сразу, и в пределах дистанции
  const wantSprint = !e.isInWater && !bot.getControlState('sneak') && (bolt || (sprint0 ? d >= fd + 1 && (run || d >= fd + 5) : d > fd + 1 && (run || d > fd + 5)));
  const air = !e.onGround && st.hop;
  // упёрся, ведя сам (расчёт не всё учёл), и ход пропал - на 1 с отдать управление модулю пути. Касание стены вскользь
  // на ходу не в счёт: оно гасило своё управление на секунду, и бот терял ход (стенд 13.12)
  if (was && e.isCollidedHorizontally && e.onGround && Math.hypot(e.velocity.x, e.velocity.z) < 0.1) { st.bump = (st.bump || 0) + 1; if (st.bump >= 2) { st.noDrive = Date.now() + 1000; st.bump = 0; } } else st.bump = 0;
  if (g instanceof GoalFollowCalm && !(st.noDrive > Date.now()) && pf.isMoving() && !e.isInWater && !e.isInLava && !bot.getControlState('sneak') &&
      (e.onGround || air) && speedOf(o) > 1 && (d > range + 0.5 || bolt) && P && P.length) {
    const r = air ? null : chord(bot, P, e.position, 6);
    if (air || (r && r.L >= 1.5)) {
      st.drive = true; st.ourFwd = true;
      const ux = air ? st.hop.ux : r.ux, uz = air ? st.hop.uz : r.uz;
      if (air) prune(P, e.position, ux, uz, st.hop.y, 0.3); else dropPassed(P, e.position);   // пройденные и срезанные точки модуль пути не засчитает
      if (!air) bot.look(Math.atan2(-ux, -uz), 0).catch(() => {});
      st.setCS('forward', true);
      if (air) return;   // в прыжке ход держит блок st.hop в install
      st.setCS('sprint', wantSprint); st.setCS('jump', false);
      // отстал больше чем на 1,5 бл. сверх своих и бежит - прыжок на бегу; ближе - простой бег, чтобы не проскочить хозяина.
      // Был порог 3 бл.: за бегущим бот держался вровень на 6 бл. и не прыгал (стенд 13.12)
      if (wantSprint && run && d > fd + 1.5) { const hop = jumpAhead(bot, r); if (hop) { st.hop = hop; st.setCS('jump', true); } }
      return;
    }
  }
  // рядом, а хозяин уходит (идёт прочь дольше 0,45 с - не переминается): пути у модуля нет (бот в пределах дистанции до
  // точки цели), и бот вставал, пока хозяин не отойдёт, и трогался снова (рывки, стенд 13.12). Игрок идёт рядом в темпе
  // друга: прямо к нему, если до него ровно и свободно, бегом - только если он бежит; ближе 1,5 бл. не подходить. Бот
  // сам ещё на ходу (подходил после команды) - хватит 0,15 с: он не трогается с места, а не останавливается (рывок на
  // старте, стенд 13.12)
  const os = o._tbSpd, rx = o.position.x - e.position.x, rz = o.position.z - e.position.z, dh = Math.hypot(rx, rz);
  if (g instanceof GoalFollowCalm && !pf.isMoving() && e.onGround && !e.isInWater && !bot.getControlState('sneak') && os && os.dx !== undefined &&
      speedOf(o) >= 2.5 && os.since && Date.now() - os.since >= (Math.hypot(e.velocity.x, e.velocity.z) > 0.025 ? 150 : 450) && dh > 1.5 && dh < range + 3 && (rx * os.dx + rz * os.dz) / dh > 0.3 &&
      Math.abs(o.position.y - e.position.y) < 0.6 && clearLine(bot, e.position, rx / dh, rz / dh, dh - 0.5)) {
    st.drive = true; st.ourFwd = true;
    bot.look(Math.atan2(-rx / dh, -rz / dh), 0).catch(() => {});
    st.setCS('forward', true); st.setCS('sprint', run && wantSprint); st.setCS('jump', false);
    return;
  }
  end();
  // путь не прямой - ведёт модуль пути, бег поверх него: он бежит, только если уверен, что не проскочит конец короткого
  // пути, а путь к идущему хозяину всегда короткий - бот шёл шагом за бегущим (стенд 13.12)
  if (sprint0 && !wantSprint) bot.setControlState('sprint', false);
  else if (!sprint0 && wantSprint && bot.getControlState('forward') && e.onGround && straight(P, e.position)) bot.setControlState('sprint', true);
}

/**
 * Цель «идти следом» с гистерезисом: пока бот идёт - подойти на range; стоит рядом - не трогаться, пока хозяин не
 * отошёл дальше range + band. Хозяин переминается или делает пару шагов - бот стоит, а не дёргается.
 */
class GoalFollowCalm extends goals.GoalFollow {
  constructor(entity, range, bot, band = 2.5) { super(entity, range); this.bot = bot; this.calmSq = (range + band) * (range + band); }
  /** Постоять в этой клетке (уступил дорогу, отошёл из дверей), не бросая «за мной»: держать не меньше ms и пока хозяин не
   *  ушёл от прежнего места дальше 2,5 бл. (escort.js, 20.12). */
  stay(s, ms = 0) { const o = this.entity.position; this.spot = { x: s.x, y: s.y, z: s.z, ox: o.x, oz: o.z, until: Date.now() + ms }; this.renew = true; }
  spotNow() {
    const s = this.spot; if (!s) return null;
    const o = this.entity && this.entity.position, gone = o ? Math.hypot(o.x - s.ox, o.z - s.oz) : 99, far = o ? Math.hypot(o.x - s.x - 0.5, o.z - s.z - 0.5) : 99;
    // уже прошёл мимо и уходит - не достаивать: уступал 2,5 с и отстал от бегущего на 13 бл. (стенд 22.12)
    const v = this.entity && this.entity._tbSpd, past = o && v && v.dx !== undefined && speedOf(this.entity) > 1 && gone > 2.5 && far * far > this.rangeSq && v.dx * (o.x - s.x - 0.5) + v.dz * (o.z - s.z - 0.5) > 0;
    if (past) { this.spot = null; this.renew = true; return null; }
    // ушёл наверх или вниз - тоже ушёл: бот уступил дорогу у вышки и ждал внизу (стенд 23.12)
    if (Date.now() > s.until && (gone > 2.5 || far * far > this.calmSq || (o && Math.abs(o.y - s.y) >= 2.9))) { this.spot = null; this.renew = true; return null; }
    return s;
  }
  heuristic(node) { const s = this.spot; if (!s) return super.heuristic(node); return Math.hypot(s.x - node.x, s.z - node.z) + Math.abs(s.y - node.y); }
  /** Хозяин идёт: быстрее ~1 бл/с за последние ~0,25 с (скорость игроков из пакетов не приходит). */
  ownerWalking() {
    const o = this.entity; if (!o || !o.position) return false;
    return speedOf(o) > 1;   // по скользящему окну ~0,25 с: трогаться, как только он пошёл, а не через 0,3-0,6 с
  }
  /** Новый путь - только когда хозяин ушёл заметно от прежней точки, а порог растёт с отставанием (треть расстояния).
   *  Было: каждые 3 бл. хода хозяина, за бегущим - дважды в секунду; новый путь начинается с середины клетки, где бот
   *  стоит, и на каждом он притормаживал и доворачивал (разрыв 10-19 бл. на стенде 12.12). Далеко путь к точке
   *  полусекундной давности почти тот же; рядом - как раньше, по range. */
  /** Куда вести путь: хозяин идёт (3+ бл/с) и бот не рядом - точка, куда он придёт через ~0,6 с (до 4 бл. по ходу), иначе
   *  он сам. Путь к точке, где хозяин был, кончался позади него: бот добегал, тормозил до нового пути и снова разгонялся -
   *  скорость скакала 1,4-7 бл/с, разрыв 9-10 бл. (стенд 12.12). Вперёд - только если там есть на чём стоять. */
  aim() {
    const o = this.entity.position, v = speedOf(this.entity), s = this.entity._tbSpd, e = this.bot && this.bot.entity;
    this.lead = false;
    if (!e || v < 3 || !s || s.dx === undefined) return o.floored();
    // рядом - вперёд, только если хозяин идёт прочь от бота: иначе путь к месту, где он сейчас, кончался через 2 бл., бот
    // вставал и трогался снова (рывки на старте и когда хозяин проходит мимо, стенд 13.12)
    const rx = o.x - e.position.x, rz = o.z - e.position.z, D = Math.hypot(rx, rz);
    if (D < Math.sqrt(this.rangeSq) + 1 && !(D > 1.5 && (rx * s.dx + rz * s.dz) / D > 0.3)) return o.floored();
    const k = Math.min(4, v * 0.6), t = o.offset(s.dx * k, 0, s.dz * k).floored();
    const ok = (dy) => { const f = this.bot.blockAt(t.offset(0, dy - 1, 0)), a = this.bot.blockAt(t.offset(0, dy, 0)); return f && f.boundingBox === 'block' && a && a.boundingBox === 'empty'; };
    for (const dy of [0, 1, -1]) if (ok(dy)) {
      this.lead = true; const c = t.offset(0, dy, 0);
      // строй (team.js): сбоку от хода хозяина на 1-2 клетки, если там свободно на той же высоте; в узком месте - друг за другом
      if (this.side) {
        const free = (q) => { const f = this.bot.blockAt(q.offset(0, -1, 0)), a = this.bot.blockAt(q), h = this.bot.blockAt(q.offset(0, 1, 0)); return f && f.boundingBox === 'block' && a && a.boundingBox === 'empty' && h && h.boundingBox === 'empty'; };
        const px = Math.abs(s.dx) > Math.abs(s.dz) ? 0 : this.side * Math.sign(s.dz), pz = Math.abs(s.dx) > Math.abs(s.dz) ? -this.side * Math.sign(s.dx) : 0;
        const q1 = c.offset(px, 0, pz), q2 = c.offset(px * 2, 0, pz * 2);
        if (free(q1)) return free(q2) ? q2 : q1;
      }
      return c;
    }
    return o.floored();
  }
  hasChanged() {
    if (this.spotNow()) { const r = !!this.renew; this.renew = false; return r; }
    const wasLead = this.lead, p = this.aim(), e = this.bot && this.bot.entity;
    if (this.renew) { this.renew = false; this.x = p.x; this.y = p.y; this.z = p.z; return true; }
    const dx = this.x - p.x, dy = this.y - p.y, dz = this.z - p.z;
    // хозяин встал, бот тоже стоит, но не рядом, а точка цели старая - обновить: иначе путь «пройден» и нового не будет
    // Цель та же, но путь оборвался (съехал с лестницы, толкнули, уступил) - искать снова через 1,5 с; с места так и не
    // сдвинулся (к хозяину не пройти) - всё реже, до раза в 30 с, чтобы не топтаться
    if (e && !this.bot.pathfinder.isMoving() && !this.ownerWalking() && !this.isEnd(e.position.floored())) {
      const t = Date.now(), R = (this.retry = this.retry || { at: t, wait: 1500, pos: e.position.clone() });
      if (dx || dy || dz || t - R.at > R.wait) {
        const moved = e.position.distanceTo(R.pos) > 1.5;
        R.wait = dx || dy || dz || moved ? 1500 : Math.min(30000, R.wait * 2); R.at = t; R.pos = e.position.clone();
        this.x = p.x; this.y = p.y; this.z = p.z; return true;
      }
    } else if (this.retry) this.retry = null;
    // вёл вперёд хозяина, а он встал - сразу к нему, не пробегать мимо
    if (wasLead && !this.lead && (dx || dy || dz)) { this.x = p.x; this.y = p.y; this.z = p.z; return true; }
    // стою, а хозяин пошёл - трогаться с первого его блока, не с третьего: бот стартовал на секунду позже, и за бегущим
    // разрыв 8-9 бл. так и держался до его остановки (скорости равны, стенд 12.12)
    // (хозяин ещё в пределах range - трогаться незачем: шаг и стоп, рывок)
    // хозяин идёт на бота или мимо него - не трогаться навстречу: пройдёт мимо, и бот развернётся (рывок, стенд 13.12)
    const o = this.entity, sp = o._tbSpd, toward = sp && sp.dx !== undefined && e && (o.position.x - e.position.x) * sp.dx + (o.position.z - e.position.z) * sp.dz < 0;
    const start = e && !this.bot.pathfinder.isMoving() && this.ownerWalking() && !toward && (e.position.distanceSquared(o.position) > this.rangeSq + 2 || bolting(o, e.position));
    // путь кончается (до конца меньше 3 бл.), а хозяин идёт дальше - продлить заранее: модуль пути на конце пути встаёт
    // до нового, и за бегущим бот через раз тормозил до 1-3 бл/с (стенд 13.12)
    const P = this.bot._motion && this.bot._motion.path, l = P && P.length ? P[P.length - 1] : null;
    const short = e && l && this.ownerWalking() && this.bot.pathfinder.isMoving() && Math.hypot(l.x - e.position.x, l.z - e.position.z) < 3;
    const far = e ? e.position.distanceTo(this.entity.position) / 3 : 0, thr = start || short ? 1 : Math.max(this.rangeSq, far * far);
    if (dx * dx + dy * dy + dz * dz <= thr && !(dy && Math.abs(dy) >= 2)) return false;
    this.x = p.x; this.y = p.y; this.z = p.z;
    return true;
  }
  isEnd(node) {
    const b = this.bot, e = b && b.entity;
    if (this.spot) return node.x === this.spot.x && node.y === this.spot.y && node.z === this.spot.z;
    // «стою рядом - не трогаюсь» только пока хозяин сам стоит: путь при каждом его шаге строится заново, бот в этот миг
    // «не идёт» - и правило гасило ход, когда хозяин уходил (рывки «за мной», замер на стенде 12.12: 3 остановки за проход)
    if (e && !b.pathfinder.isMoving() && !this.ownerWalking() && Math.abs(node.x - Math.floor(e.position.x)) <= 1 && Math.abs(node.z - Math.floor(e.position.z)) <= 1 && Math.abs(node.y - Math.floor(e.position.y)) <= 1) {
      // до хозяина сейчас, а не до точки цели: та обновляется, только когда он отошёл на range, и бот «рядом» стоял в 7 бл.
      const o = this.entity && this.entity.position, tx = o ? Math.floor(o.x) : this.x, ty = o ? Math.floor(o.y) : this.y, tz = o ? Math.floor(o.z) : this.z;
      const dx = tx - node.x, dy = ty - node.y, dz = tz - node.z;
      // другой этаж - не «рядом»: хозяин поднялся на вышку, а бот ждал под ней в 4-7 бл. (стенд 23.12, SEED 101)
      return Math.abs(dy) < 3 && dx * dx + dy * dy + dz * dz <= this.calmSq;
    }
    return super.isEnd(node) && !this.badEnd(node);
  }
  /** Здесь путь не кончать: хозяин этажом выше или ниже (точка цели от него отстаёт), или это середина лестницы, а он не на
   *  ней - бот повисал, съезжал вниз и ждал под вышкой (стенд 23.12, SEED 101). */
  badEnd(node) {
    const o = this.entity && this.entity.position, b = this.bot; if (!o || !b || !b.blockAt) return false;
    if (!this.ownerWalking() && Math.abs(Math.floor(o.y + 0.1) - node.y) >= 3) return true;
    const V = o.constructor, at = (x, y, z) => { const k = b.blockAt(new V(x, y, z)); return k || { name: '' }; }, L = /ladder|vine/;
    if (!L.test(at(node.x, node.y, node.z).name)) return false;
    return at(node.x, node.y - 1, node.z).boundingBox !== 'block' && !L.test(at(Math.floor(o.x), Math.floor(o.y), Math.floor(o.z)).name);
  }
}

module.exports = { install, gotoPath, GoalFollowCalm, wrap, speedOf, ownerRunning, jumpAhead, keepCourse };
