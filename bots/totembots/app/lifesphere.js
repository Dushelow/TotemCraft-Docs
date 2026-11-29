// Сцена восприятия для окна «Жизнь» (29.11): 3D из сферы бота (sphere.js: сетка занятости 17x15x17 вокруг ног, 128
// лучей во все стороны, движущееся) в духе визуализации Tesla - чёрный фон, серые блоки, белая фигура бота, цвет
// только для близости (белый, жёлтый, оранжевый, красный - как линии Lane Assist). Камера за спиной бота, по его
// взгляду. Рисует сама, на <canvas>, без библиотек: видимые грани блоков по удалённости от камеры (художник).
// Показывает только то, что бот правда ощущает: данные - state.life.sphere, без выдумок; нет данных - так и пишет.
// Дёшево для слабых компьютеров (29.11): сцена считается заново, только когда пришли новые данные (раз в секунду) или
// камера поворачивается; в остальное время готовая картинка копируется и сверху рисуется только бегущее кольцо,
// ~10 кадров в секунду вместо 30. Люди - фигурой (ноги, тело, голова), а не столбиком.
(function () {
  const PROX = [[1.5, '#e94b4b'], [2.5, '#f28c38'], [4, '#f5d547'], [6.5, '#f2f2f2']];
  const proxCol = (d) => { for (const [m, c] of PROX) if (d <= m) return c; return null; };
  // знаки сетки: # твёрдое, ~ вода, ! опасно, H лестница, + дверь/люк, _ низкое; . свободно, ? не прогружено
  const BASE = { '#': [118, 118, 118], '~': [58, 88, 124], '!': [168, 66, 60], H: [150, 132, 100], '+': [128, 118, 100], _: [104, 104, 104] };
  const SX = 17, SY = 15, SZ = 17, OX = -8, OY = -6, OZ = -8;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  class SphereView {
    constructor(canvas) { this.c = canvas; this.g = canvas.getContext('2d'); this.yaw = 0; this.tYaw = 0; this.data = null; this.raf = 0; this.on = false; this.last = 0; }
    set(sph, yaw) { this.data = sph || null; if (typeof yaw === 'number' && isFinite(yaw)) { if (!this.seen) this.yaw = yaw; this.tYaw = yaw; this.seen = true; } this.kick(); }
    start() { this.on = true; this.kick(); }
    stop() { this.on = false; }
    kick() { if (!this.raf) this.raf = requestAnimationFrame((t) => this.frame(t)); }
    frame(t) {
      this.raf = 0;
      if (!this.c.isConnected) return;
      let d = this.tYaw - this.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      this.yaw += d * 0.12;
      // камера поворачивается - ~30 кадров в секунду, стоит - ~10 (только кольцо «прощупывания» поверх готовой сцены)
      if (t - this.last > (Math.abs(d) > 0.002 ? 32 : 100)) { this.last = t; this.t = t; this.draw(); }
      if (this.on || Math.abs(d) > 0.002) this.kick();
    }
    // камера за спиной: вперёд - по взгляду бота (mineflayer: yaw 0 - на -Z, растёт против часовой)
    camera(w, h) {
      const f = [-Math.sin(this.yaw), 0, -Math.cos(this.yaw)], B = [0.5, 0, 0.5];
      const E = [B[0] - f[0] * 10.5, 8.5, B[2] - f[2] * 10.5], T = [B[0] + f[0] * 2.2, 0.4, B[2] + f[2] * 2.2];
      const fw = norm(sub(T, E)), rt = norm(cross(fw, [0, 1, 0])), up = cross(rt, fw);
      const F = Math.min(w * 0.95, h * 1.25);
      return { E, f, B, proj: (p) => { const v = sub(p, E), z = dot(v, fw); if (z < 0.3) return null; return [w / 2 + dot(v, rt) / z * F, h * 0.58 - dot(v, up) / z * F, z]; } };
    }
    draw() {
      const c = this.c, g = this.g, dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) return;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const S = this.data, key = [w, h, dpr, this.yaw.toFixed(3)].join('|');
      // та же сцена - готовая картинка и кольцо поверх
      if (this.cache && this.cacheKey === key && this.cacheData === S && this.cam) {
        g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(this.cache, 0, 0); g.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.pulse(this.cam); return;
      }
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
      const cam = this.camera(w, h), P = cam.proj, B = cam.B;
      // земля вокруг: тонкие кольца расстояний (2, 4, 6, 8 бл.) - масштаб сцены
      g.lineWidth = 1;
      for (const r of [2, 4, 6, 8]) this.ring(P, B[0], 0.02, B[2], r, `rgba(255,255,255,${r === 8 ? 0.05 : 0.07})`);
      if (!S || !S.grid) {
        g.fillStyle = '#666'; g.font = '13px Inter, "Segoe UI", sans-serif'; g.textAlign = 'center';
        g.fillText('бот не в игре - восприятия нет', w / 2, h / 2); return;
      }
      const grid = S.grid, at = (x, y, z) => { if (x < OX || x > OX + SX - 1 || y < OY || y > OY + SY - 1 || z < OZ || z > OZ + SZ - 1) return '?'; return grid[((y - OY) * SZ + (z - OZ)) * SX + (x - OX)] || '?'; };
      const solid = (ch) => !!BASE[ch];
      const faces = [];
      // грани блоков, у которых сосед свободен; выше головы (dy >= 2) - полупрозрачно, чтобы не закрывать бота
      for (let y = OY; y < OY + SY; y++) for (let z = OZ; z < OZ + SZ; z++) for (let x = OX; x < OX + SX; x++) {
        const ch = at(x, y, z); if (!solid(ch)) continue;
        const r = Math.hypot(x + 0.5 - B[0], z + 0.5 - B[2]);
        const fog = Math.max(0.12, Math.min(1, 1.25 - r / 9));
        const over = y >= 2 ? 0.16 : 1;
        const low = ch === '_' ? 0.5 : 1;
        const add = (n, quad, shade) => {
          const nb = at(x + n[0], y + n[1], z + n[2]); if (solid(nb) && nb !== '_') return;
          const cen = [0, 0, 0]; for (const q of quad) { cen[0] += q[0] / 4; cen[1] += q[1] / 4; cen[2] += q[2] / 4; }
          if (dot(n, sub(cam.E, cen)) <= 0) return;
          // земля (ниже ног) - тёмная, препятствия на уровне бота и выше - светлее: как дорога и машины у Tesla
          const ground = y < 0 ? 0.5 : 1;
          faces.push({ quad, z: Math.hypot(...sub(cam.E, cen)), col: BASE[ch], shade: shade * ground, a: fog * over, edge: (y < 0 ? 0.05 : 0.12) * fog * over });
        };
        const x0 = x, x1 = x + 1, y0 = y, y1 = y + low, z0 = z, z1 = z + 1;
        add([0, 1, 0], [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], 1);
        add([1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], 0.7);
        add([-1, 0, 0], [[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], 0.7);
        add([0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], 0.58);
        add([0, 0, -1], [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], 0.58);
      }
      // бот - белая фигура; движущиеся рядом - серые фигуры
      const box = (cx, cy, cz, sx, sy, sz, col, a, tag) => {
        const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy, y1 = cy + sy, z0 = cz - sz / 2, z1 = cz + sz / 2;
        const qs = [[[0, 1, 0], [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], 1], [[1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], 0.78],
          [[-1, 0, 0], [[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], 0.78], [[0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], 0.66], [[0, 0, -1], [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], 0.66]];
        for (const [n, quad, shade] of qs) { const cen = [cx, (y0 + y1) / 2, cz]; if (dot(n, sub(cam.E, [cen[0] + n[0] * sx / 2, cen[1] + n[1] * sy / 2, cen[2] + n[2] * sz / 2])) <= 0) continue; faces.push({ quad, z: Math.hypot(...sub(cam.E, cen)) - 0.01, col, shade, a, edge: 0.25 * a, tag }); }
      };
      // фигура человека: ноги, тело, голова (столбик 0,6 x 1,8 читался как палка)
      const man = (cx, cy, cz, colr, a) => { box(cx, cy, cz, 0.5, 0.75, 0.28, colr.map((q) => q * 0.82), a); box(cx, cy + 0.75, cz, 0.62, 0.72, 0.32, colr, a); box(cx, cy + 1.47, cz, 0.46, 0.46, 0.46, colr, a); };
      man(B[0], 0, B[2], [236, 236, 236], 1);
      const pos = S.pos || [0, 0, 0], movers = [];
      for (const m of (S.moving || []).slice(0, 12)) {
        const mx = m.x - pos[0] + 0.5, my = m.y - pos[1], mz = m.z - pos[2] + 0.5;
        if (Math.abs(mx) > 12 || Math.abs(mz) > 12 || Math.abs(my) > 8) continue;
        const tall = m.kind === 'игрок' || /zombie|skeleton|villager|witch|enderman|piglin|pillager|vindicator/.test(m.kind || '') ? 1.8 : /item|arrow|experience/.test(m.kind || '') ? 0.3 : 1;
        if (tall > 1.5) man(mx, my, mz, m.kind === 'игрок' ? [190, 190, 190] : [140, 140, 140], 0.95);
        else box(mx, my, mz, tall < 0.5 ? 0.3 : 0.9, tall < 0.5 ? 0.3 : 0.8, tall < 0.5 ? 0.3 : 0.5, [140, 140, 140], 0.95);
        movers.push({ m, p: [mx, my, mz], top: [mx, my + tall + 0.35, mz] });
      }
      faces.sort((u, v) => v.z - u.z);
      // лучи сферы - едва видны: «прощупывание» во все стороны, вверх и вниз
      const O = [B[0], 1.62, B[2]], o2 = P(O);
      const rays = S.rays || [];
      if (o2) {
        g.lineWidth = 1;
        for (const r of rays) { const e = P([O[0] + r[0] * r[3], O[1] + r[1] * r[3], O[2] + r[2] * r[3]]); if (!e) continue; g.strokeStyle = `rgba(255,255,255,${r[3] < 6.5 ? 0.06 : 0.025})`; g.beginPath(); g.moveTo(o2[0], o2[1]); g.lineTo(e[0], e[1]); g.stroke(); }
      }
      // грани
      for (const f of faces) {
        const pts = f.quad.map(P); if (pts.some((p) => !p)) continue;
        const k = f.shade, c0 = f.col;
        g.fillStyle = `rgba(${Math.round(c0[0] * k)},${Math.round(c0[1] * k)},${Math.round(c0[2] * k)},${f.a.toFixed(3)})`;
        g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < 4; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); g.fill();
        if (f.edge > 0.02) { g.strokeStyle = `rgba(255,255,255,${f.edge.toFixed(3)})`; g.lineWidth = 1; g.stroke(); }
      }
      // точки упора близких лучей - цветом близости; упор в пол под ногами - не опасность, его не красим
      for (const r of rays) {
        if (r[3] > 6.5 || O[1] + r[1] * r[3] < 0.15) continue; const col = proxCol(r[3]); const e = P([O[0] + r[0] * r[3], O[1] + r[1] * r[3], O[2] + r[2] * r[3]]); if (!e || !col) continue;
        g.fillStyle = col; g.globalAlpha = r[3] < 2.5 ? 0.9 : 0.5; g.beginPath(); g.arc(e[0], e[1], r[3] < 2.5 ? 2.2 : 1.6, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
      }
      // «линии близости» вокруг бота (как Lane Assist): 16 секторов по горизонтальным лучам, ближе - теплее цвет
      const SEC = 16, best = new Array(SEC).fill(99);
      for (const r of rays) { if (Math.abs(r[1]) > 0.45 || O[1] + r[1] * r[3] < 0.15) continue; const a = Math.atan2(r[2], r[0]); const i = ((Math.round(a / (2 * Math.PI) * SEC) % SEC) + SEC) % SEC; best[i] = Math.min(best[i], r[3]); }
      g.lineCap = 'round';
      for (let i = 0; i < SEC; i++) {
        const col = proxCol(best[i]); if (!col) continue;
        const a0 = (i - 0.42) / SEC * 2 * Math.PI, a1 = (i + 0.42) / SEC * 2 * Math.PI, pts = [];
        for (let k = 0; k <= 6; k++) { const a = a0 + (a1 - a0) * k / 6; const p = P([B[0] + Math.cos(a) * 1.15, 0.04, B[2] + Math.sin(a) * 1.15]); if (p) pts.push(p); }
        if (pts.length < 2) continue;
        g.strokeStyle = col; g.lineWidth = best[i] < 2.5 ? 3.2 : 2.2; g.globalAlpha = best[i] < 4 ? 0.95 : 0.55;
        g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) g.lineTo(p[0], p[1]); g.stroke(); g.globalAlpha = 1;
      }
      // движущиеся: подпись и линия к боту, если сближается (цвет - по расстоянию)
      g.font = '11px Inter, "Segoe UI", sans-serif'; g.textAlign = 'center';
      for (const { m, p, top } of movers) {
        const t2 = P(top); if (t2) { g.fillStyle = '#a0a0a0'; g.fillText(String(m.name || '').slice(0, 16), t2[0], t2[1]); }
        if (m.closing > 0.3) { const col = proxCol(m.d) || 'rgba(255,255,255,.35)'; const a = P([B[0], 0.05, B[2]]), b = P([p[0], p[1] + 0.05, p[2]]); if (a && b) { g.strokeStyle = col; g.lineWidth = 1.5; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); g.setLineDash([]); } }
      }
      // направление взгляда: шеврон перед ботом
      const ch = [[B[0] + cam.f[0] * 1.9 - cam.f[2] * 0.35, 0.04, B[2] + cam.f[2] * 1.9 + cam.f[0] * 0.35], [B[0] + cam.f[0] * 2.4, 0.04, B[2] + cam.f[2] * 2.4], [B[0] + cam.f[0] * 1.9 + cam.f[2] * 0.35, 0.04, B[2] + cam.f[2] * 1.9 - cam.f[0] * 0.35]].map(P);
      if (ch.every(Boolean)) { g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 2; g.beginPath(); g.moveTo(ch[0][0], ch[0][1]); g.lineTo(ch[1][0], ch[1][1]); g.lineTo(ch[2][0], ch[2][1]); g.stroke(); }
      // запомнить готовую сцену (без кольца)
      if (!this.cache) this.cache = document.createElement('canvas');
      if (this.cache.width !== c.width || this.cache.height !== c.height) { this.cache.width = c.width; this.cache.height = c.height; }
      const cg = this.cache.getContext('2d'); cg.setTransform(1, 0, 0, 1, 0, 0); cg.clearRect(0, 0, c.width, c.height); cg.drawImage(c, 0, 0);
      this.cacheKey = key; this.cacheData = S; this.cam = cam;
      this.pulse(cam);
    }
    // бегущее кольцо: восприятие обновляется само (раз в секунду), кольцо показывает, что оно живое
    pulse(cam) {
      const ph = ((this.t || 0) % 2400) / 2400;
      this.ring(cam.proj, cam.B[0], 0.03, cam.B[2], 0.6 + ph * 8, `rgba(255,255,255,${(0.22 * (1 - ph)).toFixed(3)})`);
    }
    ring(P, cx, y, cz, r, col) {
      const g = this.g; g.strokeStyle = col; g.lineWidth = 1; g.beginPath(); let first = true;
      for (let k = 0; k <= 64; k++) { const a = k / 64 * 2 * Math.PI; const p = P([cx + Math.cos(a) * r, y, cz + Math.sin(a) * r]); if (!p) { first = true; continue; } if (first) { g.moveTo(p[0], p[1]); first = false; } else g.lineTo(p[0], p[1]); }
      g.stroke();
    }
  }
  window.SphereView = SphereView;
})();
