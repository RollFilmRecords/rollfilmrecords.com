/* Falbonia Topographic Globe · Intaglio Plate Print
   Orbital entry layer for Daylight Working Falbonia.
   Plain WebGL1, zero dependencies. Drag to spin, pinch/scroll to zoom,
   tap the brass pin or Dive into Falbonia to crossfade into the 3D town. */
(function () {
  "use strict";

  const canvas = document.getElementById("globe");
  if (!canvas) return;
  const gl = canvas.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: false })
    || canvas.getContext("experimental-webgl");
  if (!gl) {
    canvas.style.display = "none";
    document.body.classList.remove("globe-mode");
    document.body.classList.add("town-mode");
    return;
  }

  const pinEl = document.getElementById("globePin");
  const diveBtn = document.getElementById("globeDiveBtn");
  const globeBtn = document.getElementById("globeBtn");
  const caption = document.getElementById("globeCaption");
  const chrome = document.getElementById("globeChrome");
  const markEls = Array.from(document.querySelectorAll("[data-globe-mark]"));

  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeIO = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  const FALBONIA = { lat: 12 * DEG, lon: 18 * DEG };
  const CLAUDARIA = { lat: 9 * DEG, lon: -6 * DEG };
  const HARBOR = { lat: 4 * DEG, lon: 28 * DEG };
  const FIELDS = { lat: 18 * DEG, lon: 26 * DEG };

  const HOME = { yaw: -18 * DEG, pitch: 16 * DEG, dist: 3.15 };
  function orbitalDist() {
    const asp = (canvas.clientWidth || 1) / Math.max(canvas.clientHeight || 1, 1);
    return asp < 0.8 ? 4.45 : 3.15;
  }
  const DIVE_DIST = 1.42;
  const ZOOM_DIVE = 1.58;

  const state = {
    mode: "globe", // globe | diving | town | rising
    yaw: HOME.yaw,
    pitch: HOME.pitch,
    dist: HOME.dist,
    auto: true,
    fade: 1,
    t: 0,
    from: null,
    to: null,
  };

  function latLonToVec(lat, lon, r) {
    const cl = Math.cos(lat);
    return [r * cl * Math.sin(lon), r * Math.sin(lat), r * cl * Math.cos(lon)];
  }

  /* ---------- shaders ---------- */
  const VS = [
    "attribute vec3 aPos; attribute vec3 aNormal; attribute vec2 aUV;",
    "uniform mat4 uVP; uniform mat4 uModel;",
    "varying vec3 vN; varying vec3 vW; varying vec2 vUV;",
    "void main(){",
    "  vec4 w = uModel * vec4(aPos,1.0);",
    "  vW = w.xyz; vN = mat3(uModel) * aNormal; vUV = aUV;",
    "  gl_Position = uVP * w;",
    "}",
  ].join("\n");

  const FS = [
    "precision mediump float;",
    "varying vec3 vN; varying vec3 vW; varying vec2 vUV;",
    "uniform float uTime; uniform float uInk;",
    "float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }",
    "float noise(vec2 p){",
    "  vec2 i=floor(p), f=fract(p);",
    "  float a=hash(i), b=hash(i+vec2(1.0,0.0)), c=hash(i+vec2(0.0,1.0)), d=hash(i+vec2(1.0,1.0));",
    "  vec2 u=f*f*(3.0-2.0*f);",
    "  return mix(mix(a,b,u.x), mix(c,d,u.x), u.y);",
    "}",
    "float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v+=a*noise(p); p*=2.03; a*=0.5;} return v; }",
    "float island(vec2 ll, vec2 c, vec2 rad, float jag){",
    "  vec2 d=(ll-c)/rad;",
    "  float n=fbm(ll*7.0+c*3.0)*jag;",
    "  return 1.0 - smoothstep(0.72, 1.05, length(d)+n*0.28);",
    "}",
    "void main(){",
    "  vec3 n = normalize(vN);",
    "  vec3 L = normalize(vec3(-0.35, 0.55, 0.75));",
    "  float diff = max(dot(n, L), 0.0);",
    "  float lat = asin(clamp(n.y, -1.0, 1.0));",
    "  float lon = atan(n.x, n.z);",
    "  vec2 ll = vec2(lon, lat);",
    "  float seaN = fbm(ll * 3.4);",
    "  float land = 0.0;",
    "  land = max(land, island(ll, vec2(0.314, 0.209), vec2(0.20, 0.15), 0.9));", // Falbonia
    "  land = max(land, island(ll, vec2(-0.105, 0.157), vec2(0.11, 0.08), 0.7));", // Claudaria
    "  land = max(land, island(ll, vec2(0.489, 0.070), vec2(0.10, 0.06), 0.55));", // harbor
    "  land = max(land, island(ll, vec2(0.454, 0.314), vec2(0.13, 0.08), 0.6));", // agricultural belt
    "  land = max(land, island(ll, vec2(-1.4, -0.4), vec2(0.55, 0.28), 1.1)*0.85);",
    "  land = max(land, island(ll, vec2(1.8, 0.5), vec2(0.42, 0.22), 1.0)*0.8);",
    "  land = max(land, island(ll, vec2(0.2, -0.9), vec2(0.7, 0.18), 0.9)*0.75);",
    "  land *= smoothstep(0.02, 0.18, land + seaN*0.08);",
    "  vec3 parchment = vec3(0.90, 0.84, 0.70);",
    "  vec3 inkSea = vec3(0.10, 0.13, 0.18);",
    "  vec3 plate = mix(vec3(0.93, 0.88, 0.76), vec3(0.16, 0.14, 0.12), uInk);",
    "  vec3 seaCol = mix(vec3(0.55, 0.62, 0.66), inkSea, 0.55 + 0.25*uInk);",
    "  seaCol += vec3(0.04,0.05,0.06) * seaN;",
    "  vec3 landCol = mix(parchment, vec3(0.78, 0.70, 0.52), fbm(ll*9.0));",
    "  landCol = mix(landCol, vec3(0.62, 0.70, 0.48), island(ll, vec2(0.454, 0.314), vec2(0.13, 0.08), 0.6)*0.55);",
    "  landCol = mix(landCol, vec3(0.70, 0.62, 0.78), island(ll, vec2(-0.105, 0.157), vec2(0.11, 0.08), 0.7)*0.45);",
    "  vec3 col = mix(seaCol, landCol, land);",
    "  float hatch = abs(sin((lon*18.0 + lat*11.0) * 22.0));",
    "  hatch = smoothstep(0.72, 0.98, hatch);",
    "  col *= 1.0 - hatch * (0.06 + 0.05*(1.0-land));",
    "  float grat = 0.0;",
    "  float latLine = abs(fract(lat / 0.261799 + 0.5) - 0.5);",
    "  float lonLine = abs(fract(lon / 0.261799 + 0.5) - 0.5);",
    "  grat += 1.0 - smoothstep(0.0, 0.012, latLine);",
    "  grat += 1.0 - smoothstep(0.0, 0.012, lonLine);",
    "  float eq = 1.0 - smoothstep(0.0, 0.018, abs(lat));",
    "  col = mix(col, mix(vec3(0.35,0.28,0.18), vec3(0.78,0.70,0.52), uInk), clamp(grat,0.0,1.0)*0.55);",
    "  col = mix(col, vec3(0.72, 0.52, 0.22), eq*0.35);",
    "  float fal = island(ll, vec2(0.314, 0.209), vec2(0.22, 0.17), 0.4);",
    "  float rings = abs(sin(length((ll-vec2(0.314,0.209))*vec2(18.0,22.0)) * 6.0));",
    "  rings = 1.0 - smoothstep(0.0, 0.18, rings);",
    "  col = mix(col, vec3(0.42, 0.30, 0.16), rings * fal * 0.55);",
    "  float rim = pow(1.0 - max(dot(n, normalize(vec3(0.0,0.0,1.0))), 0.0), 2.2);",
    "  col *= 0.62 + 0.38*diff;",
    "  col += vec3(0.18, 0.14, 0.08) * rim * 0.35;",
    "  float paper = hash(gl_FragCoord.xy * 0.7) * 0.04;",
    "  col += paper;",
    "  gl_FragColor = vec4(col, 1.0);",
    "}",
  ].join("\n");

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(s));
      window.__fsvErrors = window.__fsvErrors || [];
      window.__fsvErrors.push("globe shader: " + gl.getShaderInfoLog(s));
    }
    return s;
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    window.__fsvErrors = window.__fsvErrors || [];
    window.__fsvErrors.push("globe program: " + gl.getProgramInfoLog(prog));
  }
  const A = {
    pos: gl.getAttribLocation(prog, "aPos"),
    nor: gl.getAttribLocation(prog, "aNormal"),
    uv: gl.getAttribLocation(prog, "aUV"),
  };
  const U = {
    uVP: gl.getUniformLocation(prog, "uVP"),
    uModel: gl.getUniformLocation(prog, "uModel"),
    uTime: gl.getUniformLocation(prog, "uTime"),
    uInk: gl.getUniformLocation(prog, "uInk"),
  };

  /* ---------- sphere mesh ---------- */
  function buildSphere(stacks, slices) {
    const v = [];
    const idx = [];
    for (let y = 0; y <= stacks; y++) {
      const lat = (y / stacks) * Math.PI - Math.PI / 2;
      const cy = Math.sin(lat), cr = Math.cos(lat);
      for (let x = 0; x <= slices; x++) {
        const lon = (x / slices) * Math.PI * 2;
        const px = cr * Math.sin(lon), pz = cr * Math.cos(lon);
        v.push(px, cy, pz, px, cy, pz, x / slices, 1 - y / stacks);
      }
    }
    for (let y = 0; y < stacks; y++) {
      for (let x = 0; x < slices; x++) {
        const a = y * (slices + 1) + x;
        const b = a + slices + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    return { v: new Float32Array(v), i: new Uint16Array(idx) };
  }
  const sph = buildSphere(48, 64);
  const vb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vb);
  gl.bufferData(gl.ARRAY_BUFFER, sph.v, gl.STATIC_DRAW);
  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sph.i, gl.STATIC_DRAW);

  /* ---------- math ---------- */
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  }
  function persp(fovy, asp, n, f) {
    const t = 1 / Math.tan(fovy / 2), o = new Float32Array(16);
    o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f);
    return o;
  }
  function lookAt(e, c, up) {
    let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
    let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([
      xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * e[0] + xy * e[1] + xz * e[2]),
      -(yx * e[0] + yy * e[1] + yz * e[2]),
      -(zx * e[0] + zy * e[1] + zz * e[2]), 1,
    ]);
  }
  function ident() {
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  }
  function rotY(a) {
    const c = Math.cos(a), s = Math.sin(a);
    return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
  }
  function rotX(a) {
    const c = Math.cos(a), s = Math.sin(a);
    return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]);
  }
  function apply(m, p) {
    const x = p[0], y = p[1], z = p[2];
    return [
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14],
      m[3] * x + m[7] * y + m[11] * z + m[15],
    ];
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(canvas.clientWidth * dpr);
    const h = Math.floor(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  function eyePos() {
    return [0, 0, state.dist];
  }

  let VP = ident();
  let MODEL = ident();

  function projectWorld(p) {
    const w = apply(MODEL, [p[0], p[1], p[2], 1]);
    const c = apply(VP, w);
    if (c[3] <= 0) return null;
    const x = (c[0] / c[3] * 0.5 + 0.5) * canvas.clientWidth;
    const y = (1 - (c[1] / c[3] * 0.5 + 0.5)) * canvas.clientHeight;
    const facing = w[2];
    return { x, y, facing, z: c[3] };
  }

  function placeMark(el, latlon, lift) {
    if (!el) return;
    const p = latLonToVec(latlon.lat, latlon.lon, 1.02 + (lift || 0));
    const s = projectWorld(p);
    if (!s || s.facing < 0.08 || state.mode === "town") {
      el.style.display = "none";
      return;
    }
    el.style.display = "flex";
    el.style.left = s.x + "px";
    el.style.top = s.y + "px";
    el.style.opacity = String(clamp((s.facing - 0.08) / 0.25, 0, 1) * state.fade);
  }

  function setBodyMode(mode) {
    document.body.classList.toggle("globe-mode", mode === "globe" || mode === "diving" || mode === "rising");
    document.body.classList.toggle("town-mode", mode === "town");
    document.body.classList.toggle("globe-diving", mode === "diving");
    document.body.classList.toggle("globe-rising", mode === "rising");
  }

  function showTownChrome(on) {
    const townBits = ["diveBtn", "tourBtn", "xrayBtn", "audioBtn", "audioVol", "jump", "hud", "mode", "compass", "labels"];
    townBits.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.style.visibility = on ? "" : "hidden";
      el.style.display = on ? "" : "none";
    });
    if (chrome) chrome.style.display = on ? "none" : "";
    canvas.style.pointerEvents = on ? "none" : "auto";
    canvas.style.opacity = on ? "0" : String(state.fade);
  }

  function enterTown() {
    state.mode = "town";
    state.fade = 0;
    setBodyMode("town");
    showTownChrome(true);
    canvas.style.display = "none";
    const town = document.getElementById("gl");
    if (town) town.style.opacity = "1";
    if (globeBtn) { globeBtn.textContent = "◉ Globe"; globeBtn.classList.remove("on"); }
    if (window.__fsv && window.__fsv.look) {
      window.__fsv.look(15, 20, 56, 0, -58 * DEG);
    }
    const modeEl = document.getElementById("mode");
    if (modeEl) modeEl.textContent = "AERIAL ORBIT";
  }

  function startDive() {
    if (state.mode === "diving" || state.mode === "town") return;
    state.mode = "diving";
    state.auto = false;
    state.t = 0;
    state.startedAt = performance.now();
    state.from = { yaw: state.yaw, pitch: state.pitch, dist: state.dist, fade: state.fade };
    // Face Falbonia: yaw so lon sits toward camera, pitch toward lat.
    state.to = { yaw: -FALBONIA.lon, pitch: FALBONIA.lat, dist: DIVE_DIST, fade: 0 };
    setBodyMode("diving");
    canvas.style.display = "block";
    const town = document.getElementById("gl");
    if (town) town.style.opacity = "0";
  }

  function startRise() {
    if (state.mode === "rising" || state.mode === "globe") return;
    if (window.__fsv && window.__fsv.state) {
      const st = window.__fsv.state();
      if (st && (st.mode === "street" || st.mode === "tour" || st.mode === "transition")) {
        try { window.__fsv.pull(); } catch (_) {}
      }
    }
    const drawer = document.getElementById("drawer");
    if (drawer) drawer.classList.remove("open");
    state.mode = "rising";
    state.t = 0;
    state.startedAt = performance.now();
    state.fade = 0;
    state.yaw = -FALBONIA.lon;
    state.pitch = FALBONIA.lat;
    state.dist = DIVE_DIST;
    state.from = { yaw: state.yaw, pitch: state.pitch, dist: state.dist, fade: 0 };
    state.to = { yaw: HOME.yaw, pitch: HOME.pitch, dist: orbitalDist(), fade: 1 };
    canvas.style.display = "block";
    canvas.style.opacity = "0";
    setBodyMode("rising");
    showTownChrome(false);
    const town = document.getElementById("gl");
    if (town) town.style.opacity = "1";
  }

  function finishRise() {
    state.mode = "globe";
    state.fade = 1;
    state.auto = true;
    state.yaw = HOME.yaw;
    state.pitch = HOME.pitch;
    state.dist = orbitalDist();
    setBodyMode("globe");
    showTownChrome(false);
    canvas.style.display = "block";
    canvas.style.opacity = "1";
    if (globeBtn) { globeBtn.textContent = "◉ Globe"; globeBtn.classList.add("on"); }
    const town = document.getElementById("gl");
    if (town) town.style.opacity = "0";
  }

  /* ---------- input ---------- */
  const pointers = new Map();
  let dragging = false, lastX = 0, lastY = 0, moved = 0, pinch0 = 0, dist0 = 0;

  function pinchDist() {
    const pts = Array.from(pointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (state.mode !== "globe") return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragging = true;
    moved = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    state.auto = false;
    canvas.classList.add("drag");
    if (pointers.size === 2) {
      pinch0 = pinchDist();
      dist0 = state.dist;
    }
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId) || state.mode !== "globe") return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size >= 2) {
      const d = pinchDist();
      if (pinch0 > 0) {
        state.dist = clamp(dist0 * (pinch0 / Math.max(d, 1)), 1.48, 5.2);
        if (state.dist <= ZOOM_DIVE) startDive();
      }
      return;
    }
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    moved += Math.abs(dx) + Math.abs(dy);
    lastX = e.clientX;
    lastY = e.clientY;
    state.yaw -= dx * 0.007;
    state.pitch = clamp(state.pitch + dy * 0.006, -70 * DEG, 70 * DEG);
  });
  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      dragging = false;
      canvas.classList.remove("drag");
      if (moved < 8 && state.mode === "globe") tryTapPin(e.clientX, e.clientY);
      if (pointers.size === 0) setTimeout(() => { if (!dragging && state.mode === "globe") state.auto = true; }, 1800);
    }
    if (pointers.size < 2) pinch0 = 0;
  }
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("wheel", (e) => {
    if (state.mode !== "globe") return;
    e.preventDefault();
    state.auto = false;
    state.dist = clamp(state.dist * Math.exp(e.deltaY * 0.00115), 1.48, 5.2);
    if (e.deltaY < 0 && state.dist <= ZOOM_DIVE) startDive();
  }, { passive: false });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  function tryTapPin(cx, cy) {
    if (!pinEl || pinEl.style.display === "none") return;
    const r = pinEl.getBoundingClientRect();
    const px = r.left + r.width / 2, py = r.top + r.height / 2;
    if (Math.hypot(cx - px, cy - py) < 36) startDive();
  }

  if (pinEl) pinEl.addEventListener("click", (e) => { e.stopPropagation(); startDive(); });
  if (diveBtn) diveBtn.addEventListener("click", (e) => { e.stopPropagation(); startDive(); });
  if (globeBtn) globeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (state.mode === "town" || state.mode === "rising") startRise();
    else if (state.mode === "globe") startDive();
  });

  /* ---------- loop ---------- */
  let last = performance.now();
  const t0 = last;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const time = (now - t0) / 1000;
    resize();

    if (state.mode === "globe" && state.auto && !dragging) state.yaw += dt * 0.12;

    if (state.mode === "globe") {
      const want = orbitalDist();
      if (Math.abs(HOME.dist - want) > 0.01) HOME.dist = want;
      if (!dragging && state.dist > ZOOM_DIVE + 0.2) state.dist += (want - state.dist) * Math.min(1, dt * 3);
    }

    if (state.mode === "diving" || state.mode === "rising") {
      const dur = state.mode === "diving" ? 2.15 : 1.85;
      state.t = (now - (state.startedAt || now)) / 1000 / dur;
      const k = easeIO(clamp(state.t, 0, 1));
      state.yaw = lerp(state.from.yaw, state.to.yaw, k);
      state.pitch = lerp(state.from.pitch, state.to.pitch, k);
      state.dist = lerp(state.from.dist, state.to.dist, k);
      state.fade = lerp(state.from.fade, state.to.fade, k);
      const town = document.getElementById("gl");
      if (state.mode === "diving") {
        canvas.style.opacity = String(state.fade);
        if (town) town.style.opacity = String(1 - state.fade);
        if (chrome) chrome.style.opacity = String(state.fade);
      } else {
        canvas.style.opacity = String(state.fade);
        if (town) town.style.opacity = String(1 - state.fade);
        if (chrome) chrome.style.opacity = String(state.fade);
      }
      if (state.t >= 1) {
        if (state.mode === "diving") enterTown();
        else finishRise();
      }
    }

    if (state.mode !== "town") {
      MODEL = mul(rotX(state.pitch), rotY(state.yaw));
      const asp = canvas.width / Math.max(canvas.height, 1);
      const P = persp(42 * DEG, asp, 0.1, 40);
      const V = lookAt(eyePos(), [0, 0, 0], [0, 1, 0]);
      VP = mul(P, V);

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.vertexAttribPointer(A.pos, 3, gl.FLOAT, false, 32, 0);
      gl.vertexAttribPointer(A.nor, 3, gl.FLOAT, false, 32, 12);
      gl.vertexAttribPointer(A.uv, 2, gl.FLOAT, false, 32, 24);
      gl.enableVertexAttribArray(A.pos);
      gl.enableVertexAttribArray(A.nor);
      gl.enableVertexAttribArray(A.uv);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.uniformMatrix4fv(U.uVP, false, VP);
      gl.uniformMatrix4fv(U.uModel, false, MODEL);
      gl.uniform1f(U.uTime, time);
      gl.uniform1f(U.uInk, 0.15);
      gl.drawElements(gl.TRIANGLES, sph.i.length, gl.UNSIGNED_SHORT, 0);

      placeMark(pinEl, FALBONIA, 0.04);
      markEls.forEach((el) => {
        const id = el.getAttribute("data-globe-mark");
        if (id === "claudaria") placeMark(el, CLAUDARIA, 0.01);
        if (id === "harbor") placeMark(el, HARBOR, 0.01);
        if (id === "fields") placeMark(el, FIELDS, 0.01);
      });
    }

    requestAnimationFrame(frame);
  }

  function wantsTownView() {
    try {
      const hash = String(location.hash || "").replace(/^#/, "").split(/[?&]/)[0].toLowerCase();
      const view = new URLSearchParams(location.search).get("view");
      return hash === "town" || String(view || "").toLowerCase() === "town";
    } catch (_) {
      return false;
    }
  }

  /* boot: globe by default; #town or ?view=town opens the street directly */
  HOME.dist = orbitalDist();
  state.dist = HOME.dist;
  if (caption) caption.textContent = "Falbonia Topographic Globe · Intaglio Plate Print";

  window.__falboniaGlobe = {
    dive: startDive,
    rise: startRise,
    enterTown: enterTown,
    state: () => ({
      mode: state.mode,
      yaw: state.yaw,
      pitch: state.pitch,
      dist: state.dist,
      fade: state.fade,
    }),
  };

  if (wantsTownView()) {
    enterTown();
  } else {
    document.body.classList.add("globe-mode");
    document.body.classList.remove("town-mode");
    const townCanvas = document.getElementById("gl");
    if (townCanvas) townCanvas.style.opacity = "0";
    showTownChrome(false);
    canvas.style.display = "block";
    if (globeBtn) { globeBtn.textContent = "◉ Globe"; globeBtn.classList.add("on"); }
  }

  window.addEventListener("hashchange", () => {
    if (wantsTownView() && state.mode === "globe") enterTown();
  });

  requestAnimationFrame(frame);
})();
