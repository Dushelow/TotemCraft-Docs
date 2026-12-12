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

  // скорость головы на этот такт (тик тела идёт раньше отправки положения в том же такте)
  bot.on('physicsTick', () => {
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
    smoothFollow(bot, tb);
  });
  return st;
}

/** Скорость сущности по смещению за ~0,3 с, бл/с: скорость игроков из пакетов не приходит (o.velocity почти всегда 0). */
function speedOf(o) {
  if (!o || !o.position) return 0;
  const now = Date.now(), s = (o._tbSpd = o._tbSpd || { p: o.position.clone(), at: now, v: 0 });
  if (now - s.at >= 300) { s.v = Math.hypot(o.position.x - s.p.x, o.position.z - s.p.z) / ((now - s.at) / 1000); s.p = o.position.clone(); s.at = now; }
  return s.v;
}

/** Следом за хозяином: рядом - шагом, а бегом - только отстав или когда хозяин сам бежит. */
function smoothFollow(bot, tb) {
  if (!tb || tb.mode !== 'follow' || !tb.followName || !bot.getControlState('sprint')) return;
  const o = tb.player && tb.player(tb.followName); if (!o) return;
  const d = o.position.distanceTo(bot.entity.position);
  // бег игрока ~5,6 бл/с, шаг ~4,3: хозяин быстрее 4,8 - бежит, бежать и боту. Было по o.velocity (всегда 0) - бот шёл
  // шагом за бегущим хозяином и отставал до 17 бл. (замер «за мной» на стенде 12.12)
  const near = (+(tb.opts && tb.opts.followDist) || 3) + 5;
  if (d < near && speedOf(o) < 4.8 && !bot.entity.isInWater) bot.setControlState('sprint', false);
}

/**
 * Цель «идти следом» с гистерезисом: пока бот идёт - подойти на range; стоит рядом - не трогаться, пока хозяин не
 * отошёл дальше range + band. Хозяин переминается или делает пару шагов - бот стоит, а не дёргается.
 */
class GoalFollowCalm extends goals.GoalFollow {
  constructor(entity, range, bot, band = 2.5) { super(entity, range); this.bot = bot; this.calmSq = (range + band) * (range + band); }
  /** Хозяин идёт: за последние ~0,3 с сместился больше чем на 0,25 бл. (скорость игроков из пакетов не приходит). */
  ownerWalking() {
    const o = this.entity; if (!o || !o.position) return false;
    const now = Date.now(), s = (o._tbWalk = o._tbWalk || { p: o.position.clone(), at: now, walking: false });
    if (now - s.at >= 300) { s.walking = o.position.distanceTo(s.p) > 0.25; s.p = o.position.clone(); s.at = now; }
    return s.walking;
  }
  /** Новый путь - только когда хозяин ушёл заметно от прежней точки, а порог растёт с отставанием (треть расстояния).
   *  Было: каждые 3 бл. хода хозяина, за бегущим - дважды в секунду; новый путь начинается с середины клетки, где бот
   *  стоит, и на каждом он притормаживал и доворачивал (разрыв 10-19 бл. на стенде 12.12). Далеко путь к точке
   *  полусекундной давности почти тот же; рядом - как раньше, по range. */
  hasChanged() {
    const p = this.entity.position.floored(), e = this.bot && this.bot.entity;
    const dx = this.x - p.x, dy = this.y - p.y, dz = this.z - p.z;
    // стою, а хозяин пошёл - трогаться с первого его блока, не с третьего: бот стартовал на секунду позже, и за бегущим
    // разрыв 8-9 бл. так и держался до его остановки (скорости равны, стенд 12.12)
    // (хозяин ещё в пределах range - трогаться незачем: шаг и стоп, рывок)
    const start = e && !this.bot.pathfinder.isMoving() && this.ownerWalking() && e.position.distanceSquared(this.entity.position) > this.rangeSq + 2;
    const far = e ? e.position.distanceTo(this.entity.position) / 3 : 0, thr = start ? 1 : Math.max(this.rangeSq, far * far);
    if (dx * dx + dy * dy + dz * dz <= thr && !(dy && Math.abs(dy) >= 2)) return false;
    this.x = p.x; this.y = p.y; this.z = p.z;
    return true;
  }
  isEnd(node) {
    const b = this.bot, e = b && b.entity;
    // «стою рядом - не трогаюсь» только пока хозяин сам стоит: путь при каждом его шаге строится заново, бот в этот миг
    // «не идёт» - и правило гасило ход, когда хозяин уходил (рывки «за мной», замер на стенде 12.12: 3 остановки за проход)
    if (e && !b.pathfinder.isMoving() && !this.ownerWalking() && Math.abs(node.x - Math.floor(e.position.x)) <= 1 && Math.abs(node.z - Math.floor(e.position.z)) <= 1 && Math.abs(node.y - Math.floor(e.position.y)) <= 1) {
      // до хозяина сейчас, а не до точки цели: та обновляется, только когда он отошёл на range, и бот «рядом» стоял в 7 бл.
      const o = this.entity && this.entity.position, tx = o ? Math.floor(o.x) : this.x, ty = o ? Math.floor(o.y) : this.y, tz = o ? Math.floor(o.z) : this.z;
      const dx = tx - node.x, dy = ty - node.y, dz = tz - node.z;
      return dx * dx + dy * dy + dz * dz <= this.calmSq;
    }
    return super.isEnd(node);
  }
}

module.exports = { install, GoalFollowCalm, wrap, speedOf };
