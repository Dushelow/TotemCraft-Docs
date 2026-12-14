// Батут из слизи, как у игрока (13.12, владелец в ноябре: «прыжки на слизь», «чтобы он был готов ко всему»): спрыгнуть
// с края на блок слизи внизу, отскочить (слизь возвращает скорость падения вверх целиком: SlimeBlock
// .updateEntityMovementAfterFallOn, у живых множитель 1,0) и в полёте довернуть на уступ, куда иначе не попасть.
// Ход появляется в поиске пути, только если та же физика тела (prismarine-physics, отскок в ней есть) ставит тело на
// уступ. Присев не отскакивают - во время хода shift отпущен.
const { Vec3 } = require('vec3');

/** Управление: до отскока - к середине слизи (с края шагом или с разбега - w.run, что из них проверила физика), после отскока - сразу к уступу: в стену под ним
 *  тело упирается и скользит вверх, над краем заходит на уступ (в воздухе разгон слабый, ждать верха нельзя). */
function control(pos, onGround, phase, w) {
  const tx = phase === 'вниз' ? w.sx : w.tx, tz = phase === 'вниз' ? w.sz : w.tz;
  const dx = tx - pos.x, dz = tz - pos.z, far = Math.hypot(dx, dz);
  const go = phase === 'вниз' ? far > 0.2 : far > (phase === 'на уступе' ? 0.15 : 0.25);
  return { forward: go, back: false, left: false, right: false, sprint: !!w.run && phase === 'вниз' && go, sneak: false, jump: false, yaw: Math.atan2(-dx, -dz) };
}

/** Фаза полёта по телу: «вниз» до касания слизи, потом «вверх», после приземления «на уступе» (дойти до середины клетки). */
function nextPhase(phase, onSlime, vy) { return phase === 'вниз' && onSlime && vy > 0.05 ? 'вверх' : phase; }

/**
 * Полёт физикой тела от середины клетки (x, fy, z) через слизь (sx, sy - верх слизи, sz) на уступ (tx, ty, tz).
 * Вернёт, где тело встало после отскока, или null.
 */
function fly(physics, PlayerState, registry, version, getBlock, from, w) {
  const world = { getBlock };
  const e = { position: new Vec3(from.x, from.y, from.z), velocity: new Vec3(0, 0, 0), onGround: true, isInWater: false, isInLava: false, isInWeb: false, isCollidedHorizontally: false, isCollidedVertically: false, elytraFlying: false, yaw: 0, pitch: 0, effects: {}, attributes: {} };
  const fake = { entity: e, version, jumpTicks: 0, jumpQueued: false, fireworkRocketDuration: 0, game: {}, inventory: { slots: [] }, registry };
  let phase = 'вниз', left = false;
  for (let t = 0; t < 140; t++) {
    const c = control(e.position, e.onGround, phase, w);
    e.yaw = c.yaw;
    const st = new PlayerState(fake, c);
    physics.simulatePlayer(st, world); st.apply(fake);
    slimeStep(e, getBlock, false);
    if (e.isInWater || e.isInLava) return null;
    const under = getBlock(new Vec3(e.position.x, e.position.y - 0.2, e.position.z));
    const onSlime = !!under && under.name === 'slime_block' && Math.abs(e.position.y - w.sy) < 0.6;
    if (e.position.y < from.y - 0.6) left = true;   // сошёл с края (первый такт onGround ещё не выставлен)
    const was = phase;
    phase = nextPhase(phase, onSlime || (phase === 'вниз' && Math.abs(e.position.y - w.sy) < 0.3 && e.velocity.y > 0.05), e.velocity.y);
    if (was === 'вниз' && phase === 'вверх') {   // касание: с запасом 0,3 от края слизи во все стороны (живое тело ложится не точно)
      const yb = w.sy - 0.5;
      for (const [ox, oz] of [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) { const b = getBlock(new Vec3(e.position.x + ox, yb, e.position.z + oz)); if (!b || b.name !== 'slime_block') return null; }
      if (w.touch) w.touch.push([e.position.x, e.position.z]);
    }
    if (phase === 'вниз' && left && e.onGround && !onSlime) return null;   // встал не на слизь
    if (phase === 'вверх' && e.onGround && !onSlime) phase = 'на уступе';
    if (phase === 'на уступе' && (!e.onGround || Math.abs(e.position.y - w.ty) > 0.01)) return null;   // сорвался с уступа
    if (phase === 'на уступе' && Math.hypot(e.velocity.x, e.velocity.z) < 0.005) return e.position.clone();
    if (phase === 'вверх' && onSlime && e.onGround && Math.abs(e.velocity.y) < 0.05) return null;   // отскок затух на слизи
  }
  return null;
}

/** Ход «батут»: тело встаёт на уступ с запасом от края. Сначала шагом, потом с разбега (дальняя слизь). Вернёт
 *  { run } - как сходить с края, или null. */
function canBounce(physics, PlayerState, registry, version, getBlock, x, fy, z, s, t) {
  // живое тело встаёт в середину клетки с точностью ~0,15: ход годен, только если проходит и со сдвигом старта
  const OFF = [[0, 0], [0.12, 0], [-0.12, 0], [0, 0.12], [0, -0.12]];
  for (const run of [false, true]) {
    const w = { sx: s.x + 0.5, sy: s.y, sz: s.z + 0.5, tx: t.x + 0.5, ty: t.y, tz: t.z + 0.5, run };
    w.touch = [];
    if (OFF.every(([ox, oz]) => {
      const p = fly(physics, PlayerState, registry, version, getBlock, { x: x + 0.5 + ox, y: fy, z: z + 0.5 + oz }, w);
      return p && Math.abs(p.x - w.tx) <= 0.35 && Math.abs(p.z - w.tz) <= 0.35 && Math.abs(p.y - t.y) <= 0.01;
    })) return { run, touch: w.touch[0] };
  }
  return null;
}

/**
 * Шаг по слизи, как в игре (SlimeBlock.stepOn): тело на слизи и почти не движется по вертикали - ход по горизонтали
 * множится на 0,4 + |vy| * 0,2 (если не крадётся). В prismarine-physics этого нет: по слизи бот шёл бы в 2,5 раза
 * быстрее игрока - для античита это «скорость». Порядок с трением не важен: оба множат скорость.
 */
function slimeStep(e, getBlock, sneak) {
  if (!e.onGround || sneak) return;
  const b = getBlock(new Vec3(e.position.x, e.position.y - 0.2, e.position.z));
  if (!b || b.name !== 'slime_block') return;
  const d = Math.abs(e.velocity.y);
  if (d < 0.1) { const k = 0.4 + d * 0.2; e.velocity.x *= k; e.velocity.z *= k; }
}

/**
 * Тело: ход m.bounce на ближайшем шаге - встать в середину клетки края и дальше тем же управлением, что проверяла физика, со своим взглядом (модуль пути смотрел
 * бы на точку уступа и шёл бы к ней мимо слизи). Неудача - два промаха подряд, и 3 мин этот ход не предлагается.
 */
function attach(bot, log) {
  if (bot._bounceAttached) return; bot._bounceAttached = true;
  const fails = bot._bounceFail = bot._bounceFail || new Map();
  let S = null, lastM = null;
  const done = (why, failed) => {
    if (why && log) log(why);
    if (failed && S) { const f = fails.get(S.m.bounce.key) || { n: 0 }; fails.set(S.m.bounce.key, { n: f.n + 1, at: Date.now() }); }
    if (!failed && S) fails.delete(S.m.bounce.key);
    if (S) lastM = S.m;
    bot._jumpMoveAt = null;
    S = null; bot._windLook = null; bot.setControlState('forward', false);
  };
  bot.on('physicsTick', () => {
    try {
      const e = bot.entity; if (!e) return;
      // шаг по слизи у самого тела (см. slimeStep)
      slimeStep(e, (v) => bot.blockAt(v), bot.getControlState('sneak'));
      const path = bot._navPath, m = path && path[0];
      if (!S) {
        if (!m || !m.bounce || m === lastM || !bot.pathfinder || !bot.pathfinder.isMoving()) return;   // законченный ход не повторять (модуль пути сдвигает шаг не сразу)
        // начинать только у клетки старта: после хода модуль пути может пересчитать путь и выдать тот же ход заново,
        // и тело пошло бы обратно к краю (стенд 14.12: с уступа назад в яму)
        const q = m.bounce, ep = e.position;
        if (Math.abs(ep.y - q.fy) > 0.6 || Math.hypot(q.from[0] + 0.5 - ep.x, q.from[1] + 0.5 - ep.z) > 1.3) return;
        S = { m, phase: 'подход', at: Date.now(), left: false }; bot._jumpMoveAt = Date.now();
      }
      if (S.m !== m && S.phase === 'подход') return done();
      const w = S.m.bounce, p = e.position;
      if (Date.now() - S.at > 10000) return done('батут: не вышло за 10 с', true);
      if (S.phase === 'подход') {   // как в проверке: с середины клетки, стоя
        const cx = w.from[0] + 0.5, cz = w.from[1] + 0.5, dx = cx - p.x, dz = cz - p.z, far = Math.hypot(dx, dz);
        bot._windLook = { yaw: Math.atan2(-dx, -dz), pitch: 0 };
        bot.setControlState('forward', far > 0.15); bot.setControlState('sprint', false); bot.setControlState('jump', false); bot.setControlState('sneak', false);
        if (far > 0.15 || !e.onGround || Math.hypot(e.velocity.x, e.velocity.z) > 0.02) return;
        S.phase = 'вниз';
      }
      const under = bot.blockAt(new Vec3(p.x, p.y - 0.2, p.z));
      const onSlime = !!under && under.name === 'slime_block' && Math.abs(p.y - w.sy) < 0.6;
      if (p.y < w.fy - 0.6) S.left = true;
      const was = S.phase;
      S.phase = nextPhase(S.phase, onSlime || (S.phase === 'вниз' && Math.abs(p.y - w.sy) < 0.3 && e.velocity.y > 0.05), e.velocity.y);
      if (was === 'вниз' && S.phase === 'вверх') S.touch = `${p.x.toFixed(2)} ${p.z.toFixed(2)}${w.touch ? ` (ждал ${w.touch[0].toFixed(2)} ${w.touch[1].toFixed(2)})` : ''}`;
      const c = control(p, e.onGround, S.phase, w);
      bot._windLook = { yaw: c.yaw, pitch: 0 };
      bot.setControlState('forward', c.forward); bot.setControlState('sprint', c.sprint); bot.setControlState('jump', false); bot.setControlState('sneak', false);
      if (S.phase === 'вниз' && S.left && e.onGround && !onSlime) return done(`батут: встал не на слизь (${p.x.toFixed(2)} ${p.y.toFixed(1)} ${p.z.toFixed(2)}${w.touch ? `, ждал ${w.touch[0].toFixed(2)} ${w.touch[1].toFixed(2)}` : ''})`, true);
      if (S.phase === 'вверх' && e.onGround && !onSlime) {
        if (Math.abs(p.y - w.ty) >= 0.6) return done(`батут: встал не на уступ (${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)})`, true);
        S.phase = 'на уступе';
      }
      if (S.phase === 'на уступе' && !S.landAt) S.landAt = Date.now();
      // на уступе: дальше ведёт модуль пути (он и дотянет до середины клетки); ждать полной остановки - спорить с ним
      if (S.phase === 'на уступе' && (Math.hypot(w.tx - p.x, w.tz - p.z) < 0.35 || Math.hypot(e.velocity.x, e.velocity.z) < 0.02 || Date.now() - S.landAt > 600)) return done(`батут: отскок на уступ ${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)} за ${((Date.now() - S.at) / 1000).toFixed(1)} с, слизь задета в ${S.touch}`);
      if (S.phase === 'вверх' && onSlime && e.onGround && Math.abs(e.velocity.y) < 0.05) return done('батут: отскок затух', true);
    } catch (er) { done('батут: сбой ' + er.message); }
  });
}

module.exports = { fly, canBounce, slimeStep, attach };
