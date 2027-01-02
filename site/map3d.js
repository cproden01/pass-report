// 3D map page. app.js hands over the place, its forecast and a few helpers through Pass3D(A).
// Land: MapLibre terrain. Drawn here with WebGL: sky and clouds, chairlifts, falling snow.
window.Pass3D = function Pass3D(A) {
  'use strict';
  const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', DEMZ = 14, EX = 1.2; // EX: how much heights are stretched
  const USGS = (n) => `https://basemap.nationalmap.gov/arcgis/rest/services/${n}/MapServer/tile/{z}/{y}/{x}`;
  const EOX = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg';
  const BLANK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const LAPSE = 0.0033; // °F per ft, the same stormy lapse rate the Weather page uses
  const RAD = Math.PI / 180, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, f) => a + (b - a) * f;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const { esc, km, SET, store } = A, $ = (id) => document.getElementById(id);
  const phone = () => innerWidth < 760, calm = () => SET.motion === 'less' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const metric = () => SET.units === 'metric';
  const fElev = (ft) => (metric() ? `${Math.round(ft * 0.3048).toLocaleString('en-US')} m` : `${(Math.round(ft / 10) * 10).toLocaleString('en-US')} ft`);
  const fTemp = (f) => (metric() ? `${Math.round((f - 32) / 1.8)}°C` : `${Math.round(f)}°F`);
  const fSnow = (i) => (metric() ? `${i * 2.54 >= 10 ? Math.round(i * 2.54) : Math.round(i * 25.4) / 10} cm` : `${A.inch(i)} in`);
  const fRain = (i) => (metric() ? `${Math.round(i * 254) / 10} mm` : `${Math.round(i * 100) / 100} in`);
  const fWind = (m) => (metric() ? `${Math.round(m * 1.609)} km/h` : `${Math.round(m)} mph`);
  const C8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], C16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

  // new snow, inches → color; steepness, degrees → color; direction → color
  const SNOW = [[0.1, 223, 233, 251], [1, 185, 208, 251], [2, 143, 178, 250], [4, 109, 147, 245], [6, 99, 118, 234], [10, 106, 85, 214], [14, 138, 63, 200], [20, 179, 47, 174], [30, 217, 39, 104], [40, 236, 75, 52], [50, 245, 138, 42], [60, 247, 207, 53], [80, 88, 214, 106]];
  // snow on the ground, inches → color
  const DEEP = [[0.5, 223, 233, 251], [2, 185, 208, 251], [4, 143, 178, 250], [10, 109, 147, 245], [20, 99, 100, 230], [40, 118, 74, 208], [60, 150, 54, 192], [100, 204, 44, 140], [200, 232, 70, 60]];
  const RESORT = { hoodoo: [44.4087, -121.8706], timberline: [45.3311, -121.711], willamette: [43.5966, -122.0336], summit: [47.4245, -121.4165] };
  const STEEP = [[0, 62, 92, 224], [5, 72, 190, 98], [15, 214, 206, 62], [25, 247, 158, 40], [30, 246, 104, 32], [35, 222, 28, 40], [45, 200, 34, 130], [55, 140, 60, 200], [65, 60, 34, 120]];
  const FACE = [[58, 84, 230], [52, 188, 224], [64, 198, 92], [186, 222, 44], [255, 196, 32], [255, 112, 32], [226, 28, 110], [146, 56, 208]];

  const DEF = { sky: 1, temp: 1, flakes: 1, contour: 1, peaks: 1, roads: 1, towns: 1, lifts: 1, names: 0, topo: 0, speed: 1 };
  const O = { ...DEF, ...store.get('rw.m3', {}) }, keep = () => store.set('rw.m3', O);
  const S = { map: null, ready: false, place: null, mode: 'hour', days: 5, slope: 'slope', model: 'nws', hs: [], x: 0, to: 0, play: false, orbit: false, q: 2, hold: null, probe: null, top: null, base: null, pin: false, tab: null };

  // ---------- the page ----------
  const ic = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = { full: '<path d="M9 4H4v5M15 20h5v-5M4 4l7 7M20 20l-7-7"/>', orbit: '<ellipse cx="12" cy="13" rx="9" ry="4.2"/><path d="M12 3v7M9.5 7.500 12 10l2.500-2.500"/>', gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.200"/><circle cx="9" cy="17" r="2.200"/>',
    up: '<path d="M6 18h12l-2.500-6h-7zM9 7l3-3 3 3"/>', down: '<path d="M6 18h12l-2.500-6h-7zM9 4l3 3 3-3"/>', left: '<path d="M5 12a7 7 0 1 0 2.500-5.300L5 9M5 4v5h5"/>', right: '<path d="M19 12a7 7 0 1 1-2.500-5.300L19 9M19 4v5h-5"/>', play: '<path d="M8 5.500v13l10.500-6.500z" fill="currentColor"/>', pause: '<path d="M8 6v12M16 6v12" stroke-width="3.200"/>', home: '<circle cx="12" cy="12" r="6.500"/><path d="M12 2.500v4M12 17.500v4M2.500 12h4M17.500 12h4"/><circle cx="12" cy="12" r="1.200" fill="currentColor"/>', pin: '<path d="M12 21s-6.500-6-6.500-11a6.500 6.500 0 0 1 13 0c0 5-6.500 11-6.500 11z"/><circle cx="12" cy="10" r="2.200"/>' };
  function build() {
    if ($('m3map')) return;
    const wedge = (i) => { const a = (i * 45 - 22.5 - 90) * RAD, b = (i * 45 + 22.5 - 90) * RAD, m = (i * 45 - 90) * RAD, f = (r, t) => `${(50 + r * Math.cos(t)).toFixed(1)} ${(50 + r * Math.sin(t)).toFixed(1)}`;
      return `<path d="M${f(14, a)}L${f(48, a)}A48 48 0 0 1 ${f(48, b)}L${f(14, b)}A14 14 0 0 0 ${f(14, a)}z" fill="rgb(${FACE[i]})"/><text x="${50 + 34 * Math.cos(m)}" y="${50 + 34 * Math.sin(m) + 3.5}">${C8[i]}</text>`; };
    $('m3stage').innerHTML = `<div id="m3map"></div>
      <div class="m3tl"><button type="button" class="m3pill" id="m3place" aria-haspopup="true"><span></span><i>▾</i></button><button type="button" class="m3round" id="m3full" aria-label="Full screen" title="Full screen">${ic(I.full)}</button><button type="button" class="m3round" id="m3orbit" aria-label="Circle around" title="Circle around" aria-pressed="false">${ic(I.orbit)}</button><button type="button" class="m3round" id="m3home">${ic(I.home)}</button></div>
      <div class="m3tr"><span class="m3seg" id="m3days" hidden><button type="button" data-d="0">Depth</button><button type="button" data-d="3">3d</button><button type="button" data-d="5">5d</button><button type="button" data-d="7">7d</button></span>
        <span class="m3seg" id="m3kind" hidden><button type="button" data-k="slope">Steepness</button><button type="button" data-k="aspect">Direction</button></span>
        <span class="m3seg" id="m3mode"><button type="button" data-m="hour">Hourly</button><button type="button" data-m="total">Total</button><button type="button" data-m="land">Slopes</button></span>
        <button type="button" class="m3pill" id="m3model" aria-haspopup="true"><span></span><i>▾</i></button><button type="button" class="m3round" id="m3gear" aria-label="Map options" title="Map options">${ic(I.gear)}</button></div>
      <div class="m3rail"><div><button type="button" data-r="in" aria-label="Zoom in">+</button><button type="button" data-r="out" aria-label="Zoom out">−</button><button type="button" data-r="north" aria-label="Face north" title="Face north"><svg id="m3needle" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3l4 9H8z" fill="#ff6b5e"/><path d="M12 21l4-9H8z" fill="#cfd6de"/></svg></button></div>
        <div><button type="button" data-r="up" aria-label="Look from higher" title="Look from higher">${ic(I.up)}</button><button type="button" data-r="down" aria-label="Look from lower" title="Look from lower">${ic(I.down)}</button><button type="button" data-r="left" aria-label="Turn left" title="Turn left">${ic(I.left)}</button><button type="button" data-r="right" aria-label="Turn right" title="Turn right">${ic(I.right)}</button></div></div>
      <div class="m3foot" id="m3hour"><div class="m3info" id="m3read"></div><div class="m3chart" id="m3chart"></div>
        <div class="m3bar"><button type="button" class="m3go" id="m3play" aria-label="Play the hours">${ic(I.play)}</button><button type="button" id="m3prev" aria-label="One hour earlier">‹</button><input type="range" id="m3range" min="0" max="1" step="any" value="0" aria-label="Forecast hour"><button type="button" id="m3next" aria-label="One hour later">›</button><b id="m3when"></b></div></div>
      <div class="m3info m3low" id="m3total" hidden></div>
      <div class="m3info m3low m3land" id="m3steep" hidden><span class="m3cap">Slope angle</span><div class="m3ramp">${STEEP.map(([d, ...c], i) => `<i style="flex:${(STEEP[i + 1]?.[0] ?? 90) - d};background:rgb(${c})"></i>`).join('')}</div><p class="m3ends"><span>0°</span><b>38° is the worst</b><span>90°</span></p><p>Most slab avalanches start on slopes of 30° to 45°. Orange and red here are 30° and up. <b>This is the shape of the land, not today's danger</b>, and it misses small steep spots.</p></div>
      <div class="m3info m3low m3land" id="m3face" hidden><span class="m3cap">Which way it faces</span><svg viewBox="0 0 100 100" aria-hidden="true">${C8.map((_, i) => wedge(i)).join('')}</svg><p>No color: under 5°, close to flat.</p></div>
      <div class="m3pop" id="m3pop" hidden></div><div class="m3load" id="m3load"><i></i><span></span></div>`;
    wire();
  }
  const msg = (t, spin) => { const l = $('m3load'); l.hidden = !t; l.classList.toggle('spin', !!spin); l.lastElementChild.textContent = t || ''; };

  // ---------- land: heights, steepness, direction ----------
  let dem = null; const demHold = new Map();
  const tileOf = (lon, lat, z) => { const n = 2 ** z, s = Math.sin(lat * RAD); return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
  const mpp = (lat, z, n) => (40075016.7 * Math.cos(lat * RAD)) / (n * 2 ** z);
  function demTile(x, y) {
    const k = `${x}/${y}`; let h = demHold.get(k);
    if (!h) { h = { t: null }; h.p = dem.getDemTile(DEMZ, x, y).then((t) => { h.t = t; }).catch(() => { demHold.delete(k); }); demHold.set(k, h); if (demHold.size > 120) demHold.delete(demHold.keys().next().value); }
    return h;
  }
  function ground(lon, lat) { // meters, steepness and facing at a point; null until its tile is here
    const [fx, fy] = tileOf(lon, lat, DEMZ), tx = Math.floor(fx), ty = Math.floor(fy), h = demTile(tx, ty).t; if (!h) return null;
    const n = h.width, d = h.data, px = clamp((fx - tx) * n - 0.5, 0, n - 1.001), py = clamp((fy - ty) * n - 0.5, 0, n - 1.001), i = Math.floor(px), j = Math.floor(py), u = px - i, v = py - j, at = (a, b) => d[clamp(b, 0, n - 1) * n + clamp(a, 0, n - 1)];
    const m = lerp(lerp(at(i, j), at(i + 1, j), u), lerp(at(i, j + 1), at(i + 1, j + 1), u), v), r = mpp(lat, DEMZ, n), a = clamp(Math.round(px), 1, n - 2), b = clamp(Math.round(py), 1, n - 2);
    const gx = (at(a + 1, b - 1) + 2 * at(a + 1, b) + at(a + 1, b + 1) - at(a - 1, b - 1) - 2 * at(a - 1, b) - at(a - 1, b + 1)) / (8 * r), gs = (at(a - 1, b + 1) + 2 * at(a, b + 1) + at(a + 1, b + 1) - at(a - 1, b - 1) - 2 * at(a, b - 1) - at(a + 1, b - 1)) / (8 * r);
    return { m, deg: Math.atan(Math.hypot(gx, gs)) / RAD, face: (Math.atan2(-gx, gs) / RAD + 360) % 360 };
  }
  // colored steepness / direction tile from heights: z = heights in meters, n = size, r = meters per pixel
  function shade(kind, z, n, r, up = 1) {
    const N = n * up, out = new Uint8ClampedArray(N * N * 4), A1 = new Float32Array(n * n), B1 = kind === 'slope' ? null : new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const X = Math.min(n - 2, Math.max(1, x)), Y = Math.min(n - 2, Math.max(1, y)), i = Y * n + X;
      const gx = (z[i - n + 1] + 2 * z[i + 1] + z[i + n + 1] - z[i - n - 1] - 2 * z[i - 1] - z[i + n - 1]) / (8 * r), gs = (z[i + n - 1] + 2 * z[i + n] + z[i + n + 1] - z[i - n - 1] - 2 * z[i - n] - z[i - n + 1]) / (8 * r);
      if (B1) { A1[y * n + x] = gx; B1[y * n + x] = gs; } else A1[y * n + x] = Math.hypot(gx, gs);
    }
    const lim = STEEP.map(([d]) => Math.tan(d * RAD)), flat = Math.tan(5 * RAD);
    for (let y = 0; y < N; y++) { const fy = clamp((y + 0.5) / up - 0.5, 0, n - 1), y0 = Math.min(n - 2, fy | 0), v = fy - y0;
      for (let x = 0; x < N; x++) { const fx = clamp((x + 0.5) / up - 0.5, 0, n - 1), x0 = Math.min(n - 2, fx | 0), u = fx - x0, i = y0 * n + x0, w0 = (1 - u) * (1 - v), w1 = u * (1 - v), w2 = (1 - u) * v, w3 = u * v, a = A1[i] * w0 + A1[i + 1] * w1 + A1[i + n] * w2 + A1[i + n + 1] * w3; let c, o = 0;
        if (B1) { const b = B1[i] * w0 + B1[i + 1] * w1 + B1[i + n] * w2 + B1[i + n + 1] * w3; if (Math.hypot(a, b) < flat) continue; c = FACE[Math.round(((Math.atan2(-a, b) / RAD + 360) % 360) / 45) % 8]; } else { let q = 0; while (q < lim.length - 1 && a >= lim[q + 1]) q++; c = STEEP[q]; o = 1; }
        const k = (y * N + x) * 4; out[k] = c[o]; out[k + 1] = c[o + 1]; out[k + 2] = c[o + 2]; out[k + 3] = 255; } }
    return out;
  }
  let setUp = false;
  function protocols() {
    if (setUp) return; setUp = true;
    dem = new mlcontour.DemSource({ url: DEM, encoding: 'terrarium', maxzoom: DEMZ, worker: true, cacheSize: 160, timeoutMs: 20000 }); dem.setupMaplibre(maplibregl);
    maplibregl.addProtocol('m3', async ({ url }, ab) => {
      const [, kind, z, x, y] = url.match(/^m3:\/\/(\w+)\/(\d+)\/(\d+)\/(\d+)/), t = await dem.getDemTile(+z, +x, +y, ab), n = t.width;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (+y + 0.5)) / 2 ** z))) / RAD;
      return { data: await createImageBitmap(new ImageData(shade(kind, t.data, n, mpp(lat, +z, n), 2), n * 2, n * 2)) };
    });
  }

  // ---------- small WebGL helpers ----------
  function program(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, `#version 300 es\nprecision highp float;\n${s}`); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  const NOISE = `float hs(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
    float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hs(i),hs(i+vec2(1,0)),f.x),mix(hs(i+vec2(0,1)),hs(i+vec2(1,1)),f.x),f.y);}`;

  // ---------- sky and clouds ----------
  const L = S.L = { day: 1, dusk: 0, cloud: 0.3, top: [0.3, 0.55, 0.8], hor: [0.8, 0.9, 0.95], fog: [0.78, 0.84, 0.88], rate: 0, wet: 0, wx: 0.6, wy: 0.3 }; // the light right now
  const skyLayer = { id: 'sky3', type: 'custom', renderingMode: '2d',
    onAdd(m, gl) {
      this.g = program(gl, 'out vec2 v;void main(){v=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(v,.9999,1.);}',
        `in vec2 v;out vec4 o;uniform vec3 uF,uR,uU,uTop,uHor,uFog,uL,uD;uniform vec2 uT,uW;uniform float uC,uS,uN;uniform int uO;${NOISE}
        float fb(vec2 p){float a=.5,s=0.;for(int i=0;i<uO;i++){s+=a*ns(p);p=p*2.03+vec2(17.1,9.2);a*=.5;}return s;}
        void main(){vec3 d=normalize(uF+v.x*uT.x*uR+v.y*uT.y*uU);float h=d.z;if(h<-.03){o=vec4(uFog,1.);return;}
          vec3 c=mix(uHor,uTop,pow(clamp(h/.55,0.,1.),.6));
          if(uN>.01&&h>.02){vec2 q=d.xy/(1.+h)*150.,g=floor(q);float r=hs(g);if(r>.985){float k=length(fract(q)-.5);c+=uN*smoothstep(.22,.0,k)*(r-.985)*60.;}}
          if(uC>.02&&h>0.){vec2 p=d.xy/(h+.2)*1.15+uW;float f=fb(p*1.3+fb(p*.6)*.9);float e=mix(.92,.18,uC);float a=smoothstep(e,e+.34,f)*smoothstep(.0,.07,h);
            float l=fb(p*1.3+vec2(.35,.25));c=mix(c,mix(uL,uD,clamp((f-l)*2.4+.45,0.,1.)),a*.93);}
          o=vec4(mix(uFog,c,smoothstep(-.01,.05,h)),1.);}`);
      this.va = gl.createVertexArray();
    },
    render(gl) {
      const m = S.map, b = m.getBearing() * RAD, p = m.getPitch() * RAD, tr = m.transform, f = tr.fov * RAD, ty = Math.tan(f / 2), u = this.g.u, sb = Math.sin(b), cb = Math.cos(b), sp = Math.sin(p), cp = Math.cos(p);
      const lum = lerp(0.1, 1, L.day), gray = (g, a) => [g * lum * a[0] * 0.95, g * lum * a[1] * 0.99, g * lum * a[2] * 1.05], warm = [1, lerp(1, 0.86, L.dusk), lerp(1, 0.78, L.dusk)];
      gl.useProgram(this.g.p); gl.bindVertexArray(this.va); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      gl.uniform3f(u.uF, sb * sp, cb * sp, -cp); gl.uniform3f(u.uR, cb, -sb, 0); gl.uniform3f(u.uU, sb * cp, cb * cp, sp); gl.uniform2f(u.uT, (ty * tr.width) / tr.height, ty);
      gl.uniform3fv(u.uTop, L.top); gl.uniform3fv(u.uHor, L.hor); gl.uniform3fv(u.uFog, L.fog); gl.uniform3fv(u.uL, gray(lerp(0.97, 0.72, L.cloud), warm)); gl.uniform3fv(u.uD, gray(lerp(0.7, 0.46, L.cloud), warm));
      gl.uniform1f(u.uC, O.sky && S.mode === 'hour' ? L.cloud : 0); gl.uniform1f(u.uN, (1 - L.day) * (1 - L.cloud)); gl.uniform2f(u.uW, S.wx || 0, S.wy || 0); gl.uniform1i(u.uO, S.q > 1 ? 5 : 3);
      gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null);
    } };

  // ---------- chairlifts ----------
  // a box: center, size, color, and how much narrower its top is
  function box(out, cx, cy, cz, sx, sy, sz, c, t = 1) {
    const X = sx / 2, Y = sy / 2, Z = sz / 2, v = [[-X, -Y, -Z], [X, -Y, -Z], [X, Y, -Z], [-X, Y, -Z], [-X * t, -Y * t, Z], [X * t, -Y * t, Z], [X * t, Y * t, Z], [-X * t, Y * t, Z]];
    for (const [q, n] of [[[4, 5, 6, 7], [0, 0, 1]], [[3, 2, 1, 0], [0, 0, -1]], [[0, 1, 5, 4], [0, -1, 0]], [[2, 3, 7, 6], [0, 1, 0]], [[1, 2, 6, 5], [1, 0, 0]], [[3, 0, 4, 7], [-1, 0, 0]]]) for (const k of [0, 1, 2, 0, 2, 3]) out.push(v[q[k]][0] + cx, v[q[k]][1] + cy, v[q[k]][2] + cz, ...n, ...c);
  }
  // sizes in meters, drawn about twice life size so they can be seen. x = along the line, y = across it
  const TOWER = 15, ENDS = 11, ARM = 3.6, dark = [0.13, 0.16, 0.24], steel = [0.74, 0.77, 0.82], MESH = {
    tower: () => { const o = []; box(o, 0, 0, TOWER / 2 - 9, 1.1, 1.1, TOWER + 18, steel, 0.7); box(o, 0, 0, TOWER, 0.8, ARM * 2 + 1.6, 0.8, steel); for (const s of [-1, 1]) box(o, 0, s * ARM, TOWER - 0.2, 4, 0.5, 0.5, [0.45, 0.48, 0.54]); return o; },
    hut: () => { const o = []; for (const s of [-1, 1]) box(o, s * 5.5, 0, 0, 2.2, 2.6, 20, [0.42, 0.44, 0.49]); box(o, 0, 0, ENDS, 22, 11.5, 2.2, dark); box(o, 0, 0, ENDS + 2.4, 22.6, 12, 2.6, [0.95, 0.97, 1], 0.86); return o; },
    chair: () => { const o = []; box(o, 0, 0, -1.6, 0.3, 0.3, 3.4, dark); box(o, 0, 0, -3.3, 0.35, 4.2, 0.35, dark); for (const s of [-1, 1]) box(o, 0, s * 2, -4.4, 0.3, 0.3, 2.4, dark); box(o, 0.6, 0, -5.5, 1.7, 4.2, 0.4, [0.2, 0.24, 0.36]); box(o, -0.3, 0, -4.6, 0.35, 4.2, 1.7, [0.17, 0.21, 0.33]); return o; },
    cabin: () => { const o = []; box(o, 0, 0, -1.4, 0.35, 0.35, 3, dark); box(o, 0, 0, -3.5, 3.4, 2.8, 1.3, [0.2, 0.25, 0.36], 0.8); box(o, 0, 0, -5, 3.6, 3, 1.7, [0.62, 0.74, 0.86]); box(o, 0, 0, -6.4, 3.5, 2.9, 1.2, [0.86, 0.88, 0.92]); return o; },
    bar: () => { const o = []; box(o, 0, 0, -3.6, 0.2, 0.2, 7, dark); box(o, 0, 0, -7.2, 0.35, 1.8, 0.35, dark); return o; } };
  const liftKind = (t) => (/gondola|cable_car/.test(t) ? 'cabin' : /chair_lift|mixed/.test(t) ? 'chair' : /t-bar|j-bar|platter|drag/.test(t) ? 'bar' : 'belt');
  const lifts3 = { id: 'lifts3', type: 'custom', renderingMode: '3d', n: {}, runs: [], v: 0,
    onAdd(m, gl) {
      this.gl = gl;
      this.g = program(gl, `layout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in vec3 aC;layout(location=3) in vec4 iA;layout(location=4) in vec3 iB;uniform mat4 uM;uniform float uK;uniform vec3 uS;out vec3 c;
        void main(){vec2 d=iB.xy,n=vec2(-d.y,d.x);vec3 q=aP*uK;vec3 w=vec3(iA.xy+d*q.x+n*(q.y+iB.z*uK),iA.z+iA.w*uK+q.z);vec3 N=vec3(d*aN.x+n*aN.y,aN.z);c=aC*(.58+.8*max(dot(N,uS),0.));gl_Position=uM*vec4(w,1.);}`,
        'in vec3 c;out vec4 o;uniform vec3 uL;void main(){o=vec4(min(c,1.)*uL,1.);}');
      this.w = program(gl, `layout(location=0) in vec2 aQ;layout(location=1) in vec4 iA;layout(location=2) in vec4 iB;layout(location=3) in vec3 iN;uniform mat4 uM;uniform float uK,uW;uniform vec2 uV;out float e;
        void main(){vec2 o=vec2(-iN.y,iN.x)*iN.z*uK;vec4 a=uM*vec4(iA.xy+o,iA.z+iA.w*uK,1.),b=uM*vec4(iB.xy+o,iB.z+iB.w*uK,1.);if(a.w<=0.||b.w<=0.){gl_Position=vec4(2.,2.,2.,1.);return;}
          vec2 s=(b.xy/b.w-a.xy/a.w)*uV;s=length(s)>1e-5?normalize(s):vec2(1.,0.);vec4 p=mix(a,b,aQ.x);p.xy+=vec2(-s.y,s.x)*aQ.y*uW/uV*p.w;e=aQ.y;gl_Position=p;}`,
        'in float e;out vec4 o;uniform vec3 uL;void main(){o=vec4(vec3(.86,.89,.94)*uL,1.);}');
      this.mesh = {}; const big = { chair: 1.3, cabin: 1.2, bar: 1.2 }, buf = (d, use) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, use); return b; };
      for (const k of Object.keys(MESH)) {
        const v = new Float32Array(MESH[k]()); if (big[k]) for (let i = 0; i < v.length; i += 9) for (let j = 0; j < 3; j++) v[i + j] *= big[k]; const va = gl.createVertexArray(); gl.bindVertexArray(va); buf(v, gl.STATIC_DRAW);
        for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12); }
        const ib = buf(new Float32Array(7), gl.DYNAMIC_DRAW); [[3, 4, 0], [4, 3, 16]].forEach(([i, n, o]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 28, o); gl.vertexAttribDivisor(i, 1); });
        this.mesh[k] = { va, ib, verts: v.length / 9, n: 0 };
      }
      const va = gl.createVertexArray(); gl.bindVertexArray(va); buf(new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const ib = buf(new Float32Array(11), gl.DYNAMIC_DRAW); [[1, 4, 0], [2, 4, 16], [3, 3, 32]].forEach(([i, n, o]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 44, o); gl.vertexAttribDivisor(i, 1); });
      this.wire = { va, ib, n: 0 }; gl.bindVertexArray(null); if (this.next) { const b = this.next; this.next = null; this.load(b); }
    },
    fill(m, arr) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, m.ib); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW); },
    load(b) {
      if (!this.gl) { this.next = b; return; }
      this.o = b.o; this.runs = b.runs; this.fill(this.wire, new Float32Array(b.wires)); this.wire.n = b.wires.length / 11;
      for (const k of ['tower', 'hut']) { this.fill(this.mesh[k], new Float32Array(b[k])); this.mesh[k].n = b[k].length / 7; }
      this.car = {}; for (const k of ['chair', 'cabin', 'bar']) this.car[k] = new Float32Array(7 * b.runs.filter((r) => r.kind === k).reduce((a, r) => a + r.n, 0));
    },
    move() { // seats go up one side and come back down the other
      const at = { chair: 0, cabin: 0, bar: 0 };
      for (const r of this.runs) { const a = this.car[r.kind], p = r.s; let o = at[r.kind];
        for (let i = 0; i < r.n; i++) { const d = (i * r.gap + this.v * r.speed) % (2 * r.len), up = d < r.len, f = (up ? d : 2 * r.len - d) / r.step, k = Math.min(Math.floor(f), r.pts - 2), u = f - k, j = k * 6;
          for (let q = 0; q < 4; q++) a[o + q] = p[j + q] + (p[j + 6 + q] - p[j + q]) * u;
          const g = up ? 1 : -1; a[o + 4] = p[j + 4] * g; a[o + 5] = p[j + 5] * g; a[o + 6] = -ARM; o += 7; }
        at[r.kind] = o; }
      for (const k of ['chair', 'cabin', 'bar']) { this.mesh[k].n = at[k] / 7; if (at[k]) this.fill(this.mesh[k], this.car[k]); }
    },
    render(gl, args) {
      const z = S.map.getZoom(); if (!this.o || !O.lifts || z < 12.7 || !this.wire.n) return;
      const [ox, oy, s] = this.o, A4 = args.defaultProjectionData.mainMatrix, M = new Float32Array(16), sc = [s, -s, s];
      for (let r = 0; r < 4; r++) { for (let c = 0; c < 3; c++) M[c * 4 + r] = A4[c * 4 + r] * sc[c]; M[12 + r] = A4[r] * ox + A4[4 + r] * oy + A4[12 + r]; }
      const K = 1.2 * clamp(2 ** (14.9 - z), 1, 2.4), l = lerp(0.62, 1, L.day) * (S.mode === 'hour' ? 1 - 0.12 * L.cloud : 1), lit = [l * lerp(0.84, 1, L.day), l * lerp(0.92, 1, L.day), l], cv = gl.canvas;
      this.move(); const h = (S.light || 300) * RAD;
      gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      gl.useProgram(this.g.p); gl.uniformMatrix4fv(this.g.u.uM, false, M); gl.uniform1f(this.g.u.uK, K); gl.uniform3fv(this.g.u.uL, lit); gl.uniform3f(this.g.u.uS, Math.sin(h) * 0.6, Math.cos(h) * 0.6, 0.53);
      for (const k of Object.keys(this.mesh)) { const m = this.mesh[k]; if (!m.n) continue; gl.bindVertexArray(m.va); gl.drawArraysInstanced(gl.TRIANGLES, 0, m.verts, m.n); }
      gl.useProgram(this.w.p); gl.uniformMatrix4fv(this.w.u.uM, false, M); gl.uniform1f(this.w.u.uK, K); gl.uniform3fv(this.w.u.uL, lit); gl.uniform2f(this.w.u.uV, cv.width, cv.height); gl.uniform1f(this.w.u.uW, 0.62 * (cv.width / Math.max(1, cv.clientWidth)));
      gl.bindVertexArray(this.wire.va); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.wire.n); gl.bindVertexArray(null);
    } };
  // one lift as towers, sagging cable and seats, standing on the same heights the map uses
  function buildLift(b, kind, path) {
    const P = path.map(([lon, lat]) => { const g = ground(lon, lat); const [x, y] = b.xy(lon, lat); return [x, y, g ? g.m * EX : null]; }); if (P.some((p) => p[2] == null)) return;
    if (P[0][2] > P[P.length - 1][2]) { P.reverse(); path = [...path].reverse(); }
    const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    const len = cum[cum.length - 1]; if (len < 40) return;
    const at = (d) => { let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; const f = clamp((d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1), 0, 1), lon = lerp(path[i - 1][0], path[i][0], f), lat = lerp(path[i - 1][1], path[i][1], f), g = ground(lon, lat), dx = P[i][0] - P[i - 1][0], dy = P[i][1] - P[i - 1][1], q = Math.hypot(dx, dy) || 1; return { d, x: lerp(P[i - 1][0], P[i][0], f), y: lerp(P[i - 1][1], P[i][1], f), g: g ? g.m * EX : lerp(P[i - 1][2], P[i][2], f), dx: dx / q, dy: dy / q }; };
    if (kind === 'belt') { for (let d = 0; d < len; d += 20) { const a = at(d), c = at(Math.min(len, d + 20)); for (const q of [-0.25, 0.25]) b.wires.push(a.x, a.y, a.g, 1.2, c.x, c.y, c.g, 1.2, a.dx, a.dy, q * ARM); } return; }
    const H = kind === 'bar' ? 9 : TOWER, span = kind === 'cabin' ? 190 : 125, n = Math.max(1, Math.round(len / span)); let T = Array.from({ length: n + 1 }, (_, i) => at((len * i) / n));
    const top = (p) => p.g + (p.d <= 0 || p.d >= len ? ENDS : H);
    for (let pass = 0; pass < 3; pass++) { const add = []; // a tower more wherever the ground would rise into the cable
      for (let i = 1; i < T.length; i++) { const a = T[i - 1], c = T[i]; if (c.d - a.d < 60) continue; let w = -1e9, wd = 0; for (let d = a.d + 25; d < c.d - 24; d += 15) { const v = at(d).g + 8 - lerp(top(a), top(c), (d - a.d) / (c.d - a.d)); if (v > w) { w = v; wd = d; } } if (w > 0) add.push(at(wd)); }
      if (!add.length) break; T = [...T, ...add].sort((p, q) => p.d - q.d); }
    const step = 6, pts = Math.max(2, Math.ceil(len / step) + 1), st = len / (pts - 1), s = new Float32Array(pts * 6);
    for (let i = 0, k = 1; i < pts; i++) { const d = Math.min(len, i * st); while (k < T.length - 1 && T[k].d < d) k++; const a = T[k - 1], c = T[k], f = clamp((d - a.d) / (c.d - a.d), 0, 1), p = at(d), ha = a.d <= 0 ? ENDS : H, hc = c.d >= len ? ENDS : H; s.set([p.x, p.y, lerp(a.g, c.g, f), lerp(ha, hc, f) - (c.d - a.d) * 0.1 * f * (1 - f), p.dx, p.dy], i * 6); }
    for (let i = 0; i < pts - 1; i += 2) { const j = i * 6, k = Math.min(pts - 1, i + 2) * 6; for (const q of [-ARM, ARM]) b.wires.push(s[j], s[j + 1], s[j + 2], s[j + 3], s[k], s[k + 1], s[k + 2], s[k + 3], s[j + 4], s[j + 5], q); }
    T.forEach((t, i) => (i && i < T.length - 1 ? b.tower : b.hut).push(t.x, t.y, t.g, i && i < T.length - 1 ? H - TOWER : 0, t.dx, t.dy, 0));
    const gap = kind === 'cabin' ? 110 : kind === 'bar' ? 40 : 52; b.runs.push({ kind, s, pts, step: st, len, gap: (2 * len) / Math.max(2, Math.round((2 * len) / gap)), n: Math.max(2, Math.round((2 * len) / gap)), speed: kind === 'cabin' ? 8 : 5.5 });
  }
  let liftAt = null, liftJob = 0;
  async function drawLifts(force) {
    if (!S.lifts) { try { S.lifts = (await A.cached('lifts', 864e5, () => A.getJSON('data/lifts.json'))).lifts; } catch { return; } }
    const c = S.map.getCenter(); if (!force && liftAt && km(c.lat, c.lng, liftAt[0], liftAt[1]) < 5) return; liftAt = [c.lat, c.lng];
    const job = ++liftJob, near = S.lifts.filter(([, , g]) => km(c.lat, c.lng, g[0][1], g[0][0]) < 11);
    S.map.getSource('lifts')?.setData({ type: 'FeatureCollection', features: near.map(([name, t, g]) => ({ type: 'Feature', properties: { name, t }, geometry: { type: 'LineString', coordinates: g } })) });
    const need = new Set(); for (const [, , g] of near) for (let i = 1; i < g.length; i++) for (let f = 0; f <= 1; f += 0.1) { const [x, y] = tileOf(lerp(g[i - 1][0], g[i][0], f), lerp(g[i - 1][1], g[i][1], f), DEMZ); need.add(`${Math.floor(x)}/${Math.floor(y)}`); }
    const hold = [...need].map((k) => demTile(...k.split('/').map(Number))); await Promise.all(hold.map((h) => h.p)); if (job !== liftJob) return;
    const o = maplibregl.MercatorCoordinate.fromLngLat(c), s = o.meterInMercatorCoordinateUnits(), b = { o: [o.x, o.y, s], xy: (lon, lat) => { const q = maplibregl.MercatorCoordinate.fromLngLat([lon, lat]); return [(q.x - o.x) / s, (o.y - q.y) / s]; }, tower: [], hut: [], wires: [], runs: [] };
    for (const [, t, g] of near) buildLift(b, liftKind(t), g);
    lifts3.load(b); S.map.triggerRepaint();
  }

  // ---------- falling snow and rain ----------
  const flakes = { id: 'flakes', type: 'custom', renderingMode: '2d',
    onAdd(m, gl) {
      this.g = program(gl, `uniform vec2 uP,uW;uniform float uT,uX,uR;out float a;vec3 h3(float n){return fract(sin(vec3(n,n+1.7,n+3.1))*vec3(43758.5453,22578.1459,19642.3490));}
        void main(){vec3 r=h3(float(gl_VertexID)*1.37+1.);float z=mix(.12,1.,r.z);float sp=mix(.10,1.1,uR);vec2 p=vec2(r.x+uP.x+uT*uW.x*.05/z+(1.-uR)*sin(uT*.8+r.x*40.)*.006/z,r.y+uP.y+uT*sp*.12/z);p=fract(p)*2.2-1.1;gl_Position=vec4(p.x,-p.y,0.,1.);gl_PointSize=uX*mix(min(1.1+.62/z,6.),min(5.+2.5/z,20.),uR);a=mix(.9,.42,z);}`,
        'in float a;out vec4 o;uniform float uA,uR;uniform vec3 uL;void main(){vec2 q=gl_PointCoord-.5;float k=mix(smoothstep(.5,.12,length(q)),smoothstep(.07,.0,abs(q.x))*smoothstep(.5,.2,abs(q.y))*.55,uR)*a*uA;o=vec4(uL*k,k);}');
      this.va = gl.createVertexArray();
    },
    render(gl) {
      const amt = S.mode === 'hour' && O.flakes && !calm() && S.q > 0 ? Math.max(L.rate, L.wet) : 0; if (amt < 0.02) return;
      const m = S.map, u = this.g.u, rain = L.wet > L.rate ? 1 : 0, l = lerp(0.55, 1, L.day), cv = gl.canvas;
      gl.useProgram(this.g.p); gl.bindVertexArray(this.va); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(u.uP, -m.getBearing() / 55, m.getPitch() / 37); const w = L.wx * Math.cos(m.getBearing() * RAD) - L.wy * Math.sin(m.getBearing() * RAD); gl.uniform2f(u.uW, clamp(w, -1.5, 1.5), 0);
      gl.uniform1f(u.uT, (performance.now() / 1000) % 4000); gl.uniform1f(u.uX, cv.width / Math.max(1, cv.clientWidth)); gl.uniform1f(u.uR, rain); gl.uniform1f(u.uA, 0.9); gl.uniform3f(u.uL, l, l, l);
      gl.drawArrays(gl.POINTS, 0, Math.round(lerp(120, phone() ? 550 : 1100, clamp(amt, 0, 1)))); gl.bindVertexArray(null);
    } };

  // ---------- the map itself ----------
  const wide = (a, b, c) => ['interpolate', ['exponential', 1.6], ['zoom'], 11, a, 14, b, 16.5, c], halo = { 'text-halo-color': 'rgba(12,16,22,.85)', 'text-halo-width': 1.3, 'text-color': '#fff' };
  function style() {
    const ds = { type: 'raster-dem', tiles: [dem.sharedDemProtocolUrl], encoding: 'terrarium', tileSize: 256, maxzoom: DEMZ };
    const ft = metric() ? { multiplier: 1, thresholds: { 11: [200, 1000], 12: [100, 500], 13: [50, 200], 14: [20, 100] } } : { multiplier: 3.28084, thresholds: { 11: [500, 2500], 12: [500, 1000], 13: [200, 1000], 14: [100, 500] } };
    const road = ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track', 'busway']]], big = ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 3, ['secondary', 'tertiary'], 2, ['minor'], 1.3, 0.9], w = (k) => ['interpolate', ['exponential', 1.5], ['zoom'], 10, ['*', big, 0.22 * k], 14, ['*', big, 0.62 * k], 17, ['*', big, 2.1 * k]];
    const off = { visibility: 'none' }, flat = (id, source, extra = {}) => ({ id, type: 'raster', source, paint: { 'raster-fade-duration': 250, ...extra } });
    return { version: 8, glyphs: `${new URL('.', location.href).href}vendor/maplibre/fonts/{fontstack}/{range}.pbf`, sources: {
      dem: { ...ds, attribution: 'Terrain: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain Tiles</a>' }, shade: ds,
      sat: { type: 'raster', tiles: [USGS('USGSImageryOnly')], tileSize: 256, maxzoom: 16, attribution: 'Pictures: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS</a>' },
      sat2: { type: 'raster', tiles: [EOX], tileSize: 256, maxzoom: 14, attribution: '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX (Copernicus data 2020)' },
      topo: { type: 'raster', tiles: [USGS('USGSTopo')], tileSize: 256, maxzoom: 16 },
      slope: { type: 'raster', tileSize: 256, minzoom: 10, maxzoom: DEMZ, tiles: ['m3://slope/{z}/{x}/{y}'] }, aspect: { type: 'raster', tileSize: 256, minzoom: 10, maxzoom: DEMZ, tiles: ['m3://aspect/{z}/{x}/{y}'] },
      contours: { type: 'vector', tiles: [dem.contourProtocolUrl({ ...ft, contourLayer: 'c', elevationKey: 'ele', levelKey: 'level', overzoom: 1 })], maxzoom: 15 },
      osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
      deep: { type: 'image', url: BLANK, coordinates: [[-1, 1], [1, 1], [1, -1], [-1, -1]] },
      fine: { type: 'image', url: BLANK, coordinates: [[-1, 1], [1, 1], [1, -1], [-1, -1]] },
      lifts: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }, peaks: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#4c5a52' } },
      { ...flat('sat2', 'sat2', { 'raster-saturation': -0.05 }), layout: off }, flat('sat', 'sat', { 'raster-contrast': 0.06 }), { ...flat('topo', 'topo'), layout: off },
      { id: 'cover', type: 'color-relief', source: 'shade', paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, 'rgba(230,238,250,0)', 9000, 'rgba(230,238,250,0)'] } },
      { id: 'deep', type: 'raster', source: 'deep', paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 300 }, 'raster-fade-duration': 0 } },
      { id: 'water', type: 'fill', source: 'osm', 'source-layer': 'water', paint: { 'fill-color': '#2c4964', 'fill-opacity': 0 } },
      { ...flat('slope', 'slope', { 'raster-opacity': 0.86 }), layout: off }, { ...flat('aspect', 'aspect', { 'raster-opacity': 0.8 }), layout: off },
      { id: 'hills', type: 'hillshade', source: 'shade', paint: { 'hillshade-exaggeration': 0.3, 'hillshade-illumination-anchor': 'map', 'hillshade-shadow-color': '#0d2468', 'hillshade-accent-color': '#1b3a8c', 'hillshade-highlight-color': 'rgba(255,255,255,.75)' } },
      { id: 'fine', type: 'raster', source: 'fine', paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 900 }, 'raster-fade-duration': 0 } },
      { id: 'night', type: 'background', paint: { 'background-color': '#0b1430', 'background-opacity': 0, 'background-opacity-transition': { duration: 0 } } },
      { id: 'contour', type: 'line', source: 'contours', 'source-layer': 'c', minzoom: 11.5, paint: { 'line-color': '#fff', 'line-opacity': ['match', ['get', 'level'], 1, 0.34, 0.13], 'line-width': ['match', ['get', 'level'], 1, 1.1, 0.7] } },
      { id: 'roadcase', type: 'line', source: 'osm', 'source-layer': 'transportation', filter: road, minzoom: 10, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#23272e', 'line-opacity': 0.8, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 10, ['+', ['*', big, 0.22], 0.6], 14, ['+', ['*', big, 0.62], 1.4], 17, ['+', ['*', big, 2.1], 2]] } },
      { id: 'road', type: 'line', source: 'osm', 'source-layer': 'transportation', filter: road, minzoom: 10, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#c8ccd4', 'line-width': w(1) } },
      { id: 'liftshade', type: 'line', source: 'lifts', minzoom: 12.7, paint: { 'line-color': '#0a1020', 'line-opacity': 0.34, 'line-blur': wide(1, 3, 10), 'line-width': wide(1.5, 5, 16), 'line-translate': [2, 3] } },
      { id: 'liftline', type: 'line', source: 'lifts', maxzoom: 12.9, paint: { 'line-color': '#eef2f8', 'line-width': 1.4 } },
      { id: 'contourlab', type: 'symbol', source: 'contours', 'source-layer': 'c', minzoom: 12.5, filter: ['>', ['get', 'level'], 0], layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-size': 10, 'text-font': ['Noto Sans Regular'], 'text-field': ['concat', ['number-format', ['get', 'ele'], {}], metric() ? ' m' : ' ft'] }, paint: { ...halo, 'text-color': '#dfe5ee', 'text-halo-width': 1, 'text-opacity': 0.8 } },
      { id: 'roadlab', type: 'symbol', source: 'osm', 'source-layer': 'transportation_name', minzoom: 11, filter: ['all', ['has', 'ref'], ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]]], layout: { 'symbol-placement': 'line', 'symbol-spacing': 500, 'text-rotation-alignment': 'viewport', 'text-size': 11, 'text-font': ['Noto Sans Bold'], 'text-field': ['get', 'ref'] }, paint: { ...halo, 'text-halo-color': '#1d4f8c', 'text-halo-width': 2.5 } },
      { id: 'town', type: 'symbol', source: 'osm', 'source-layer': 'place', filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village', 'hamlet']]], layout: { 'text-size': ['match', ['get', 'class'], ['city', 'town'], 14, 12], 'text-font': ['Noto Sans Bold'], 'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']] }, paint: { ...halo, 'text-color': '#ffeec2' } },
      { id: 'liftname', type: 'symbol', source: 'lifts', minzoom: 13.2, filter: ['!=', ['get', 'name'], ''], layout: { 'symbol-placement': 'line-center', 'text-rotation-alignment': 'viewport', 'text-size': 11, 'text-font': ['Noto Sans Bold'], 'text-field': ['get', 'name'] }, paint: { ...halo, 'text-color': '#ffe98f' } },
      ...[['peak', { source: 'osm', 'source-layer': 'mountain_peak', filter: ['all', ['==', ['get', 'class'], 'peak'], ['has', 'name'], ['has', 'ele']] }, metric() ? ['get', 'ele'] : ['get', 'ele_ft']], ['peak2', { source: 'peaks' }, ['get', 'e']]].map(([id, src, e]) => ({ id, type: 'symbol', ...src, layout: { 'icon-image': 'stem', 'icon-anchor': 'bottom', 'text-anchor': 'bottom', 'text-offset': [0, -3.1], 'text-size': 12, 'text-font': ['Noto Sans Bold'], 'text-padding': 8, 'symbol-sort-key': ['-', 0, ['to-number', ['coalesce', ['get', 'ele'], ['get', 'e']], 0]], 'text-field': ['concat', '▲ ', ['coalesce', ['get', 'name_en'], ['get', 'name']], ' · ', ['number-format', ['to-number', e, 0], {}], metric() ? ' m' : ' ft'] }, paint: halo }))],
    terrain: { source: 'dem', exaggeration: EX }, sky: { 'sky-color': '#6f9fc4', 'horizon-color': '#d5e1e8', 'fog-color': '#c9d6dd', 'fog-ground-blend': 0.82, 'horizon-fog-blend': 0.6, 'sky-horizon-blend': 0.7, 'atmosphere-blend': 0 } };
  }
  // the first look: up the hill at the lifts, or toward the tallest peak nearby
  function bearing(a, b) { const dl = (b[0] - a[0]) * RAD; return Math.atan2(Math.sin(dl) * Math.cos(b[1] * RAD), Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) - Math.sin(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos(dl)) / RAD; }
  const pad = () => (phone() ? { top: 90, bottom: 170, left: 0, right: 30 } : { top: 0, bottom: 70, left: 0, right: 0 });
  async function home(p) {
    S.top = S.base = null;
    if (!S.lifts) { try { S.lifts = (await A.cached('lifts', 864e5, () => A.getJSON('data/lifts.json'))).lifts; } catch { /* no lifts, no problem */ } }
    const all = (S.lifts || []).filter(([, t, g]) => /chair|gondola|cable|mixed/.test(t) && g.some((q) => km(p.lat, p.lon, q[1], q[0]) < 2.3));
    if (all.length) {
      const tiles = new Set(all.flatMap(([, , g]) => [g[0], g[g.length - 1]].map((q) => tileOf(q[0], q[1], DEMZ).map(Math.floor).join('/')))); await Promise.race([Promise.all([...tiles].map((k) => demTile(...k.split('/').map(Number)).p)), new Promise((r) => setTimeout(r, 6000))]);
      let ends = all.map(([, , g]) => { const a = g[0], b = g[g.length - 1], x = ground(...a), y = ground(...b); return !x || !y ? null : x.m <= y.m ? [a, b, x.m, y.m] : [b, a, y.m, x.m]; }).filter(Boolean);
      if (ends.length) {
        const far = (q) => km(p.lat, p.lon, q[1], q[0]), near0 = ends.reduce((a, e) => (far(e[0]) < far(a[0]) ? e : a)), base = near0[0]; ends = ends.filter((e) => km(base[1], base[0], e[0][1], e[0][0]) < 1.1);
        const mean = (k) => [0, 1].map((i) => ends.reduce((s, e) => s + e[k][i], 0) / ends.length), lo = mean(0), hi = mean(1), t = ends.reduce((a, e) => (e[3] > a[3] ? e : a));
        S.top = { at: t[1], ft: t[3] * 3.28084 }; S.base = { at: base, ft: near0[2] * 3.28084 };
        const face = bearing(lo, hi), pts = ends.flatMap((e) => [e[0], e[1]]), c = [lerp(lo[0], hi[0], 0.32), lerp(lo[1], hi[1], 0.32)], r = Math.max(0.45, ...pts.map((q) => km(c[1], c[0], q[1], q[0])));
        const w = Math.max(320, $('m3stage').clientWidth), z = Math.log2((w * (phone() ? 0.8 : 0.45) * 156543 * Math.cos(p.lat * RAD)) / (r * 1000));
        return { center: c, zoom: clamp(z, 13, phone() ? 14.5 : 14.9), pitch: 79, bearing: face + 24, padding: pad() };
      }
    }
    const near = A.PEAKS.filter((k) => { const d = km(p.lat, p.lon, k[1], k[2]); return d > 1.5 && d < 22; }).sort((a, b) => b[3] - a[3])[0];
    return { center: [p.lon, p.lat], zoom: phone() ? 12.4 : 13, pitch: 76, bearing: near ? bearing([p.lon, p.lat], [near[2], near[1]]) : 0, padding: pad() };
  }
  const script = (src, css) => new Promise((ok, no) => { if (css) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = css; document.head.append(l); } const j = document.createElement('script'); j.src = src; j.onload = ok; j.onerror = () => { j.remove(); no(new Error(src)); }; document.head.append(j); });
  let libs = null, starting = false;
  async function open() {
    build(); const p = A.place(); if (!p) return;
    $('m3place').firstElementChild.textContent = p.name; hours();
    if (S.map) { S.map.resize(); if (S.place !== p.id) await arrive(p); loop(); return; }
    if (starting) return; starting = true; S.since = performance.now(); msg('Loading the mountains…', true);
    try { await (libs ||= Promise.all([script('vendor/maplibre/maplibre-gl.js', 'vendor/maplibre/maplibre-gl.css'), script('vendor/maplibre/maplibre-contour.js')])); } catch { libs = null; starting = false; msg("Couldn't load the 3D map. It needs a connection: open this page again when you have signal."); return; }
    try {
      protocols(); const h = await home(p); S.place = p.id; S.home = h; S.light = h.bearing - 62;
      const m = S.map = new maplibregl.Map({ container: 'm3map', ...h, ...(calm() ? {} : { zoom: h.zoom - 0.8, bearing: h.bearing - 32, pitch: 62 }), minZoom: 8, maxZoom: 16.8, maxPitch: 85, attributionControl: false, pixelRatio: Math.min(2, devicePixelRatio || 1), canvasContextAttributes: { antialias: true }, fadeDuration: 150, maxTileCacheSize: phone() ? 60 : 200, style: style() });
      window.__m3 = m; window.__m3s = S; S.homeOf = home; m.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
      m.on('error', (e) => {  if (!navigator.onLine && !S.ready) msg('No connection: the 3D map needs one.'); });
      m.on('styleimagemissing', () => {}); const stem = () => { if (m.hasImage('stem')) return; const cv = document.createElement('canvas'); cv.width = 14; cv.height = 76; const g = cv.getContext('2d'); g.strokeStyle = g.fillStyle = 'rgba(255,255,255,.92)'; g.lineWidth = 2; g.beginPath(); g.moveTo(7, 2); g.lineTo(7, 68); g.stroke(); g.beginPath(); g.arc(7, 70, 4, 0, 7); g.fill(); m.addImage('stem', g.getImageData(0, 0, 14, 76), { pixelRatio: 2 }); }; m.on('style.load', stem);
      m.on('load', () => { stem();
        m.addLayer(skyLayer, 'bg'); m.addLayer(lifts3, 'contourlab'); m.addLayer(flakes);
        S.ready = true; S.hour = -1; read(); apply(); groundSnow(); pictures(p); paint(true); drawLifts(true).then(pills); loop();
        const go = () => { if (S.shown) return; S.shown = true; msg(''); if (!calm()) m.easeTo({ ...S.home, duration: 2600, easing: (t) => 1 - (1 - t) ** 3 }); }; m.once('idle', go); setTimeout(go, 5000);
        let tries = 0; const roads = () => { if (m.getSource('osm')?.tiles) return; if (tries++ < 3) { m.getSource('osm')?.setUrl('https://tiles.openfreemap.org/planet'); setTimeout(roads, 6000); } else peaksHere(); }; setTimeout(roads, 4000); // roads and names come from a free service: ask again, then make do
        document.querySelector('#m3map .maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      });
      m.on('moveend', () => { if (S.ready) { away(); drawLifts(); if (S.mode === 'total' && !S.days) deepMap(); } }); m.on('rotate', () => { $('m3needle').style.transform = `rotate(${-m.getBearing()}deg)`; });
      for (const e of ['mousedown', 'touchstart', 'wheel']) m.on(e, () => orbit(false));
      m.on('mousemove', (e) => { S.probe = e.point; }); m.on('click', (e) => { if (S.pin) { S.pin = false; m.getCanvas().style.cursor = ''; const { lat, lng } = e.lngLat; A.go({ id: `@${lat.toFixed(4)},${lng.toFixed(4)}`, name: 'Dropped pin', sub: `${lat.toFixed(3)}, ${lng.toFixed(3)}`, lat: +lat.toFixed(4), lon: +lng.toFixed(4) }); return; } S.probe = e.point; });
      new ResizeObserver(() => requestAnimationFrame(() => { if (A.on()) { m.resize(); chart(); } })).observe($('m3stage'));
    } catch (e) { S.map = null; msg("This device or browser can't draw 3D maps (WebGL is off)."); console.warn(e); }
    starting = false; if (A.place() !== p) open();
  }
  async function arrive(p) {
    S.place = p.id; S.since = performance.now(); S.hs = []; S.x = S.to = 0; stop(); clearProbe(); S.model = 'nws'; S.modelHs = null; head();
    const h = await home(p); if (S.place !== p.id) return; S.home = h; S.light = h.bearing - 62; S.hour = -1; read(); const c = S.map.getCenter(), far = km(c.lat, c.lng, h.center[1], h.center[0]);
    if (far > 60 || calm()) S.map.jumpTo(h); else S.map.flyTo({ ...h, duration: 2600 });
    if (S.ready) { pictures(p); S.map.setPaintProperty('hills', 'hillshade-illumination-direction', (S.light + 360) % 360); drawLifts(true).then(pills); hours(); groundSnow(); }
  }
  // US pictures come from USGS; elsewhere use the Sentinel-2 mosaic
  async function pictures(p) {
    const [x, y] = tileOf(p.lon, p.lat, 13).map(Math.floor); let us = true;
    try { us = (await fetch(USGS('USGSImageryOnly').replace('{z}', 13).replace('{y}', y).replace('{x}', x))).ok; } catch { /* keep USGS */ }
    S.us = us; if (S.ready) { apply(); ground3(p); }
  }
  // small bumps, runs and road cuts from USGS laser scans, laid over the coarser shape. Ski areas have a saved picture; other US places ask USGS.
  const FINE = 4200, merc = (lon, lat) => [lon * 111319.49, Math.log(Math.tan((45 + lat / 2) * RAD)) * 6378137], back = (x, y) => [x / 111319.49, (2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) / RAD];
  async function ground3(p) {
    S.fine = false; paint(); const h = S.home, near = (a) => km(a[1], a[0], h.center[1], h.center[0]) < 1.5; let at = h.center, src = null, saved = null;
    try { saved = (await A.cached('fine', 864e5, () => A.getJSON('data/fine/index.json'))).find((f) => near(f.at)); } catch { /* none saved */ }
    if (saved) { at = saved.at; src = `data/fine/${saved.file}`; } else if (S.us !== false && !(phone() && navigator.connection?.saveData)) { const [x, y] = merc(...at); src = `https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?bbox=${[x - FINE, y - FINE, x + FINE, y + FINE].map(Math.round)}&bboxSR=3857&imageSR=3857&size=1600,1600&format=jpg&f=image&renderingRule=${encodeURIComponent(JSON.stringify({ rasterFunction: 'Hillshade', rasterFunctionArguments: { Azimuth: Math.round((S.light + 720) % 360), Altitude: 45, ZFactor: 1 } }))}`; }
    if (!src) return; const im = new Image(); im.crossOrigin = 'anonymous'; im.src = src; try { await im.decode(); } catch { return; } if (S.place !== p.id || !S.ready) return;
    const n = phone() ? 1024 : 1600, cv = document.createElement('canvas'); cv.width = cv.height = n; const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, n, n); const d = g.getImageData(0, 0, n, n), a = d.data, G = 64, sum = new Float32Array(G * G), cnt = new Float32Array(G * G);
    for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i += 4) { const k = ((y * G / n) | 0) * G + ((x * G / n) | 0); sum[k] += a[i]; cnt[k]++; } for (let k = 0; k < G * G; k++) sum[k] /= cnt[k];
    for (let y = 0, i = 0; y < n; y++) { const fy = clamp(((y + 0.5) * G) / n - 0.5, 0, G - 1.001), j = fy | 0, v = fy - j; for (let x = 0; x < n; x++, i += 4) { const fx = clamp(((x + 0.5) * G) / n - 0.5, 0, G - 1.001), q = fx | 0, u = fx - q, k = j * G + q;
      const t = a[i] - (sum[k] * (1 - u) * (1 - v) + sum[k + 1] * u * (1 - v) + sum[k + G] * (1 - u) * v + sum[k + G + 1] * u * v), e = Math.min(1, Math.min(x, y, n - x, n - y) / (n * 0.09)), o = Math.min(190, Math.max(0, Math.abs(t) - 2) * 3.4) * e; a[i] = t < 0 ? 24 : 255; a[i + 1] = t < 0 ? 44 : 255; a[i + 2] = t < 0 ? 104 : 255; a[i + 3] = t < 0 ? o : o * 0.8; } }
    g.putImageData(d, 0, 0); const blob = await new Promise((ok) => cv.toBlob(ok)); if (S.place !== p.id) return; const [x, y] = merc(...at), c = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([i, j]) => back(x + i * FINE, y + j * FINE)), old = S.fineUrl; S.fineUrl = URL.createObjectURL(blob); S.map.getSource('fine').updateImage({ url: S.fineUrl, coordinates: c }); if (old) setTimeout(() => URL.revokeObjectURL(old), 3000); S.fine = true; paint();
  }
  // ---------- snow on the ground now ----------
  // the ski area's own report first, then a snow sensor, then NOAA's daily estimate (SNODAS, about half-mile squares)
  // the site keeps a daily copy cut in 2-degree tiles: 240 x 240 cells, each pixel is inches, 255 = no data
  let deepIx = null; const deepTiles = new Map();
  function deepTile(tx, ty) {
    const k = `${tx}_${ty}`; let c = deepTiles.get(k); if (c) return c; c = { px: undefined }; deepTiles.set(k, c);
    c.p = (async () => { deepIx ||= A.cached('depthix', 36e5, () => A.getJSON('data/depth/index.json')); const ix = await deepIx; S.deepDate = ix.date; if (!(k in ix.tiles)) { c.px = null; return; } if (!ix.tiles[k]) { c.px = new Uint8Array(57600); return; }
      const res = await fetch(`data/depth/${k}.png?d=${ix.date}`); if (!res.ok) throw new Error('depth'); const im = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), cv = document.createElement('canvas'); cv.width = cv.height = 240; const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); const a = g.getImageData(0, 0, 240, 240).data, o = new Uint8Array(57600); for (let i = 0; i < 57600; i++) o[i] = a[i * 4]; c.px = o; })().catch(() => { deepTiles.delete(k); deepIx = null; });
    return c;
  }
  function deepAt(lon, lat) { // {v: inches, null = no estimate, undefined = still loading}
    const x = (lon + 180) / 2, y = (90 - lat) / 2, c = deepTile(Math.floor(x), Math.floor(y)), q = c.px?.[Math.floor((y % 1) * 240) * 240 + Math.floor((x % 1) * 240)]; return { v: c.px === undefined ? undefined : c.px === null || q === 255 ? null : q, p: c.p };
  }
  async function groundSnow() {
    const p = A.place(), g = { p: p.id, rep: null, near: null, est: null }, at = S.base?.at || [p.lon, p.lat], c = deepAt(...at);
    try { const rs = (await A.cached('ski', 6e5, () => A.getJSON('data/ski.json'))).resorts || [], d = (x) => (x.place === p.id ? 0 : RESORT[x.id] ? km(p.lat, p.lon, ...RESORT[x.id]) : 99), b = rs.filter((x) => x.base != null).sort((x, y) => d(x) - d(y))[0]; if (b && d(b) < 7) g.near = b; if (b && d(b) < 2.5) g.rep = b; } catch { /* no reports */ }
    await c.p; if (A.place() !== p) return; g.est = deepAt(...at).v ?? null; S.deep = g; S.hour = -1; read(); if (S.mode === 'total') total();
  }
  const sensor = () => { const s = A.F().snotel; return s && s.depth != null ? s : null; };
  function onGround() { const g = S.deep?.p === A.place()?.id ? S.deep : null, s = sensor(); if (g?.rep) return fSnow(g.rep.base); if (s && !s.far) return fSnow(s.depth); return g?.est != null ? `about ${fDeep(g.est)}` : null; }
  const fDeep = (i) => (metric() ? `${Math.round(i * 2.54)} cm` : i < 1 ? 'under 1 in' : `${Math.round(i)} in`);
  function groundRows() {
    const g = S.deep?.p === A.place()?.id ? S.deep : null, s = sensor(), out = [], row = (v, what, how) => out.push(`<div class="m3dp"><b>${v}</b><span>${what}<small>${how}</small></span></div>`);
    if (g?.near) { const x = g.near; row(fSnow(x.base), esc(x.baseAt && !/^[\d,]/.test(x.baseAt) ? x.baseAt : x.name) + (/^[\d,]/.test(x.baseAt || '') ? `, ${esc(x.baseAt)}` : ''), `ski area report${x.at ? `, ${esc(A.ago(x.at))}` : ', no time given'}${x.stale ? ', older copy' : ''}`); const more = (x.areas || []).filter((a) => a.base != null && a.name !== x.baseAt); if (more.length) row(fSnow(Math.max(...more.map((a) => a.base))), esc(more.reduce((a, b) => (b.base > a.base ? b : a)).name), 'deepest spot in the same report'); }
    if (s) row(fSnow(s.depth), `${esc(s.name.replace(/ \(daily report\)$/, ''))}, ${fElev(s.elev)}`, `measured${s.daily ? ' by a daily observer' : ' by a snow sensor'}${s.far ? ', farther away' : ''}${s.depthAt ? `, last good reading ${esc(s.depthAt)}` : ''}`);
    if (g?.est != null) row(`~${fDeep(g.est)}`, S.base ? 'Bottom of the lifts' : 'Right here', 'NOAA daily estimate');
    return out.join('') || `<p class="m3dim">${g ? 'No snow depth reports here.' : 'Reading the snow depth…'}</p>`;
  }
  // color the land by NOAA's estimate
  let deepJob = 0; const DEEPR = 75000;
  async function deepMap() {
    const c = S.map.getCenter(); if (S.deepAt && km(c.lat, c.lng, ...S.deepAt) < 18) return; const job = ++deepJob, [x, y] = merc(c.lng, c.lat), N = 800, [w0, n0] = back(x - DEEPR, y + DEEPR), [e0, s0] = back(x + DEEPR, y - DEEPR), wait = [];
    for (let tx = Math.floor((w0 + 180) / 2 - 0.01); tx <= Math.floor((e0 + 180) / 2 + 0.01); tx++) for (let ty = Math.floor((90 - n0) / 2 - 0.01); ty <= Math.floor((90 - s0) / 2 + 0.01); ty++) wait.push(deepTile(tx, ty));
    await Promise.all(wait.map((t) => t.p)); if (job !== deepJob) return; S.deepBad = !wait.some((t) => t.px); if (S.deepBad) { total(); return; }
    const cell = (i, j) => { const t = deepTiles.get(`${Math.floor(i / 240)}_${Math.floor(j / 240)}`)?.px; const v = t ? t[(j % 240) * 240 + (i % 240)] : 255; return v === 255 ? 0 : v; };
    const cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d'), o = g.createImageData(N, N), d = o.data, X = Array.from({ length: N }, (_, i) => (back(x - DEEPR + ((i + 0.5) / N) * 2 * DEEPR, y)[0] + 180) * 120 - 0.5);
    for (let j = 0; j < N; j++) { const fy = (90 - back(x, y + DEEPR - ((j + 0.5) / N) * 2 * DEEPR)[1]) * 120 - 0.5, y0 = Math.floor(fy), v = fy - y0; let was = -1, a = 0, b = 0, e = 0, f = 0;
      for (let i = 0; i < N; i++) { const x0 = Math.floor(X[i]), u = X[i] - x0; if (x0 !== was) { was = x0; a = cell(x0, y0); b = cell(x0 + 1, y0); e = cell(x0, y0 + 1); f = cell(x0 + 1, y0 + 1); } const q = a * (1 - u) * (1 - v) + b * u * (1 - v) + e * (1 - u) * v + f * u * v; let z = null; for (const t of DEEP) if (q >= t[0]) z = t; if (!z) continue;
        const w = (j * N + i) * 4; d[w] = z[1]; d[w + 1] = z[2]; d[w + 2] = z[3]; d[w + 3] = 242 * Math.min(1, Math.min(i, j, N - i, N - j) / 50); } }
    g.putImageData(o, 0, 0); const blob = await new Promise((ok) => cv.toBlob(ok)); if (job !== deepJob) return; const old = S.deepUrl; S.deepUrl = URL.createObjectURL(blob); S.deepAt = [c.lat, c.lng]; S.map.getSource('deep').updateImage({ url: S.deepUrl, coordinates: [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([i, j]) => back(x + i * DEEPR, y + j * DEEPR)) }); if (old) setTimeout(() => URL.revokeObjectURL(old), 3000); paint(); total();
  }
  function peaksHere() { const s = S.map?.getSource('peaks'); if (s && !S.pk) { S.pk = true; s.setData({ type: 'FeatureCollection', features: A.PEAKS.map((k) => ({ type: 'Feature', properties: { name: k[0], e: metric() ? Math.round(k[3] * 0.3048) : k[3], ele: k[3] }, geometry: { type: 'Point', coordinates: [k[2], k[1]] } })) }); } }

  // ---------- the hours ----------
  const amountAt = (h, ft) => { const el = A.F().elev, s = h.snow || 0; if (el == null || Math.abs(ft - el) < 1) return s; const above = h.level != null && h.level <= ft; return ft > el ? Math.max(s, above ? h.snowAll || (h.type === 'dry' ? 0 : (h.qpf || 0) * 8) : 0) : above ? s : 0; };
  function hours() {
    const F = A.F(), raw = S.model === 'nws' ? F.allHours : S.modelHs; head();
    if (!raw?.length) { S.hs = []; read(); chart(); return; }
    const t0 = S.hs.length ? tAt(S.x) : null, om = F.om, fz = new Map(); if (om?.hourly?.time) om.hourly.time.forEach((s, i) => { const v = om.hourly.freezing_level_height?.[i]; if (v != null) fz.set(s * 1000, A.hFt(om, 'freezing_level_height', v)); });
    let hs = raw.filter((h) => h.t >= Date.now() - 3600e3).map((h) => ({ ...h, fz: h.fz ?? fz.get(h.t) ?? null }));
    let last = hs.length - 1; while (last > 0 && hs[last].level == null) last--; if (last > 5) hs = hs.slice(0, last + 1);
    let lv = hs.find((h) => h.level != null)?.level ?? null; for (const h of hs) { h.lv = h.level ?? lv; lv = h.lv; }
    S.hs = hs; S.els = Array.from({ length: 31 }, (_, i) => i * 500); S.cum = S.els.map((e) => { let a = 0; return Float32Array.from([0, ...hs.map((h) => (a += amountAt(h, e)))]); });
    if (t0 && S.x > 0) { const k = hs.findIndex((h) => h.t >= t0); S.x = S.to = Math.max(0, k); }
    const r = $('m3range'); r.max = Math.max(1, hs.length - 1); r.value = S.x; chart(); S.hour = -1; read(); paint(true); pills(); if (S.mode === 'total') total();
  }
  const tAt = (x) => { const i = Math.floor(x), h = S.hs[i], n = S.hs[i + 1] || h; return lerp(h.t, n.t, x - i); };
  const mix = (k, x) => { const i = Math.floor(x), a = S.hs[i]?.[k], b = S.hs[i + 1]?.[k] ?? a; return a == null ? b ?? null : lerp(a, b, x - i); };
  const freezeFrom = (h, i) => { let z = null; for (const [a, b] of [[1000, 925], [925, 850], [850, 700], [700, 500]]) { const ta = h[`temperature_${a}hPa`]?.[i], tb = h[`temperature_${b}hPa`]?.[i], ga = h[`geopotential_height_${a}hPa`]?.[i], gb = h[`geopotential_height_${b}hPa`]?.[i]; if (ta == null || tb == null || ga == null || gb == null) continue; if (ta >= 32 && tb < 32) z = lerp(ga, gb, (ta - 32) / (ta - tb)); else if (z == null && a === 1000 && ta < 32) z = ga; } return z; };
  async function pickModel(k) {
    S.model = k; stop(); head(); if (k === 'nws') { S.modelHs = null; hours(); return; }
    const p = A.place(), base = `${A.omBase()}&forecast_days=10&timeformat=unixtime&models=${k}&hourly=`; msg(`Loading ${A.MODELS.find((m) => m.k === k).n}…`, true);
    try {
      const d = await A.getJSON(`${base}temperature_2m,precipitation,snowfall,snowfall_water_equivalent,freezing_level_height,wind_speed_10m,wind_gusts_10m,wind_direction_10m,cloud_cover`), H = d.hourly;
      let fz = (H.freezing_level_height || []).map((v) => (v == null ? null : A.hFt(d, 'freezing_level_height', v)));
      if (!fz.some((v) => v != null)) { const e = await A.getJSON(base + [1000, 925, 850, 700, 500].flatMap((l) => [`temperature_${l}hPa`, `geopotential_height_${l}hPa`]).join(',')), gh = (q) => A.hFt(e, 'geopotential_height_850hPa', q); fz = H.time.map((_, i) => { const v = freezeFrom(e.hourly, i); return v == null ? null : gh(v); }); }
      if (S.model !== k || A.place() !== p) return;
      S.modelHs = H.time.map((s, i) => { const w = A.omWet(H, i), sn = k === 'ncep_nbm_conus' ? H.snowfall?.[i] ?? w.snow : w.snow, q = w.all, f = fz[i], lv = f == null ? null : f - 1000; return { t: s * 1000, temp: H.temperature_2m[i], snow: sn, snowAll: sn, qpf: q, fz: f, level: lv, gust: H.wind_gusts_10m?.[i], wind: H.wind_speed_10m?.[i], dir: H.wind_direction_10m?.[i], sky: H.cloud_cover?.[i], type: q < 0.01 && sn < 0.02 ? 'dry' : sn > 0.02 ? 'snow' : 'rain' }; }).filter((h) => h.temp != null);
      if (S.modelHs.length < 6) throw new Error('empty'); msg(''); hours();
    } catch { if (S.model !== k) return; S.model = 'nws'; S.modelHs = null; hours(); msg("That model isn't available for this spot right now."); setTimeout(() => msg(''), 3500); }
  }

  // ---------- painting the land for the moment on the timeline ----------
  const rgb = (a) => `rgb(${a.map((v) => Math.round(clamp(v, 0, 1) * 255)).join(',')})`, mix3 = (a, b, f) => a.map((v, i) => lerp(v, b[i], f));
  const say = (k, id, prop, v) => { if (S[`_${k}`] === v) return; S[`_${k}`] = v; S.map.setPaintProperty(id, prop, v, { validate: false }); };
  function sunAt(t, p) { const d = new Date(t), doy = (d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5, dec = -23.44 * Math.cos((2 * Math.PI * (doy + 10)) / 365), ha = 15 * (d.getUTCHours() + d.getUTCMinutes() / 60 - 12) + p.lon; return Math.asin(Math.sin(p.lat * RAD) * Math.sin(dec * RAD) + Math.cos(p.lat * RAD) * Math.cos(dec * RAD) * Math.cos(ha * RAD)) / RAD; }
  function light() {
    const p = A.place(), h = S.hs.length;
    if (S.mode === 'hour' && h) { const a = sunAt(tAt(S.x), p); L.day = smooth(-9, 5, a); L.cloud = clamp((mix('sky', S.x) ?? 40) / 100, 0, 1); L.dusk = Math.exp(-(((a - 1) / 6) ** 2)) * (1 - 0.75 * L.cloud);
      const d = ((mix('dir', S.x) ?? 230) + 180) * RAD, w = clamp((mix('wind', S.x) ?? 8) / 25, 0.1, 1.6); L.wx = Math.sin(d) * w; L.wy = Math.cos(d) * w;
    } else { L.day = 1; L.dusk = 0; L.cloud = S.mode === 'total' ? 0.6 : 0; L.rate = L.wet = 0; }
    const c = L.cloud, D = L.day; let top = mix3([0.18, 0.4, 0.74], [0.5, 0.54, 0.59], c), hor = mix3([0.72, 0.84, 0.94], [0.68, 0.7, 0.73], c); hor = mix3(hor, [0.96, 0.7, 0.5], L.dusk * 0.8); top = mix3(top, [0.36, 0.38, 0.56], L.dusk * 0.5);
    L.top = mix3(mix3([0.02, 0.035, 0.09], [0.06, 0.07, 0.1], c), top, D); L.hor = mix3(mix3([0.07, 0.1, 0.2], [0.1, 0.11, 0.15], c), hor, D); L.fog = mix3(L.hor, mix3([0.05, 0.08, 0.16], [0.6, 0.68, 0.76], D), 0.35);
  }
  const NO = 'rgba(222,233,250,0)';
  let lastPaint = 0;
  function paint(all) {
    if (!S.ready) return; light(); const m = S.map; lastPaint = performance.now(); let snowy = 0;
    const f = rgb(L.fog); if (S._fog !== f) { S._fog = f; m.setSky({ 'sky-color': rgb(L.top), 'horizon-color': rgb(L.hor), 'fog-color': f, 'fog-ground-blend': 0.82, 'horizon-fog-blend': 0.6, 'sky-horizon-blend': 0.7, 'atmosphere-blend': 0 }, { validate: false }); }
    if (S.mode === 'hour' && S.hs.length) {
      const x = S.x, i = Math.floor(x), u = x - i, lv = mix('lv', x), hi = S.hs[i], hj = S.hs[i + 1] || hi, up = (h) => Math.max(h.snow || 0, h.type === 'dry' ? 0 : h.snowAll || (h.type === 'rain' || h.type === 'mix' ? (h.qpf || 0) * 8 : 0)), fall = lerp(up(hi), up(hj), u), now = smooth(0.015, 0.1, fall) * 0.97;
      const el = A.F().elev ?? 4000, wet = (h) => (h.type === 'rain' ? h.qpf || 0 : 0), eye = S.base?.ft ?? el; L.rate = lv == null || lv > eye + 600 ? 0 : clamp(fall / 0.6, 0, 1) + (fall > 0.015 ? 0.12 : 0); L.wet = clamp(lerp(wet(hi), wet(hj), u) / 0.12, 0, 1);
      const got = (e) => { const c = S.cum[e]; return lerp(c[i], c[i + 1], u); }, fresh = (a) => smooth(0.1, 2.2, a) * 0.92, half = 13 * 2 ** clamp(14.6 - m.getZoom(), 0, 3), st = [];
      const col = (e, on) => { const k = clamp(e / 500, 0, 29.99), a = Math.floor(k), g = fresh(lerp(got(a), got(a + 1), k - a)); return `rgba(222,233,250,${Math.max(g, on ? now : 0).toFixed(3)})`; };
      const put = (e, c) => { const q = e / 3.28084; if (!st.length || q > st[st.length - 2] + 0.05) st.push(q, c); };
      let line = false; const cut = () => { line = true; put(lv - half - 8, col(lv, false)); put(lv - half, 'rgba(84,176,255,.8)'); put(lv + half, 'rgba(84,176,255,.8)'); put(lv + half + 8, col(lv, true)); };
      for (let e = 0; e <= 15000; e += 500) { if (lv != null && !line && e > lv - half - 8) cut(); put(e, col(e, lv != null && e > lv)); }
      const q = st.join(); if (q !== S._cover) { S._cover = q; m.setPaintProperty('cover', 'color-relief-color', ['interpolate', ['linear'], ['elevation'], ...st], { validate: false }); }
      snowy = Math.max(eye + 900 > (lv ?? 1e9) ? now : 0, fresh(lerp(got(clamp(Math.round((eye + 900) / 500), 0, 30)), 0, 0)));
    } else if (S.mode === 'total' && S.days && S.hs.length) {
      const n = S.hs.filter((h) => h.t < Date.now() + S.days * 864e5).length, st = [], c = (v) => { let k = null; for (const r of SNOW) if (v >= r[0]) k = r; return k ? `rgba(${k.slice(1)},.95)` : NO; }; let was = null, wv = 0;
      for (let e = 0; e <= 15000; e += 50) { const k = Math.min(e / 500, 29.99), a = Math.floor(k), v = lerp(S.cum[a][n], S.cum[a + 1][n], k - a), q = c(v); if (q !== was) { if (was != null) st.push((e - 1) / 3.28084, was); st.push(e / 3.28084 + 0.01, q); was = q; } wv = v; }
      if (st.length < 4) st.push(15000 / 3.28084, was); void wv; const q = st.join(); if (q !== S._cover) { S._cover = q; m.setPaintProperty('cover', 'color-relief-color', ['interpolate', ['linear'], ['elevation'], ...st], { validate: false }); } snowy = 1;
    } else if (S._cover !== 'no') { S._cover = 'no'; m.setPaintProperty('cover', 'color-relief-color', ['interpolate', ['linear'], ['elevation'], 0, NO, 9000, NO], { validate: false }); }
    say('hills', 'hills', 'hillshade-exaggeration', Math.round((S.mode === 'land' ? 0.3 : lerp(0.28, 0.85, snowy)) * 20) / 20);
    const dp = S.mode === 'total' && !S.days && !!S.deepAt; if (dp) snowy = 1; say('deep', 'deep', 'raster-opacity', dp ? 0.95 : 0);
    say('fine', 'fine', 'raster-opacity', !S.fine || O.topo ? 0 : S.mode === 'land' ? 0.3 : Math.round(lerp(0.35, 0.95, snowy) * 10) / 10);
    say('road', 'road', 'line-opacity', Math.round((S.mode === 'hour' ? lerp(0.5, 1, L.day) : 1) * 20) / 20);
    say('water', 'water', 'fill-opacity', S.mode === 'land' ? 0 : Math.round(snowy * 16) / 20);
    say('night', 'night', 'background-opacity', Math.round((S.mode === 'hour' ? (1 - L.day) * 0.7 + L.day * 0.1 * L.cloud : 0) * 50) / 50); void all;
  }
  function apply() { // switches and modes → layers
    const m = S.map; if (!S.ready) return; const v = (id, on) => m.getLayer(id) && m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    v('topo', O.topo && S.us !== false); v('sat', !O.topo && S.us !== false); v('sat2', S.us === false); v('contour', O.contour); v('contourlab', O.contour); v('road', O.roads); v('roadcase', O.roads); v('roadlab', O.roads); v('town', O.towns); v('peak', O.peaks); v('peak2', O.peaks);
    v('liftline', O.lifts); v('liftshade', O.lifts); v('liftname', O.lifts && O.names); v('slope', S.mode === 'land' && S.slope === 'slope'); v('aspect', S.mode === 'land' && S.slope === 'aspect');
    m.setPaintProperty('hills', 'hillshade-illumination-direction', ((S.light || 300) + 360) % 360); paint(true); pills();
  }

  // ---------- numbers on the map ----------
  const marks = {};
  const pin = (k, cls, at, html) => { let q = marks[k]; if (!at || !html) { q?.mk.remove(); delete marks[k]; return; } if (!q) { const el = document.createElement('div'); el.className = `m3tag ${cls}`; q = marks[k] = { el, mk: new maplibregl.Marker({ element: el, anchor: 'bottom', opacityWhenCovered: '0.25' }).setLngLat(at).addTo(S.map) }; } if (q.html !== html) { q.html = html; q.el.innerHTML = html; } q.mk.setLngLat(at); };
  const tempCol = (f) => { const s = [[5, [130, 170, 255]], [20, [130, 226, 246]], [31, [232, 250, 255]], [34, [246, 255, 246]], [42, [178, 240, 178]], [60, [255, 214, 130]]]; let i = 1; while (i < s.length - 1 && f > s[i][0]) i++; const u = clamp((f - s[i - 1][0]) / (s[i][0] - s[i - 1][0]), 0, 1); return `rgb(${s[i - 1][1].map((v, j) => Math.round(lerp(v, s[i][1][j], u)))})`; };
  const tempAt = (ft, x = S.x) => { const t = mix('temp', x), el = A.F().elev; return t == null || el == null ? null : t - (ft - el) * LAPSE; };
  function pills() {
    if (!S.ready) return; const p = A.place(), el = A.F().elev, on = O.temp && S.mode === 'hour' && S.hs.length, t = (ft) => { const f = tempAt(ft); return f == null ? '' : `<b style="background:${tempCol(f)}">${fTemp(f)}</b>`; };
    pin('top', 'temp', on && S.top?.at, on && S.top && t(S.top.ft)); pin('base', 'temp', on && S.base?.at, on && S.base && t(S.base.ft));
    pin('here', 'here', S.top ? null : [p.lon, p.lat], S.top ? '' : `<span>${esc(p.name)}</span>${on && el != null ? t(el) : ''}`);
  }
  const clearProbe = () => { S.probe = null; pin('probe', 'probe', null); };
  let probeAt = 0;
  function probe(now) { // what's under the pointer (or the last tap)
    if (!S.probe || now - probeAt < (S.mode === 'total' ? 160 : 90) || !S.ready) return; probeAt = now; const q = S.probe, m = S.map, tr = m.transform, f = Math.tan((tr.fov * RAD) / 2), y = 1 - (2 * q.y) / tr.height, pt = m.getPitch() * RAD;
    if (-Math.cos(pt) + y * f * Math.sin(pt) > -0.012) return; // that's the sky
    let ll; try { ll = m.unproject(q); } catch { return; } const g = ground(ll.lng, ll.lat); if (!g) { S.probeWait = true; return; } S.probe = null; S.at = { ll: [ll.lng, ll.lat], ...g }; showProbe();
  }
  function showProbe() {
    if (!S.at || !S.ready) return; const g = S.at, ft = g.m * 3.28084, e = fElev(ft); let t = '';
    if (S.mode === 'land') t = S.slope === 'slope' ? `${Math.round(g.deg)}° · ${e}` : g.deg < 5 ? `Flat · ${e}` : `${C16[Math.round(g.face / 22.5) % 16]} facing · ${e}`;
    else if (S.mode === 'total') { const c = deepAt(...g.ll), w = S.days && S.hs.length ? `❄ ${fSnow(sumTo(ft))} coming in ${S.days} days · ` : ''; t = `${w}${c.v === undefined ? '' : c.v == null ? (w ? '' : 'No estimate · ') : `~${fDeep(c.v)} on the ground · `}${e}`; if (c.v === undefined) c.p.then(() => { if (S.at === g && S.mode === 'total' && deepAt(...g.ll).v !== undefined) showProbe(); }); }
    else if (S.hs.length) { const h = S.hs[Math.round(S.x)], a = amountAt(h, ft), f = tempAt(ft); t = `${a >= 0.05 ? `❄ ${fSnow(a)}/h · ` : ''}${f != null ? `${fTemp(f)} · ` : ''}${e}`; }
    pin('probe', 'probe', t ? g.ll : null, t && `<span>${t}</span><i></i>`);
  }
  // which days the coming snow falls on, at one height
  const byDay = (ft) => { const end = Date.now() + S.days * 864e5, tz = A.F().tz, m = new Map(); let first = null;
    for (const h of S.hs) { if (h.t >= end) break; const k = A.fmtIn(h.t, tz, { weekday: 'short', day: 'numeric' }); first ??= k; const v = m.get(k) || { n: k === first ? 'rest of today' : A.fmtIn(h.t, tz, { weekday: 'short' }), a: 0 }; v.a += amountAt(h, ft); m.set(k, v); }
    const l = [...m.values()].filter((v) => v.a >= 0.05); return l.length ? `${S.top ? 'At the bottom' : 'Here'}: ${l.map((v) => `${v.n} ${fSnow(v.a)}`).join(', ')}.` : 'No real snow in the forecast.'; };
  const sumTo = (ft) => S.hs.filter((h) => h.t < Date.now() + S.days * 864e5).reduce((a, h) => a + amountAt(h, ft), 0);

  // ---------- the panels ----------
  function head() {
    if (!$('m3mode')) return; const back = `Back to ${A.place()?.name || 'your place'}`; $('m3home').title = back; $('m3home').setAttribute('aria-label', back); const on = (id, k, v) => $(id).querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[k] === String(v))));
    on('m3mode', 'm', S.mode); on('m3days', 'd', S.days); on('m3kind', 'k', S.slope); $('m3days').hidden = S.mode !== 'total'; $('m3kind').hidden = S.mode !== 'land'; $('m3hour').hidden = S.mode !== 'hour'; $('m3total').hidden = S.mode !== 'total';
    $('m3steep').hidden = !(S.mode === 'land' && S.slope === 'slope'); $('m3face').hidden = !(S.mode === 'land' && S.slope === 'aspect'); $('m3model').hidden = S.mode === 'land' || (S.mode === 'total' && !S.days); $('m3model').firstElementChild.textContent = S.model === 'nws' ? (!A.F().allHours?.length ? 'Forecast' : A.F().allHours[0].grid ? 'NWS' : 'Best model') : A.MODELS.find((m) => m.k === S.model).n.replace(/ \(.*/, '');
  }
  function read() {
    const i = Math.round(S.x), h = S.hs[i]; if (S.hour === i && h) return; S.hour = i;
    if (!h) { $('m3read').innerHTML = `<b>${performance.now() - (S.since || 0) > 24000 ? "The forecast didn't load. Try another model, or come back in a bit." : 'Reading the forecast…'}</b>`; clearTimeout(S.wait); if (performance.now() - (S.since || 0) <= 24000) S.wait = setTimeout(() => { if (!S.hs.length) read(); }, 25000); $('m3when').textContent = ''; return; }
    const F = A.F(), el = F.elev, row = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`, dash = '–', rain = h.type === 'dry' || h.type === 'snow' ? 0 : h.qpf || 0, top = S.top && tempAt(S.top.ft, i);
    $('m3read').innerHTML = `<b class="m3h">Selected hour</b>${S.top ? row('Top', top == null ? dash : `about ${fTemp(top)}`) : ''}${row(S.top ? 'Base area' : 'Here', h.temp == null ? dash : fTemp(S.base ? tempAt(S.base.ft, i) ?? h.temp : h.temp))}${row('Freezing level', h.fz == null ? dash : h.level != null && h.fz < h.level ? 'near snow level' : fElev(h.fz))}${row('Snow level', h.level == null ? dash : fElev(h.level))}${row('Snow (1 h)', fSnow(h.snow || 0))}${row('Rain (1 h)', fRain(rain))}${onGround() ? row('On the ground', onGround()) : ''}${row('Wind', h.wind == null ? dash : `${fWind(h.wind)} ${h.dir == null ? '' : C8[Math.round(h.dir / 45) % 8]}`)}${row('Gusts', h.gust == null ? dash : fWind(h.gust))}`; void el;
    const w = A.fmtIn(h.t, F.tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' }); $('m3when').textContent = w; $('m3range').setAttribute('aria-valuetext', w); showProbe();
  }
  function chart() {
    const box = $('m3chart'); if (!box) return; const hs = S.hs, W = box.clientWidth, H = box.clientHeight; if (hs.length < 2 || W < 50) { box.innerHTML = ''; return; }
    const n = hs.length, X = (i) => 6 + (i / (n - 1)) * (W - 12), lv = hs.map((h) => h.lv).filter((v) => v != null), lo = Math.min(...lv), hi = Math.max(lo + 1500, ...lv), Y = (v) => 40 + (1 - (v - lo) / (hi - lo)) * (H * 0.62 - 44), top = Math.max(0.35, ...hs.map((h) => h.snow || 0)), B = H - 16, bh = H * 0.3;
    const line = lv.length ? hs.map((h, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(h.lv).toFixed(1)}`).join('') : '', bars = `M${X(0)} ${B}${hs.map((h, i) => `L${X(i).toFixed(1)} ${(B - ((h.snow || 0) / top) * bh).toFixed(1)}`).join('')}L${X(n - 1)} ${B}z`; let was = null;
    const days = hs.map((h, i) => { const d = A.fmtIn(h.t, A.F().tz, { weekday: 'short' }), f = d !== was; was = d; return f && i > 3 && X(i) < W - 22 ? `<text x="${X(i).toFixed(0)}" y="${H - 3}">${d}</text><path d="M${X(i).toFixed(1)} ${B}v-5" class="tk"/>` : ''; }).join('');
    box.innerHTML = `<svg width="${W}" height="${H}" aria-hidden="true"><path d="${bars}" class="sn"/><path d="${line}" class="ln"/>${days}<text x="${W - 4}" y="${Math.max(12, Y(hi) - 24)}" class="cap">Snow level / snowfall</text><g id="m3cur"><path d="M0 0V${H}" class="cu"/><circle r="3.6"/><text y="-9"></text><text y="-22" class="am"></text></g></svg>`; S.cx = { X, Y, B, W }; cursor();
  }
  function cursor() {
    const g = $('m3cur'); if (!g || !S.cx || !S.hs.length) return; const lv = mix('lv', S.x), y = lv == null ? 40 : S.cx.Y(lv), x = S.cx.X(S.x), h = S.hs[Math.round(S.x)]; g.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`); g.firstChild.setAttribute('d', `M0 0V${(S.cx.B - y).toFixed(0)}`);
    const t = g.querySelectorAll('text'), a = x < 46 ? 'start' : x > S.cx.W - 46 ? 'end' : 'middle'; t[0].textContent = lv == null ? '' : fElev(lv); t[1].textContent = h.snow >= 0.05 ? `${fSnow(h.snow)}/h` : ''; for (const q of t) q.style.textAnchor = a;
  }
  function total() {
    const hs = S.hs, end = Date.now() + S.days * 864e5, box = $('m3total'), unit = metric() ? ' (cm)' : ' (inches)', scale = (l) => `<div class="m3ramp">${l.map(([, c]) => `<i style="flex:1;background:rgb(${c})"></i>`).join('')}</div><p class="m3nums">${l.map(([v]) => `<span>${metric() ? Math.round(v * 2.54) : v < 1 ? 0 : v}</span>`).join('')}</p>`;
    if (!S.days) { if (S.ready) deepMap(); box.innerHTML = `<b class="m3h">Snow on the ground now${unit}</b>${groundRows()}${scale(DEEP.map(([v, ...c]) => [v, c]))}<p class="m3dim">${S.deepBad ? "No NOAA depth map here right now." : `Colors are NOAA's daily estimate${S.deepDate ? ` (${new Date(`${S.deepDate}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})` : ''}, in half-mile squares. It can read far too low on steep summits.`}</p>`; return; }
    if (!hs.length) { box.innerHTML = '<b>Reading the forecast…</b>'; return; }
    const el = A.F().elev, last = hs[hs.length - 1].t, hi = S.top?.ft ?? (el ?? 4000) + 2000, lo = S.base?.ft ?? el ?? 4000, a = sumTo(hi), b = sumTo(lo);
    box.innerHTML = `<b class="m3h">Snow forecast, next ${S.days} days${unit}</b><p>${S.top ? `${fSnow(a)} at the top of the lifts, ${fSnow(b)} at the bottom` : `${fSnow(b)} here, ${fSnow(a)} at ${fElev(hi)}`}${last < end - 5 * 3600e3 ? `. The forecast ends ${esc(A.fmtIn(last, A.F().tz, { weekday: 'long' }))}` : ''}</p><p>${byDay(lo)}</p>${scale(SNOW.map(([v, ...c]) => [v, c]))}<p class="m3dim">High ground often gets more: only the snow level changes with height here.</p>
      <b class="m3h m3sub">On the ground now</b>${groundRows()}`;
  }

  // ---------- controls ----------
  const icon = (id, k) => { $(id).innerHTML = ic(I[k]); };
  function stop() { S.play = false; if ($('m3play')) { icon('m3play', 'play'); $('m3play').setAttribute('aria-label', 'Play the hours'); } }
  function orbit(on) { S.orbit = on; $('m3orbit').setAttribute('aria-pressed', String(on)); loop(); }
  // back to the opening view of the mountain you picked
  function goHome() { const m = S.map, h = S.home; if (!m || !h) return; orbit(false); const c = m.getCenter(), far = km(c.lat, c.lng, h.center[1], h.center[0]); if (calm()) m.jumpTo(h); else if (far > 400) m.jumpTo({ ...h, zoom: h.zoom - 1 }), m.easeTo({ ...h, duration: 1200 }); else if (far > 4) m.flyTo({ ...h, duration: 2200 }); else m.easeTo({ ...h, duration: 1300 }); }
  function away() { const m = S.map, h = S.home; if (!m || !h) return; const c = m.getCenter(); $('m3home').classList.toggle('lost', km(c.lat, c.lng, h.center[1], h.center[0]) > 5 || m.getZoom() < h.zoom - 2); }
  const goTo = (x) => { stop(); S.to = clamp(x, 0, S.hs.length - 1); loop(); };
  function mode(k, v) { S[k] = v; if (k === 'mode') stop(); head(); if (S.mode === 'total') total(); if (S.mode === 'hour') chart(); apply(); showProbe(); loop(); }
  function pop(name, from, html) { const p = $('m3pop'); if (S.tab === name || !name) { S.tab = null; p.hidden = true; return false; } S.tab = name; p.innerHTML = html; p.hidden = false; const s = $('m3stage').getBoundingClientRect(), r = $(from).getBoundingClientRect(), w = Math.min(name === 'place' ? 300 : 260, s.width - 20); p.style.width = `${w}px`; p.style.left = `${clamp(name === 'place' ? r.left - s.left : r.right - s.left - w, 10, s.width - w - 10)}px`; p.style.top = `${r.bottom - s.top + 8}px`; p.style.maxHeight = `${s.height - (r.bottom - s.top) - 24}px`; return true; }
  let found = [], ask = null;
  const placeList = (list, note) => { found = list; $('m3found').innerHTML = list.map((p, i) => `<button type="button" data-p="${i}">${esc(p.name)}<small>${esc(p.sub || '')}</small></button>`).join('') || `<p class="m3dim">${esc(note || '')}</p>`; };
  function gear() {
    const t = (k, n) => `<label><span>${n}</span><input type="checkbox" data-o="${k}"${O[k] ? ' checked' : ''}></label>`;
    return pop('gear', 'm3gear', `${t('sky', 'Clouds')}${t('temp', 'Temperatures')}${t('flakes', 'Falling snow and rain')}${t('contour', 'Elevation lines')}${t('peaks', 'Peak names')}${t('roads', 'Roads')}${t('towns', 'Towns')}${t('lifts', 'Ski lifts')}${t('names', 'Lift names')}${t('topo', 'Topo map instead of photo')}
      <div class="m3row"><span>Playback speed</span><span class="m3seg sm">${[1, 2, 4].map((v) => `<button type="button" data-s="${v}" aria-pressed="${O.speed === v}">${v}×</button>`).join('')}</span></div>
      <div class="m3row"><span>Units</span><span class="m3seg sm"><button type="button" data-u="us" aria-pressed="${!metric()}">ft, °F</button><button type="button" data-u="metric" aria-pressed="${metric()}">m, °C</button></span></div>
      <details><summary>How to read this map</summary><p>White is forecast snow: ground above the snow level turns white while it's snowing and stays white as new snow adds up from now on. It does not show snow that's already on the ground. The blue line is the snow level: rain below, snow above.</p><p>The National Weather Service gives snow and rain in blocks of up to 6 hours, so an hour's amount is its even share of the block. If you pick a single model, its snow level is that model's freezing level minus 1,000 ft.</p><p>Temperatures at the top are worked out from the forecast here, 3.3°F colder per 1,000 ft up. On clear, still mornings it can be the other way around.</p><p>Photos are mostly from summer. Lifts are drawn about twice their real size, and heights are stretched by a fifth.</p></details>`);
  }
  function wire() {
    const st = $('m3stage'), on = (id, f) => $(id).addEventListener('click', f);
    on('m3full', () => { const f = document.body.classList.toggle('m3full'); $('m3full').setAttribute('aria-pressed', String(f)); S.map?.resize(); }); on('m3orbit', () => orbit(!S.orbit)); on('m3home', goHome);
    on('m3mode', (e) => { const b = e.target.closest('button'); if (b) mode('mode', b.dataset.m); }); on('m3days', (e) => { const b = e.target.closest('button'); if (b) mode('days', +b.dataset.d); }); on('m3kind', (e) => { const b = e.target.closest('button'); if (b) mode('slope', b.dataset.k); });
    on('m3gear', gear); on('m3model', () => pop('model', 'm3model', `<span class="m3cap">Forecast</span>${[{ k: 'nws', n: A.F().allHours?.[0]?.grid ? 'NWS forecasters' : 'Best model here' }, ...A.MODELS].map((m) => `<button type="button" data-model="${m.k}" aria-pressed="${S.model === m.k}">${esc(m.n)}</button>`).join('')}<p class="m3dim">If they disagree a lot, trust all of them less.</p>`));
    on('m3place', () => { if (!pop('place', 'm3place', `<input type="search" id="m3q" placeholder="Search a mountain or town" aria-label="Search a place" autocomplete="off"><button type="button" class="m3link" data-a="pin">${ic(I.pin)} Drop a pin on the map</button><div id="m3found"></div>`)) return; placeList(A.saved()); if (!phone()) $('m3q').focus();
      $('m3q').addEventListener('input', (e) => { const q = e.target.value.trim(); clearTimeout(ask); ask = setTimeout(async () => { if (!$('m3found')) return; if (q.length < 2) { placeList(A.saved()); return; } const r = await A.find(q); if ($('m3q')?.value.trim() === q) placeList(r, 'No matches.'); }, 280); }); });
    $('m3pop').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
      if (d.p) { pop(); A.go(found[+d.p]); } else if (d.model) { pop(); pickModel(d.model); } else if (d.s) { O.speed = +d.s; keep(); pop(); gear(); } else if (d.u) { SET.units = d.u; A.saveSet(); location.reload(); } else if (d.a === 'pin') { pop(); S.pin = true; S.map.getCanvas().style.cursor = 'crosshair'; msg('Tap the map to see its forecast.'); setTimeout(() => msg(''), 2600); } });
    $('m3pop').addEventListener('change', (e) => { const k = e.target.dataset.o; if (!k) return; O[k] = e.target.checked ? 1 : 0; keep(); apply(); loop(); });
    document.addEventListener('pointerdown', (e) => { if (S.tab && !e.target.closest('#m3pop,#m3place,#m3model,#m3gear')) pop(); });
    addEventListener('keydown', (e) => { if (e.key !== 'Escape' || !A.on()) return; if (S.tab) pop(); else if (document.body.classList.contains('m3full')) $('m3full').click(); });
    // the rail: a tap moves a step, holding keeps going
    const rail = st.querySelector('.m3rail'), step = { in: () => ({ zoom: S.map.getZoom() + 0.7 }), out: () => ({ zoom: S.map.getZoom() - 0.7 }), north: () => ({ bearing: 0 }), up: () => ({ pitch: S.map.getPitch() - 9 }), down: () => ({ pitch: Math.min(84, S.map.getPitch() + 6) }), left: () => ({ bearing: S.map.getBearing() - 22 }), right: () => ({ bearing: S.map.getBearing() + 22 }) };
    rail.addEventListener('pointerdown', (e) => { const b = e.target.closest('button'); if (!b || !S.map) return; orbit(false); S.holdT = setTimeout(() => { S.hold = b.dataset.r; loop(); }, 260); });
    const up = () => { clearTimeout(S.holdT); if (S.hold) setTimeout(() => { S.hold = null; }); }; addEventListener('pointerup', up); addEventListener('pointercancel', up);
    rail.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && S.map && !S.hold) S.map.easeTo({ ...step[b.dataset.r](), duration: calm() ? 0 : 420 }); });
    on('m3play', () => { if (S.play) { stop(); return; } if (!S.hs.length) return; if (S.x >= S.hs.length - 1.01) S.x = 0; S.to = S.x; S.play = true; icon('m3play', 'pause'); $('m3play').setAttribute('aria-label', 'Pause'); loop(); });
    on('m3prev', () => goTo(Math.round(S.to) - 1)); on('m3next', () => goTo(Math.round(S.to) + 1)); $('m3range').addEventListener('input', (e) => goTo(+e.target.value)); $('m3range').addEventListener('change', (e) => goTo(Math.round(+e.target.value)));
    const ch = $('m3chart'), drag = (e) => { const r = ch.getBoundingClientRect(); goTo(((e.clientX - r.left - 6) / (r.width - 12)) * (S.hs.length - 1)); }; ch.addEventListener('pointerdown', (e) => { ch.setPointerCapture(e.pointerId); drag(e); }); ch.addEventListener('pointermove', (e) => { if (e.buttons) drag(e); }); ch.addEventListener('pointerup', () => goTo(Math.round(S.to)));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loop(); });
  }

  // ---------- one loop moves everything ----------
  let raf = 0, was = 0, drew = 0, slow = 0;
  function loop() { if (!raf) { was = 0; raf = requestAnimationFrame(tick); } }
  function tick(now) {
    raf = 0; if (!A.on() || document.hidden || !S.ready) return; const dt = was ? Math.min(0.1, (now - was) / 1000) : 0.016, m = S.map; const real = was ? now - was : 16; was = now; let busy = false;
    if (S.play && S.hs.length) { S.x = Math.min(S.hs.length - 1, S.x + dt * 1.5 * O.speed); S.to = S.x; $('m3range').value = S.x; if (S.x >= S.hs.length - 1) stop(); busy = true; moved(now); }
    else if (Math.abs(S.to - S.x) > 0.002) { S.x += (S.to - S.x) * (calm() ? 1 : 1 - Math.exp(-dt * 10)); if (Math.abs(S.to - S.x) <= 0.002) S.x = S.to; if (document.activeElement !== $('m3range') || S.x === S.to) $('m3range').value = S.x; busy = true; moved(now, S.x === S.to); }
    if (S.orbit && !m.isEasing()) { m.setBearing(m.getBearing() + dt * 5); busy = true; }
    if (S.hold) { const k = S.hold, s = dt; if (k === 'in' || k === 'out') m.setZoom(m.getZoom() + (k === 'in' ? 1.3 : -1.3) * s); if (k === 'left' || k === 'right') m.setBearing(m.getBearing() + (k === 'left' ? -48 : 48) * s); if (k === 'up' || k === 'down') m.setPitch(clamp(m.getPitch() + (k === 'up' ? -26 : 26) * s, 0, 85)); busy = true; }
    probe(now);
    const still = calm(), seats = O.lifts && lifts3.runs.length && m.getZoom() > 12.7, sky = O.sky && S.mode === 'hour' && S.q > 0, fall = S.mode === 'hour' && O.flakes && Math.max(L.rate, L.wet) > 0.02, alive = !still && (seats || sky || fall);
    if (alive) { lifts3.v += dt; S.wx = (S.wx || 0) + dt * L.wx * 0.02; S.wy = (S.wy || 0) + dt * L.wy * 0.02; const gap = S.q === 0 ? 90 : S.q === 1 || phone() ? 30 : 14; if (now - drew >= gap) { drew = now; m.triggerRepaint(); } }
    // too slow for this device: fewer pixels first, then a calmer sky
    if ((alive || busy) && S.shown && !window.__m3hold) { slow = real > 48 ? slow + 1 : Math.max(0, slow - 0.5); if (slow > 40 && S.q > 0) { S.q--; slow = 0; m.setPixelRatio(S.q === 1 ? Math.min(1.25, devicePixelRatio || 1) : 1); } }
    raf = requestAnimationFrame(tick);
  }
  let chip = 0;
  function moved(now, end) { cursor(); read(); if (end || now - lastPaint > (S.q > 1 && !phone() ? 24 : 55)) paint(); if (end || now - chip > 180) { chip = now; pills(); showProbe(); } }
  window.__m3shade = shade;
  return { open, hours, ground: () => { if (S.ready) groundSnow(); }, close: () => { stop(); document.body.classList.remove('m3full'); } };
};
