// Тело и движущееся/яма из сферы (08.12, «Открыто»: сфера только сообщала, тело ими не пользовалось).
//  threat() - летит или едет прямо в бота (стрела, трезубец, снежок, огненный шар, вагонетка, лодка): когда пролетит
//             ближе всего и на сколько; куда шагнуть вбок, чтобы разойтись. Игроки и мобы - не здесь (мобы - guard.js).
//  pitOut() - застрял в яме, а край в 1 бл. есть: на какой край прыгать (ближе к цели).
//  sideKey() - мировое направление -> клавиша шага вбок при текущем повороте головы (физика prismarine-physics).
const FAST = /arrow|trident|fireball|snowball|egg|potion|wind_charge|shulker_bullet|llama_spit|minecart|boat|raft/;

/** me: позиция ног; ents: [{id, name, position, velocity}]; prev: Map id -> {x,y,z,at} (меняется здесь); now: мс. */
function threat(me, ents, prev, now) {
  let best = null; const seen = new Set();
  for (const e of ents) {
    if (!e || !e.position || !FAST.test(e.name || '')) continue;
    seen.add(e.id);
    const o = prev.get(e.id); prev.set(e.id, { x: e.position.x, y: e.position.y, z: e.position.z, at: now });
    const rx = e.position.x - me.x, ry = e.position.y - (me.y + 0.9), rz = e.position.z - me.z;
    if (Math.hypot(rx, ry, rz) > 16) continue;
    // скорость: по прошлому замеру (до 1 с), иначе из пакета скорости (летящее), бл./с
    let vx = 0, vy = 0, vz = 0; const dt = o ? (now - o.at) / 1000 : 0;
    if (o && dt > 0.04 && dt < 1) { vx = (e.position.x - o.x) / dt; vy = (e.position.y - o.y) / dt; vz = (e.position.z - o.z) / dt; }
    else if (e.velocity) { vx = e.velocity.x * 20; vy = e.velocity.y * 20; vz = e.velocity.z * 20; }
    const v2 = vx * vx + vy * vy + vz * vz; if (v2 < 9) continue;   // медленнее 3 бл./с - не угроза
    const t = -(rx * vx + ry * vy + rz * vz) / v2;                // когда ближе всего
    if (t < 0 || t > 1.2) continue;
    const cx = rx + vx * t, cy = ry + vy * t, cz = rz + vz * t, miss = Math.hypot(cx, cy, cz);
    if (miss > 1.0) continue;
    // вбок поперёк движения, в ту сторону, где бот и так от линии полёта
    const h = Math.hypot(vx, vz); if (h < 0.5) continue;           // падает сверху - вбок не поможет
    let nx = -vz / h, nz = vx / h; if (-(cx * nx + cz * nz) < 0) { nx = -nx; nz = -nz; }
    if (!best || t < best.t) best = { id: e.id, name: e.name, t, miss, dir: [nx, nz] };
  }
  for (const k of prev.keys()) if (!seen.has(k)) prev.delete(k);
  return best;
}

/** S - сфера (sphere.js), pos - ноги, goal {x,z} или null: край ямы в 1 бл., куда прыгать, ближе к цели. */
function pitOut(S, goal) {
  if (!S || !S.pit || !S.pit.out || !S.pit.out.length) return null;
  const [px, , pz] = S.pos;
  const sc = (r) => goal ? Math.hypot(px + r.dx + 0.5 - goal.x, pz + r.dz + 0.5 - goal.z) : Math.hypot(r.dx, r.dz);
  return S.pit.out.slice().sort((u, v) => sc(u) - sc(v))[0];
}

/** Мировое направление [dx, dz] -> клавиша при повороте yaw: вбок, а если смотрит вдоль - вперёд или назад
 *  (prismarine-physics applyHeading, y2 = pi - yaw: вперёд (-sin y2, cos y2), вправо (-cos y2, -sin y2)). */
function sideKey(yaw, dir) {
  const y2 = Math.PI - yaw, F = [-Math.sin(y2), Math.cos(y2)], R = [-Math.cos(y2), -Math.sin(y2)];
  const f = dir[0] * F[0] + dir[1] * F[1], r = dir[0] * R[0] + dir[1] * R[1];
  return Math.abs(r) >= Math.abs(f) ? (r > 0 ? 'right' : 'left') : (f > 0 ? 'forward' : 'back');
}

module.exports = { threat, pitOut, sideKey, FAST };
