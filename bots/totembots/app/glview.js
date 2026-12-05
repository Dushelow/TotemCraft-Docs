// «Жизнь» на видеокарте (29.11, владелец: «вид из глаз и восприятие - 60 кадров, плавно; сразу оптимально»).
// WebGL2 без библиотек. Данные - от бота (glfeed.js): камера 20 раз в секунду, блоки вокруг раз в несколько секунд,
// сфера восприятия раз в секунду. Между отсчётами положение и взгляд дорисовываются плавно (показ на 100 мс позже
// последнего отсчёта, между двумя соседними - по прямой): движение настоящее, только сглаженное.
// Оптимально само, без настроек: рисует только видимое окно и только пока «Жизнь» открыта; сетка блоков строится один
// раз на новые данные, кадр - несколько вызовов отрисовки; если кадры реже 45 в секунду, само снижает разрешение
// (до 0,5), успевает с запасом - возвращает. Нет WebGL2 - панель остаётся на прежней отрисовке (lifesphere.js, eyeview.js).
(function () {
  // ---------- матрицы
  const M = {
    persp(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2), r = 1 / (n - f); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) * r, -1, 0, 0, 2 * f * n * r, 0]; },
    look(e, c, u) {
      let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2]; let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
      let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx; l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
      const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
      return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0, -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1];
    },
    mul(a, b) { const o = new Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; },
    // точка мира -> пиксели холста (null - за камерой)
    proj(m, p, w, h) { const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], ww = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]; if (ww < 0.1) return null; return [(x / ww + 1) / 2 * w, (1 - y / ww) / 2 * h]; },
  };
  const lerpA = (a, b, t) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };

  // ---------- камера бота: отсчёты 20 раз в секунду, показ с задержкой 100 мс, между соседними - по прямой
  class Track {
    constructor() { this.s = []; }
    push(c) { if (!c) return; const last = this.s[this.s.length - 1]; if (last && c.t <= last.t) return; const pn = performance.now(); c.rt = Math.min(pn, c.t - (Date.now() - pn)); this.s.push(c); if (this.s.length > 12) this.s.shift(); }   // rt - когда тело правда сдвинулось (время такта), а не когда дошёл ответ
    at(now = performance.now()) {
      const s = this.s; if (!s.length) return null;
      const t = now - 100;
      let i = s.length - 1; while (i > 0 && s[i - 1].rt > t) i--;
      const b = s[i], a = s[i - 1] || b;
      const k = b === a ? 1 : Math.max(0, Math.min(1, (t - a.rt) / ((b.rt - a.rt) || 1)));
      const L = (u, v) => u + (v - u) * k;
      const ents = b.ents.map((e) => { const p = a.ents.find((q) => q.id === e.id) || e; return { ...e, x: L(p.x, e.x), y: L(p.y, e.y), z: L(p.z, e.z), yaw: lerpA(p.yaw, e.yaw, k) }; });
      return { x: L(a.x, b.x), y: L(a.y, b.y), z: L(a.z, b.z), yaw: lerpA(a.yaw, b.yaw, k), pitch: L(a.pitch, b.pitch), tod: b.tod, dim: b.dim, ents, fresh: now - b.rt < 3000 };
    }
  }

  // ---------- основа: контекст, шейдеры, буферы, самонастройка разрешения
  const VS = `#version 300 es
  layout(location=0) in vec3 aP; layout(location=1) in vec2 aT; layout(location=2) in vec4 aC; layout(location=3) in vec2 aL;
  uniform mat4 uM; uniform float uDay; uniform vec3 uCam; uniform float uPt;
  out vec2 vT; out vec4 vC; out float vB; out float vD;
  void main() { gl_Position = uM * vec4(aP, 1.0); gl_PointSize = uPt; vT = aT; vC = aC;
    vB = aL.x < 0.0 ? 1.0 : 0.18 + 0.82 * max(aL.x * uDay, aL.y); vD = distance(aP, uCam); }`;
  const FS = `#version 300 es
  precision mediump float; in vec2 vT; in vec4 vC; in float vB; in float vD;
  uniform sampler2D uTex; uniform vec3 uFog; uniform vec2 uFogR; uniform int uMode; uniform vec3 uBot; out vec4 o;
  void main() {
    vec4 c = texture(uTex, vT) * vC; if (c.a < 0.08) discard;
    c.rgb *= vB;
    if (uMode == 1) { float f = clamp((vD - uFogR.x) / (uFogR.y - uFogR.x), 0.0, 1.0); c.rgb = mix(c.rgb, uFog, f); }
    o = c; }`;
  // восприятие: цвет темнеет к краю сферы (фон чёрный - как прозрачность у прежней отрисовки), над головой - прозрачно
  const VS2 = `#version 300 es
  layout(location=0) in vec3 aP; layout(location=2) in vec4 aC; uniform mat4 uM; uniform float uPt; out vec4 vC; out vec3 vP;
  void main() { gl_Position = uM * vec4(aP, 1.0); gl_PointSize = uPt; vC = aC; vP = aP; }`;
  const FS2 = `#version 300 es
  precision mediump float; in vec4 vC; in vec3 vP; uniform vec3 uBot; uniform int uMode; out vec4 o;
  void main() {
    vec4 c = vC;
    if (uMode >= 1) { float r = distance(vP.xz, uBot.xz); float fog = clamp(1.25 - r / 9.0, 0.12, 1.0);
      if (uMode == 1) { c.rgb *= fog * (vP.y < uBot.y - 0.01 ? 0.5 : 1.0); } else { c.a *= fog; } }
    o = c; }`;

  function glOk() { try { const c = document.createElement('canvas'); return !!c.getContext('webgl2'); } catch { return false; } }

  class Gl {
    constructor(canvas) {
      this.c = canvas; const g = this.g = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
      if (!g) throw new Error('нет WebGL2');
      this.scale = 1; this.times = []; this.progs = {};
      const prog = (vs, fs) => { const p = g.createProgram(); for (const [t, s] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs]]) { const sh = g.createShader(t); g.shaderSource(sh, s); g.compileShader(sh); if (!g.getShaderParameter(sh, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(sh)); g.attachShader(p, sh); } g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p)); const u = {}; const n = g.getProgramParameter(p, g.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = g.getActiveUniform(p, i); u[a.name] = g.getUniformLocation(p, a.name); } return { p, u }; };
      this.progs.tex = prog(VS, FS); this.progs.flat = prog(VS2, FS2);
      g.enable(g.DEPTH_TEST); g.disable(g.CULL_FACE); g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA);
    }
    // буфер: Float32Array вершин (11 чисел: xyz uv rgba sky block) и индексы
    mesh(verts, idx, old) {
      const g = this.g; const m = old || { vao: g.createVertexArray(), vb: g.createBuffer(), ib: g.createBuffer() };
      g.bindVertexArray(m.vao); g.bindBuffer(g.ARRAY_BUFFER, m.vb); g.bufferData(g.ARRAY_BUFFER, verts, old ? g.DYNAMIC_DRAW : g.STATIC_DRAW);
      const S = 11 * 4; g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, S, 0); g.enableVertexAttribArray(1); g.vertexAttribPointer(1, 2, g.FLOAT, false, S, 12);
      g.enableVertexAttribArray(2); g.vertexAttribPointer(2, 4, g.FLOAT, false, S, 20); g.enableVertexAttribArray(3); g.vertexAttribPointer(3, 2, g.FLOAT, false, S, 36);
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, m.ib); g.bufferData(g.ELEMENT_ARRAY_BUFFER, idx, old ? g.DYNAMIC_DRAW : g.STATIC_DRAW);
      m.n = idx.length; g.bindVertexArray(null); return m;
    }
    drop(m) { if (!m) return; const g = this.g; g.deleteVertexArray(m.vao); g.deleteBuffer(m.vb); g.deleteBuffer(m.ib); }
    draw(m, mode) { if (!m || !m.n) return; const g = this.g; g.bindVertexArray(m.vao); g.drawElements(mode === undefined ? g.TRIANGLES : mode, m.n, g.UNSIGNED_INT, 0); }
    // размер холста под окно и разрешение по скорости кадра
    fit() {
      const c = this.c, dpr = Math.min(1.5, window.devicePixelRatio || 1) * this.scale, w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      this.g.viewport(0, 0, w, h); return [w, h];
    }
    // промежуток между кадрами (мс): видеокарта не успевает (реже 45 кадров в секунду) - разрешение ниже, успевает с запасом - выше.
    // Меряется настоящий промежуток, а не время команд: слабая встроенная графика тормозит на своей стороне
    timed(dt) {
      if (!(dt > 0 && dt < 250)) return;   // окно было скрыто или первый кадр
      this.times.push(dt); if (this.times.length < 45) return;
      const avg = this.times.reduce((a, b) => a + b, 0) / this.times.length; this.times = [];
      if (avg > 22 && this.scale > 0.5) this.scale = Math.max(0.5, this.scale - 0.15);
      else if (avg < 17.5 && this.scale < 1) this.scale = Math.min(1, this.scale + 0.1);
    }
  }
  // вершины: собиратель квадов
  class Buf {
    constructor(n = 4096) { this.v = new Float32Array(n * 11); this.i = new Uint32Array(n * 1.5); this.nv = 0; this.ni = 0; }
    grow(v, i) { if ((this.nv + v) * 11 > this.v.length) { const a = new Float32Array(Math.max(this.v.length * 2, (this.nv + v) * 11)); a.set(this.v); this.v = a; } if (this.ni + i > this.i.length) { const a = new Uint32Array(Math.max(this.i.length * 2, this.ni + i)); a.set(this.i); this.i = a; } }
    vert(x, y, z, u, v, r, g, b, a, sky, bl) { const o = this.nv * 11, V = this.v; V[o] = x; V[o + 1] = y; V[o + 2] = z; V[o + 3] = u; V[o + 4] = v; V[o + 5] = r; V[o + 6] = g; V[o + 7] = b; V[o + 8] = a; V[o + 9] = sky; V[o + 10] = bl; return this.nv++; }
    // четыре угла по кругу; uv - [u0, v0, u1, v1]
    quad(p, uv, col, L) {
      this.grow(4, 6); const s = this.nv, [u0, v0, u1, v1] = uv || [0, 0, 0, 0];
      const U = [[u0, v1], [u1, v1], [u1, v0], [u0, v0]];
      for (let k = 0; k < 4; k++) this.vert(p[k][0], p[k][1], p[k][2], U[k][0], U[k][1], col[0], col[1], col[2], col[3], L ? L[0] : -1, L ? L[1] : 0);
      const I = this.i, o = this.ni; I[o] = s; I[o + 1] = s + 1; I[o + 2] = s + 2; I[o + 3] = s; I[o + 4] = s + 2; I[o + 5] = s + 3; this.ni += 6;
    }
    line(a, b, col) { this.grow(2, 2); const s = this.nv; this.vert(a[0], a[1], a[2], 0, 0, col[0], col[1], col[2], col[3], -1, 0); this.vert(b[0], b[1], b[2], 0, 0, col[0], col[1], col[2], col[3], -1, 0); this.i[this.ni++] = s; this.i[this.ni++] = s + 1; }
    pt(p, col) { this.grow(1, 1); this.i[this.ni++] = this.vert(p[0], p[1], p[2], 0, 0, col[0], col[1], col[2], col[3], -1, 0); }
    out() { return [this.v.subarray(0, this.nv * 11), this.i.subarray(0, this.ni)]; }
  }
  // коробка (x0..x1, y0..y1, z0..z1), повернуть вокруг оси Y через (cx, cz) на угол a; shade - по граням
  function box(B, x0, y0, z0, x1, y1, z1, col, a = 0, cx = 0, cz = 0, uvOf = null, L = null) {
    const ca = Math.cos(a), sa = Math.sin(a), R = (x, y, z) => { const dx = x - cx, dz = z - cz; return [cx + dx * ca - dz * sa, y, cz + dx * sa + dz * ca]; };
    const F = [['top', 1, [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]]], ['bottom', 0.55, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]],
      ['side', 0.88, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]], ['side', 0.88, [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]],
      ['side', 0.78, [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]]], ['side', 0.78, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]]];
    for (const [f, sh, q] of F) B.quad(q.map((p) => R(p[0], p[1], p[2])), uvOf ? uvOf(f, q) : null, [col[0] * sh, col[1] * sh, col[2] * sh, col[3]], L);
  }

  // ---------- атлас текстур: 1024x1024, клетки 16x16; клетка 0 - белая (для цветных фигур)
  class Atlas {
    constructor(gl) {
      this.gl = gl; this.cv = document.createElement('canvas'); this.cv.width = this.cv.height = 1024; this.x = this.cv.getContext('2d');
      this.x.fillStyle = '#fff'; this.x.fillRect(0, 0, 16, 16); this.slot = new Map([['', 0]]); this.n = 1; this.dirty = true;
      const g = gl.g; this.t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, this.t);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    }
    // uv клетки, часть клетки [a0, b0, a1, b1] в долях (по умолчанию вся), отступ полпикселя от краёв
    uv(key, a0 = 0, b0 = 0, a1 = 1, b1 = 1) { const s = this.slot.get(key); if (s === undefined) return null; const cx = (s % 64) * 16, cy = Math.floor(s / 64) * 16, e = 0.02; return [(cx + 0.1 + a0 * 15.8) / 1024, (cy + 0.1 + b0 * 15.8) / 1024, (cx + 0.1 + a1 * 15.8) / 1024, (cy + 0.1 + b1 * 15.8) / 1024].map((q, i) => q + (i < 2 ? e / 1024 : -e / 1024)); }
    async add(map) {
      const jobs = Object.entries(map).filter(([k, u]) => u && !this.slot.has(k) && this.n < 4096).map(async ([k, u]) => {
        const im = new Image(); im.src = u; try { await im.decode(); } catch { return; }
        const s = this.n++; this.x.drawImage(im, (s % 64) * 16, Math.floor(s / 64) * 16, 16, 16); this.slot.set(k, s);
      });
      await Promise.all(jobs); this.dirty = true;
    }
    bind() { const g = this.gl.g; g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, this.t); if (this.dirty) { g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, this.cv); this.dirty = false; } }
  }

  // ---------- «Глазами»: блоки вокруг с текстурами, свет, вода, фигуры, ники
  const MOB_COL = { zombie: [70, 120, 70], skeleton: [200, 200, 200], creeper: [80, 170, 70], spider: [60, 50, 45], enderman: [25, 20, 30], villager: [150, 110, 80], cow: [90, 70, 50], sheep: [230, 230, 230], pig: [235, 160, 160], chicken: [240, 240, 240], horse: [140, 100, 60], wolf: [210, 210, 210], cat: [200, 160, 90], iron_golem: [200, 195, 185] };
  const HUMAN = /^(player|zombie|husk|drowned|skeleton|stray|wither_skeleton|villager|wandering_trader|witch|pillager|vindicator|evoker|illusioner|piglin|piglin_brute|zombified_piglin|enderman|zombie_villager|iron_golem|snow_golem|bogged|creaking)$/;
  // ---------- существа (29.11, владелец: «модели животных и мобов не просто квадратами; направление как у Tesla;
  // согнутые, присевшие, лежачие позы - и в «Глазах» тоже»). Модели из нескольких коробок по виду существа (человек,
  // четвероногое, птица, паук, крипер, рыба, летун, слизень), размеры - от настоящих размеров существа в игре.
  // Локально: ноги на y=0, вперёд - на -Z. Повёрнуто по взгляду самого существа; поза поворачивает тело целиком
  // (лёжа, плывя, на боку) или часть (ноги сидя, наклон присев, руки зомби вперёд, голова по наклону взгляда).
  const rot = (p, ax, a, c) => {
    const s = Math.sin(a), k = Math.cos(a), x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2];
    return ax === 'x' ? [c[0] + x, c[1] + y * k - z * s, c[2] + y * s + z * k] : ax === 'y' ? [c[0] + x * k - z * s, c[1] + y, c[2] + x * s + z * k] : [c[0] + x * k - y * s, c[1] + x * s + y * k, c[2] + z];
  };
  // коробка с поворотами: T - точка локально -> мир
  function boxT(B, b, T, col, L) {
    const [x0, y0, z0, x1, y1, z1] = b;
    const F = [[1, [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]]], [0.55, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]],
      [0.88, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]], [0.88, [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]],
      [0.78, [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]]], [0.78, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]]];
    for (const [sh, q] of F) B.quad(q.map(T), null, [col[0] * sh, col[1] * sh, col[2] * sh, col[3]], L);
  }
  const KIND = [['man', HUMAN], ['quad', /^(cow|mooshroom|pig|sheep|goat|horse|donkey|mule|skeleton_horse|zombie_horse|llama|trader_llama|wolf|cat|ocelot|fox|polar_bear|panda|camel|sniffer|armadillo|rabbit|turtle|hoglin|zoglin|ravager|strider|frog|goat)$/],
    ['bird', /^(chicken|parrot)$/], ['spider', /spider$/], ['creeper', /^creeper$/], ['slime', /^(slime|magma_cube)$/],
    ['fish', /^(cod|salmon|tropical_fish|pufferfish|dolphin|squid|glow_squid|axolotl|tadpole|guardian|elder_guardian)$/], ['flyer', /^(bee|bat|phantom|allay|vex|ghast|blaze|breeze|happy_ghast)$/]];
  const NECK = /^(horse|donkey|mule|skeleton_horse|zombie_horse|llama|trader_llama|camel)$/, TAIL = /^(wolf|cat|ocelot|fox|horse|donkey|mule|llama|trader_llama|camel|cow|pig)$/;
  const COL = { player: [60, 100, 190], zombie: [60, 110, 140], husk: [150, 130, 90], drowned: [70, 130, 120], skeleton: [200, 200, 200], stray: [170, 190, 195], wither_skeleton: [45, 45, 45], villager: [140, 100, 70],
    wandering_trader: [50, 80, 150], witch: [70, 50, 90], pillager: [80, 80, 90], vindicator: [70, 70, 80], evoker: [70, 70, 80], piglin: [200, 140, 120], zombified_piglin: [190, 140, 130], enderman: [22, 18, 28],
    iron_golem: [200, 195, 185], snow_golem: [235, 240, 245], creeper: [80, 170, 70], spider: [60, 50, 45], cave_spider: [40, 70, 80], cow: [90, 70, 50], mooshroom: [170, 40, 40], sheep: [232, 232, 232],
    pig: [235, 160, 160], chicken: [240, 240, 240], horse: [140, 100, 60], donkey: [120, 110, 100], wolf: [210, 210, 210], cat: [200, 160, 90], fox: [220, 120, 50], goat: [220, 215, 200],
    llama: [210, 190, 150], polar_bear: [240, 240, 235], panda: [235, 235, 235], rabbit: [160, 130, 100], bee: [230, 190, 60], bat: [60, 50, 45], slime: [110, 190, 90], magma_cube: [90, 30, 20],
    squid: [60, 80, 110], glow_squid: [60, 160, 160], dolphin: [130, 150, 170], cod: [180, 160, 120], salmon: [170, 70, 60], tropical_fish: [230, 140, 60], turtle: [80, 130, 80], frog: [180, 120, 70],
    axolotl: [230, 160, 180], camel: [210, 170, 110], armadillo: [170, 120, 110], parrot: [210, 50, 50], phantom: [60, 80, 120], blaze: [230, 180, 60], ghast: [240, 240, 240] };
  /** Существо коробками в буфер B. mode: 'eye' - цвета; 'grey' - восприятие (серое; me - сам бот, белый). L - свет. */
  function creature(B, e, mode, L, me) {
    const n = e.p ? 'player' : e.n, kind = (KIND.find(([, re]) => re.test(n)) || ['blob'])[0], bs = e.baby ? 0.5 : 1;
    const c255 = (c) => [c[0] / 255, c[1] / 255, c[2] / 255, 1];
    const base = mode === 'eye' ? (COL[n] || [150, 140, 120]) : me ? [236, 236, 236] : e.p ? [190, 190, 190] : [140, 140, 140];
    const tone = (k) => c255(base.map((q) => Math.min(255, q * k)));
    const skin = mode === 'eye' && kind === 'man' ? (e.p || n === 'villager' || n === 'wandering_trader' || n === 'witch' || /illager|pillager|vindicator|evoker/.test(n) ? [205, 160, 125] : n === 'zombie' || n === 'drowned' ? [90, 150, 90] : null) : null;
    const parts = [];   // [коробка, цвет, повороты части [[ось, угол, опора]]]
    const W = (e.w || 0.6) * bs, H = (e.h || 1.8) * bs;
    let lift = 0, whole = [];
    if (kind === 'man') {
      const sy = (e.p ? 1.8 : H) / 1.95 * (e.p ? bs : 1), sx = Math.max(0.8, Math.min(2.2, W / 0.6)) * (e.p ? 1 : 1), thin = /skeleton|stray|bogged/.test(n) ? 0.5 : 1;
      const Y = (v) => v * sy, X = (v) => v * sx;
      const head = [['x', -(e.hp || 0) * 0.8, [0, Y(1.5), 0]]], legs = [], body = [];
      if (e.ps === 'crouch') { body.push(['x', -0.45, [0, Y(0.75), 0]]); lift = -Y(0.18); }
      if (e.ps === 'sit') { legs.push(['x', Math.PI / 2, [0, Y(0.75), 0]]); lift = -Y(0.6); }
      const armsFwd = /^(zombie|husk|drowned|zombie_villager|zombified_piglin)$/.test(n) ? [['x', Math.PI / 2 - 0.1, [0, Y(1.375), 0]]] : [];
      const robe = /villager|trader|witch|evoker|illusioner/.test(n);
      parts.push([[-X(0.25), 0, -X(0.125) * thin, -X(0.01), Y(0.75), X(0.125) * thin], tone(robe ? 0.75 : e.p ? 0.6 : 0.8), legs]);
      parts.push([[X(0.01), 0, -X(0.125) * thin, X(0.25), Y(0.75), X(0.125) * thin], tone(robe ? 0.75 : e.p ? 0.6 : 0.8), legs]);
      parts.push([robe ? [-X(0.27), Y(0.25), -X(0.16), X(0.27), Y(1.5), X(0.16)] : [-X(0.25), Y(0.75), -X(0.125), X(0.25), Y(1.5), X(0.125)], tone(1), body]);
      if (robe) parts.push([[-X(0.3), Y(0.95), -X(0.36), X(0.3), Y(1.2), -X(0.16)], tone(0.9), body]);
      else for (const sgn of [-1, 1]) parts.push([[sgn < 0 ? -X(0.25) - X(0.25) * thin : X(0.25), Y(0.75), -X(0.125) * thin, sgn < 0 ? -X(0.25) : X(0.25) + X(0.25) * thin, Y(1.5), X(0.125) * thin], tone(0.92), [...body, ...armsFwd]]);
      parts.push([[-X(0.25), Y(1.5), -X(0.25), X(0.25), Y(2), X(0.25)], skin ? c255(skin) : tone(1.15), [...body, ...head]]);
      if (robe) parts.push([[-X(0.05), Y(1.55), -X(0.36), X(0.05), Y(1.76), -X(0.25)], skin ? c255(skin.map((q) => q * 0.9)) : tone(1.1), [...body, ...head]]);
      if (e.ps === 'sleep') { whole.push(['x', Math.PI / 2, [0, 0, 0]]); lift = 0.3; }
      if (e.ps === 'swim' || e.ps === 'fly') { whole.push(['x', -Math.PI / 2, [0, Y(1), 0]]); lift = -Y(0.6); }
      if (e.ps === 'dead') { whole.push(['z', Math.PI / 2, [0, 0, 0]]); lift = 0.25; }
    } else if (kind === 'quad') {
      const legH = H * (e.ps === 'sleep' ? 0.1 : 0.42), bodyH = H * 0.38, L2 = Math.max(W * 0.75, 0.3) * (n === 'rabbit' ? 0.9 : 1), hs = Math.min(bodyH * 1.1, W * 0.65), lw = Math.max(0.08, W * 0.24);
      parts.push([[-W / 2, legH, -L2, W / 2, legH + bodyH, L2], tone(1), []]);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push([[sx * (W / 2 - lw / 2) - lw / 2, 0, sz * (L2 - lw / 2) - lw / 2, sx * (W / 2 - lw / 2) + lw / 2, legH, sz * (L2 - lw / 2) + lw / 2], tone(0.78), []]);
      const top = legH + bodyH;
      if (NECK.test(n)) {
        parts.push([[-hs * 0.3, top - bodyH * 0.4, -L2 - hs * 0.1, hs * 0.3, H, -L2 + hs * 0.55], tone(0.95), [['x', 0.45, [0, top, -L2]]]]);
        parts.push([[-hs * 0.4, H - hs * 0.55, -L2 - hs * 1.25, hs * 0.4, H, -L2 - hs * 0.1], tone(1.08), [['x', 0.45, [0, top, -L2]]]]);
      } else parts.push([[-hs / 2, top - hs * 0.75, -L2 - hs * 0.85, hs / 2, top + hs * 0.25, -L2 + 0.02], tone(1.08), [['x', -(e.hp || 0) * 0.6, [0, top - hs * 0.25, -L2]]]]);
      if (TAIL.test(n)) parts.push([[-0.05, top - bodyH * 0.5, L2 - 0.02, 0.05, top - bodyH * 0.15, L2 + Math.max(0.2, L2 * 0.45)], tone(0.9), [['x', -0.6, [0, top - bodyH * 0.2, L2]]]]);
      if (e.ps === 'sit') lift = 0;
    } else if (kind === 'bird') {
      parts.push([[-W / 2, H * 0.35, -W * 0.55, W / 2, H * 0.78, W * 0.5], tone(1), []]);
      parts.push([[-W * 0.28, H * 0.62, -W * 0.85, W * 0.28, H, -W * 0.38], tone(1.05), []]);
      parts.push([[-W * 0.1, H * 0.7, -W * 1.05, W * 0.1, H * 0.8, -W * 0.85], c255([230, 160, 40]), []]);
      for (const sx of [-1, 1]) { parts.push([[sx * W * 0.2 - 0.03, 0, -0.03, sx * W * 0.2 + 0.03, H * 0.35, 0.03], c255([230, 160, 40]), []]); parts.push([[sx > 0 ? W / 2 : -W / 2 - 0.04, H * 0.42, -W * 0.35, sx > 0 ? W / 2 + 0.04 : -W / 2, H * 0.72, W * 0.35], tone(0.9), []]); }
    } else if (kind === 'spider') {
      parts.push([[-W * 0.32, H * 0.25, -W * 0.05, W * 0.32, H * 0.85, W * 0.6], tone(1), []]);
      parts.push([[-W * 0.22, H * 0.3, -W * 0.38, W * 0.22, H * 0.7, -W * 0.03], tone(0.9), []]);
      parts.push([[-W * 0.2, H * 0.3, -W * 0.62, W * 0.2, H * 0.7, -W * 0.36], tone(0.85), []]);
      for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {
        const z = -W * 0.25 + i * W * 0.1, ang = (i - 1.5) * 0.35 * sx;
        parts.push([[0, H * 0.46, z - 0.04, W * 0.72, H * 0.54, z + 0.04], tone(0.75), [['z', -0.55, [0, H * 0.5, z]], ['y', sx > 0 ? ang : Math.PI + ang, [0, H * 0.5, z]]]]);
      }
    } else if (kind === 'creeper') {
      const s = H / 1.625;
      parts.push([[-0.25 * s, 0.375 * s, -0.125 * s, 0.25 * s, 1.125 * s, 0.125 * s], tone(1), []]);
      parts.push([[-0.25 * s, 1.125 * s, -0.25 * s, 0.25 * s, 1.625 * s, 0.25 * s], tone(1.08), []]);
      for (const sz of [-1, 1]) for (const sx of [-1, 1]) parts.push([[sx > 0 ? 0 : -0.25 * s, 0, sz > 0 ? 0.125 * s : -0.375 * s, sx > 0 ? 0.25 * s : 0, 0.375 * s, sz > 0 ? 0.375 * s : -0.125 * s], tone(0.8), []]);
    } else if (kind === 'fish') {
      const Lf = Math.max(W, H) * (n === 'dolphin' ? 1.4 : 1.1);
      parts.push([[-W * 0.35, H * 0.15, -Lf * 0.5, W * 0.35, H * 0.85, Lf * 0.35], tone(1), []]);
      parts.push([[-0.03, H * 0.1, Lf * 0.3, 0.03, H * 0.9, Lf * 0.65], tone(0.85), []]);
    } else if (kind === 'flyer') {
      parts.push([[-W * 0.4, H * 0.2, -W * 0.4, W * 0.4, H * 0.85, W * 0.4], tone(1), []]);
      for (const sx of [-1, 1]) parts.push([[sx > 0 ? W * 0.4 : -W * 1.2, H * 0.6, -W * 0.25, sx > 0 ? W * 1.2 : -W * 0.4, H * 0.66, W * 0.25], tone(0.85), []]);
    } else if (kind === 'slime') parts.push([[-W / 2, 0, -W / 2, W / 2, H, W / 2], tone(1), []]);
    else { parts.push([[-W / 2, 0, -W / 2, W / 2, H * 0.8, W / 2], tone(1), []]); parts.push([[-W * 0.3, H * 0.8, -W * 0.3, W * 0.3, H, W * 0.3], tone(1.08), []]); }
    // локально -> поза -> взгляд -> место
    const a = -(e.yaw || 0), ca = Math.cos(a), sa = Math.sin(a);
    for (const [b, col, rs] of parts) {
      const T = (p) => { let q = p; for (const [ax, ang, c] of rs) q = rot(q, ax, ang, c); for (const [ax, ang, c] of whole) q = rot(q, ax, ang, c); const x = q[0], z = q[2]; return [e.x + x * ca - z * sa, e.y + q[1] + lift, e.z + x * sa + z * ca]; };
      boxT(B, b, T, col, L);
    }
    return H + (kind === 'man' ? 0.25 : 0.1);   // высота подписи над ногами
  }
  const b64 = (s, T) => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new T(u.buffer); };

  class EyeGL {
    constructor(canvas, api) { this.gl = new Gl(canvas); this.atlas = new Atlas(this.gl); this.api = api; this.track = new Track(); this.region = null; this.solid = null; this.water = null; this.dyn = null; this.tags = []; }
    push(cam) { this.track.push(cam); }
    async setRegion(r) {
      if (!r) return;
      const ids = b64(r.ids, Uint16Array), light = b64(r.light, Uint8Array);
      // текстуры: по три грани у кубов и коробок, одна у растений, вода сверху
      const keys = new Set();
      for (const p of r.pal) { if (p.k === 'full' || p.k === 'shape') { keys.add(p.t + '|top'); keys.add(p.t + '|side'); keys.add(p.t + '|bottom'); } else if (p.k === 'cross' || p.k === 'wall') keys.add(p.t + '|side'); else if (p.k === 'water' || p.k === 'lava') keys.add(p.n + '|top'); if (p.wet) keys.add('water|top'); }
      const need = [...keys].filter((k) => !this.atlas.slot.has(k) && !(this.missing || new Set()).has(k));
      if (need.length) { const m = await this.api.blockTex(need); this.missing = this.missing || new Set(); for (const k of need) if (!m[k]) this.missing.add(k); await this.atlas.add(m); }
      this.build({ ...r, ids, light });
    }
    build(r) {
      const { sx, sy, sz, ids, light, pal } = r, A = this.atlas, ox = r.ox, oy = r.oy, oz = r.oz;
      const S = new Buf(65536), W = new Buf(4096);
      const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) ? null : pal[ids[(y * sz + z) * sx + x]] || null;
      const opaque = (p) => p && p.k === 'full' && !p.c && !p.tr && !p.g;
      const wetCell = (p) => p && (p.k === 'water' || p.wet);
      const lt = (x, y, z) => { if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return [1, 0]; const v = light[(y * sz + z) * sx + x]; return [(v & 15) / 15, (v >> 4) / 15]; };
      const D = [[0, 1, 0, 'top', 1], [0, -1, 0, 'bottom', 0.55], [0, 0, 1, 'side', 0.88], [0, 0, -1, 'side', 0.88], [1, 0, 0, 'side', 0.78], [-1, 0, 0, 'side', 0.78]];
      const W1 = [1, 1, 1, 1];
      for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
        const id = ids[(y * sz + z) * sx + x]; if (id === 0xffff) continue;
        const p = pal[id]; if (!p || p.k === 'air' || p.k === 'none') continue;
        const X = x + ox, Y = y + oy, Z = z + oz;
        if (p.wet && !wetCell(at(x, y + 1, z)) && p.k !== 'water') {
          // водоросли и залитые водой блоки: поверхность воды над ними
          const uv = A.uv('water|top') || [0, 0, 0, 0], h = Y + 0.875;
          W.quad([[X, h, Z + 1], [X + 1, h, Z + 1], [X + 1, h, Z], [X, h, Z]], uv, [1, 1, 1, 0.65], lt(x, y + 1, z));
        }
        const OUT = p.tr || p.g ? W : S;
        // примерка схемы (schematics.js fit): g 1 - встанет сюда (полупрозрачно), g 2 - на месте другого блока (красным)
        const GC = p.g === 2 ? [1, 0.45, 0.45, 0.8] : p.g ? [0.9, 1, 1, 0.55] : null;   // цветное стекло, лёд - полупрозрачно, после всего
        if (p.k === 'wall') {
          // лиана, лишайник: плоско у тех сторон клетки, за которые держится
          const uv = A.uv(p.t + '|side') || A.uv(p.t + '|top'); if (!uv) continue;
          const L = lt(x, y, z), e = 0.04, Q = { north: [[X, Y, Z + e], [X + 1, Y, Z + e], [X + 1, Y + 1, Z + e], [X, Y + 1, Z + e]], south: [[X + 1, Y, Z + 1 - e], [X, Y, Z + 1 - e], [X, Y + 1, Z + 1 - e], [X + 1, Y + 1, Z + 1 - e]],
            west: [[X + e, Y, Z + 1], [X + e, Y, Z], [X + e, Y + 1, Z], [X + e, Y + 1, Z + 1]], east: [[X + 1 - e, Y, Z], [X + 1 - e, Y, Z + 1], [X + 1 - e, Y + 1, Z + 1], [X + 1 - e, Y + 1, Z]],
            up: [[X, Y + 1 - e, Z + 1], [X + 1, Y + 1 - e, Z + 1], [X + 1, Y + 1 - e, Z], [X, Y + 1 - e, Z]], down: [[X, Y + e, Z], [X + 1, Y + e, Z], [X + 1, Y + e, Z + 1], [X, Y + e, Z + 1]] };
          for (const k of p.w || []) if (Q[k]) S.quad(Q[k], uv, [1, 1, 1, 1], L);
          continue;
        }
        if (p.k === 'full') {
          for (const [dx, dy, dz, f, sh] of D) {
            const nb = at(x + dx, y + dy, z + dz); if (opaque(nb) || (nb && nb.n === p.n && p.c)) continue;
            const uv = A.uv(p.t + '|' + f) || A.uv(p.t + '|side') || [0, 0, 0, 0];
            const L = p.e ? [-1, 0] : lt(x + dx, y + dy, z + dz), c = GC ? [GC[0] * sh, GC[1] * sh, GC[2] * sh, GC[3]] : [sh, sh, sh, 1];
            const q = dy === 1 ? [[X, Y + 1, Z + 1], [X + 1, Y + 1, Z + 1], [X + 1, Y + 1, Z], [X, Y + 1, Z]] : dy === -1 ? [[X, Y, Z], [X + 1, Y, Z], [X + 1, Y, Z + 1], [X, Y, Z + 1]]
              : dz === 1 ? [[X, Y, Z + 1], [X + 1, Y, Z + 1], [X + 1, Y + 1, Z + 1], [X, Y + 1, Z + 1]] : dz === -1 ? [[X + 1, Y, Z], [X, Y, Z], [X, Y + 1, Z], [X + 1, Y + 1, Z]]
                : dx === 1 ? [[X + 1, Y, Z + 1], [X + 1, Y, Z], [X + 1, Y + 1, Z], [X + 1, Y + 1, Z + 1]] : [[X, Y, Z], [X, Y, Z + 1], [X, Y + 1, Z + 1], [X, Y + 1, Z]];
            OUT.quad(q, uv, c, L);
          }
        } else if (p.k === 'shape') {
          const L = p.e ? [-1, 0] : (() => { const a = lt(x, y, z), b = lt(x, y + 1, z); return [Math.max(a[0], b[0]), Math.max(a[1], b[1])]; })();
          for (const s of p.s) {
            // грань коробки берёт ту же часть текстуры, что в игре у блока на этом месте
            box(OUT, X + s[0], Y + s[1], Z + s[2], X + s[3], Y + s[4], Z + s[5], GC || W1, 0, 0, 0, (f, q) => {
              const uv0 = f === 'side' ? (q[0][0] === q[1][0] ? [s[2], 1 - s[4], s[5], 1 - s[1]] : [s[0], 1 - s[4], s[3], 1 - s[1]]) : [s[0], s[2], s[3], s[5]];
              return A.uv(p.t + '|' + f, uv0[0], uv0[1], uv0[2], uv0[3]) || A.uv(p.t + '|side', uv0[0], uv0[1], uv0[2], uv0[3]) || [0, 0, 0, 0];
            }, L);
          }
        } else if (p.k === 'cross') {
          const uv = A.uv(p.t + '|side', 0, 1 - p.l, 1, 1); if (!uv) continue;
          const L = p.e ? [-1, 0] : lt(x, y, z), h = Y + p.l;
          S.quad([[X, Y, Z], [X + 1, Y, Z + 1], [X + 1, h, Z + 1], [X, h, Z]], uv, [1, 1, 1, 1], L);
          S.quad([[X + 1, Y, Z], [X, Y, Z + 1], [X, h, Z + 1], [X + 1, h, Z]], uv, [1, 1, 1, 1], L);
        } else if (p.k === 'water' || p.k === 'lava') {
          const up = at(x, y + 1, z); if (up && (up.k === 'water' || up.k === 'lava' || up.wet || opaque(up))) continue;
          const uv = A.uv(p.n + '|top') || [0, 0, 0, 0], h = Y + 0.875;
          (p.k === 'lava' ? S : W).quad([[X, h, Z + 1], [X + 1, h, Z + 1], [X + 1, h, Z], [X, h, Z]], uv, p.k === 'lava' ? [1, 1, 1, 1] : [1, 1, 1, 0.65], p.k === 'lava' ? [-1, 0] : lt(x, y + 1, z));
        }
      }
      const gl = this.gl;
      const [sv, si] = S.out(), [wv, wi] = W.out();
      gl.drop(this.solid); gl.drop(this.water);
      this.solid = gl.mesh(sv, si); this.water = gl.mesh(wv, wi);
      this.region = { ox, oy, oz, sx, sy, sz, at: Date.now() };
      this.cells = { ids, light, pal, ox, oy, oz, sx, sy, sz };
    }
    cell(x, y, z) {
      const C = this.cells; if (!C) return null;
      const X = Math.floor(x) - C.ox, Y = Math.floor(y) - C.oy, Z = Math.floor(z) - C.oz;
      if (X < 0 || Y < 0 || Z < 0 || X >= C.sx || Y >= C.sy || Z >= C.sz) return null;
      const i = (Y * C.sz + Z) * C.sx + X, v = C.light[i];
      return { p: C.pal[C.ids[i]] || null, L: [(v & 15) / 15, (v >> 4) / 15] };
    }
    render(now) {
      const c = this.track.at(now), gl = this.gl, g = gl.g;
      if (!c || !this.region) return false;
      const [w, h] = gl.fit();
      const nether = /nether/.test(c.dim), end = /end/.test(c.dim), t = c.tod;
      const day = nether || end ? 0.8 : t < 12000 ? 1 : t < 13800 ? 1 - (t - 12000) / 1800 * 0.8 : t < 22200 ? 0.2 : 0.2 + (t - 22200) / 1800 * 0.8;
      const sky = nether ? [0.47, 0.16, 0.1] : end ? [0.16, 0.13, 0.24] : [(70 + 140 * day) / 255, (80 + 150 * day) / 255, (110 + 140 * day) / 255];
      const eye = [c.x, c.y + 1.62, c.z], at = this.cell(eye[0], eye[1], eye[2]), ap = at && at.p;
      const under = ap && (ap.k === 'water' || ap.wet) ? 'water' : ap && ap.k === 'lava' ? 'lava' : '';
      const fogC = under === 'water' ? [0.08 + 0.1 * day, 0.2 + 0.18 * day, 0.45 + 0.2 * day] : under === 'lava' ? [0.8, 0.3, 0.05] : sky, fogR = this.noFog ? [1e4, 2e4] : under === 'water' ? [-3, 11] : under === 'lava' ? [0, 2] : [18, 31];
      // схемы: свой фон (this.bg), иначе небо по времени суток. 30.11: комментарий в этой строке однажды съел g.clear -
      // окно чернело и размазывалось; очистка - отдельной строкой
      g.clearColor(...(this.bg || fogC), 1);
      g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
      const pitch = Math.max(-1.4, Math.min(1.4, c.pitch));
      const f = [-Math.sin(c.yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(c.yaw) * Math.cos(pitch)];
      const P = M.persp(72 * Math.PI / 180 / (w / h > 1.4 ? 1.25 : 1), w / h, 0.05, this.far || 80), V = M.look(eye, [eye[0] + f[0], eye[1] + f[1], eye[2] + f[2]], [0, 1, 0]), MV = M.mul(P, V);
      const pr = gl.progs.tex; g.useProgram(pr.p); this.atlas.bind();
      g.uniformMatrix4fv(pr.u.uM, false, MV); g.uniform1f(pr.u.uDay, day); g.uniform3fv(pr.u.uCam, eye); g.uniform1i(pr.u.uTex, 0); g.uniform1f(pr.u.uPt, 1);
      g.uniform3fv(pr.u.uFog, fogC); g.uniform2f(pr.u.uFogR, fogR[0], fogR[1]); g.uniform1i(pr.u.uMode, 1);
      g.disable(g.BLEND); g.depthMask(true); gl.draw(this.solid);
      // существа - моделями по виду, с позой и поворотом; предметы на земле - значком, крутятся и покачиваются
      const B = new Buf(2048); this.tags = [];
      const want = [];
      for (const e of c.ents) {
        const cl = this.cell(e.x, e.y + 0.5, e.z), L = cl ? cl.L : [1, 0];
        if (e.it) {
          const key = 'item:' + e.it, uv = this.atlas.uv(key), bob = Math.sin(now / 400 + e.id) * 0.06, ang = now / 900 + e.id, sz = 0.18;
          if (!uv) { if (!(this.missing && this.missing.has(key))) want.push(key); box(B, e.x - 0.1, e.y + 0.1 + bob, e.z - 0.1, e.x + 0.1, e.y + 0.3 + bob, e.z + 0.1, [0.6, 0.55, 0.5, 1], ang, e.x, e.z, null, L); continue; }
          const dx = Math.cos(ang) * sz, dz = Math.sin(ang) * sz, y0 = e.y + 0.08 + bob;
          B.quad([[e.x - dx, y0, e.z - dz], [e.x + dx, y0, e.z + dz], [e.x + dx, y0 + sz * 2, e.z + dz], [e.x - dx, y0 + sz * 2, e.z - dz]], uv, [1, 1, 1, 1], L);
          continue;
        }
        const top = creature(B, e, 'eye', L);
        if (e.n && (e.p || Math.hypot(e.x - c.x, e.z - c.z) < 12)) { const p = M.proj(MV, [e.x, e.y + top + 0.2, e.z], w, h); if (p) this.tags.push({ x: p[0] / w, y: p[1] / h, name: e.p ? e.n : e.n.replace(/_/g, ' '), p: e.p }); }
      }
      // значки предметов - подгрузить (один раз на вид предмета)
      if (want.length && !this.itemAsk) { this.itemAsk = true; const ks = [...new Set(want)].slice(0, 40); this.api.blockTex(ks).then(async (m) => { this.missing = this.missing || new Set(); for (const k of ks) if (!m[k]) this.missing.add(k); await this.atlas.add(m); }).catch(() => {}).finally(() => { this.itemAsk = false; }); }
      const [bv, bi] = B.out(); this.dyn = gl.mesh(bv, bi, this.dyn); gl.draw(this.dyn);
      // вода - последней, полупрозрачно
      g.uniform1f(pr.u.uDay, day); g.enable(g.BLEND); g.depthMask(false); gl.draw(this.water); g.depthMask(true); g.disable(g.BLEND);
      this.cam = c; return true;
    }
    // нужен ли новый кусок мира: ушёл от центра больше чем на 10 бл. или прошло 5 с (блоки ломают и ставят)
    wantRegion() { const c = this.track.at(); if (!c) return false; if (!this.region) return true; const r = this.region; return Math.hypot(c.x - (r.ox + r.sx / 2), c.z - (r.oz + r.sz / 2)) > 10 || Math.abs(c.y - (r.oy + 12)) > 8 || Date.now() - r.at > 5000; }
  }

  // ---------- «Восприятие»: сфера бота в стиле Tesla - чёрный фон, серые блоки, белая фигура, цвет только для близости
  const BASE = { '#': [118, 118, 118], '~': [58, 88, 124], '!': [168, 66, 60], H: [150, 132, 100], '+': [128, 118, 100], _: [104, 104, 104] };
  const PROX = [[1.5, [233, 75, 75]], [2.5, [242, 140, 56]], [4, [245, 213, 71]], [6.5, [242, 242, 242]]];
  const proxCol = (d) => { for (const [m, c] of PROX) if (d <= m) return c.map((q) => q / 255); return null; };
  const SX = 17, SY = 15, SZ = 17, OX = -8, OY = -6, OZ = -8;

  class SphereGL {
    constructor(canvas, api) { this.gl = new Gl(canvas); this.track = new Track(); this.data = null; this.blocks = null; this.over = null; this.edges = null; this.dyn = null; this.lines = null; this.pts = null; this.yaw = null; this.tags = []; this.api = api; }
    push(cam) { this.track.push(cam); }
    set(sph) {
      if (!sph || !sph.grid) { this.data = null; return; }
      if (this.data && sph.at <= this.data.at) return;   // ответ раз в секунду со страницы не затирает свежий (5 раз в с)
      const same = this.data && this.blocks && this.data.grid === sph.grid && String(this.data.pos) === String(sph.pos);
      this.data = sph;
      if (same) return;   // блоки те же - только лучи и движущееся
      const g = sph.grid, at = (x, y, z) => (x < OX || x > OX + SX - 1 || y < OY || y > OY + SY - 1 || z < OZ || z > OZ + SZ - 1) ? '?' : g[((y - OY) * SZ + (z - OZ)) * SX + (x - OX)] || '?';
      const solid = (ch) => !!BASE[ch];
      const [px, py, pz] = sph.pos, A = new Buf(8192), O = new Buf(2048), E = new Buf(8192);
      for (let y = OY; y < OY + SY; y++) for (let z = OZ; z < OZ + SZ; z++) for (let x = OX; x < OX + SX; x++) {
        const ch = at(x, y, z); if (!solid(ch)) continue;
        const X = px + x, Y = py + y, Z = pz + z, top = ch === '_' ? 0.5 : 1, B = y >= 2 ? O : A, col = BASE[ch].map((q) => q / 255);
        const F = [[0, 1, 0, 1, [[X, Y + top, Z + 1], [X + 1, Y + top, Z + 1], [X + 1, Y + top, Z], [X, Y + top, Z]]], [1, 0, 0, 0.7, [[X + 1, Y, Z + 1], [X + 1, Y, Z], [X + 1, Y + top, Z], [X + 1, Y + top, Z + 1]]],
          [-1, 0, 0, 0.7, [[X, Y, Z], [X, Y, Z + 1], [X, Y + top, Z + 1], [X, Y + top, Z]]], [0, 0, 1, 0.58, [[X, Y, Z + 1], [X + 1, Y, Z + 1], [X + 1, Y + top, Z + 1], [X, Y + top, Z + 1]]],
          [0, 0, -1, 0.58, [[X + 1, Y, Z], [X, Y, Z], [X, Y + top, Z], [X + 1, Y + top, Z]]]];
        for (const [dx, dy, dz, sh, q] of F) {
          const nb = at(x + dx, y + dy, z + dz); if (solid(nb) && nb !== '_') continue;
          B.quad(q, null, [col[0] * sh, col[1] * sh, col[2] * sh, y >= 2 ? 0.16 : 1]);
          const ea = y < 0 ? 0.05 : 0.12; for (let k = 0; k < 4; k++) E.line(q[k], q[(k + 1) % 4], [1, 1, 1, y >= 2 ? ea * 0.16 : ea]);
        }
      }
      const gl = this.gl; gl.drop(this.blocks); gl.drop(this.over); gl.drop(this.edges);
      this.blocks = gl.mesh(...A.out()); this.over = gl.mesh(...O.out()); this.edges = gl.mesh(...E.out());
    }
    render(now) {
      const gl = this.gl, g = gl.g, c = this.track.at(now), S = this.data;
      const [w, h] = gl.fit();
      g.clearColor(0, 0, 0, 1); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
      if (!c || !S) return false;
      // камера за спиной, мягко догоняет взгляд бота
      this.yaw = this.yaw === null ? c.yaw : lerpA(this.yaw, c.yaw, 0.08);
      const f = [-Math.sin(this.yaw), 0, -Math.cos(this.yaw)], B = [c.x, c.y, c.z];
      const E = [B[0] - f[0] * 10.5, B[1] + 8.5, B[2] - f[2] * 10.5], T = [B[0] + f[0] * 2.2, B[1] + 0.4, B[2] + f[2] * 2.2];
      const P = M.persp(2 * Math.atan(1 / Math.min(1.9, w / h * 1.25) * 0.8), w / h, 0.3, 60), MV = M.mul(P, M.look(E, T, [0, 1, 0]));
      const pr = gl.progs.flat; g.useProgram(pr.p); g.uniformMatrix4fv(pr.u.uM, false, MV); g.uniform3fv(pr.u.uBot, B); g.uniform1f(pr.u.uPt, 4);
      // блоки (тьмой к краю), рёбра, затем то, что над головой - прозрачно
      g.disable(g.BLEND); g.uniform1i(pr.u.uMode, 1); gl.draw(this.blocks);
      g.enable(g.BLEND); g.depthMask(false); g.uniform1i(pr.u.uMode, 2); gl.draw(this.edges, g.LINES);
      // земля: кольца 2-8 бл. и бегущее кольцо, лучи, точки упора, дуги близости, шеврон, фигуры
      const D = new Buf(4096), L = new Buf(2048), Pt = new Buf(256), ring = (r, y, col) => { for (let k = 0; k < 64; k++) { const a0 = k / 64 * 2 * Math.PI, a1 = (k + 1) / 64 * 2 * Math.PI; L.line([B[0] + Math.cos(a0) * r, B[1] + y, B[2] + Math.sin(a0) * r], [B[0] + Math.cos(a1) * r, B[1] + y, B[2] + Math.sin(a1) * r], col); } };
      for (const r of [2, 4, 6, 8]) ring(r, 0.02, [1, 1, 1, r === 8 ? 0.05 : 0.07]);
      const ph = (now % 2400) / 2400; ring(0.6 + ph * 8, 0.03, [1, 1, 1, 0.22 * (1 - ph)]);
      const O = [B[0], B[1] + 1.62, B[2]], rays = S.rays || [];
      for (const r of rays) {
        const e = [O[0] + r[0] * r[3], O[1] + r[1] * r[3], O[2] + r[2] * r[3]];
        L.line(O, e, [1, 1, 1, r[3] < 6.5 ? 0.06 : 0.025]);
        if (r[3] <= 6.5 && e[1] > B[1] + 0.15) { const col = proxCol(r[3]); if (col) Pt.pt(e, [...col, r[3] < 2.5 ? 0.9 : 0.5]); }
      }
      // дуги близости: 16 секторов по горизонтальным лучам - лентой на земле
      const SEC = 16, best = new Array(SEC).fill(99);
      for (const r of rays) { if (Math.abs(r[1]) > 0.45 || O[1] + r[1] * r[3] < B[1] + 0.15) continue; const a = Math.atan2(r[2], r[0]); const i = ((Math.round(a / (2 * Math.PI) * SEC) % SEC) + SEC) % SEC; best[i] = Math.min(best[i], r[3]); }
      for (let i = 0; i < SEC; i++) {
        const col = proxCol(best[i]); if (!col) continue;
        const a0 = (i - 0.42) / SEC * 2 * Math.PI, a1 = (i + 0.42) / SEC * 2 * Math.PI, wd = best[i] < 2.5 ? 0.09 : 0.06, al = best[i] < 4 ? 0.95 : 0.55;
        for (let k = 0; k < 6; k++) { const u = a0 + (a1 - a0) * k / 6, v = a0 + (a1 - a0) * (k + 1) / 6, r0 = 1.15 - wd, r1 = 1.15 + wd, y = B[1] + 0.04;
          D.quad([[B[0] + Math.cos(u) * r0, y, B[2] + Math.sin(u) * r0], [B[0] + Math.cos(v) * r0, y, B[2] + Math.sin(v) * r0], [B[0] + Math.cos(v) * r1, y, B[2] + Math.sin(v) * r1], [B[0] + Math.cos(u) * r1, y, B[2] + Math.sin(u) * r1]], null, [...col, al]); }
      }
      // шеврон взгляда
      const by = c.yaw, fx = -Math.sin(by), fz = -Math.cos(by), ch = [[B[0] + fx * 1.9 - fz * 0.35, B[2] + fz * 1.9 + fx * 0.35], [B[0] + fx * 2.4, B[2] + fz * 2.4], [B[0] + fx * 1.9 + fz * 0.35, B[2] + fz * 1.9 - fx * 0.35]];
      L.line([ch[0][0], B[1] + 0.04, ch[0][1]], [ch[1][0], B[1] + 0.04, ch[1][1]], [1, 1, 1, 0.55]); L.line([ch[1][0], B[1] + 0.04, ch[1][1]], [ch[2][0], B[1] + 0.04, ch[2][1]], [1, 1, 1, 0.55]);
      // фигуры: бот белый, рядом - серые, по живым положениям (20 раз в секунду, плавно)
      creature(D, { x: B[0], y: B[1], z: B[2], yaw: c.yaw, hp: c.pitch, p: 1, n: 'player', h: 1.8, w: 0.6 }, 'grey', null, true);
      this.tags = [];
      const mv = S.moving || [];
      for (const e of c.ents) {
        if (Math.abs(e.x - B[0]) > 12 || Math.abs(e.z - B[2]) > 12 || Math.abs(e.y - B[1]) > 8) continue;
        if (e.it) { box(D, e.x - 0.12, e.y + 0.05, e.z - 0.12, e.x + 0.12, e.y + 0.29, e.z + 0.12, [0.5, 0.5, 0.5, 1], now / 900 + e.id, e.x, e.z); continue; }
        const top = creature(D, e, 'grey', null, false);
        const m = mv.find((q) => q.name === e.n); const d = Math.hypot(e.x - B[0], e.y - B[1], e.z - B[2]);
        if (m && m.closing > 0.3) { const pc = proxCol(d) || [1, 1, 1]; L.line([B[0], B[1] + 0.05, B[2]], [e.x, e.y + 0.05, e.z], [...pc, 0.8]); }
        const p = M.proj(MV, [e.x, e.y + top + 0.25, e.z], w, h); if (p && e.n) this.tags.push({ x: p[0] / w, y: p[1] / h, name: e.p ? e.n : e.n.replace(/_/g, ' '), p: e.p });
      }
      this.dyn = gl.mesh(...D.out(), this.dyn); this.lines = gl.mesh(...L.out(), this.lines); this.pts = gl.mesh(...Pt.out(), this.pts);
      g.uniform1i(pr.u.uMode, 0); gl.draw(this.lines, g.LINES); gl.draw(this.pts, g.POINTS);
      g.depthMask(true); g.disable(g.BLEND); gl.draw(this.dyn); g.enable(g.BLEND);
      g.depthMask(false); g.uniform1i(pr.u.uMode, 2); gl.draw(this.over); g.depthMask(true); g.disable(g.BLEND);
      return true;
    }
  }

  window.GLV = { ok: glOk(), EyeGL, SphereGL, Track, M };
})();
