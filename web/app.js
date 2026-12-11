/* Orbit Watch — real-time debris map, live search, safety checks, research results. EN / KO. */
{
const $ = s => document.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const RE = 6371, MU = 398600.4418, MIN_PER_DAY = 1440, DEG = 180 / Math.PI;
const CLS = { LEO: '#ec5f55', SSO: '#3fb58a', MEO: '#2f9be0', GEO: '#c48d1c', HEO: '#a979f0' };
const METH = { sgp4: '#c48d1c', ekf: '#2f9be0', ukf: '#3fb58a', kf: '#ec5f55' };
const RESM = { 'SGP4 (raw)': ['#c48d1c', 'SGP4', 'SGP4(원래)'], 'SGP4 + gradient boosting': ['#3fb58a', 'SGP4 + gradient boosting', 'SGP4 + 그래디언트 부스팅'],
  'SGP4 + GRU': ['#a979f0', 'SGP4 + GRU', 'SGP4 + GRU'], 'SGP4 + Transformer': ['#ec5f55', 'SGP4 + Transformer', 'SGP4 + Transformer'], 'EKF (raw)': ['#2f9be0', 'EKF', 'EKF(원래)'] };
const PRESETS = [['ISS', '25544'], ['Hubble', '20580'], ['Tiangong', '48274'], ['korea', 'KOMPSAT,KOREASAT,CHEOLLIAN,NEXTSAT,ANASIS']];
const EVENTS = [[2007, 'ins.ev2007'], [2009, 'ins.ev2009'], [2021, 'ins.ev2021']];
const LOCS = [{ key: 'jeju', en: 'Jeju', ko: '제주', lat: 33.4996, lon: 126.5312 }, { key: 'seoul', en: 'Seoul', ko: '서울', lat: 37.5665, lon: 126.978 },
  { key: 'busan', en: 'Busan', ko: '부산', lat: 35.1796, lon: 129.0756 }];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const jdOf = ms => ms / 864e5 + 2440587.5, msOf = jd => (jd - 2440587.5) * 864e5;
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage off */ } } };

/* ---------- language ---------- */
let lang = store.get('ow.lang', (navigator.language || '').startsWith('ko') ? 'ko' : 'en');
const t = (k, ...a) => { const v = I18N[lang][k] ?? I18N.en[k]; return typeof v === 'function' ? v(...a) : (v ?? k); };
const sp = () => lang === 'ko' ? '' : ' ';
const fmtKm = x => !isFinite(x) ? '—' : x < 1 ? x.toFixed(2) : x < 100 ? x.toFixed(1) : Math.round(x).toLocaleString('en');
const sup = e => [...e].map(c => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)]).join('');
const fmtPc = p => p > 0 ? p.toExponential(1).replace(/e\+?(-?\d+)/, (_, e) => '×10' + sup(e)) : '0';
const pad = n => String(n).padStart(2, '0');
const fmtUTC = ms => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`; };
const span = ms => { const s = Math.abs(ms) / 1000, d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), u = k => sp() + t('u.' + k);
  return d ? `${d}${u('d')} ${h}${u('h')}` : h ? `${h}${u('h')} ${m}${u('min')}` : `${m}${u('min')} ${Math.floor(s % 60)}${u('s')}`; };
const fmtDur = ms => ms >= 0 ? t('dur.in', span(ms)) : t('dur.ago', span(ms));
const fmtDv = v => v < 0.1 ? `${(v * 100).toFixed(1)} cm/s` : `${v.toFixed(2)} m/s`;
const msg = k => { const el = $('#loadmsg'); if (el) el.textContent = k; };

const st = { live: true, objs: [], t: Date.now(), speed: 1, sel: -1, hidden: new Set(), conj: [], pair: null, pairT: 0, exag: 10, dragging: false,
  watch: new Set(store.get('ow.watch', [])), thr: store.get('ow.thr', 25), alerted: new Set(), alerts: [], yearCut: 9999, mode: { target: -1, days: 1 }, obs: store.get('ow.obs', { key: 'jeju', lat: 33.4996, lon: 126.5312 }), over: null };
let D = null, F = {}, project = [], decay = new Map();

/* ---------- catalogue ---------- */
function makeObj(id, name, l1, l2, cls) {
  const s = satellite.twoline2satrec(l1, l2);
  if (!s || s.error) return null;
  const n = s.no / 60, a = Math.cbrt(MU / (n * n)), e = s.ecco, yy = parseInt(l1.slice(9, 11), 10);
  const o = { id, name: name || `NORAD ${id}`, l1, l2, s, epoch: msOf(s.jdsatepoch), a, e, inc: s.inclo * DEG, desig: l1.slice(9, 17).trim(),
    year: isNaN(yy) ? null : yy < 57 ? 2000 + yy : 1900 + yy, peri: a * (1 - e) - RE, apo: a * (1 + e) - RE, period: 2 * Math.PI / s.no, ok: true, r: null, v: null };
  o.cls = cls || classify(o);
  return o;
}
function classify(o) {   // same rules as src/debris/data.py
  if (o.e > 0.25) return 'HEO';
  if (o.period >= 1300 && o.period <= 1600 && o.e < 0.1) return 'GEO';
  if (o.a - RE > 2000) return 'MEO';
  if (o.inc >= 96 && o.inc <= 102.5 && o.a - RE < 1000) return 'SSO';
  return 'LEO';
}
function parseTLE(text) {
  const L = text.split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim()), out = [];
  for (let i = 0; i < L.length; i++) {
    if (L[i].startsWith('1 ') && L[i + 1]?.startsWith('2 ')) { out.push(['', L[i], L[i + 1]]); i++; }
    else if (L[i + 1]?.startsWith('1 ') && L[i + 2]?.startsWith('2 ')) { out.push([L[i].replace(/^0 /, '').trim(), L[i + 1], L[i + 2]]); i += 2; }
  }
  const seen = new Set(), objs = [];
  for (const [nm, l1, l2] of out.slice(0, 20000)) {
    const id = parseInt(l1.slice(2, 7), 10);
    if (seen.has(id)) continue; seen.add(id);
    const o = makeObj(id, nm, l1, l2); if (o) objs.push(o);
  }
  return objs;
}
const visible = o => !st.hidden.has(o.cls) && (!o.year || o.year <= st.yearCut);

/* ---------- physics ---------- */
function prop(o, ms) {
  const r = satellite.sgp4(o.s, (jdOf(ms) - o.s.jdsatepoch) * MIN_PER_DAY);
  return r && r.position && isFinite(r.position.x) ? r : null;
}
const toV = (p, v = new THREE.Vector3()) => v.set(p.x / RE, p.z / RE, -p.y / RE);   // TEME -> scene (Earth radii)
function sunECI(ms) {
  const n = jdOf(ms) - 2451545, L = (280.46 + 0.9856474 * n) % 360, g = (357.528 + 0.9856003 * n) / DEG;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) / DEG, eps = (23.439 - 4e-7 * n) / DEG;
  return { x: Math.cos(lam), y: Math.cos(eps) * Math.sin(lam), z: Math.sin(eps) * Math.sin(lam) };
}
const sunDir = ms => { const s = sunECI(ms); return new THREE.Vector3(s.x, s.z, -s.y).normalize(); };
function rtnBasis(r, v) {
  const R = [r.x, r.y, r.z], V = [v.x, v.y, v.z], nr = Math.hypot(...R), Ru = R.map(x => x / nr);
  const H = [R[1] * V[2] - R[2] * V[1], R[2] * V[0] - R[0] * V[2], R[0] * V[1] - R[1] * V[0]], nh = Math.hypot(...H), N = H.map(x => x / nh);
  return [Ru, [N[1] * Ru[2] - N[2] * Ru[1], N[2] * Ru[0] - N[0] * Ru[2], N[0] * Ru[1] - N[1] * Ru[0]], N];
}
function sigmaRTN(cls, ageDays) {   // backtest σ(age) = a + b·age per RTN component (results/sigma.csv)
  const rows = D.sigma.filter(r => r.orbit_class === cls), use = rows.length ? rows : D.sigma;
  return ['eR', 'eT', 'eN'].map(c => { const rr = use.filter(r => r.comp === c); return rr.reduce((s, r) => s + r.a + r.b * Math.max(ageDays, 0), 0) / rr.length; });
}
const sigmaEff = (cls, age) => Math.max(Math.hypot(...sigmaRTN(cls, age)) / Math.sqrt(3), 0.5);
const pcIso = (d, s, hbr = 0.01) => hbr * hbr / (2 * s * s) * Math.exp(-d * d / (2 * s * s));
const riskOf = (pc, d) => pc > 1e-4 || d < 0.2 ? 'HIGH' : pc > 1e-6 || d < 1 ? 'MEDIUM' : 'LOW';

/* ---------- scene ---------- */
const host = $('#globe'), hud = $('.hud');
let renderer;
try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
catch (e) { host.insertAdjacentHTML('beforeend', '<p class="empty" style="padding-top:40vh">WebGL is not available in this browser.</p>'); }
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(45, 1, 0.0005, 3000);
cam.position.set(0, 6, 40);
let ctl = null;
if (renderer) {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.prepend(renderer.domElement);
  ctl = new THREE.OrbitControls(cam, renderer.domElement);
  Object.assign(ctl, { enableDamping: true, dampingFactor: .07, minDistance: 1.02, maxDistance: 60, rotateSpeed: .5, zoomSpeed: .9, enablePan: false, autoRotateSpeed: .35 });
}
const pUni = { t: { value: 0 }, px: { value: 1 } };
const ro = new ResizeObserver(() => {
  if (!renderer) return; const cv = renderer.domElement, w = cv.clientWidth, h = cv.clientHeight; if (!w) return;
  renderer.setSize(w, h, false); cam.aspect = w / h;
  if (w > 900) cam.setViewOffset(w, h, -w * 0.1, 0, w, h); else cam.clearViewOffset();
  cam.updateProjectionMatrix(); pUni.px.value = renderer.getPixelRatio();
});
const earthG = new THREE.Group(); scene.add(earthG);
const earthMat = new THREE.MeshPhongMaterial({ color: 0x223355, specular: 0x1d2c44, shininess: 16, bumpScale: 0.004 });
earthG.add(new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), earthMat));
const glowV = 'varying vec3 vN;void main(){vN=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.1, 96, 64), new THREE.ShaderMaterial({ vertexShader: glowV,
  fragmentShader: 'varying vec3 vN;void main(){float i=pow(max(0.6-dot(vN,vec3(0.,0.,1.)),0.),2.6);gl_FragColor=vec4(0.32,0.62,1.,1.)*i*0.9;}',
  side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false })));
scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.004, 96, 64), new THREE.ShaderMaterial({ vertexShader: glowV,
  fragmentShader: 'varying vec3 vN;void main(){float i=pow(1.-max(dot(vN,vec3(0.,0.,1.)),0.),4.);gl_FragColor=vec4(0.45,0.72,1.,1.)*i*.55;}',
  blending: THREE.AdditiveBlending, transparent: true, depthWrite: false })));
const sun = new THREE.DirectionalLight(0xfff4e6, 1.7); scene.add(sun);
scene.add(new THREE.AmbientLight(0x3a4a6a, 0.42));
const starU = { t: { value: 0 } };
{ const n = 2500, p = new Float32Array(n * 3), a = new Float32Array(n);
  for (let i = 0; i < n; i++) { const u = Math.random() * 2 - 1, th = Math.random() * 6.283, r = 400 + Math.random() * 400, q = Math.sqrt(1 - u * u);
    p.set([r * q * Math.cos(th), r * u, r * q * Math.sin(th)], i * 3); a[i] = Math.random() * 6.283; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('ph', new THREE.BufferAttribute(a, 1));
  scene.add(new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: starU, transparent: true, depthWrite: false,
    vertexShader: 'attribute float ph;uniform float t;varying float b;void main(){b=.55+.45*sin(t*1.3+ph*7.);gl_PointSize=1.6+b;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying float b;void main(){float d=length(gl_PointCoord-.5);if(d>.5)discard;gl_FragColor=vec4(vec3(.85,.9,1.),(1.-d*2.)*b*.8);}' }))); }

const pMat = new THREE.ShaderMaterial({ uniforms: pUni, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: `attribute float sz;attribute float fl;attribute vec3 col;uniform float t;uniform float px;varying vec3 vC;
    void main(){vC=col;vec4 mv=modelViewMatrix*vec4(position,1.);float s=sz*(1.+fl*(.7+.5*sin(t*5.)));
    gl_PointSize=sz<=0.?0.:clamp(s*px*42./-mv.z,2.5*px,22.*px);gl_Position=projectionMatrix*mv;}`,
  fragmentShader: `varying vec3 vC;void main(){float r=length(gl_PointCoord-.5);if(r>.5)discard;
    float a=pow(1.-r*2.,1.6);float core=smoothstep(.2,0.,r);gl_FragColor=vec4(mix(vC,vec3(1.),core*.7),a);}` });
let pts = null;
function buildPoints() {
  if (pts) { scene.remove(pts); pts.geometry.dispose(); }
  const n = st.objs.length, g = new THREE.BufferGeometry(), col = new Float32Array(n * 3), c = new THREE.Color();
  st.objs.forEach((o, i) => { c.set(CLS[o.cls] || '#ccc'); col.set([c.r, c.g, c.b], i * 3); });
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('col', new THREE.BufferAttribute(col, 3));
  g.setAttribute('sz', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
  g.setAttribute('fl', new THREE.BufferAttribute(new Float32Array(n), 1));
  pts = new THREE.Points(g, pMat); pts.frustumCulled = false; scene.add(pts);
  updatePositions(true);
}
let rr = 0;
function updatePositions(all) {
  if (!pts) return;
  const P = pts.geometry.attributes.position, S = pts.geometry.attributes.sz, Fl = pts.geometry.attributes.fl, n = st.objs.length;
  const chunk = all || n <= 4000 ? n : 4000, v = new THREE.Vector3(), base = n > 2000 ? 0.75 : 1;
  for (let k = 0; k < chunk; k++) {
    const i = (rr + k) % n, o = st.objs[i], r = prop(o, st.t);
    o.ok = !!r;
    if (r) { o.r = r.position; o.v = r.velocity; toV(r.position, v); P.setXYZ(i, v.x, v.y, v.z); }
    const flag = i === st.sel || (st.pair && (i === st.pair[0] || i === st.pair[1]));
    S.setX(i, !r || !visible(o) ? 0 : flag ? 1.6 : st.watch.has(o.id) ? 1.3 : base); Fl.setX(i, flag ? 1 : 0);
  }
  rr = (rr + chunk) % Math.max(n, 1);
  P.needsUpdate = S.needsUpdate = Fl.needsUpdate = true;
}

// selection visuals: fading orbit tail, uncertainty ellipsoid, reticle, forecast ghosts
const tailMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { c: { value: new THREE.Color() } },
  vertexShader: 'attribute float a;varying float vA;void main(){vA=a;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: 'uniform vec3 c;varying float vA;void main(){gl_FragColor=vec4(c,vA);}' });
const TAIL = 360, tailGeo = new THREE.BufferGeometry();
tailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TAIL * 3), 3));
tailGeo.setAttribute('a', new THREE.BufferAttribute(new Float32Array(TAIL), 1));
const tail = new THREE.Line(tailGeo, tailMat); tail.frustumCulled = false; tail.visible = false; scene.add(tail);
const ellG = new THREE.Group(); ellG.visible = false; scene.add(ellG);
ellG.add(new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.MeshBasicMaterial({ color: 0x7fd0ff, transparent: true, opacity: .16, depthWrite: false })));
ellG.add(new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), new THREE.MeshBasicMaterial({ color: 0x7fd0ff, wireframe: true, transparent: true, opacity: .35, depthWrite: false })));
const ring = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  x.strokeStyle = '#fff'; x.lineWidth = 5; x.beginPath(); x.arc(64, 64, 52, 0, 6.283); x.stroke();
  x.lineWidth = 3; [[64, 2, 64, 20], [64, 108, 64, 126], [2, 64, 20, 64], [108, 64, 126, 64]].forEach(([a, b, cc, d]) => { x.beginPath(); x.moveTo(a, b); x.lineTo(cc, d); x.stroke(); });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false, color: 0x7fd0ff }));
  s.visible = false; scene.add(s); return s; })();
const ghostGeo = new THREE.BufferGeometry();
ghostGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
ghostGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array([.18, .61, .88, .25, .71, .54]), 3));
const ghosts = new THREE.Points(ghostGeo, new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, vertexColors: true, transparent: true, depthTest: false }));
const ghostLines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3)),
  new THREE.LineBasicMaterial({ color: 0x9fb3d9, transparent: true, opacity: .7, depthTest: false }));
ghosts.visible = ghostLines.visible = false; ghosts.frustumCulled = ghostLines.frustumCulled = false; scene.add(ghosts, ghostLines);
const pairLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
  new THREE.LineBasicMaterial({ color: 0xff4d4d, transparent: true, opacity: .9, depthTest: false }));
pairLine.visible = false; scene.add(pairLine);
const shells = new THREE.Group(); scene.add(shells);
const pinGeo = new THREE.BufferGeometry(); pinGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
const pin = new THREE.Points(pinGeo, new THREE.PointsMaterial({ color: 0xffd36b, size: 11, sizeAttenuation: false, transparent: true }));
earthG.add(pin);
const losLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0x7dffb2, transparent: true, opacity: .85 }));
losLine.visible = false; scene.add(losLine);
function setPin() {   // Earth-fixed position inside the rotating Earth group
  const la = st.obs.lat / DEG, lo = st.obs.lon / DEG, r = 1.002;
  pinGeo.attributes.position.setXYZ(0, r * Math.cos(la) * Math.cos(lo), r * Math.sin(la), -r * Math.cos(la) * Math.sin(lo)); pinGeo.attributes.position.needsUpdate = true;
}
const lbls = [0, 1].map(() => { const d = document.createElement('div'); d.className = 'lbl hide'; host.appendChild(d); return d; });

let lastTail = -1e18;
function ghostOffsets(o) {   // EKF/UKF forecast as RTN offsets from SGP4, interpolated (scripts/export_forecasts.py)
  const f = F[o.id]; if (!f || Math.abs(f.jd0 - o.s.jdsatepoch) > 1e-3) return null;   // forecasts belong to the exported TLE only
  const hrs = (st.t - msOf(f.jd0)) / 36e5, k = hrs / f.step_h, out = { hrs };
  for (const m of ['ekf', 'ukf']) {
    const a = f[m]; if (!a || k < 0 || k > a.length - 1) { out[m] = null; continue; }
    const i = Math.min(Math.floor(k), a.length - 2), w = k - i;
    out[m] = a[i].map((x, j) => x + (a[i + 1][j] - x) * w);
  }
  return out;
}
function updateSelection() {
  const o = st.objs[st.sel], v = new THREE.Vector3();
  const on = o && o.ok && visible(o);
  ring.visible = !!on; tail.visible = !!on && $('#optOrbit').checked; ellG.visible = !!on && $('#optUnc').checked;
  ghosts.visible = ghostLines.visible = false; losLine.visible = false;
  if (!on) return;
  toV(o.r, v);
  const dist = cam.position.distanceTo(v);
  ring.position.copy(v); ring.scale.setScalar(dist * 0.05 * (1 + (reduce ? 0 : 0.12 * Math.sin(performance.now() / 260))));
  if (Math.abs(st.t - lastTail) > o.period * 60000 / 400) {
    lastTail = st.t;
    const P = tailGeo.attributes.position, A = tailGeo.attributes.a, w = new THREE.Vector3();
    for (let k = 0; k < TAIL; k++) {
      const f = k / (TAIL - 1), r = prop(o, st.t - (1 - f) * o.period * 60000 * 0.995);
      if (r) { toV(r.position, w); P.setXYZ(k, w.x, w.y, w.z); }
      A.setX(k, 0.04 + 0.9 * f ** 1.8);
    }
    P.needsUpdate = A.needsUpdate = true; tailMat.uniforms.c.value.set(CLS[o.cls]);
  }
  const age = (st.t - o.epoch) / 864e5, [sR, sT, sN] = sigmaRTN(o.cls, age);
  const R = toV(o.r, new THREE.Vector3()).normalize(), Vv = toV(o.v, new THREE.Vector3());
  const N = new THREE.Vector3().crossVectors(R, Vv).normalize(), T = new THREE.Vector3().crossVectors(N, R);
  ellG.position.copy(v); ellG.setRotationFromMatrix(new THREE.Matrix4().makeBasis(R, T, N));
  ellG.scale.set(sR, sT, sN).multiplyScalar(st.exag / RE);
  const lk = look(o, st.t);
  losLine.visible = !!lk && lk.el > 0;
  if (losLine.visible) { const p = new THREE.Vector3(); earthG.updateMatrixWorld(true); p.fromBufferAttribute(pinGeo.attributes.position, 0).applyMatrix4(pin.matrixWorld); losLine.geometry.setFromPoints([p, v]); }
  const g = $('#optGhost').checked && ghostOffsets(o);
  if (g && (g.ekf || g.ukf)) {
    const B = rtnBasis(o.r, o.v), P = ghostGeo.attributes.position, Lp = ghostLines.geometry.attributes.position, w = new THREE.Vector3();
    ['ekf', 'ukf'].forEach((m, j) => {
      const d = g[m] || [0, 0, 0], km = { x: o.r.x, y: o.r.y, z: o.r.z };
      ['x', 'y', 'z'].forEach((ax, q) => km[ax] += st.exag * (B[0][q] * d[0] + B[1][q] * d[1] + B[2][q] * d[2]));
      toV(km, w); P.setXYZ(j, w.x, w.y, w.z); Lp.setXYZ(j * 2, v.x, v.y, v.z); Lp.setXYZ(j * 2 + 1, w.x, w.y, w.z);
    });
    P.needsUpdate = Lp.needsUpdate = true; ghosts.visible = ghostLines.visible = true;
  }
}
function rayHitsEarth(v) {
  const d = v.clone().sub(cam.position), L = d.length(); d.normalize();
  const b = cam.position.dot(d), c = cam.position.lengthSq() - 1, disc = b * b - c;
  if (disc < 0) return false; const s = -b - Math.sqrt(disc); return s > 0 && s < L;
}
function place(lbl, o, text) {
  if (!o || !o.ok || !visible(o)) { lbl.classList.add('hide'); return; }
  const v = toV(o.r, new THREE.Vector3()), p = v.clone().project(cam);
  if (p.z > 1 || rayHitsEarth(v)) { lbl.classList.add('hide'); return; }
  lbl.textContent = text; lbl.classList.remove('hide');
  const cv = renderer.domElement, px = (p.x + 1) / 2 * cv.clientWidth;
  lbl.style.transform = px > cv.clientWidth - 200 ? 'translate(calc(-100% - 14px),-50%)' : '';
  lbl.style.left = cv.offsetLeft + px + 'px'; lbl.style.top = cv.offsetTop + (1 - p.y) / 2 * cv.clientHeight + 'px';
}

/* ---------- camera ---------- */
let tween = null;
function flyTo(pos, target, ms = 1600) {
  if (!ctl) return;
  if (reduce) { cam.position.copy(pos); ctl.target.copy(target); return; }
  tween = { p0: cam.position.clone(), t0: ctl.target.clone(), p1: pos, t1: target, s: performance.now(), ms };
}
const ease = x => x < .5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
const ray = new THREE.Raycaster(); let down = null;
host.addEventListener('pointerdown', e => down = [e.clientX, e.clientY]);
host.addEventListener('pointerup', e => {
  if (!down || !pts || !renderer || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  const b = renderer.domElement.getBoundingClientRect(), m = new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, -(e.clientY - b.top) / b.height * 2 + 1);
  ray.setFromCamera(m, cam); ray.params.Points.threshold = cam.position.distanceTo(ctl.target) * 0.012 + 0.002;
  const hit = ray.intersectObject(pts).filter(h => visible(st.objs[h.index]) && st.objs[h.index].ok && !rayHitsEarth(h.point)).sort((a, c) => a.distanceToRay - c.distanceToRay)[0];
  if (hit) select(hit.index, true);
});
function select(i, fromGlobe) {
  st.sel = i; st.pair = null; lastTail = -1e18; pairLine.visible = false; lbls[1].classList.add('hide');
  renderObj(); tab('pObj'); updatePositions(true); renderCat();
  const o = st.objs[i];
  if (o?.ok && !fromGlobe) { const v = toV(o.r, new THREE.Vector3()); flyTo(v.clone().multiplyScalar(1 + Math.max(1.6, v.length() * .9) / v.length()), new THREE.Vector3()); }
}
function zoomTo(i) {
  const o = st.objs[i]; if (!o?.ok) return;
  const v = toV(o.r, new THREE.Vector3());
  flyTo(v.clone().add(v.clone().normalize().multiplyScalar(.05)).add(new THREE.Vector3(.02, .03, 0)), v.clone(), 1800);
  st.follow = i;
}
function focusPair(i, j, tca) {
  st.sel = -1; ring.visible = tail.visible = ellG.visible = false;
  st.pair = [i, j]; st.pairT = tca; setSpeed(1); st.live = false; st.t = tca - 75e3; updatePositions(true);
  const a = toV(st.objs[i].r, new THREE.Vector3()), b = toV(st.objs[j].r, new THREE.Vector3()), mid = a.clone().add(b).multiplyScalar(.5);
  flyTo(mid.clone().add(mid.clone().normalize().multiplyScalar(.45)).add(new THREE.Vector3(0, .12, 0)), mid, 2000);
  renderPair();
}

/* ---------- panels ---------- */
function tab(id) { $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.p === id)); $$('.pane').forEach(p => p.classList.toggle('on', p.id === id)); }
$$('.tabs button').forEach(b => b.onclick = () => tab(b.dataset.p));
const clsTag = c => `<span class="tag" style="color:${CLS[c]}">${c}</span>`;

function renderObj() {
  if (st.pair) return renderPair();
  const o = st.objs[st.sel], el = $('#pObj');
  if (!o) {
    const counts = Object.keys(CLS).map(c => [c, st.objs.filter(x => x.cls === c).length]).filter(x => x[1]);
    el.innerHTML = `<div class="empty"><svg viewBox="0 0 80 80" fill="none" stroke="#7fd0ff" stroke-width="1.5"><circle cx="40" cy="40" r="14"/><ellipse cx="40" cy="40" rx="34" ry="12" transform="rotate(-20 40 40)"/><circle cx="70" cy="30" r="3" fill="#ff4d4d" stroke="none"/></svg>${t('obj.empty')}</div>
      <h3>${t('obj.inView')}</h3><div class="list">${counts.map(([c, n]) => `<div class="item"><div class="row"><b>${clsTag(c)}${t('cls.' + c)}</b><small>${n}</small></div></div>`).join('')}</div>`;
    return;
  }
  const age = (st.t - o.epoch) / 864e5, s = sigmaRTN(o.cls, age), dk = decay.get(o.id), f = F[o.id] && Math.abs(F[o.id].jd0 - o.s.jdsatepoch) < 1e-3;
  const near = st.conj.filter(c => c.i === st.sel || c.j === st.sel).slice(0, 4);
  el.innerHTML = `<p class="obj-title">${esc(o.name)}</p>
    <p style="margin:4px 0 0">${clsTag(o.cls)}<small style="color:var(--mute)">NORAD ${o.id} · ${t('cls.' + o.cls)}</small></p>
    <div class="btnrow"><button class="btn ghost${st.watch.has(o.id) ? ' on' : ''}" id="bWatch">${st.watch.has(o.id) ? t('obj.watching') : t('obj.watch')}</button>
      <button class="btn" id="bSafe">${t('obj.safe')}</button><button class="btn ghost" id="bZoom">${t('obj.zoom')}</button></div>
    <dl class="kv">
      <dt>${t('obj.alt')}</dt><dd id="oAlt">—</dd><dt>${t('obj.spd')}</dt><dd id="oSpd">—</dd><dt>${t('obj.sub')}</dt><dd id="oLL">—</dd>
      <dt>${t('obj.pa')}</dt><dd>${fmtKm(o.peri)} / ${fmtKm(o.apo)} km</dd><dt>${t('obj.inc')}</dt><dd>${o.inc.toFixed(2)}°</dd>
      <dt>${t('obj.per')}</dt><dd>${o.period.toFixed(1)} min</dd><dt>${t('obj.ecc')}</dt><dd>${o.e.toFixed(5)}</dd>
      ${o.year ? `<dt>${t('obj.launch')}</dt><dd>${o.year} (${esc(o.desig)})</dd>` : ''}
      ${dk ? `<dt>${t('obj.decay')}</dt><dd>${dk.da_dt_km_per_year.toFixed(1)} ${t('obj.decayU')}</dd>` : ''}
      <dt>${t('obj.epoch')}</dt><dd>${fmtUTC(o.epoch).slice(0, 16)}</dd><dt>${t('obj.age')}</dt><dd>${age.toFixed(1)}${sp()}${t('u.d')}</dd>
      <dt>${t('obj.sig')}</dt><dd>${s.map(fmtKm).join(' / ')} km</dd>
    </dl>
    ${age > 7 ? `<p class="note warn">${t('obj.old', age.toFixed(0), fmtKm(s[1]))}</p>` : `<p class="note">${t('obj.ellNote', st.exag)}</p>`}
    <div id="mapWrap" ${$('#optMap').checked ? '' : 'hidden'}><h3 style="margin-top:16px">${t('obj.map')}</h3><div class="map"><canvas id="map"></canvas></div><p class="hint" style="margin-top:2px">${t('obj.mapCap')}</p></div>
    <div id="passBox"></div>
    <h3 style="margin-top:16px">${t('gh.title')}</h3>
    ${f ? `<div id="ghBox"></div><div class="ghostkey"><span><i style="background:#c48d1c"></i>SGP4</span><span><i style="background:#2f9be0"></i>EKF</span><span><i style="background:#3fb58a"></i>UKF</span></div><p class="hint">${t('gh.key', st.exag)}</p>` : `<p class="hint">${t('gh.none')}</p>`}
    <h3 style="margin-top:16px">${t('obj.near')}</h3>
    ${near.length ? `<div class="list">${near.map(conjItem).join('')}</div>` : `<p class="hint">${t('obj.noNear')}</p>`}`;
  $('#bWatch').onclick = () => { st.watch.has(o.id) ? st.watch.delete(o.id) : st.watch.add(o.id); store.set('ow.watch', [...st.watch]); renderObj(); renderWatch(); updatePositions(true); };
  $('#bSafe').onclick = () => { st.mode = { target: st.sel, days: 7 }; tab('pRisk'); screen(); };
  $('#bZoom').onclick = () => zoomTo(st.sel);
  bindConj(el); liveObj(true); mapDirty = true; renderPassBox();
}
let ghostState = '';
function liveObj(force) {
  const o = st.objs[st.sel]; if (!o || !o.r || !$('#oAlt')) return;
  const g = satellite.eciToGeodetic(o.r, satellite.gstime(new Date(st.t)));
  $('#oAlt').textContent = fmtKm(Math.hypot(o.r.x, o.r.y, o.r.z) - RE) + ' km';
  $('#oSpd').textContent = Math.hypot(o.v.x, o.v.y, o.v.z).toFixed(3) + ' km/s';
  $('#oLL').textContent = `${(g.latitude * DEG).toFixed(2)}°, ${satellite.degreesLong(g.longitude).toFixed(2)}°`;
  const box = $('#ghBox'); if (!box) return;
  const go = ghostOffsets(o), inWin = go && (go.ekf || go.ukf);
  if (inWin) {
    const row = (m, d) => d ? `<tr><td>${m}</td><td class="n">${d.map(x => x.toFixed(2)).join(' / ')} km</td></tr>` : '';
    box.innerHTML = `<p class="hint">${t('gh.inWin', go.hrs.toFixed(0))}</p><table class="dv"><tbody>${row('EKF', go.ekf)}${row('UKF', go.ukf)}</tbody></table>`;
    ghostState = 'in';
  } else if (force || ghostState !== 'out') {
    box.innerHTML = `<p class="hint">${t('gh.outWin')}</p><button class="btn ghost" id="bJump">${t('gh.jump')}</button>`;
    $('#bJump').onclick = () => { const f = F[o.id]; setSpeed(1); st.live = false; st.t = msOf(f.jd0) + 2 * 864e5; updatePositions(true); zoomTo(st.sel); };
    ghostState = 'out';
  }
}
function renderPair() {
  const [i, j] = st.pair, a = st.objs[i], b = st.objs[j], tca = st.pairT, c = st.conj.find(x => x.i === i && x.j === j && Math.abs(x.tca - tca) < 6e4);
  const miss = c ? c.miss : null, sig = c ? c.sig : null;
  const tgtSel = store.get('ow.dvTarget', '3s');
  let dv = '';
  if (miss !== null) {
    const target = tgtSel === '3s' ? 3 * sig : +tgtSel, n = 2 * Math.PI / (a.period * 60);
    const leads = [[a.period * 60, t('dv.orbit')], [6 * 3600, `6${sp()}${t('u.h')}`], [12 * 3600, `12${sp()}${t('u.h')}`], [24 * 3600, `24${sp()}${t('u.h')}`]];
    const need = Math.sqrt(Math.max(target * target - miss * miss, 0));
    const Dk = s => Math.hypot(2 * (1 - Math.cos(n * s)), 4 * Math.sin(n * s) - 3 * n * s) / n;   // km per (km/s)
    dv = `<h3 style="margin-top:16px">${t('dv.title')}</h3>
      <div class="row2" style="align-items:center"><span style="color:var(--mute);font-size:14px">${t('dv.target')}</span><select id="dvT" style="width:auto">${[['1', '1 km'], ['5', '5 km'], ['3s', `3σ (${fmtKm(3 * sig)} km)`]].map(([v, l]) => `<option value="${v}"${v === tgtSel ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      ${need ? `<table class="dv"><thead><tr><th>${t('dv.lead')}</th><th class="n">${t('dv.dv')}</th></tr></thead><tbody>${leads.map(([s, l]) => `<tr><td>${l}</td><td class="n">${fmtDv(need / Dk(s) * 1000)}</td></tr>`).join('')}</tbody></table>` : `<p class="hint">${t('dv.none')}</p>`}
      <p class="hint">${t('dv.note')}</p>`;
  }
  $('#pObj').innerHTML = `<p class="obj-title">${t('pair.title')}</p>
    <p class="hint" style="margin-top:4px">${t('pair.sub', fmtUTC(tca))}</p>
    <div class="list">${[a, b].map((o, k) => `<button class="item" data-sel="${[i, j][k]}"><div class="row"><b>${esc(o.name)}</b>${clsTag(o.cls)}</div><small>NORAD ${o.id} · ${t('pair.age', ((tca - o.epoch) / 864e5).toFixed(1))}</small></button>`).join('')}</div>
    ${c ? `<dl class="kv"><dt>${t('pair.miss')}</dt><dd>${fmtKm(c.miss)} km</dd><dt>${t('pair.v')}</dt><dd>${c.vrel.toFixed(2)} km/s</dd><dt>${t('pair.sig')}</dt><dd>${fmtKm(c.sig)} km</dd><dt>${t('pair.pc')}</dt><dd>${fmtPc(c.pc)}</dd></dl>` : ''}
    <p class="note">${t('pair.line')}</p>${dv}`;
  $$('#pObj [data-sel]').forEach(bt => bt.onclick = () => select(+bt.dataset.sel));
  const s = $('#dvT'); if (s) s.onchange = () => { store.set('ow.dvTarget', s.value); renderPair(); };
  tab('pObj');
}
const conjItem = c => { const a = st.objs[c.i], b = st.objs[c.j];
  return `<button class="item" data-c="${c.i},${c.j},${c.tca}"><div class="row"><b>${esc(a.name)} × ${esc(b.name)}</b><span class="risk ${c.risk}">${t('risk.' + c.risk)}</span></div>
    <div class="row"><small>${fmtKm(c.miss)} km · ${c.vrel.toFixed(1)} km/s · Pc ${fmtPc(c.pc)}</small><small>${fmtDur(c.tca - Date.now())}</small></div></button>`; };
const bindConj = el => $$('[data-c]', el).forEach(b => b.onclick = () => { const [i, j, tt] = b.dataset.c.split(',').map(Number); focusPair(i, j, tt); });

/* ---------- ground-track map ---------- */
const mapImg = new Image(); mapImg.src = 'assets/earth_bluemarble.jpg';
let mapDirty = true;
function drawMap() {
  const cv = $('#map'), o = st.objs[st.sel]; if (!cv || !o || !o.r) return;
  const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(devicePixelRatio, 2); if (!W) return;
  if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
  const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (mapImg.complete && mapImg.naturalWidth) x.drawImage(mapImg, 0, 0, W, H); else { x.fillStyle = '#0b1a33'; x.fillRect(0, 0, W, H); }
  const gm = satellite.gstime(new Date(st.t)), s = sunECI(st.t), latS = Math.asin(s.z), lonS = Math.atan2(s.y, s.x) - gm;
  const gw = 120, gh = 60, sh = document.createElement('canvas'); sh.width = gw; sh.height = gh;
  const sx = sh.getContext('2d'), im = sx.createImageData(gw, gh);
  for (let r = 0; r < gh; r++) { const la = (90 - (r + .5) * 180 / gh) / DEG;
    for (let c = 0; c < gw; c++) { const lo = (-180 + (c + .5) * 360 / gw) / DEG, cz = Math.sin(la) * Math.sin(latS) + Math.cos(la) * Math.cos(latS) * Math.cos(lo - lonS);
      im.data[(r * gw + c) * 4 + 3] = cz < 0 ? Math.min(170, -cz * 900) : 0; } }
  sx.putImageData(im, 0, 0); x.imageSmoothingEnabled = true; x.drawImage(sh, 0, 0, W, H);
  const P = 120, path = k => { const r = prop(o, st.t + k * o.period * 6e4 / P); if (!r) return null;
    const g = satellite.eciToGeodetic(r.position, satellite.gstime(new Date(st.t + k * o.period * 6e4 / P)));
    return [(satellite.degreesLong(g.longitude) + 180) / 360 * W, (90 - g.latitude * DEG) / 180 * H]; };
  x.lineWidth = 1.6; x.strokeStyle = CLS[o.cls];
  [[-P, 0, []], [0, P, [4, 4]]].forEach(([a, b, dash]) => {
    x.setLineDash(dash); x.beginPath(); let prev = null;
    for (let k = a; k <= b; k++) { const p = path(k); if (!p) { prev = null; continue; }
      if (prev && Math.abs(p[0] - prev[0]) < W / 2) x.lineTo(p[0], p[1]); else x.moveTo(p[0], p[1]); prev = p; }
    x.stroke(); });
  x.setLineDash([]);
  const p = path(0); if (p) { x.fillStyle = '#fff'; x.beginPath(); x.arc(p[0], p[1], 4.5, 0, 6.283); x.fill(); x.strokeStyle = CLS[o.cls]; x.lineWidth = 2; x.stroke(); }
  const sxp = (lonS * DEG % 360 + 540) % 360 - 180;
  x.fillStyle = '#ffd36b'; x.beginPath(); x.arc((sxp + 180) / 360 * W, (90 - latS * DEG) / 180 * H, 5, 0, 6.283); x.fill();
}

/* ---------- CelesTrak straight from the visitor's browser (used when our server cannot reach it,
   e.g. a cloud host whose shared IP CelesTrak throttles). Cached 2 h per query, as CelesTrak asks. ---------- */
async function ctDirect(params) {
  const key = 'ow.ct.' + params, now = Date.now();
  const hit = store.get(key, null); if (hit && now - hit.t < 72e5) return hit.v;
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), 20000);
  try {
    const r = await fetch('https://celestrak.org/NORAD/elements/gp.php?' + params + '&FORMAT=tle', { signal: ac.signal });
    const v = r.ok ? await r.text() : '';
    const ok = /^1 /m.test(v); if (ok) store.set(key, { t: now, v });
    return ok ? v : '';                       // '' = answered but no data (e.g. "No GP data found")
  } finally { clearTimeout(to); }             // a thrown error = unreachable (network, CORS or page security policy)
}
async function ctTerms(q) {   // same rules as the server: digits -> CATNR, text -> NAME (partial match)
  const terms = q.split(',').map(x => x.trim()).filter(x => /^[A-Za-z0-9 \-_.()/+]{2,40}$/.test(x)).slice(0, 8);
  let out = '', fails = 0;
  for (const x of terms) { try { out += (await ctDirect((/^\d+$/.test(x) ? 'CATNR=' : 'NAME=') + encodeURIComponent(x))) + '\n'; } catch (e) { fails++; } }
  if (terms.length && fails === terms.length) throw new Error('unreachable');
  return out;
}

/* ---------- passes over the observer ---------- */
const locName = () => { const p = LOCS.find(l => l.key === st.obs.key); return p ? p[lang] : `${st.obs.lat.toFixed(2)}°, ${st.obs.lon.toFixed(2)}°`; };
const compass = az => t('dir')[Math.round(((az % 360) + 360) % 360 / 22.5) % 16];
const fmtLoc = ms => new Date(ms).toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtHM = ms => new Date(ms).toLocaleTimeString(lang === 'ko' ? 'ko-KR' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
function look(o, ms) {
  const r = prop(o, ms); if (!r) return null;
  const gd = { latitude: st.obs.lat / DEG, longitude: st.obs.lon / DEG, height: 0 };
  const la = satellite.ecfToLookAngles(gd, satellite.eciToEcf(r.position, satellite.gstime(new Date(ms))));
  return { el: la.elevation * DEG, az: la.azimuth * DEG, r: r.position };
}
function visibleAt(o, ms) {   // naked-eye pass: low orbit, object sunlit, observer's Sun below -6°
  if (o.peri > 2000) return false;   // MEO/GEO objects are far too faint for the eye
  const r = prop(o, ms); if (!r) return false;
  const s = sunECI(ms), p = r.position, d = p.x * s.x + p.y * s.y + p.z * s.z;
  const lit = d > 0 || Math.hypot(p.x - d * s.x, p.y - d * s.y, p.z - d * s.z) > RE;
  const th = satellite.gstime(new Date(ms)) + st.obs.lon / DEG, la = st.obs.lat / DEG;
  const sunEl = Math.asin(Math.cos(la) * Math.cos(th) * s.x + Math.cos(la) * Math.sin(th) * s.y + Math.sin(la) * s.z) * DEG;
  return lit && sunEl < -6;
}
function passes(o, t0, hours, minEl = 10) {
  if (o.cls === 'GEO' || o.period > 1300) { const l = look(o, t0); return l ? [{ geo: true, el: l.el, az: l.az }] : []; }
  const step = o.period > 300 ? 120e3 : 30e3, end = t0 + hours * 36e5, out = [];
  const el = ms => look(o, ms)?.el ?? -90;
  const edge = (a, b, up) => { for (let k = 0; k < 14; k++) { const m = (a + b) / 2; (el(m) >= 0) === up ? (b = m) : (a = m); } return (a + b) / 2; };
  let prev = el(t0), rise = prev >= 0 ? t0 : null, best = rise ? { t: t0, el: prev } : null;
  for (let ms = t0 + step; ms <= end; ms += step) {
    const e = el(ms);
    if (prev < 0 && e >= 0) { rise = edge(ms - step, ms, true); best = { t: ms, el: e }; }
    if (rise !== null && e > best.el) best = { t: ms, el: e };
    if (prev >= 0 && e < 0 && rise !== null) {
      const set = edge(ms - step, ms, false);
      if (best.el >= minEl) out.push({ rise, set, max: best.el, tmax: best.t, now: rise === t0, vis: visibleAt(o, best.t), az0: look(o, rise).az, az1: look(o, set).az });
      rise = null; if (out.length >= 6) break;
    }
    prev = e;
  }
  return out;
}
function skyPlot(o, p) {
  const R = 100, c = 120, pt = l => { const r = (90 - Math.max(l.el, 0)) / 90 * R, a = l.az / DEG; return [c + r * Math.sin(a), c - r * Math.cos(a)]; };
  const pts = []; for (let k = 0; k <= 60; k++) { const l = look(o, p.rise + (p.set - p.rise) * k / 60); if (l) pts.push(pt(l)); }
  const cur = st.t > p.rise && st.t < p.set ? look(o, st.t) : null;
  return `<svg class="sky-plot" viewBox="0 0 240 240" role="img" aria-label="Sky plot">
    ${[0, 30, 60].map(e => `<circle cx="${c}" cy="${c}" r="${(90 - e) / 90 * R}" fill="${e ? 'none' : 'rgba(10,20,40,.6)'}" stroke="rgba(160,180,220,.3)"/>`).join('')}
    <line x1="${c}" y1="${c - R}" x2="${c}" y2="${c + R}" stroke="rgba(160,180,220,.15)"/><line x1="${c - R}" y1="${c}" x2="${c + R}" y2="${c}" stroke="rgba(160,180,220,.15)"/>
    ${[[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']].map(([a], k) => { const [x, y] = pt({ el: -8, az: a }); return `<text x="${x}" y="${y + 4}" fill="#9aa5bd" font-size="12" text-anchor="middle">${t('dir')[k * 4]}</text>`; }).join('')}
    <text x="${c + 4}" y="${c - (60 / 90) * R + 12}" fill="#6b7590" font-size="9">30°</text><text x="${c + 4}" y="${c - (30 / 90) * R + 12}" fill="#6b7590" font-size="9">60°</text>
    <path d="${pts.map((q, k) => (k ? 'L' : 'M') + q[0].toFixed(1) + ',' + q[1].toFixed(1)).join('')}" fill="none" stroke="${CLS[o.cls]}" stroke-width="2.5"/>
    ${pts.length ? `<circle cx="${pts[0][0]}" cy="${pts[0][1]}" r="5" fill="#3fb58a"/><circle cx="${pts[pts.length - 1][0]}" cy="${pts[pts.length - 1][1]}" r="5" fill="#ec5f55"/>` : ''}
    ${cur && cur.el > 0 ? `<circle cx="${pt(cur)[0]}" cy="${pt(cur)[1]}" r="6" fill="#fff" stroke="${CLS[o.cls]}" stroke-width="2"/>` : ''}</svg>`;
}
let passSel = 0, passCache = null;
function renderPassBox() {
  const box = $('#passBox'), o = st.objs[st.sel]; if (!box || !o) return;
  if (!passCache || passCache.id !== o.id || passCache.key !== `${st.obs.lat},${st.obs.lon}` || Math.abs(passCache.t0 - st.t) > 36e5) {
    passCache = { id: o.id, key: `${st.obs.lat},${st.obs.lon}`, t0: st.t, list: passes(o, st.t, 72) }; passSel = 0;
  }
  const L = passCache.list, head = `<h3 style="margin-top:16px">${t('pass.title', esc(locName()))}</h3>`;
  if (L[0]?.geo) { box.innerHTML = head + `<p class="hint">${L[0].el > 0 ? t('pass.geo', L[0].el.toFixed(1), L[0].az.toFixed(0)) : t('pass.geoNo')}</p>`; return; }
  if (!L.length) { box.innerHTML = head + `<p class="hint">${t('pass.none')}</p>`; return; }
  const p = L[Math.min(passSel, L.length - 1)];
  box.innerHTML = head + skyPlot(o, p) + `<p class="hint" style="text-align:center;margin-top:0">${t('pass.skyCap')}</p>
    <div class="list">${L.map((q, k) => `<button class="item${k === passSel ? ' on' : ''}" data-p="${k}"><div class="pass"><b>${fmtLoc(q.rise)} – ${fmtHM(q.set)}${q.vis ? `<span class="vis">${t('pass.vis')}</span>` : ''}${q.now ? `<span class="vis" style="background:rgba(47,155,224,.25);color:#bfe6ff">${t('pass.now')}</span>` : ''}</b><small>${t('pass.max')} ${q.max.toFixed(0)}°</small>
      <small>${t('pass.rise')} ${compass(q.az0)} → ${t('pass.set')} ${compass(q.az1)}</small><small>${Math.round((q.set - q.rise) / 6e4)}${sp()}${t('u.min')}</small></div></button>`).join('')}</div>
    <button class="btn ghost" id="bWatchPass" style="margin-top:8px">${t('pass.watch')}</button>`;
  $$('[data-p]', box).forEach(b => b.onclick = () => { passSel = +b.dataset.p; renderPassBox(); });
  $('#bWatchPass').onclick = () => { st.live = false; st.t = p.rise - 6e4; setSpeed(60);
    const la = st.obs.lat / DEG, lo = st.obs.lon / DEG + satellite.gstime(new Date(p.tmax)), up = new THREE.Vector3(Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo));
    flyTo(up.clone().multiplyScalar(3.2), up.clone().multiplyScalar(.6), 1800); updatePositions(true); };
}
let overId = 0;
async function computeOver() {
  const id = ++overId, objs = st.objs, t0 = Date.now();
  if (objs.length > 400) { st.over = { many: objs.length }; renderOver(); return; }
  st.over = null; renderOver();
  const out = [];
  for (let i = 0; i < objs.length; i++) {
    for (const p of passes(objs[i], t0, 24)) if (!p.geo) out.push({ i, ...p });
    if (i % 6 === 5) { await new Promise(r => setTimeout(r)); if (id !== overId || objs !== st.objs) return; }
  }
  out.sort((a, b) => a.rise - b.rise); st.over = { list: out };
  renderOver();
}
function renderOver() {
  $('#overTitle').textContent = t('over.title', locName());
  const el = $('#overList'), O = st.over;
  if (!O) { $('#overNote').textContent = t('over.computing'); el.innerHTML = ''; return; }
  if (O.many) { $('#overNote').textContent = t('over.many', O.many.toLocaleString('en')); el.innerHTML = ''; return; }
  $('#overNote').textContent = O.list.length ? t('over.note') : t('over.none');
  el.innerHTML = O.list.slice(0, 15).map(q => { const o = st.objs[q.i]; return `<button class="item" data-i="${q.i}"><div class="pass"><b>${esc(o.name)}${q.vis ? `<span class="vis">${t('pass.vis')}</span>` : ''}</b>${clsTag(o.cls)}
    <small>${fmtLoc(q.rise)} – ${fmtHM(q.set)}</small><small>${t('pass.max')} ${q.max.toFixed(0)}°</small></div></button>`; }).join('');
  $$('[data-i]', el).forEach(b => b.onclick = () => select(+b.dataset.i));
}
function renderLoc() {
  $('#locPresets').innerHTML = LOCS.map(l => `<button class="chip${st.obs.key === l.key ? '' : ' off'}" data-k="${l.key}">${l[lang]}</button>`).join('')
    + `<button class="chip${st.obs.key ? ' off' : ''}" data-k="">${t('loc.custom')}</button>`;
  $('#locLat').value = st.obs.lat; $('#locLon').value = st.obs.lon;
  $$('#locPresets .chip').forEach(b => b.onclick = () => { const l = LOCS.find(x => x.key === b.dataset.k); if (l) setObs({ key: l.key, lat: l.lat, lon: l.lon }); else $('#locLat').focus(); });
}
function setObs(o) {
  st.obs = o; store.set('ow.obs', o); setPin(); passCache = null; renderLoc(); computeOver();
  if (st.sel >= 0 && !st.pair) renderPassBox();
}
$('#locForm').addEventListener('submit', e => { e.preventDefault();
  const la = parseFloat($('#locLat').value), lo = parseFloat($('#locLon').value);
  if (!(Math.abs(la) <= 90 && Math.abs(lo) <= 180)) { toast(t('loc.bad'), true); return; }
  const l = LOCS.find(x => Math.abs(x.lat - la) < 1e-4 && Math.abs(x.lon - lo) < 1e-4);
  setObs({ key: l ? l.key : '', lat: la, lon: lo }); });

/* ---------- search ---------- */
function renderCat() {
  const q = $('#q').value.trim().toLowerCase();
  const rows = st.objs.map((o, i) => [o, i]).filter(([o]) => !q || o.name.toLowerCase().includes(q) || String(o.id).includes(q)).slice(0, 200);
  $('#catList').innerHTML = rows.length ? rows.map(([o, i]) => `<button class="item${i === st.sel ? ' on' : ''}" data-i="${i}"><div class="row"><b>${st.watch.has(o.id) ? '<span class="star">★</span> ' : ''}${esc(o.name)}</b>${clsTag(o.cls)}</div><small>NORAD ${o.id} · ${fmtKm(o.peri)}–${fmtKm(o.apo)} km · ${o.inc.toFixed(1)}°</small></button>`).join('')
    : `<p class="hint">${t('search.noLocal')}</p>`;
  $$('#catList .item').forEach(b => b.onclick = () => select(+b.dataset.i));
}
$('#q').addEventListener('input', renderCat);
function renderPresets() {
  $('#presets').innerHTML = `<span class="hint" style="margin:6px 4px 0 0">${t('search.presets')}:</span>` + PRESETS.map(([n, q]) => `<button class="chip" data-q="${q}">${n === 'korea' ? t('search.korea') : n}</button>`).join('');
  $$('#presets .chip').forEach(b => b.onclick = () => { $('#q').value = b.dataset.q; renderCat(); liveSearch(b.dataset.q); });
}
let liveRes = [];
async function liveSearch(q) {
  q = q.trim(); if (!q) return;
  const note = $('#liveNote'); note.hidden = false; note.textContent = t('search.searching', q); $('#liveList').innerHTML = '';
  try {
    let txt = null, srvErr = '';
    try { const r = await fetch('api/search?q=' + encodeURIComponent(q)); const b = await r.text(); if (r.ok) txt = b; else if (r.status === 502) srvErr = b.replace(/^error:\s*/, '').slice(0, 140); } catch (e) { /* no server */ }
    if (txt === null) {
      try { txt = await ctTerms(q); }
      catch (e) { liveRes = []; note.textContent = srvErr ? t('search.err', srvErr) : t('search.offline'); renderLive(); return; }
    }
    liveRes = parseTLE(txt);
    note.textContent = liveRes.length ? t('search.found', liveRes.length) : t('search.none', q);
  } catch (e) { liveRes = []; note.textContent = t('search.offline'); }
  renderLive();
}
function renderLive() {
  const have = new Map(st.objs.map((o, i) => [o.id, i]));
  $('#liveList').innerHTML = liveRes.slice(0, 50).map((o, k) => `<div class="item"><div class="row"><b>${esc(o.name)}</b>${clsTag(o.cls)}</div>
    <div class="row"><small>NORAD ${o.id} · ${fmtKm(o.peri)}–${fmtKm(o.apo)} km · ${o.inc.toFixed(1)}°</small>
    <button class="btn ghost" style="min-height:34px;padding:4px 10px" data-k="${k}">${have.has(o.id) ? t('search.tracking') : t('search.track')}</button></div></div>`).join('');
  $$('#liveList [data-k]').forEach(b => b.onclick = () => {
    const o = liveRes[+b.dataset.k], at = st.objs.findIndex(x => x.id === o.id);
    if (at >= 0) return select(at);
    st.objs = [...st.objs, o]; buildPoints(); renderLegend(); renderStats(); renderInsights(); renderLive();
    select(st.objs.length - 1);
  });
}
$('#catForm').addEventListener('submit', e => { e.preventDefault(); liveSearch($('#q').value); });
$('#topSearch').addEventListener('submit', e => { e.preventDefault(); const q = $('#topQ').value; $('#q').value = q; tab('pCat'); renderCat(); liveSearch(q);
  if (innerWidth <= 980) document.querySelector('.console').scrollIntoView({ behavior: 'smooth' }); });

/* ---------- legend, stats ---------- */
function renderLegend() {
  const present = Object.keys(CLS).filter(c => st.objs.some(o => o.cls === c));
  $('#legend').innerHTML = present.map(c => `<button class="chip${st.hidden.has(c) ? ' off' : ''}" data-c="${c}" style="color:${CLS[c]}" aria-pressed="${!st.hidden.has(c)}" title="${t('cls.' + c)}"><i class="dot"></i><span>${c} · ${st.objs.filter(o => o.cls === c).length}</span></button>`).join('');
  $$('#legend .chip').forEach(b => b.onclick = () => { const c = b.dataset.c; st.hidden.has(c) ? st.hidden.delete(c) : st.hidden.add(c); renderLegend(); updatePositions(true); });
}
function renderStats() {
  $('#sObjs').textContent = st.objs.length.toLocaleString('en');
  const ages = st.objs.map(o => (Date.now() - o.epoch) / 864e5).sort((a, b) => a - b), med = ages[Math.floor(ages.length / 2)] || 0;
  $('#sAge').textContent = med < 1 ? `${(med * 24).toFixed(0)}${sp()}${t('u.h')}` : `${med.toFixed(0)}${sp()}${t('u.d')}`;
  const best = st.conj.filter(c => c.tca - st.t < 864e5).sort((a, b) => a.miss - b.miss)[0];
  $('#sClose').textContent = !screened ? '—' : best ? `${fmtKm(best.miss)} km` : t('stat.none');
}

/* ---------- screening (all pairs for 24 h, or one object vs all for 7 days) ---------- */
let screenId = 0, screened = false;
async function screen() {
  const id = ++screenId, objs = st.objs, step = 30, mode = st.mode, K = Math.round(mode.days * 86400 / step) + 1, t0 = st.t;
  const prog = $('#riskProg'), note = $('#riskNote'); prog.style.width = '0%';
  const tgt = mode.target >= 0 && objs[mode.target] ? mode.target : -1;
  $('#riskTitle').textContent = tgt >= 0 ? t('risk.safeTitle', objs[tgt].name) : t('risk.title');
  const shells = (a, b) => Math.max(a.peri, b.peri) - 60 <= Math.min(a.apo, b.apo);
  const idx = objs.map((_, i) => i).filter(i => objs[i].ok !== false);
  const pairs = [];
  if (tgt >= 0) { for (const j of idx) if (j !== tgt && shells(objs[tgt], objs[j])) pairs.push([tgt, j]); note.textContent = t('risk.target', objs[tgt].name, pairs.length, mode.days); }
  else if (idx.length > 500) { note.textContent = t('risk.tooMany', objs.length.toLocaleString('en')); $('#riskList').innerHTML = ''; return; }
  else { for (let a = 0; a < idx.length; a++) for (let b = a + 1; b < idx.length; b++) if (shells(objs[idx[a]], objs[idx[b]])) pairs.push([idx[a], idx[b]]); note.textContent = t('risk.running', pairs.length.toLocaleString('en')); }
  const base = i => (jdOf(t0) - objs[i].s.jdsatepoch) * MIN_PER_DAY;
  const track = i => { const P = new Float64Array(K * 3).fill(NaN), b0 = base(i), s = objs[i].s;
    for (let q = 0; q < K; q++) { const r = satellite.sgp4(s, b0 + q * step / 60); if (r.position) { P[q * 3] = r.position.x; P[q * 3 + 1] = r.position.y; P[q * 3 + 2] = r.position.z; } }
    return P; };
  const cache = new Map(), get = i => { if (!cache.has(i)) cache.set(i, track(i)); return cache.get(i); };
  const dist = (i, j, m) => { const a = satellite.sgp4(objs[i].s, base(i) + m), b = satellite.sgp4(objs[j].s, base(j) + m);
    return a.position && b.position ? [Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z), a, b] : [1e9]; };
  const out = [], C2 = 450 * 450, g = .6180339887;
  for (let p = 0; p < pairs.length; p++) {
    const [i, j] = pairs[p], A = get(i), B = tgt >= 0 ? track(j) : get(j);
    let d0 = Infinity, d1 = Infinity;
    for (let q = 0; q < K; q++) {
      const dx = A[q * 3] - B[q * 3], dy = A[q * 3 + 1] - B[q * 3 + 1], dz = A[q * 3 + 2] - B[q * 3 + 2], d2 = dx * dx + dy * dy + dz * dz || Infinity;
      if (d1 < C2 && d1 <= d0 && d1 <= d2) {   // local minimum at q-1: golden-section refinement
        let lo = (q - 2) * step / 60, hi = q * step / 60, c = hi - g * (hi - lo), d = lo + g * (hi - lo), fc = dist(i, j, c)[0], fd = dist(i, j, d)[0];
        for (let it = 0; it < 36; it++) { if (fc < fd) { hi = d; d = c; fd = fc; c = hi - g * (hi - lo); fc = dist(i, j, c)[0]; } else { lo = c; c = d; fc = fd; d = lo + g * (hi - lo); fd = dist(i, j, d)[0]; } }
        const m = fc < fd ? c : d, [miss, ra, rb] = dist(i, j, m);
        if (miss < 50) {
          const tca = t0 + m * 6e4, sig = Math.hypot(sigmaEff(objs[i].cls, (tca - objs[i].epoch) / 864e5), sigmaEff(objs[j].cls, (tca - objs[j].epoch) / 864e5));
          const vrel = Math.hypot(ra.velocity.x - rb.velocity.x, ra.velocity.y - rb.velocity.y, ra.velocity.z - rb.velocity.z), pc = pcIso(miss, sig);
          out.push({ i, j, tca, miss, vrel, sig, pc, risk: riskOf(pc, miss) });
        }
      }
      d0 = d1; d1 = d2;
    }
    if (tgt >= 0 ? p % 4 === 3 : p % 150 === 149) { prog.style.width = (p / pairs.length * 100).toFixed(1) + '%'; await new Promise(r => setTimeout(r)); if (id !== screenId || objs !== st.objs) return; }
  }
  prog.style.width = '100%';
  out.sort((a, b) => b.pc - a.pc || a.miss - b.miss);
  st.conj = out; st.conjT0 = t0; screened = true;
  renderRisk(); renderStats(); checkAlerts();
  if (st.sel >= 0 && !st.pair) renderObj();
  st.mode = { target: -1, days: 1 };
}
function renderRisk() {
  const out = st.conj, hm = out.filter(c => c.risk !== 'LOW').length, badge = $('#riskBadge');
  badge.hidden = !out.length; badge.textContent = out.length; badge.style.background = hm ? 'var(--high)' : 'var(--low)';
  $('#riskList').innerHTML = out.length ? out.slice(0, 60).map(conjItem).join('') : `<p class="empty">${t('risk.empty')}</p>`;
  bindConj($('#riskList'));
  if (screened) $('#riskNote').textContent = t('risk.done', out.length, hm, fmtUTC(st.conjT0 || st.t).slice(0, 16));
}
$('#rescreen').onclick = () => { st.mode = { target: -1, days: 1 }; screen(); };

/* ---------- watch list & alerts ---------- */
function toast(text, info) { const d = document.createElement('div'); d.className = 'toast' + (info ? ' info' : ''); d.textContent = text; $('#toasts').appendChild(d); setTimeout(() => d.remove(), 9000); }
function checkAlerts() {
  for (const c of st.conj) {
    const a = st.objs[c.i], b = st.objs[c.j];
    if (!(st.watch.has(a.id) || st.watch.has(b.id)) || c.miss > st.thr) continue;
    const key = `${a.id}-${b.id}-${Math.round(c.tca / 6e4)}`;
    if (st.alerted.has(key)) continue;
    st.alerted.add(key); st.alerts.unshift({ c, a: a.name, b: b.name });
    toast('⚠ ' + t('alert.msg', a.name, b.name, fmtKm(c.miss), fmtDur(c.tca - Date.now())));
  }
  renderWatch();
}
function renderWatch() {
  const w = st.objs.map((o, i) => [o, i]).filter(([o]) => st.watch.has(o.id));
  $('#watchList').innerHTML = (w.length ? w.map(([o, i]) => `<button class="item" data-i="${i}"><div class="row"><b><span class="star">★</span> ${esc(o.name)}</b>${clsTag(o.cls)}</div><small>NORAD ${o.id}</small></button>`).join('') : `<p class="hint">${t('ins.noWatch')}</p>`)
    + st.alerts.slice(0, 8).map(x => `<div class="toast" style="animation:none">⚠ ${esc(t('alert.msg', x.a, x.b, fmtKm(x.c.miss), fmtUTC(x.c.tca).slice(0, 16) + ' UTC'))}</div>`).join('');
  $$('#watchList [data-i]').forEach(b => b.onclick = () => select(+b.dataset.i));
}
$('#thr').value = st.thr; $('#thrV').textContent = st.thr + ' km';
$('#thr').oninput = e => { st.thr = +e.target.value; $('#thrV').textContent = st.thr + ' km'; store.set('ow.thr', st.thr); };
$('#thr').onchange = () => { st.alerted.clear(); st.alerts = []; checkAlerts(); };

/* ---------- insights: shells, timeline, decay ---------- */
function bins() {
  const B = new Map();
  for (const o of st.objs) {
    const alt = o.a - RE;
    const [lo, hi] = alt < 2000 ? [Math.floor(alt / 100) * 100, Math.floor(alt / 100) * 100 + 100] : alt < 34000 ? [Math.floor(alt / 4000) * 4000, Math.floor(alt / 4000) * 4000 + 4000] : alt < 37000 ? [35286, 35886] : [37000, 99999];
    const k = lo + '-' + hi; B.set(k, { lo, hi, n: (B.get(k)?.n || 0) + 1 });
  }
  return [...B.values()].sort((a, b) => a.lo - b.lo);
}
function renderShells() {
  const b = bins(), mx = Math.max(1, ...b.map(x => x.n));
  $('#shellBars').innerHTML = b.map(x => `<div class="bar sm"><span>${x.lo === 35286 ? 'GEO belt' : x.hi > 90000 ? '> 37,000 km' : `${x.lo.toLocaleString('en')}–${x.hi.toLocaleString('en')} km`}</span><div class="track"><i style="width:${(x.n / mx * 100).toFixed(1)}%;background:#ff7a5c"></i></div><span class="v">${x.n}</span></div>`).join('');
  shells.clear();
  if (!$('#optShells').checked) return;
  for (const x of b) {
    if (x.hi > 90000) continue;
    const r = 1 + (x.lo + x.hi) / 2 / RE, op = 0.03 + 0.22 * (x.n / mx) ** 0.7;
    shells.add(new THREE.Mesh(new THREE.SphereGeometry(r, 64, 40), new THREE.ShaderMaterial({ uniforms: { op: { value: op } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec3 vN;varying vec3 vV;void main(){vec4 p=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=normalize(-p.xyz);gl_Position=projectionMatrix*p;}',
      fragmentShader: 'uniform float op;varying vec3 vN;varying vec3 vV;void main(){float f=pow(1.-abs(dot(vN,vV)),4.);gl_FragColor=vec4(1.,.35,.24,1.)*f*op*3.;}' })));   // limb glow only, so the camera can sit inside a shell
  }
}
$('#optShells').onchange = renderShells;
const tlSvg = $('#tlSvg'), tlTip = $('#tlTip');
function drawTimeline() {
  const W = tlSvg.clientWidth, H = tlSvg.clientHeight; if (!W) return;
  const ys = st.objs.map(o => o.year).filter(Boolean); if (!ys.length) { tlSvg.innerHTML = ''; return; }
  const y0 = Math.min(1990, ...ys), y1 = new Date().getUTCFullYear(), cnt = {};
  ys.forEach(y => cnt[y] = (cnt[y] || 0) + 1);
  const mx = Math.max(...Object.values(cnt)), m = { l: 8, r: 8, t: 10, b: 22 }, bw = (W - m.l - m.r) / (y1 - y0 + 1);
  const x = y => m.l + (y - y0) * bw;
  let s = '';
  EVENTS.forEach(([y], k) => s += `<line x1="${x(y) + bw / 2}" x2="${x(y) + bw / 2}" y1="${m.t}" y2="${H - m.b}" stroke="#ff4d4d" stroke-dasharray="3 3" opacity=".7"/><circle cx="${x(y) + bw / 2}" cy="${m.t + 2}" r="7" fill="#ff4d4d"/><text x="${x(y) + bw / 2}" y="${m.t + 6}" font-size="10" fill="#fff" text-anchor="middle">${k + 1}</text>`);
  for (let y = y0; y <= y1; y++) if (cnt[y]) { const h = cnt[y] / mx * (H - m.t - m.b - 12);
    s += `<rect x="${x(y) + 1}" y="${H - m.b - h}" width="${Math.max(bw - 2, 1)}" height="${h}" rx="2" fill="${y <= st.yearCut ? '#2f9be0' : 'rgba(160,180,220,.25)'}"/><rect class="hit" data-y="${y}" x="${x(y)}" y="${m.t}" width="${bw}" height="${H - m.t - m.b}" fill="transparent"/>`; }
  [y0, 2000, y1].forEach(y => s += `<text x="${x(y) + bw / 2}" y="${H - 6}" font-size="11.5" fill="#9aa5bd" text-anchor="middle">${y}</text>`);
  tlSvg.innerHTML = s;
  $$('.hit', tlSvg).forEach(r => { r.onmouseenter = () => { const y = +r.dataset.y, ev = EVENTS.find(e => e[0] === y);
    tlTip.textContent = `${y}: ${cnt[y]}${ev ? ' · ' + t(ev[1]) : ''}`; tlTip.style.opacity = 1; tlTip.style.left = Math.min(+r.getAttribute('x'), W - 180) + 'px'; tlTip.style.top = '0px'; };
    r.onmouseleave = () => tlTip.style.opacity = 0; });
  $('#yearCut').min = y0; $('#yearCut').max = y1;
  if (st.yearCut > y1) { $('#yearCut').value = y1; $('#yearV').textContent = y1; }
}
new ResizeObserver(() => D && drawTimeline()).observe(tlSvg);
$('#yearCut').oninput = e => { const y = +e.target.value; st.yearCut = y >= +e.target.max ? 9999 : y; $('#yearV').textContent = y; drawTimeline(); updatePositions(true); };
function renderDecay() {
  const rows = [...decay.values()].sort((a, b) => a.da_dt_km_per_year - b.da_dt_km_per_year).filter(r => r.orbit_class === 'LEO' || r.orbit_class === 'SSO').slice(0, 6);
  const at = new Map(st.objs.map((o, i) => [o.id, i]));
  $('#decayList').innerHTML = rows.length && st.objs === project ? rows.map(r => `<button class="item" data-i="${at.get(r.norad) ?? ''}"><div class="row"><b>${esc(r.name)}</b><small>${r.da_dt_km_per_year.toFixed(1)} ${t('obj.decayU')}</small></div><small>NORAD ${r.norad} · ${fmtKm(r.mean_alt_km)} km</small></button>`).join('') : `<p class="hint">${t('ins.decayNone')}</p>`;
  $$('#decayList [data-i]').forEach(b => b.onclick = () => b.dataset.i !== '' && select(+b.dataset.i));
}
const renderInsights = () => { renderShells(); drawTimeline(); renderDecay(); renderWatch(); };

/* ---------- time controls ---------- */
function setSpeed(s) { st.speed = s; if (s !== 1) st.live = false; $$('#speeds button').forEach(b => b.classList.toggle('on', +b.dataset.s === s)); }
$$('#speeds button').forEach(b => b.onclick = () => setSpeed(+b.dataset.s));
$('#nowBtn').onclick = () => { setSpeed(1); st.live = true; st.t = Date.now(); updatePositions(true); };
const scrub = $('#scrub');
scrub.addEventListener('input', () => { st.dragging = true; st.live = false; st.t = Date.now() + scrub.value * 6e4; updatePositions(true); });
scrub.addEventListener('change', () => st.dragging = false);
$('#exag').oninput = e => { st.exag = +e.target.value; $('#exagV').textContent = '×' + st.exag; };
$('#exag').onchange = () => st.sel >= 0 && renderObj();
$('#optRot').onchange = e => { if (ctl) ctl.autoRotate = e.target.checked; };
$('#optMap').onchange = () => st.sel >= 0 && renderObj();

/* ---------- data sources ---------- */
let srcKey = ['data.project'];
function useCatalogue(objs, key) {
  st.objs = objs; st.sel = -1; st.pair = null; st.conj = []; st.hidden.clear(); screened = false; srcKey = key;
  buildPoints(); renderLegend(); renderCat(); renderObj(); renderStats(); renderInsights(); $('#srcNote').textContent = t(...key);
  $('#riskList').innerHTML = ''; st.mode = { target: -1, days: 1 }; passCache = null; screen().then(computeOver);
}
$('#restoreBtn').onclick = () => useCatalogue(project, ['data.project']);
$('#fetchBtn').onclick = async () => {
  const g = $('#group').value, note = $('#fetchNote'); note.textContent = t('data.fetching');
  try {
    let txt = null, err = '';
    try { const r = await fetch('api/tle?group=' + encodeURIComponent(g)); const b = await r.text(); if (r.ok) txt = b; else err = b.slice(0, 160) || r.status; } catch (e) { err = e.message; }
    if (txt === null) { try { txt = await ctDirect('GROUP=' + encodeURIComponent(g)); } catch (e) { throw new Error(err || e.message); } }
    const objs = parseTLE(txt); if (!objs.length) throw new Error('no TLEs');
    useCatalogue(objs, ['data.group', g, fmtUTC(Date.now()).slice(0, 16), objs.length]); note.textContent = t('data.loaded', objs.length);
  } catch (e) { note.textContent = t('data.fail', e.message); }
};
async function loadFile(f) {
  const objs = parseTLE(await f.text());
  if (!objs.length) { $('#fetchNote').textContent = t('data.bad'); return; }
  useCatalogue(objs, ['data.file', f.name, objs.length]);
}
const drop = $('#drop');
$('#file').onchange = e => e.target.files[0] && loadFile(e.target.files[0]);
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => e.dataTransfer.files[0] && loadFile(e.dataTransfer.files[0]));

/* ---------- results: accuracy ---------- */
let accCls = 'LEO';
const getS = (c, m, h) => D.summary.find(r => r.orbit_class === c && r.method === m && r.horizon_nom === h);
const list = a => lang === 'ko' ? a.join(', ') : a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a.join('');
function accuracy() {
  const classes = [...new Set(D.summary.map(r => r.orbit_class))];
  const wins = classes.filter(c => getS(c, 'sgp4', 7)?.median_3d < getS(c, 'ekf', 7)?.median_3d);
  $('#accTitle').textContent = t('acc.title');
  $('#accLede').textContent = t('acc.lede', classes.length, D.backtest_rows.toLocaleString('en'), list(wins), list(classes.filter(c => !wins.includes(c))));
  $('#clsChips').innerHTML = classes.map(c => `<button class="chip${c === accCls ? '' : ' off'}" data-c="${c}" style="color:${CLS[c]}"><i class="dot"></i><span>${c}</span></button>`).join('');
  $$('#clsChips .chip').forEach(b => b.onclick = () => { accCls = b.dataset.c; accuracy(); });
  drawAcc();
  const c = accCls, s7 = getS(c, 'sgp4', 7), e7 = getS(c, 'ekf', 7), u7 = getS(c, 'ukf', 7), k1 = getS(c, 'kf', 1);
  const kpi = (n, x) => `<div class="kpi"><span class="num">${n}</span><small>${x}</small></div>`;
  $('#kpis').innerHTML = [s7 && e7 ? kpi(`${fmtKm(s7.median_3d)} vs ${fmtKm(e7.median_3d)} km`, t('acc.k1', c)) : '',
    u7 && e7 ? kpi(`${((u7.median_3d / e7.median_3d - 1) * 100).toFixed(0)}%`, t('acc.k2', c)) : '', k1 ? kpi(`${fmtKm(k1.median_3d)} km`, t('acc.k3', c)) : ''].join('');
  const e = e7 || {}, mx = Math.max(e.med_abs_R, e.med_abs_T, e.med_abs_N);
  $('#rtn').innerHTML = [['R', e.med_abs_R], ['T', e.med_abs_T], ['N', e.med_abs_N]].map(([l, v]) =>
    `<div class="bar"><span>${t('axis.' + l)}</span><div class="track"><i data-w="${(v / mx * 100).toFixed(1)}" style="width:0;background:var(--accent)"></i></div><span class="v">${fmtKm(v)} km</span></div>`).join('');
  grow($('#rtn'));
}
const accSvg = $('#accSvg'), accTip = $('#accTip');
function drawAcc() {
  const W = accSvg.clientWidth, H = accSvg.clientHeight; if (!W) return;
  const rows = D.summary.filter(r => r.orbit_class === accCls && ($('#showKF').checked || r.method !== 'kf'));
  const methods = Object.keys(METH).filter(m => rows.some(r => r.method === m)), hs = [1, 3, 7];
  const small = W < 520, m = { l: small ? 40 : 56, r: small ? 64 : 120, t: 14, b: 40 };
  const vals = rows.map(r => r.median_3d).filter(v => v > 0), lo = Math.floor(Math.log10(Math.min(...vals))), hi = Math.ceil(Math.log10(Math.max(...vals)));
  const x = h => m.l + (h - 1) / 6 * (W - m.l - m.r), y = v => m.t + (hi - Math.log10(v)) / (hi - lo) * (H - m.t - m.b);
  let s = '';
  for (let e = lo; e <= hi; e++) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(10 ** e)}" y2="${y(10 ** e)}" stroke="rgba(160,180,220,.14)"/><text x="${m.l - 8}" y="${y(10 ** e) + 4}" text-anchor="end" fill="#9aa5bd" font-size="12">${10 ** e >= 1 ? (10 ** e).toLocaleString('en') : 10 ** e}</text>`;
  hs.forEach(h => s += `<text x="${x(h)}" y="${H - m.b + 20}" text-anchor="middle" fill="#9aa5bd" font-size="12">${h}${sp()}${t('acc.d')}</text>`);
  s += `<text x="${(m.l + W - m.r) / 2}" y="${H - 4}" text-anchor="middle" fill="#6b7590" font-size="12">${t('acc.horizon')}</text>`;
  const ends = [];
  methods.forEach(me => {
    const p = hs.map(h => rows.find(r => r.method === me && r.horizon_nom === h)).filter(Boolean), col = METH[me];
    s += `<path d="${p.map((r, k) => (k ? 'L' : 'M') + x(r.horizon_nom) + ',' + y(r.median_3d)).join('')}" fill="none" stroke="${col}" stroke-width="2" class="ln"/>`;
    p.forEach(r => s += `<circle cx="${x(r.horizon_nom)}" cy="${y(r.median_3d)}" r="5" fill="${col}" stroke="#0a0e1a" stroke-width="2"/><circle class="hit" data-m="${me}" data-h="${r.horizon_nom}" cx="${x(r.horizon_nom)}" cy="${y(r.median_3d)}" r="14" fill="transparent"/>`);
    const last = p[p.length - 1]; if (last) ends.push({ me, y: y(last.median_3d) });
  });
  ends.sort((a, b) => a.y - b.y); for (let k = 1; k < ends.length; k++) ends[k].y = Math.max(ends[k].y, ends[k - 1].y + 16);
  ends.forEach(e => s += `<text x="${x(7) + 10}" y="${e.y + 4}" fill="#e9edf5" font-size="12.5">${small ? t('meth.' + e.me).split(' ')[0] : t('meth.' + e.me)}</text>`);
  accSvg.innerHTML = s;
  if (!reduce) $$('.ln', accSvg).forEach(p => { const L = p.getTotalLength(); p.style.strokeDasharray = L; p.style.strokeDashoffset = L; p.getBoundingClientRect(); p.style.transition = 'stroke-dashoffset 1.2s ease'; p.style.strokeDashoffset = 0; });
  $$('.hit', accSvg).forEach(c => {
    c.onmouseenter = () => { const r = rows.find(q => q.method === c.dataset.m && q.horizon_nom === +c.dataset.h);
      accTip.innerHTML = `<b>${t('meth.' + r.method)}</b> · ${accCls} · ${r.horizon_nom}${sp()}${t('acc.d')}<br>median ${fmtKm(r.median_3d)} km · P90 ${fmtKm(r.p90_3d)} km<br><span style="color:#9aa5bd">n = ${r.n.toLocaleString('en')}</span>`;
      accTip.style.opacity = 1; accTip.style.left = Math.min(+c.getAttribute('cx') + 14, W - 220) + 'px'; accTip.style.top = (+c.getAttribute('cy') - 20) + 'px'; };
    c.onmouseleave = () => accTip.style.opacity = 0;
  });
}
new ResizeObserver(() => D && drawAcc()).observe(accSvg);
$('#showKF').onchange = drawAcc;
function mlSection() {
  const M = D.ml, classes = [...new Set(M.map(r => r.orbit_class))];
  let worse = 0, tot = 0;
  $('#mlGrid').innerHTML = classes.map(c => {
    const rows = [1, 3, 7].map(h => [h, M.find(r => r.orbit_class === c && r.horizon_nom === h && r.method.startsWith('ekf (')), M.find(r => r.orbit_class === c && r.horizon_nom === h && r.method === 'ekf+gru')]).filter(r => r[1] && r[2]);
    const mx = Math.max(...rows.flatMap(r => [r[1].median_3d, r[2].median_3d]));
    rows.forEach(r => { tot++; if (r[2].median_3d > r[1].median_3d) worse++; });
    return `<div class="mcell"><h3 style="color:${CLS[c]}">${c}</h3><div class="bars">${rows.map(([h, e, g]) =>
      `<div class="bar"><span>${h}${sp()}${t('acc.d')} EKF</span><div class="track"><i data-w="${(e.median_3d / mx * 100).toFixed(1)}" style="width:0;background:#2f9be0"></i></div><span class="v">${fmtKm(e.median_3d)}</span></div>
       <div class="bar"><span>${h}${sp()}${t('acc.d')} +GRU</span><div class="track"><i data-w="${(g.median_3d / mx * 100).toFixed(1)}" style="width:0;background:#a979f0"></i></div><span class="v">${fmtKm(g.median_3d)}</span></div>`).join('')}</div></div>`;
  }).join('');
  $('#mlTitle').textContent = worse === tot ? t('ml.titleAll') : t('ml.title', worse, tot);
  $('#mlLede').textContent = t('ml.lede', tot - worse);
  grow($('#mlGrid'));
}

/* ---------- results: research ---------- */
const ageSvg = $('#ageSvg'), ageTip = $('#ageTip');
function research() {
  const R = D.research; if (!R) { $('#research').hidden = true; return; }
  const A = R.residual.filter(r => r.horizon_nom === 7), classes = [...new Set(A.map(r => r.orbit_class))].sort();
  const val = (m, c) => A.find(r => r.method === m && r.orbit_class === c)?.median_3d;
  const gains = classes.map(c => [c, 1 - val('SGP4 + gradient boosting', c) / val('SGP4 (raw)', c)]).sort((a, b) => b[1] - a[1]);
  $('#resTitle').textContent = t('res.title', gains[0][0], Math.round(gains[0][1] * 100));
  $('#resLede').textContent = t('res.lede');
  $('#resBars').innerHTML = classes.map(c => {
    const ms = Object.keys(RESM).filter(m => val(m, c) !== undefined), mx = Math.max(...ms.map(m => val(m, c)));
    return `<div class="resgroup"><h4 style="color:${CLS[c]}">${c}</h4><div class="bars">${ms.map(m => `<div class="bar sm"><span>${RESM[m][lang === 'ko' ? 2 : 1]}</span><div class="track"><i data-w="${(val(m, c) / mx * 100).toFixed(1)}" style="width:0;background:${RESM[m][0]}"></i></div><span class="v">${fmtKm(val(m, c))}</span></div>`).join('')}</div></div>`;
  }).join('');
  grow($('#resBars'));
  drawAge();
  $('#ageCap').textContent = t('res.ageCap');
  const imx = Math.max(...R.importance.map(r => r.mae_increase_km));
  $('#impBars').innerHTML = R.importance.map(r => `<div class="bar sm"><span>${t('grp.' + r.feature_group)}</span><div class="track"><i data-w="${(r.mae_increase_km / imx * 100).toFixed(1)}" style="width:0;background:#2f9be0"></i></div><span class="v">${r.mae_increase_km.toFixed(2)}</span></div>`).join('') + `<p class="hint">${t('res.impCap')}</p>`;
  grow($('#impBars'));
  const T = R.transfer, cl = [...new Set(T.map(r => r.train_on))], cell = (a, b) => T.find(r => r.train_on === a && r.test_on === b);
  $('#transfer').innerHTML = `<div class="mx"><div class="h">${t('res.trainOn')}</div>${cl.map(c => `<div class="h">${c}</div>`).join('')}${cl.map(a => `<div class="h" style="text-align:left">${a}</div>${cl.map(b => { const v = cell(a, b).change_pct;
    return `<div style="background:${v < 0 ? 'rgba(63,181,138,.25)' : 'rgba(236,95,85,.22)'}">${v > 0 ? '+' : ''}${v.toFixed(0)}%</div>`; }).join('')}`).join('')}</div><p class="hint">${t('res.trCap')}</p>`;
  const Q = R.quantile, mean = k => Q.reduce((s, r) => s + r[k], 0) / Q.length;
  $('#quant').innerHTML = `<div class="kpi" style="margin:6px 0"><span class="num">${(mean('coverage_base') * 100).toFixed(0)}% / ${(mean('coverage_model') * 100).toFixed(0)}%</span><small>${lang === 'ko' ? '경험적 / 학습 모델 포함률 (목표 90%)' : 'empirical / learned coverage (target 90%)'}</small></div><p class="hint">${t('res.q', mean('coverage_base').toFixed(2), mean('coverage_model').toFixed(2), mean('pinball_base').toFixed(1), mean('pinball_model').toFixed(1))}</p>`;
}
function drawAge() {
  const R = D.research; if (!R) return;
  const W = ageSvg.clientWidth, H = ageSvg.clientHeight; if (!W) return;
  const C = R.age_curves, cls = Object.keys(C).sort(), m = { l: 44, r: W < 520 ? 40 : 56, t: 10, b: 34 };
  const amax = 60, lo = -1, hi = 3, x = a => m.l + a / amax * (W - m.l - m.r), y = v => m.t + (hi - Math.log10(Math.max(v, 0.1))) / (hi - lo) * (H - m.t - m.b);
  let s = '';
  for (let e = lo; e <= hi; e++) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(10 ** e)}" y2="${y(10 ** e)}" stroke="rgba(160,180,220,.14)"/><text x="${m.l - 6}" y="${y(10 ** e) + 4}" fill="#9aa5bd" font-size="11.5" text-anchor="end">${10 ** e >= 1 ? 10 ** e : 10 ** e}</text>`;
  [0, 15, 30, 45, 60].forEach(a => s += `<text x="${x(a)}" y="${H - m.b + 16}" fill="#9aa5bd" font-size="11.5" text-anchor="middle">${a}</text>`);
  s += `<text x="${(m.l + W - m.r) / 2}" y="${H - 3}" fill="#6b7590" font-size="12" text-anchor="middle">${t('res.age')}</text>`;
  s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(7.07)}" y2="${y(7.07)}" stroke="#ffa53a" stroke-dasharray="6 4"/><text x="${W - m.r - 4}" y="${y(7.07) + 15}" fill="#ffa53a" font-size="11.5" text-anchor="end">${t('res.medLine')} 7.1 km</text>`;
  s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(0.707)}" y2="${y(0.707)}" stroke="#ff4d4d" stroke-dasharray="2 3"/><text x="${W - m.r - 4}" y="${y(0.707) + 15}" fill="#ff4d4d" font-size="11.5" text-anchor="end">${t('res.highLine')} 0.71 km</text>`;
  const ends = [];
  cls.forEach(c => { const d = C[c]; s += `<path d="${d.age.map((a, k) => (k ? 'L' : 'M') + x(a) + ',' + y(d.sigma_pair[k])).join('')}" fill="none" stroke="${CLS[c]}" stroke-width="2"/>`; ends.push({ c, y: y(d.sigma_pair[d.sigma_pair.length - 1]) }); });
  ends.sort((a, b) => a.y - b.y); for (let k = 1; k < ends.length; k++) ends[k].y = Math.max(ends[k].y, ends[k - 1].y + 14);
  ends.forEach(e => s += `<text x="${W - m.r + 6}" y="${e.y + 4}" fill="#e9edf5" font-size="12">${e.c}</text>`);
  s += `<line id="ageX" y1="${m.t}" y2="${H - m.b}" stroke="#7fd0ff" opacity="0"/><rect id="ageHit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/>`;
  ageSvg.innerHTML = s;
  const hit = $('#ageHit'), xl = $('#ageX');
  hit.onmousemove = e => { const b = ageSvg.getBoundingClientRect(), px = e.clientX - b.left, a = Math.max(0, Math.min(amax, (px - m.l) / (W - m.l - m.r) * amax)), k = Math.round(a);
    xl.setAttribute('x1', x(k)); xl.setAttribute('x2', x(k)); xl.setAttribute('opacity', .6);
    ageTip.innerHTML = `<b>${k}${sp()}${t('u.d')}</b><br>` + cls.map(c => `${c}: ${fmtKm(C[c].sigma_pair[Math.min(k, C[c].sigma_pair.length - 1)])} km`).join('<br>');
    ageTip.style.opacity = 1; ageTip.style.left = Math.min(px + 12, W - 140) + 'px'; ageTip.style.top = '10px'; };
  hit.onmouseleave = () => { ageTip.style.opacity = 0; xl.setAttribute('opacity', 0); };
}
new ResizeObserver(() => D && drawAge()).observe(ageSvg);

function batchSection() {
  const C = D.conjunctions, byId = new Map(project.map((o, i) => [o.id, i]));
  const counts = ['HIGH', 'MEDIUM', 'LOW'].map(r => C.filter(c => c.risk === r).length), best = C.slice().sort((a, b) => a.miss_km - b.miss_km)[0];
  $('#batchTitle').textContent = counts[0] + counts[1] ? t('batch.title', counts[0] + counts[1]) : t('batch.titleNone');
  $('#batchLede').textContent = t('batch.lede', C.length, ...counts, best ? fmtKm(best.miss_km) : '');
  $('#cTable tbody').innerHTML = C.slice().sort((a, b) => a.miss_km - b.miss_km).slice(0, 20).map(c => {
    const a = project[byId.get(c.id1)], b = project[byId.get(c.id2)];
    return `<tr data-a="${byId.get(c.id1) ?? ''}" data-b="${byId.get(c.id2) ?? ''}" data-t="${msOf(c.tca_jd)}"><td>${esc(a?.name || c.id1)} × ${esc(b?.name || c.id2)}<br><small style="color:var(--mute)">${c.id1} · ${c.id2}</small></td><td>${esc(c.class1)} / ${esc(c.class2)}</td><td class="n">${fmtUTC(msOf(c.tca_jd)).slice(0, 16)}</td><td class="n">${fmtKm(c.miss_km)}</td><td class="n">${(+c.rel_speed_kms).toFixed(2)}</td><td class="n">${fmtKm(c.sigma_km)}</td><td class="n">${fmtPc(c.pc_indicative)}</td><td><span class="risk ${esc(c.risk)}">${t('risk.' + c.risk)}</span></td></tr>`;
  }).join('');
  $$('#cTable tbody tr').forEach(tr => tr.onclick = () => {
    if (tr.dataset.a === '' || tr.dataset.b === '') return;
    if (st.objs !== project) useCatalogue(project, ['data.project']);
    document.getElementById('live').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
    setTimeout(() => focusPair(+tr.dataset.a, +tr.dataset.b, +tr.dataset.t), 500);
  });
}
const ICONS = ['<path d="M4 6h16M4 12h16M4 18h10"/>', '<circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="10" ry="4"/>', '<path d="M3 17l5-6 4 3 5-8 4 5"/>',
  '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12h8M12 8v8"/>', '<path d="M4 20V4M4 20h16"/><path d="M7 15l4-4 3 2 5-6"/>', '<circle cx="8" cy="12" r="4"/><circle cx="16" cy="12" r="4"/>'];
function methodSection() {
  $('#pipe').innerHTML = t('m.steps').map(([b, s], k) => `<div class="step"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">${ICONS[k]}</svg><b>${b}</b><small>${s}</small></div>`).join('');
  $('#adds').innerHTML = t('m.adds').map(x => `<li>${esc(x)}</li>`).join('');
  $('#care').innerHTML = t('m.care').map(x => `<li>${esc(x)}</li>`).join('');
  $('#foot').textContent = t('foot', D.generated.slice(0, 10));
}
function grow(root) { $$('[data-w]', root).forEach(i => { if (root.closest('.reveal')?.classList.contains('in') || reduce) i.style.width = i.dataset.w + '%'; }); }
const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); grow(e.target); } }), { threshold: .12 });
$$('.reveal').forEach(el => io.observe(el));
const navIO = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) $$('.top nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + e.target.id)); }), { rootMargin: '-45% 0px -50% 0px' });
$$('section[id]').forEach(s => navIO.observe(s));

/* ---------- language switch ---------- */
function applyLang() {
  document.documentElement.lang = lang;
  $$('[data-i18n]').forEach(e => e.textContent = t(e.dataset.i18n));
  $$('[data-i18n-ph]').forEach(e => e.placeholder = t(e.dataset.i18nPh));
  $('#langBtn').textContent = lang === 'ko' ? 'EN' : '한국어';
  $('#langBtn').setAttribute('aria-label', lang === 'ko' ? 'Switch to English' : '한국어로 보기');
  if (!D) return;
  $('#srcNote').textContent = t(...srcKey);
  renderPresets(); renderLegend(); renderCat(); renderLive(); renderObj(); renderStats(); renderInsights(); renderLoc(); renderOver();
  if (screened) renderRisk(); else $('#riskTitle').textContent = t('risk.title');
  accuracy(); mlSection(); research(); batchSection(); methodSection();
}
$('#langBtn').onclick = () => { lang = lang === 'ko' ? 'en' : 'ko'; store.set('ow.lang', lang); applyLang(); };

/* ---------- main loop ---------- */
let last = performance.now(), frame = 0;
function loop(now) {
  const dt = Math.min(now - last, 250); last = now; frame++;
  if (st.live) st.t = Date.now(); else if (!st.dragging) st.t += dt * st.speed;
  pUni.t.value = starU.t.value = now / 1000;
  earthG.rotation.y = satellite.gstime(new Date(st.t));
  sun.position.copy(sunDir(st.t)).multiplyScalar(10);
  updatePositions(false); updateSelection();
  if (st.follow !== undefined && st.follow === st.sel && st.objs[st.sel]?.ok && ctl && !tween) {   // keep a zoomed-in object centred
    const v = toV(st.objs[st.sel].r, new THREE.Vector3()), d = v.clone().sub(ctl.target); ctl.target.add(d); cam.position.add(d);
  } else if (st.follow !== st.sel) st.follow = undefined;
  if (st.pair) {
    const [i, j] = st.pair, a = st.objs[i], b = st.objs[j];
    if (a?.ok && b?.ok) {
      const va = toV(a.r, new THREE.Vector3()), vb = toV(b.r, new THREE.Vector3()), d = Math.hypot(a.r.x - b.r.x, a.r.y - b.r.y, a.r.z - b.r.z);
      pairLine.geometry.setFromPoints([va, vb]); pairLine.visible = true;
      if (ctl && !tween) ctl.target.lerp(va.clone().add(vb).multiplyScalar(.5), .08);
      place(lbls[0], a, `${a.name} · ${fmtKm(d)} km`); place(lbls[1], b, b.name);
    }
  } else { place(lbls[0], st.objs[st.sel], st.objs[st.sel]?.name); lbls[1].classList.add('hide'); }
  if (tween) { const k = Math.min((now - tween.s) / tween.ms, 1), e = ease(k); cam.position.lerpVectors(tween.p0, tween.p1, e); ctl.target.lerpVectors(tween.t0, tween.t1, e); if (k >= 1) tween = null; }
  if (frame % 10 === 0) {
    $('#simTime').textContent = fmtUTC(st.t) + ' UTC';
    const off = st.t - Date.now();
    $('#simRel').textContent = st.live ? t('time.live') : Math.abs(off) < 2000 ? t('time.now') : off > 0 ? t('dur.ahead', span(off)) : t('dur.earlier', span(off));
    if (!st.dragging) scrub.value = Math.round(off / 6e4);
    hud.style.opacity = st.pair || cam.position.distanceTo(ctl ? ctl.target : new THREE.Vector3()) < 2 || cam.position.length() < 3 ? .18 : 1;
    liveObj();
  }
  if (frame % 30 === 0 || mapDirty) { drawMap(); mapDirty = false; }
  if (frame % 120 === 0 && st.sel >= 0 && !st.pair && $('#passBox .sky-plot')) { const sv = $('#passBox .sky-plot'), o = st.objs[st.sel], p = passCache?.list?.[passSel]; if (p && !p.geo) sv.outerHTML = skyPlot(o, p); }
  if (ctl) ctl.update();
  if (renderer) renderer.render(scene, cam);
  requestAnimationFrame(loop);
}
setInterval(() => $('#clock span').textContent = fmtUTC(Date.now()).slice(11) + ' UTC', 1000);

/* ---------- current TLEs for the project catalogue (local / deployed server only) ---------- */
async function loadFresh() {
  try {
    const ctl2 = new AbortController(), to = setTimeout(() => ctl2.abort(), 90000);
    let txt = '';
    try { const r = await fetch('api/fresh?ids=' + project.map(o => o.id).join(','), { signal: ctl2.signal }); if (r.ok) txt = await r.text(); } catch (e) { /* no server */ }
    clearTimeout(to);
    if (!/^1 /m.test(txt)) {   // server missing or blocked: fetch the source groups from the browser (8 requests, cached 2 h)
      for (const g of ['cosmos-2251-debris', 'iridium-33-debris', 'fengyun-1c-debris', 'cosmos-1408-debris', 'resource', 'gps-ops', 'geo', 'molniya']) {
        try { txt += (await ctDirect('GROUP=' + g)) + '\n'; } catch (e) { if (!txt) return; }
      }
    }
    const got = new Map(parseTLE(txt).map(o => [o.id, o])); if (!got.size) return;
    const upd = project.map(o => { const n = got.get(o.id); return n && n.epoch > o.epoch ? makeObj(o.id, o.name, n.l1, n.l2, o.cls) || o : o; });
    const changed = upd.filter((o, i) => o !== project[i]).length; if (!changed) return;
    const wasProject = st.objs === project; project = upd;
    if (wasProject) useCatalogue(project, ['data.fresh', fmtUTC(Date.now()).slice(0, 16), changed]);
    batchSection(); toast(t('fresh.toast', changed), true);
  } catch (e) { /* hosted copy or offline: keep the exported TLEs */ }
}

/* ---------- boot ---------- */
(async () => {
  try {
    applyLang(); msg(t('loader.cat'));
    D = await (await fetch('data.json')).json();
    try { F = await (await fetch('forecasts.json')).json(); } catch (e) { F = {}; }
    project = D.objects.map(o => makeObj(o.id, o.name, o.l1, o.l2, o.cls)).filter(Boolean);
    decay = new Map((D.research?.decay || []).map(r => [r.norad, r]));
    msg(t('loader.img'));
    const tl = new THREE.TextureLoader(), load = u => new Promise(r => tl.load(u, r, undefined, () => r(null)));
    const [map, bump] = await Promise.all([load('assets/earth_bluemarble.jpg'), load('assets/earth_bump.jpg')]);
    if (map) { map.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 1; earthMat.map = map; earthMat.color.set(0xffffff); }
    if (bump) earthMat.bumpMap = bump;
    earthMat.needsUpdate = true;
    st.objs = project; buildPoints(); setPin();
    applyLang();
    if (renderer) ro.observe(renderer.domElement);
    $('#loader').classList.add('gone');
    flyTo(sunDir(Date.now()).add(new THREE.Vector3(0, .35, 0)).normalize().multiplyScalar(innerWidth < 600 ? 6.2 : 5.6), new THREE.Vector3(), 3200);
    requestAnimationFrame(loop);
    const freshP = loadFresh();
    await screen();
    computeOver();
    const top = st.conj.slice().sort((a, b) => a.miss - b.miss)[0];
    if (top && st.sel < 0 && !st.pair) { st.sel = top.i; lastTail = -1e18; renderObj(); updatePositions(true); }
    await freshP;
  } catch (e) { msg(t('loader.fail', e.message)); console.error(e); }
})();
}
