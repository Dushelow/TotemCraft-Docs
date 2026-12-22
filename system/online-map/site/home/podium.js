/* Пьедестал: три модели игроков на блоках. Своя маленькая отрисовка на WebGL, без библиотек. Загружает home.js, когда блок рядом с экраном.
   tcPodium(блок, canvas, картинки) -> { show([[скин, тонкие руки], ...]), stop() } или null, если WebGL нет */
function tcPodium(box, cv, BL) {
	var gl = cv.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true }); if (!gl) return null; var off = false;
	function sh(t, s) { var x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(pr, x); }
	var pr = gl.createProgram();
	sh(gl.VERTEX_SHADER, 'attribute vec3 p;attribute vec2 u;attribute vec3 n;uniform mat4 m,v;varying vec2 t;varying float l;void main(){vec3 q=normalize((m*vec4(n,0.)).xyz);l=.62+.30*max(dot(q,normalize(vec3(-.45,.75,.8))),0.)+.14*max(q.z,0.);t=u;gl_Position=v*m*vec4(p,1.);}');
	sh(gl.FRAGMENT_SHADER, 'precision mediump float;uniform sampler2D s;varying vec2 t;varying float l;void main(){vec4 c=texture2D(s,t);if(c.a<.5)discard;gl_FragColor=vec4(min(c.rgb*l*1.06,1.),1.);}');
	['p', 'u', 'n'].forEach(function (a, i) { gl.bindAttribLocation(pr, i, a); }); gl.linkProgram(pr); gl.useProgram(pr);
	var uM = gl.getUniformLocation(pr, 'm'), uV = gl.getUniformLocation(pr, 'v');
	gl.enable(gl.DEPTH_TEST);
	/* коробка: углы, развёртка как в Minecraft; e раздувает верхний слой */
	function cube(x, y, z, w, h, d, u, v, W, H, e, flip, whole) {
		var a = [], x0 = x - e, x1 = x + w + e, y0 = y - e, y1 = y + h + e, z0 = z - e, z1 = z + d + e;
		function face(P, N, r) {
			var q = whole ? whole(N) : r, l = q[0] / W, t = q[1] / H, rr = (q[0] + q[2]) / W, b = (q[1] + q[3]) / H; if (flip) { var k = l; l = rr; rr = k; }
			var T = [[l, t], [rr, t], [rr, b], [l, b]]; [0, 1, 2, 0, 2, 3].forEach(function (i) { a.push.apply(a, P[i].concat(T[i], N)); });
		}
		var R = [u, v + d, d, h], L = [u + d + w, v + d, d, h]; if (flip) { var k = R; R = L; L = k; }
		face([[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]], [0, 0, 1], [u + d, v + d, w, h]);
		face([[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]], [0, 0, -1], [u + 2 * d + w, v + d, w, h]);
		face([[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]], [-1, 0, 0], R);
		face([[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]], [1, 0, 0], L);
		face([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, 1, 0], [u + d, v, w, d]);
		face([[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]], [0, -1, 0], [u + d + w, v, w, d]);
		return a;
	}
	function mesh(a) { var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(a), gl.STATIC_DRAW); return { b: b, n: a.length / 8 }; }
	var MS = {};
	function body(old, slim) {
		var k = old + '|' + slim; if (MS[k]) return MS[k];
		var H = old ? 32 : 64, a = slim ? 3 : 4;
		/* каждая часть вращается вокруг своего сустава, координаты от него */
		function part(w, h, d, x, y, u, v, u2, v2, e, flip) { var m = cube(x, y, -d / 2, w, h, d, u, v, 64, H, 0, flip); if (u2 !== null && (!old || e === .5)) m = m.concat(cube(x, y, -d / 2, w, h, d, u2, v2, 64, H, e)); return mesh(m); }
		return MS[k] = { head: part(8, 8, 8, -4, 0, 0, 0, 32, 0, .5), body: part(8, 12, 4, -4, 0, 16, 16, 16, 32, .28),
			ra: part(a, 12, 4, -a, -10, 40, 16, 40, 32, .26), la: old ? part(a, 12, 4, 0, -10, 40, 16, null, 0, 0, true) : part(a, 12, 4, 0, -10, 32, 48, 48, 48, .26),
			rl: part(4, 12, 4, -4, -12, 0, 16, 0, 32, .25), ll: old ? part(4, 12, 4, 0, -12, 0, 16, null, 0, 0, true) : part(4, 12, 4, 0, -12, 16, 48, 0, 48, .25) };
	}
	var TX = {};
	function tex(src, done) {
		if (TX[src]) { if (TX[src].ok) done(TX[src]); else TX[src].w.push(done); return; }
		var o = TX[src] = { w: [done] }, im = new Image();
		im.onload = function () { if (off) return; o.t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, o.t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im); [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach(function (f) { gl.texParameteri(gl.TEXTURE_2D, f, gl.NEAREST); }); [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(function (f) { gl.texParameteri(gl.TEXTURE_2D, f, gl.CLAMP_TO_EDGE); }); o.old = im.height * 2 === im.width; o.ok = true; o.w.forEach(function (f) { f(o); }); };
		im.onerror = function () { if (src !== BL.skin) tex(BL.skin, function (d) { o.t = d.t; o.old = d.old; o.ok = true; o.w.forEach(function (f) { f(o); }); }); };
		im.src = src;
	}
	/* матрицы по столбцам */
	function mul(a, b) { var r = []; for (var c = 0; c < 4; c++) for (var i = 0; i < 4; i++) r.push(a[i] * b[c * 4] + a[4 + i] * b[c * 4 + 1] + a[8 + i] * b[c * 4 + 2] + a[12 + i] * b[c * 4 + 3]); return r; }
	function mv(x, y, z) { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]; }
	function rx(a) { var c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; }
	function ry(a) { var c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; }
	function rz(a) { var c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
	var POS = [{ x: 0, y: 14, z: 2, b: 'gold_block' }, { x: -30, y: 7, z: 0, b: 'iron_block' }, { x: 30, y: 2, z: 0, b: 'copper_block' }];
	var stone = {};
	POS.forEach(function (p) { var a = []; for (var i = 0; i < 3; i++) a = a.concat(cube(-9, -18 * (i + 1), -9, 18, 18, 18, 0, 0, 16, 16, 0, false, function () { return [0, 0, 16, 16]; })); stone[p.b] = mesh(a); tex(BL[p.b], function (o) { p.t = o; paint(); }); });
	var V, who = [null, null, null], look = { x: 0, y: 0 }, cur = { x: 0, y: 0 }, t0 = performance.now(), raf = 0, seen = false, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
	function size() {
		var w = box.clientWidth, h = box.clientHeight, r = Math.min(devicePixelRatio || 1, 2); cv.width = w * r; cv.height = h * r; gl.viewport(0, 0, cv.width, cv.height);
		POS[1].x = w < 600 ? -21 : -28; POS[2].x = -POS[1].x;
		var f = 1 / Math.tan(.21), D = Math.max(172, w < 600 ? 40 * f * h / w : 0), n = 10, F = 900;
		var P = [f * h / w, 0, 0, 0, 0, f, 0, 0, 0, 0, (F + n) / (n - F), -1, 0, 0, 2 * F * n / (n - F), 0];
		V = mul(P, mul(mv(0, w < 600 ? -26 : -23, -D), rx(.10)));
		tags(); paint();
	}
	/* ники над головами и числа под блоками стоят там же, где модели */
	function tags() { if (!V) return; var nums = box.querySelectorAll('.rc-v div'); POS.forEach(function (p, i) { var e = box.querySelectorAll('.rc-tag')[i]; if (!e) return; var y = p.y + 36, a = V[0] * p.x + V[4] * y + V[8] * p.z + V[12], b = V[1] * p.x + V[5] * y + V[9] * p.z + V[13], c = V[3] * p.x + V[7] * y + V[11] * p.z + V[15]; e.style.left = (a / c * .5 + .5) * 100 + '%'; if (nums[i]) nums[i].style.left = e.style.left; e.style.top = (.5 - b / c * .5) * 100 + '%'; }); }
	function put(m, M) { gl.bindBuffer(gl.ARRAY_BUFFER, m.b); [[0, 3, 0], [1, 2, 12], [2, 3, 20]].forEach(function (a) { gl.enableVertexAttribArray(a[0]); gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, 32, a[2]); }); gl.uniformMatrix4fv(uM, false, new Float32Array(M)); gl.drawArrays(gl.TRIANGLES, 0, m.n); }
	function paint() {
		if (!V || off) return; var t = calm ? 1 : (performance.now() - t0) / 1000;
		gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.uniformMatrix4fv(uV, false, new Float32Array(V));
		POS.forEach(function (p, i) {
			if (p.t && who[i]) { gl.bindTexture(gl.TEXTURE_2D, p.t.t); put(stone[p.b], mul(mv(p.x, p.y, p.z), ry(-p.x * .006))); }
			var g = who[i]; if (!g || !g.t) return;
			var k = calm ? 1 : Math.min(1, Math.max(0, (performance.now() - g.at - i * 90) / 420)), hop = Math.sin(k * Math.PI) * 7;
			var m = body(g.t.old, g.slim), yaw = -p.x * .012 + cur.x * .45, s = Math.sin(t * 1.7 + i * 2) * .05, B = mul(mv(p.x, p.y + 12 + hop, p.z), ry(yaw + (1 - k) * 3));
			gl.bindTexture(gl.TEXTURE_2D, g.t.t);
			put(m.body, B); put(m.rl, mul(B, rx(k < 1 ? .5 * hop / 7 : 0))); put(m.ll, mul(B, rx(k < 1 ? -.5 * hop / 7 : 0)));
			put(m.head, mul(B, mul(mv(0, 12, 0), mul(ry(cur.x * .5 + Math.sin(t * .6 + i) * .08), rx(cur.y * .35 + .03)))));
			put(m.la, mul(B, mul(mv(4, 10, 0), mul(rx(-s), rz(.06 + s * .5)))));
			put(m.ra, mul(B, mul(mv(-4, 10, 0), i === 0 ? mul(rz(-2.75 + Math.sin(t * 5) * .16), rx(.1)) : mul(rx(s), rz(-.06 - s * .5)))));
		});
	}
	function loop() { raf = 0; if (!seen || calm || off || document.hidden) return; cur.x += (look.x - cur.x) * .08; cur.y += (look.y - cur.y) * .08; paint(); raf = requestAnimationFrame(loop); }
	function follow(e) { var r = box.getBoundingClientRect(); look.x = Math.max(-1, Math.min(1, (e.clientX - r.left - r.width / 2) / (r.width / 2))); look.y = Math.max(-1, Math.min(1, (e.clientY - r.top - r.height / 2) / r.height)); }
	function wake() { if (seen && !raf) loop(); }
	addEventListener('pointermove', follow, { passive: true }); document.addEventListener('visibilitychange', wake);
	var near = new IntersectionObserver(function (e) { seen = e[e.length - 1].isIntersecting; wake(); }), fit = new ResizeObserver(size); near.observe(box); fit.observe(box);
	/* видеокарту отобрали (спящий телефон): прячем пустую картинку, список остаётся */
	cv.addEventListener('webglcontextlost', function () { if (!off) { off = true; box.parentNode.classList.add('no3d'); } });
	return { show: function (list) { who = [null, null, null]; list.slice(0, 3).forEach(function (p, i) { var g = who[i] = { slim: p[1], at: performance.now() }; tex(p[0], function (o) { g.t = o; paint(); }); }); tags(); paint(); },
		stop: function () { off = true; near.disconnect(); fit.disconnect(); removeEventListener('pointermove', follow); document.removeEventListener('visibilitychange', wake); var x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } };
}
