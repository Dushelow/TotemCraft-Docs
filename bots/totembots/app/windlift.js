// Подъём зарядом ветра, как у игрока (13.12, владелец: «лифты на зарядах ветра»): встать под уступом, посмотреть под
// ноги, бросить заряд в пол - взрыв подбрасывает тело, в полёте довернуть на уступ.
// Отдача - по правилам игры (ServerExplosion.hurtEntities у заряда: радиус 1,2, сила 1,22): (1 - d / 2,4) * 1,22, где d -
// от ног до места взрыва, направление от места взрыва к глазам (под ногами - вверх). Замер на стенде 26.3: стоя +6,1 бл.
// (отдача 1,09), в прыжке до +8,3, но в прыжке отдача зависит от такта взрыва, а он приходит через 2-5 тактов после
// броска (на стенде бот трижды недолетал). Поэтому бросок стоя: тело на полу, пока летит заряд, отдача всегда одна.
// Выше 5 бл. - бросок в тот же такт, что прыжок (замер 14.12, 25 бросков): взрыв приходит через 1-3 такта после прыжка,
// сервер считает отдачу по ногам на +0,42 или +0,75 (1,13 или 0,96) - подъём 9,1-12,1 бл., всегда больше 9. Падение с
// высшей точки на уступ бывает до ~3 бл. и больше (урон): такой ход - только при запасе здоровья.
// Ход появляется в поиске пути, только если та же физика тела (prismarine-physics) ставит его на уступ. Заряды - свои,
// из инвентаря; заряд тратится.
const { Vec3 } = require('vec3');

const R2 = 2.4, POWER = 1.22, EYE = 1.62;
/** Отдача взрыва заряда (вверх, бл./такт) для ног на высоте feet над местом взрыва cy. */
function kick(feet, cy) { const d = Math.abs(feet - cy); return d >= R2 ? 0 : (1 - d / R2) * POWER; }
/** Задержки взрыва (тактов после броска): на стенде 2-5. Стоя они не меняют отдачу, но проверяем обе крайние. */
const DELAYS = [2, 5];
/** Бросок в прыжке: [такт прихода взрыва после прыжка, отдача]. Замер 14.12: 1-3 такта, отдача 1,13 или 0,96; высшая точка
 *  12,1/11,3/10,4 (1,13) и 9,1 (0,96 на 2-м такте) - модель повторяет до 0,01 бл. С запасом: 0,96 и на 1-м, и на 3-м такте. */
const JUMP_CASES = [[1, 1.13], [2, 1.13], [3, 1.13], [1, 0.96], [2, 0.96], [3, 0.96]];

/** Управление в полёте: до взрыва стоять; после - к середине уступа, когда ноги выше его пола. В прыжке (полёт выше
 *  и дольше) отпустить заранее, по скорости к цели (подобрано по модели: тело встаёт в 0,3 от середины при любой
 *  задержке взрыва) - иначе перелетало середину уступа. */
function control(pos, onGround, t, boosted, w, vel) {
  const dx = w.tx - pos.x, dz = w.tz - pos.z, far = Math.hypot(dx, dz);
  const above = pos.y >= w.ty + 0.15;
  const toward = vel && far > 1e-6 ? Math.max(0, (vel.x * dx + vel.z * dz) / far) : 0;
  return { forward: boosted && above && far > 0.25 + (w.jump ? toward * 4 : 0), back: false, left: false, right: false, sprint: false, sneak: false, jump: false, yaw: Math.atan2(-dx, -dz) };
}

/**
 * Полёт физикой тела: старт в середине клетки (x, fy, z), бросок на такте 0 стоя, взрыв через delay тактов на полу под
 * стартом (+0,25, как у заряда на стенде). Вернёт, где тело встало, или null (упёрлось, вода, не встало).
 */
function fly(physics, PlayerState, registry, version, getBlock, from, w, delay, jumpKb) {
  const world = { getBlock };
  const e = { position: new Vec3(from.x, from.y, from.z), velocity: new Vec3(0, 0, 0), onGround: true, isInWater: false, isInLava: false, isInWeb: false, isCollidedHorizontally: false, isCollidedVertically: false, elytraFlying: false, yaw: 0, pitch: -Math.PI / 2, effects: {}, attributes: {} };
  const fake = { entity: e, version, jumpTicks: 0, jumpQueued: false, fireworkRocketDuration: 0, game: {}, inventory: { slots: [] }, registry };
  const cy = from.y + 0.25, hit = delay;
  let boosted = false, prevFeet = from.y, top = from.y;
  for (let t = 0; t < 90; t++) {
    if (t === hit) { e.velocity.y += jumpKb || kick(prevFeet, cy); boosted = true; }   // сервер считает по положению такт назад
    prevFeet = e.position.y;
    const c = control(e.position, e.onGround, t, boosted, jumpKb ? { ...w, jump: true } : w, e.velocity);
    if (jumpKb && t === 0) c.jump = true;
    e.yaw = c.yaw;
    const st = new PlayerState(fake, c);
    physics.simulatePlayer(st, world); st.apply(fake);
    if (e.isInWater || e.isInLava) return null;
    top = Math.max(top, e.position.y);
    if (boosted && e.onGround && t > hit + 1) { const r = e.position.clone(); r.fall = top - r.y; return r; }
    if (e.position.y < from.y - 1) return null;
  }
  return null;
}

/**
 * Ход «подъём зарядом» из клетки (ноги fy) на уступ (tx, ty, tz): тело встаёт на уступ при любой задержке взрыва.
 * Сначала бросок стоя; не выходит - в прыжке. Вернёт false или { jump, fall } (fall - наибольшее падение на уступ, бл.).
 */
function canLift(physics, PlayerState, registry, version, getBlock, x, fy, z, tx, ty, tz) {
  const from = { x: x + 0.5, y: fy, z: z + 0.5 }, w = { tx: tx + 0.5, ty, tz: tz + 0.5 };
  // на уступ с запасом от края (0,15): на самом краю живое тело с чуть другим ходом срывалось бы вниз
  const on = (p) => p && Math.abs(p.x - tx - 0.5) <= 0.35 && Math.abs(p.z - tz - 0.5) <= 0.35 && Math.abs(p.y - ty) <= 0.01;
  // стоя - до 5,5 бл. (высшая точка 6,1), в прыжке - выше 5 (ниже стоя надёжнее и без падения). Худший случай первым:
  // не долетает - остальные не считать (поиск пути проверяет так сотни уступов)
  const ways = [];
  if (ty - fy <= 5.5) ways.push([false, DELAYS.map((d) => [d, 0])]);
  if (ty - fy > 5) ways.push([true, [...JUMP_CASES].reverse()]);
  for (const [jump, cases] of ways) {
    let fall = 0, ok = true;
    for (const [d, kb] of cases) {
      const p = fly(physics, PlayerState, registry, version, getBlock, from, w, d, kb);
      if (!on(p)) { ok = false; break; }
      fall = Math.max(fall, p.fall);
    }
    if (ok) return { jump, fall };
  }
  return false;
}

/** Сколько зарядов у тела. */
function charges(bot) { try { return bot.inventory.items().filter((i) => i.name === 'wind_charge').reduce((s, i) => s + i.count, 0); } catch { return 0; } }

/**
 * Тело: ход m.wind на ближайшем шаге - встать в середину клетки старта, заряд в руку, голову вниз (ждать, пока голова
 * довернётся: бросок уходит на сервер по голове), прыжок, бросок, после взрыва - к уступу тем же управлением, что
 * проверяла физика. Взгляд модуля пути (bot.look каждый такт) на время подъёма перехвачен.
 */
function attach(bot, log) {
  if (bot._windAttached) return; bot._windAttached = true;
  const look0 = bot.look.bind(bot);
  bot.look = (yaw, pitch, force) => (bot._windLook ? look0(bot._windLook.yaw, bot._windLook.pitch, true) : look0(yaw, pitch, force));
  let S = null, lastM = null;   // S: { m, phase, t, at }; lastM - последний законченный ход
  // неудачная попытка (взрыв опоздал, упал обратно) - запомнить: два промаха подряд - 3 мин этот подъём не предлагать
  const fails = bot._windFail = bot._windFail || new Map();
  const done = (why, failed) => {
    if (why && log) log(why);
    if (failed && S && S.m && S.m.wind) { const k = S.m.wind.key; const f = fails.get(k) || { n: 0 }; fails.set(k, { n: f.n + 1, at: Date.now() }); }
    if (S) lastM = S.m;
    bot._jumpMoveAt = null;
    S = null; bot._windLook = null; for (const k of ['forward', 'jump', 'sprint']) bot.setControlState(k, false);
  };
  bot.on('physicsTick', () => {
    try {
      const e = bot.entity, path = bot._navPath, m = path && path[0];
      if (!e) return;
      if (!S) {
        if (!m || !m.wind || m === lastM || !bot.pathfinder || !bot.pathfinder.isMoving()) return;   // законченный ход не повторять (модуль пути сдвигает шаг не сразу)
        // начинать только у клетки старта: после хода модуль пути может пересчитать путь и выдать тот же ход заново,
        // и тело пошло бы обратно к краю (стенд 14.12: с уступа назад в яму)
        const q = m.wind, ep = e.position;
        if (Math.abs(ep.y - q.fy) > 0.6 || Math.hypot(q.from[0] + 0.5 - ep.x, q.from[1] + 0.5 - ep.z) > 1.3) return;
        S = { m, phase: 'подход', t: 0, at: Date.now() }; bot._jumpMoveAt = Date.now();
      }
      if (S.m !== m && S.phase !== 'полёт') return done();
      const w = S.m.wind, p = e.position, cx = w.from[0] + 0.5, cz = w.from[1] + 0.5;
      if (Date.now() - S.at > 12000) return done('подъём зарядом: не вышло за 12 с', true);
      if (S.phase === 'подход') {
        const dx = cx - p.x, dz = cz - p.z;
        if (Math.hypot(dx, dz) > 0.15 || !e.onGround) {
          bot._windLook = { yaw: Math.atan2(-dx, -dz), pitch: 0 };
          bot.setControlState('forward', Math.hypot(dx, dz) > 0.15); bot.setControlState('sprint', false); bot.setControlState('jump', false);
          return;
        }
        for (const k of ['forward', 'jump', 'sprint']) bot.setControlState(k, false);
        const it = bot.inventory.items().find((i) => i.name === 'wind_charge');
        if (!it) return done('подъём зарядом: зарядов нет');
        S.phase = 'готовлюсь';
        const yaw = Math.atan2(-(w.tx + 0.5 - p.x), -(w.tz + 0.5 - p.z));
        bot._windLook = { yaw, pitch: -Math.PI / 2 };
        Promise.resolve(bot.heldItem && bot.heldItem.name === 'wind_charge' ? null : bot.equip(it, 'hand'))
          .then(() => look0(yaw, -Math.PI / 2, true))
          .then(() => { if (S && S.phase === 'готовлюсь') { S.phase = 'прыжок'; S.t = 0; } })
          .catch(() => done('подъём зарядом: заряд в руку не взялся'));
        return;
      }
      if (S.phase === 'готовлюсь') { for (const k of ['forward', 'jump', 'sprint']) bot.setControlState(k, false); return; }
      if (S.phase === 'прыжок') {   // бросок стоя (см. в начале файла)
        for (const k of ['forward', 'jump', 'sprint']) bot.setControlState(k, false);
        if (!e.onGround || Math.hypot(e.velocity.x, e.velocity.z) > 0.02) return;   // встать неподвижно
        bot.activateItem(); S.phase = 'полёт'; S.t = 0; S.vy = e.velocity.y; S.boosted = false;
        if (w.jump) { bot.setControlState('jump', true); S.vy = 0.42; }   // бросок в прыжке: прыжок в тот же такт (см. в начале файла)
        return;
      }
      if (S.phase === 'полёт') {
        S.t++;
        if (!S.boosted && (e.velocity.y > S.vy + 0.3 || S.t > 12)) { S.boosted = true; S.kt = S.t; }   // взрыв пришёл (или не придёт уже)
        S.top = Math.max(S.top || 0, p.y);
        S.vy = e.velocity.y;
        const c = control(p, e.onGround, S.t, S.boosted, { tx: w.tx + 0.5, ty: w.ty, tz: w.tz + 0.5, jump: !!w.jump }, e.velocity);
        bot._windLook = { yaw: c.yaw, pitch: 0 };
        bot.setControlState('forward', c.forward); bot.setControlState('jump', !!w.jump && S.t <= 1); bot.setControlState('sprint', false);
        if (S.boosted && e.onGround && S.t > 3) {
          const ok = Math.abs(p.y - w.ty) < 0.6;   // на высоте уступа (в соседней клетке - тоже: дальше ведёт путь)
          if (ok) fails.delete(w.key);
          return done(ok ? null : `подъём зарядом: встал не на уступ (${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}; взлёт ${S.top ? (S.top - w.fy).toFixed(1) : '?'} бл., взрыв на ${S.kt || '-'} такте)`, !ok);
        }
      }
    } catch (er) { done('подъём зарядом: сбой ' + er.message); }
  });
}

module.exports = { kick, fly, canLift, charges, attach, DELAYS, JUMP_CASES };
