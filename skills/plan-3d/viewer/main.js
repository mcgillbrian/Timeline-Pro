import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/* ═════════════════════════ data model ═════════════════════════ */
const PLAN = window.PLAN;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const DAY = 86400000;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const T0 = parse(PLAN.startDate);
const idx = s => Math.round((parse(s) - T0) / DAY);

const STATUS = { pending: '#8792ab', progress: '#5b8cff', delayed: '#ff9f43', done: '#2ecc9a' };
const STATUS_NAME = { pending: 'Pending', progress: 'In progress', delayed: 'Delayed', done: 'Complete' };
(PLAN.lanes || []).forEach(l => { if (STATUS[l.id]) STATUS[l.id] = l.color; });
const PAL = ['#7bd389', '#22c3e6', '#f5c542', '#ff6a4d', '#a66bff', '#ff5d8f'];
const resById = new Map(PLAN.resources.map(r => [r.id, r]));
const _cc = new Map();
const C = hex => { let c = _cc.get(hex); if (!c) { c = new THREE.Color(hex); _cc.set(hex, c); } return c; };

/* ── tasks → nodes.  A row followed by a deeper row is a summary (group) row; everything else is a step. ── */
const rows = PLAN.tasks;
const groups = []; const items = []; let curG = null;
rows.forEach((t, i) => {
  const isSum = rows[i + 1] && rows[i + 1].level > t.level;
  if (isSum) { if (t.level === 0) { curG = { t, name: t.name.replace(/^\d+\.\s*/, ''), s: idx(t.scheduledStart), f: idx(t.scheduledFinish) + 1, nodes: [] }; groups.push(curG); } }
  else items.push({ t, g: t.level > 0 ? curG : null });
});
const nodes = [], byId = new Map();
items.forEach(({ t, g }) => {
  const ms = !!t.milestone, s = idx(t.scheduledStart), f = idx(t.scheduledFinish) + 1;
  const n = { t, g, ms, s, f: ms ? s : Math.max(f, s + 1), parts: [], preds: [], succs: [], st: { state: 'pending', pct: 0 }, a: 1 };
  n.dur = ms ? 0 : n.f - n.s;
  nodes.push(n); byId.set(t.id, n);
});
nodes.forEach(n => (n.t.deps || []).forEach(d => { const p = byId.get(d.id); if (p) { n.preds.push(p); p.succs.push(n); } }));
const TOTAL = Math.max(...nodes.map(n => n.f), ...groups.map(g => g.f)) + 1;
const BIG = nodes.length > 80;
const S = Math.min(0.42, 100 / TOTAL);          // world units per day
const X = d => d * S;
const LONG = TOTAL > 330;
const fmt = (i, o) => new Date(T0 + Math.floor(i) * DAY).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...(LONG ? { year: 'numeric' } : {}), ...(o || {}) });
const fmtMY = i => new Date(T0 + Math.floor(i) * DAY).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', year: '2-digit' }).replace(' ', " '");

/* ── phases: explicit groups if the plan has them, otherwise stages bounded by milestones ── */
let phases, phaseMode;
if (groups.length >= 2 && nodes.every(n => n.g)) {
  phaseMode = 'groups';
  phases = groups.map(g => ({ id: g.t.id, name: g.name, s: g.s, f: g.f, nodes: nodes.filter(n => n.g === g) }));
} else {
  phaseMode = 'stages';
  const msN = nodes.filter(n => n.ms).sort((a, b) => a.s - b.s);
  let bounds = [], bname = [];
  if (msN.length >= 2) { msN.forEach(m => { if (!bounds.length || bounds[bounds.length - 1] !== m.s) { bounds.push(m.s); bname.push(m.t.name); } }); }
  else { const K = 8; for (let i = 1; i < K; i++) { bounds.push(Math.round(TOTAL * i / K)); bname.push(null); } }
  const stageOf = n => { let k = 0; for (const b of bounds) if (n.ms ? b < n.s : b <= n.s) k++; return k; };
  const buckets = Array.from({ length: bounds.length + 1 }, () => []);
  nodes.forEach(n => buckets[stageOf(n)].push(n));
  phases = [];
  buckets.forEach((list, k) => {
    if (!list.length) return;
    const s = k ? bounds[k - 1] : 0, f = k < bounds.length ? bounds[k] + 1 : TOTAL;
    const name = bname[k] ? 'To ' + bname[k] : k >= bounds.length && bname[k - 1] ? 'After ' + bname[k - 1] : `Period ${phases.length + 1}`;
    phases.push({ id: 's' + k, name, s, f: Math.max(f, s + 1), nodes: list });
  });
}
phases.forEach((ph, i) => {
  ph.index = i;
  ph.color = phases.length <= PAL.length ? PAL[i % PAL.length] : '#' + new THREE.Color().setHSL(((i * 0.137) % 1), 0.62, 0.62).getHexString();
  ph.nodes.forEach(n => n.ph = ph);
});

/* ── layout.  banded = one band per phase (sequential plans); packed = Gantt-style rows (plans with parallel work) ── */
const seqOK = phases.every(ph => { let end = -1; return ph.nodes.filter(n => !n.ms).sort((a, b) => a.s - b.s).every(n => { const ok = n.s >= end; end = Math.max(end, n.f); return ok; }); });
const banded = phaseMode === 'groups' && seqOK;
let ROWS = 1, ROWH = 1.5, ZRAIL = 0;
if (banded) {
  const PZ = 3.6;
  phases.forEach((ph, i) => { ph.z = (i - (phases.length - 1) / 2) * PZ; ph.nodes.forEach(n => n.z = ph.z); });
} else {
  const ends = [];
  nodes.filter(n => !n.ms).sort((a, b) => a.s - b.s || b.f - a.f).forEach(n => {
    let r = ends.findIndex(e => e <= n.s); if (r < 0) { r = ends.length; ends.push(0); } ends[r] = n.f; n.row = r;
  });
  ROWS = Math.max(1, ends.length); ROWH = clamp(30 / ROWS, 0.55, 1.5);
  ZRAIL = (ROWS / 2 + 1.4) * ROWH;
  nodes.forEach(n => { n.z = n.ms ? ZRAIL : (n.row - (ROWS - 1) / 2) * ROWH; });
  phases.forEach(ph => ph.z = 0);
}
const BARD = banded ? 1.5 : ROWH * 0.78, BARH = banded ? 0.56 : 0.42, BARY = banded ? 0.32 : 0.24;
const MSY = banded ? 1.5 : 2.1;
nodes.forEach(n => { n.x0 = X(n.s); n.x1 = X(n.ms ? n.s : n.f); });
phases.forEach(ph => { ph.mid = new THREE.Vector3((X(ph.s) + X(ph.f)) / 2, 0, ph.z); ph.w = X(ph.f) - X(ph.s); });

/* resource lanes (stacked sub-rows where one resource has overlapping work → makes overload visible) */
const resLoad = PLAN.resources.map(r => {
  const mine = nodes.filter(n => n.t.resources.includes(r.id));
  const ends = [];
  mine.slice().sort((a, b) => a.s - b.s || b.f - a.f).forEach(n => {
    const span = n.ms ? n.s + 0.5 : n.f;
    let k = ends.findIndex(e => e <= n.s); if (k < 0) { k = ends.length; ends.push(0); } ends[k] = span; n['sub' + r.id] = k;
  });
  const ev = []; mine.filter(n => !n.ms).forEach(n => ev.push([n.s, 1], [n.f, -1]));
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); let cc = 0, peakW = 0; ev.forEach(e => { cc += e[1]; peakW = Math.max(peakW, cc); });
  return { r, tasks: mine.length, days: mine.reduce((a, n) => a + n.dur, 0), peak: Math.max(1, ends.length), peakW };
});
const maxLoad = Math.max(1, ...resLoad.map(l => l.days));
const totalSub = resLoad.reduce((a, l) => a + l.peak, 0);
const SUBP = clamp(40 / totalSub, 0.22, 0.7), LGAP = 0.55;
{
  const total = totalSub * SUBP + resLoad.length * LGAP; let z = -total / 2;
  resLoad.forEach(l => { l.z0 = z + LGAP / 2; l.depth = l.peak * SUBP; l.zc = l.z0 + l.depth / 2; z += l.depth + LGAP; });
  var RES_DEPTH = total;
}
const subZ = (l, k) => l.z0 + (k + 0.5) * SUBP;
const ALLDUR = nodes.reduce((a, n) => a + n.dur, 0) || 1;

/* ═════════════════════════ state ═════════════════════════ */
const _n = new Date();
const todayIdx = clamp(Math.round((Date.UTC(_n.getFullYear(), _n.getMonth(), _n.getDate()) - T0) / DAY), 0, TOTAL);
const state = { view: 'journey', src: 'plan', asOf: todayIdx, playing: false, selected: null, hover: null, resFilter: null, phaseFocus: null, tour: null };

/* ═════════════════════════ renderer / scene ═════════════════════════ */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
$('#app').appendChild(renderer.domElement);
const labelRenderer = new CSS2DRenderer({ element: $('#labels') });
labelRenderer.setSize(innerWidth, innerHeight);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070912);
const SPAN = Math.max(X(TOTAL), 30);
scene.fog = new THREE.FogExp2(0x070912, 0.011 * Math.min(1, 40 / SPAN * 1.6));
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 900);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.495; controls.minDistance = 2.5; controls.maxDistance = SPAN * 2.2;
const composer = new EffectComposer(renderer);
composer.setPixelRatio(Math.min(devicePixelRatio, 2)); composer.setSize(innerWidth, innerHeight);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.5, 0.7, 0.84));
composer.addPass(new OutputPass());
scene.add(new THREE.HemisphereLight(0x9fb4ff, 0x141428, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-10, 24, 18); scene.add(sun);

const gC = new THREE.Group(), gJ = new THREE.Group(), gR = new THREE.Group(), gG = new THREE.Group();
scene.add(gC, gJ, gR, gG);
const timeObjs = [];
const CX = X(TOTAL) / 2;

const labels = [];
function addLabel(html, cls, pos, view, parent, fadeNear) {
  const el = document.createElement('div'); el.className = cls; el.innerHTML = html;
  const o = new CSS2DObject(el); o.position.copy(pos); (parent || gC).add(o);
  const L = { o, el, view, fadeNear: fadeNear || 0, fadeW: 0 }; labels.push(L); return L;
}

// floor glow + stars
{
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, 'rgba(60,80,150,.55)'); gr.addColorStop(.5, 'rgba(25,32,70,.28)'); gr.addColorStop(1, 'rgba(7,9,18,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(SPAN * 3.7, SPAN * 2.3), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(CX, -0.06, 0); gC.add(floor);
  const N = 1400, p = new Float32Array(N * 3), k = SPAN / 35;
  for (let i = 0; i < N; i++) {
    const r = (70 + Math.random() * 90) * k, a = Math.random() * Math.PI * 2, e = Math.random() * 1.2 + 0.08;
    p[i * 3] = CX + Math.cos(a) * r; p[i * 3 + 1] = Math.sin(e) * r * 0.6; p[i * 3 + 2] = Math.sin(a) * r;
  }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(p, 3));
  gC.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xaab8ff, size: 0.35 * k, sizeAttenuation: true, transparent: true, opacity: 0.6, fog: false })));
}

/* time axis */
const ZMAX = Math.max(banded ? Math.max(...phases.map(p => Math.abs(p.z))) + 3.3 : ZRAIL + 2.4, RES_DEPTH / 2 + 2.4);
{
  const pts = [], ticks = [];
  if (TOTAL <= 120) { for (let d = 0; d <= TOTAL; d += 7) ticks.push([d, fmt(d), '']); }
  else {
    const months = []; for (let d = 0; d <= TOTAL; d++) { const dt = new Date(T0 + d * DAY); if (dt.getUTCDate() === 1) months.push(d); }
    const stride = months.length <= 14 ? 1 : months.length <= 30 ? 3 : 6;
    months.forEach((d, i) => { if (i % stride === 0) ticks.push([d, fmtMY(d), '']); });
  }
  ticks.forEach(([d, text]) => { pts.push(X(d), 0, -ZMAX + 1.2, X(d), 0, ZMAX - 1.2); addLabel(text, 'tick', new THREE.Vector3(X(d), 0, ZMAX - 0.4), 'both'); });
  for (let d = 0; d <= TOTAL; d++) {
    const dt = new Date(T0 + d * DAY);
    if (TOTAL <= 120 ? dt.getUTCDate() === 1 : (dt.getUTCMonth() === 0 && dt.getUTCDate() === 1))
      addLabel(TOTAL <= 120 ? dt.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).toUpperCase() : String(dt.getUTCFullYear()), 'tick m', new THREE.Vector3(X(d), 0, ZMAX + 1.3), 'both');
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const tl = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x3a4570, transparent: true, opacity: 0.4 })); gC.add(tl); timeObjs.push(tl);
  const ax = new THREE.BufferGeometry(); ax.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, ZMAX - 1.2, X(TOTAL), 0, ZMAX - 1.2], 3));
  const al = new THREE.Line(ax, new THREE.LineBasicMaterial({ color: 0x5d6a9e })); gC.add(al); timeObjs.push(al);
}

/* ═════════════════════════ shared bar / milestone builders ═════════════════════════ */
const boxG = new THREE.BoxGeometry(1, 1, 1); boxG.translate(0.5, 0, 0);
const edgesG = new THREE.EdgesGeometry(boxG);
const msG = new THREE.OctahedronGeometry(1, 0);
const pickJ = [], pickR = [];
const GAP = Math.min(0.03, S * 0.2);

function makeBar(group, pickList, node, x0, w, y, h, d, z, extra, withEdges = true) {
  const ww = Math.max(w - GAP * 2, 0.02);
  const shell = new THREE.Mesh(boxG, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.14, depthWrite: false }));
  shell.scale.set(ww, h, d); shell.position.set(x0 + GAP, y, z);
  const fill = new THREE.Mesh(boxG, new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.15, transparent: true }));
  fill.scale.set(1e-4, h * 0.92, d * 0.86); fill.position.set(x0 + GAP, y, z);
  group.add(shell, fill);
  let edges = null;
  if (withEdges) { edges = new THREE.LineSegments(edgesG, new THREE.LineBasicMaterial({ transparent: true })); edges.scale.copy(shell.scale); edges.position.copy(shell.position); group.add(edges); }
  shell.userData = { node, ...(extra || {}) }; pickList.push(shell);
  const part = { kind: 'bar', shell, edges, fill, w: ww, grp: group, ...(extra || {}) };
  node.parts.push(part); return part;
}
function makeMilestone(group, pickList, node, x, y, z, size, extra) {
  const m = new THREE.Mesh(msG, new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.3, transparent: true }));
  m.scale.set(size, size * 1.35, size); m.position.set(x, y, z); group.add(m);
  m.userData = { node, ...(extra || {}) }; pickList.push(m);
  const part = { kind: 'ms', shell: m, grp: group, ...(extra || {}) };
  node.parts.push(part); return part;
}

/* ═════════════════════════ JOURNEY view ═════════════════════════ */
const roadPts = [];
if (banded) {
  phases.forEach((ph, i) => roadPts.push(new THREE.Vector3(X(ph.s) + (i ? 0.5 : 0), 0.03, ph.z), new THREE.Vector3(X(ph.f) - (i < phases.length - 1 ? 0.5 : -0.2), 0.03, ph.z)));
} else roadPts.push(new THREE.Vector3(0, 0.03, ZRAIL), new THREE.Vector3(X(TOTAL), 0.03, ZRAIL));
const road = new THREE.CatmullRomCurve3(roadPts, false, 'centripetal');
const roadSamples = road.getSpacedPoints(800);
function zAtX(x) {
  if (!banded) return ZRAIL;
  if (x <= roadSamples[0].x) return roadSamples[0].z;
  for (let i = 1; i < roadSamples.length; i++) if (roadSamples[i].x >= x) { const a = roadSamples[i - 1], b = roadSamples[i], t = (x - a.x) / Math.max(1e-6, b.x - a.x); return a.z + (b.z - a.z) * t; }
  return roadSamples[roadSamples.length - 1].z;
}
gJ.add(new THREE.Mesh(new THREE.TubeGeometry(road, 300, 0.05 * Math.max(1, SPAN / 60), 6, false), new THREE.MeshBasicMaterial({ color: 0xf5c542, transparent: true, opacity: 0.55 })));

const slabDepth = banded ? 2.5 : ROWS * ROWH + 1.2;
phases.forEach((ph, pi) => {
  const w = ph.w;
  const slab = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, slabDepth), new THREE.MeshBasicMaterial({ color: ph.color, transparent: true, opacity: banded ? 0.09 : 0.05 + (pi % 2) * 0.03, depthWrite: false }));
  slab.position.set(X(ph.s) + w / 2, -0.02, ph.z); gJ.add(slab);
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(slab.geometry), new THREE.LineBasicMaterial({ color: ph.color, transparent: true, opacity: 0.45 }));
  e.position.copy(slab.position); gJ.add(e);
  const steps = ph.nodes.filter(n => !n.ms).length, ly = banded ? (pi % 2 ? 5.6 : 3.3) : 3.2 + (pi % 3) * 2.3;
  ph.lbl = addLabel(`<b>${esc(ph.name)}</b><span>${fmt(ph.s)} → ${fmt(ph.f - 1)} · ${steps} steps</span><i><u style="width:0%"></u></i>`, 'phl',
    new THREE.Vector3(ph.mid.x, ly, banded ? ph.z : -slabDepth / 2 - 0.4), 'journey', gJ);
  ph.lbl.el.style.setProperty('--c', ph.color); ph.lbl.fadeW = ph.w;
});
if (!banded) phases.forEach(ph => { /* faint divider walls at stage edges */
  const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(X(ph.f), 0, -slabDepth / 2), new THREE.Vector3(X(ph.f), 0, slabDepth / 2)]);
  gJ.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: ph.color, transparent: true, opacity: 0.35 })));
});

nodes.forEach(n => {
  if (n.ms) {
    const p = makeMilestone(gJ, pickJ, n, n.x0, MSY, n.z, banded ? 0.42 : 0.5 * Math.max(1, SPAN / 60));
    p.stem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(n.x0, 0, n.z), new THREE.Vector3(n.x0, MSY - 0.4, n.z)]), new THREE.LineBasicMaterial({ color: n.ph.color, transparent: true, opacity: 0.5 }));
    gJ.add(p.stem);
    if (!banded) { // a translucent “gate” across all rows
      const gate = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateY(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide }));
      gate.scale.set(1, 2.2, ROWS * ROWH + 1); gate.position.set(n.x0, 1.1, 0); gJ.add(gate);
    }
    n.lbl = addLabel(`◆ ${esc(n.t.name)}<small>${fmt(n.s)}</small>`, 'lbl ms', new THREE.Vector3(n.x0, MSY + 1.1, n.z), 'journey', gJ, 12 * Math.max(1, SPAN / 60));
  } else {
    makeBar(gJ, pickJ, n, n.x0, n.x1 - n.x0, BARY, BARH, BARD, n.z);
    n.lbl = addLabel(`${esc(n.t.name)}<small>${fmt(n.s)} – ${fmt(n.f - 1)} · ${n.dur}d</small>`, 'lbl', new THREE.Vector3((n.x0 + n.x1) / 2, BARY + 0.8, n.z), 'journey', gJ, banded ? 10 : 7);
  }
  n.lbl.node = n;
});

/* dependency links (tubes for small plans; one batched line-set for big ones) */
const links = [];
const anchor = (n, end) => n.ms ? new THREE.Vector3(n.x0, MSY, n.z) : new THREE.Vector3(end ? n.x1 : n.x0, BARY + BARH / 2 + 0.05, n.z);
nodes.forEach(n => n.preds.forEach(p => {
  const a = anchor(p, true), b = anchor(n, false);
  if (a.distanceTo(b) < 0.02) return;
  const mid = a.clone().lerp(b, 0.5); mid.y += (banded ? 0.9 : 0.6 + Math.min(2, a.distanceTo(b) * 0.08)) + Math.abs(a.z - b.z) * 0.12;
  links.push({ curve: new THREE.QuadraticBezierCurve3(a, mid, b), from: p, to: n, off: Math.random(), mat: { opacity: 0.55 } });
}));
let linkLines = null; const LSEG = 10;
if (!BIG) {
  links.forEach(l => {
    l.mat = new THREE.MeshBasicMaterial({ color: 0x6fa0ff, transparent: true, opacity: 0.55 });
    l.mesh = new THREE.Mesh(new THREE.TubeGeometry(l.curve, 24, 0.022, 5, false), l.mat); gJ.add(l.mesh);
  });
} else {
  const P = new Float32Array(links.length * LSEG * 6), Cc = new Float32Array(links.length * LSEG * 6);
  links.forEach((l, i) => { const pts = l.curve.getPoints(LSEG); for (let k = 0; k < LSEG; k++) { const o = (i * LSEG + k) * 6; P.set([pts[k].x, pts[k].y, pts[k].z, pts[k + 1].x, pts[k + 1].y, pts[k + 1].z], o); } });
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('color', new THREE.BufferAttribute(Cc, 3));
  linkLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 })); linkLines.frustumCulled = false; gJ.add(linkLines);
}
const pulses = new THREE.InstancedMesh(new THREE.SphereGeometry(0.07 * Math.max(1, SPAN / 60), 8, 8), new THREE.MeshBasicMaterial({ color: 0xbcd4ff }), Math.max(1, links.length));
gJ.add(pulses);

/* ═════════════════════════ RESOURCES view (built on first visit) ═════════════════════════ */
let resBuilt = false;
function buildRes() {
  resBuilt = true;
  const lite = nodes.reduce((a, n) => a + n.t.resources.length, 0) > 250;
  resLoad.forEach((l, k) => {
    const r = l.r, depth = l.depth + LGAP * 0.6;
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(X(TOTAL), depth), new THREE.MeshBasicMaterial({ color: r.color, transparent: true, opacity: k % 2 ? 0.04 : 0.07, depthWrite: false }));
    strip.rotation.x = -Math.PI / 2; strip.position.set(X(TOTAL) / 2, -0.01, l.zc); gR.add(strip);
    const warn = l.peakW > 1 ? ` · <span style="color:#ff9f43">peak ${l.peakW}×</span>` : '';
    const L = addLabel(`${esc(r.name)}<small>${l.tasks} steps · ${l.days}d${warn}</small>`, 'lane', new THREE.Vector3(-0.5, 0.1, l.zc), 'res', gR);
    L.el.style.pointerEvents = 'auto'; L.el.style.cursor = 'pointer'; L.el.onclick = () => toggleResFilter(r.id);
  });
  phases.forEach(ph => {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(ph.w, RES_DEPTH + 0.6), new THREE.MeshBasicMaterial({ color: ph.color, transparent: true, opacity: 0.045, depthWrite: false }));
    s.rotation.x = -Math.PI / 2; s.position.set(X(ph.s) + ph.w / 2, -0.015, 0); gR.add(s);
    addLabel(`<b>${esc(ph.name)}</b>`, 'phl', new THREE.Vector3(X(ph.s) + ph.w / 2, 0.05, -RES_DEPTH / 2 - 0.6 - (ph.index % 2) * 1.1), 'res', gR).el.style.setProperty('--c', ph.color);
  });
  const bh = Math.max(0.16, SUBP * 0.7);
  nodes.forEach(n => n.t.resources.forEach(rid => {
    const l = resLoad.find(x => x.r.id === rid), r = l.r, z = subZ(l, n['sub' + rid] || 0), extra = { res: r };
    if (n.ms) makeMilestone(gR, pickR, n, n.x0, bh + 0.2, z, Math.max(0.12, SUBP * 0.35), extra);
    else makeBar(gR, pickR, n, n.x0, n.x1 - n.x0, bh / 2 + 0.01, bh, SUBP * 0.8, z, extra, !lite);
  }));
  nodes.forEach(styleNode);
}

/* ═════════════════════════ “now” marker + the Ring ═════════════════════════ */
const nowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateY(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xf5c542, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide }));
nowPlane.scale.set(1, 7, ZMAX * 2); nowPlane.position.y = 3.5;
nowPlane.add(new THREE.LineSegments(new THREE.EdgesGeometry(nowPlane.geometry), new THREE.LineBasicMaterial({ color: 0xf5c542, transparent: true, opacity: 0.6 })));
gC.add(nowPlane); timeObjs.push(nowPlane);
const nowLabel = addLabel('', 'now', new THREE.Vector3(0, 7.2, 0), 'both');
const ringScale = Math.max(1, SPAN / 60);
const ring = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.085, 20, 64), new THREE.MeshStandardMaterial({ color: 0xffc83d, metalness: 1, roughness: 0.22, emissive: 0xff9d00, emissiveIntensity: 0.9 }));
ring.add(new THREE.PointLight(0xffb84a, 14, 9, 1.6));
const ringBeam = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -2.3, 0)]), new THREE.LineBasicMaterial({ color: 0xffc83d, transparent: true, opacity: 0.5 }));
const ringGroup = new THREE.Group(); ringGroup.add(ring, ringBeam); ringGroup.scale.setScalar(ringScale); gC.add(ringGroup); timeObjs.push(ringGroup);

/* ═════════════════════════ NETWORK view (force-directed, built on first visit) ═════════════════════════ */
const pickG = [], gn = [], gPerson = new Map(), gEdges = [], depE = [], asgE = [];
let GB = false, depLines, asgLines, gPulses, graphR = 20;
const G = { alpha: 1 };
const rngSeed = (() => { let x = 12345; return () => (x = (x * 16807) % 2147483647) / 2147483647 - 0.5; })();
function buildGraph() {
  GB = true;
  const N = nodes.length, GW = clamp(N * 1.6, 46, 150), rf = clamp(Math.sqrt(29 / N), 0.22, 1);
  G.rf = rf;
  nodes.forEach(n => {
    const tx = (((n.s + n.f) / 2) / TOTAL - 0.5) * GW;
    const g = { kind: 'task', n, tx, pos: new THREE.Vector3(tx, rngSeed() * 8, rngSeed() * 12), vel: new THREE.Vector3() };
    const r = n.ms ? 0.34 : 0.2 + 0.07 * Math.sqrt(n.dur);
    const mesh = new THREE.Mesh(n.ms ? new THREE.OctahedronGeometry(r, 0) : new THREE.SphereGeometry(r, 14, 10), new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.2, transparent: true }));
    if (n.ms) mesh.scale.y = 1.3;
    gG.add(mesh); mesh.userData = { node: n }; pickG.push(mesh); g.mesh = mesh;
    n.parts.push({ kind: 'gn', shell: mesh, grp: gG });
    n.g2 = g; gn.push(g);
    n.glbl = addLabel(`${n.ms ? '◆ ' : ''}${esc(n.t.name)}`, 'lbl' + (n.ms ? ' ms' : ''), g.pos, 'graph', gG, 12); n.glbl.node = n;
  });
  resLoad.forEach(l => {
    const r = l.r, rad = 0.38 + 0.55 * (l.days / maxLoad);
    const g = { kind: 'person', r, l, pos: new THREE.Vector3(rngSeed() * 30, rngSeed() * 10, rngSeed() * 14), vel: new THREE.Vector3(), a: 1, rad };
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(rad, 28, 20), new THREE.MeshStandardMaterial({ color: r.color, emissive: r.color, emissiveIntensity: 0.55, roughness: 0.25, metalness: 0.1, transparent: true }));
    mesh.userData = { person: g }; gG.add(mesh); pickG.push(mesh); g.mesh = mesh; gn.push(g); gPerson.set(r.id, g);
    g.lbl = addLabel(`<b style="color:${r.color}">${esc(r.name)}</b><small>${l.days}d · ${l.tasks} steps</small>`, 'lbl', g.pos, 'graph', gG, 0);
  });
  nodes.forEach(n => {
    n.preds.forEach(p => { const e = { a: n.g2, b: p.g2, kind: 'dep', rest: 1.7, k: 0.28 }; gEdges.push(e); depE.push(e); });
    n.t.resources.forEach(id => { const e = { a: n.g2, b: gPerson.get(id), kind: 'asg', rest: 4, k: 0.02 / Math.sqrt(Math.max(1, N / 29)), color: new THREE.Color(resById.get(id).color) }; gEdges.push(e); asgE.push(e); });
  });
  const mk = (list, opacity) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(list.length * 6), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(list.length * 6), 3));
    const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity })); l.frustumCulled = false; gG.add(l); return l;
  };
  depLines = mk(depE, 1); asgLines = mk(asgE, 0.8);
  gPulses = new THREE.InstancedMesh(new THREE.SphereGeometry(0.06, 8, 8), new THREE.MeshBasicMaterial({ color: 0xcfe0ff }), Math.max(1, depE.length)); gG.add(gPulses);
  const warm = N > 150 ? 300 : 420; for (let i = 0; i < warm; i++) simStep();
  graphR = Math.max(...gn.map(g => g.pos.length()), 10);
  presets.graph = { p: [0, graphR * 0.7, graphR * 1.55 + 6], t: [0, 0, 0] };
  presets.graphTop = { p: [0, graphR * 2.3 + 6, 2], t: [0, 0, 0] };
  updateGraphGeometry(); nodes.forEach(styleNode); styleGraph();
}
function simStep() {
  const a = G.alpha, rf = G.rf, d = simStep._d || (simStep._d = new THREE.Vector3());
  for (let i = 0; i < gn.length; i++) for (let j = i + 1; j < gn.length; j++) {
    const A = gn[i], B = gn[j]; d.subVectors(A.pos, B.pos);
    const d2 = Math.max(d.lengthSq(), 0.3), pp = A.kind === 'person' && B.kind === 'person';
    const f = ((pp ? 34 : (A.kind === 'person' || B.kind === 'person') ? 14 : 6) * rf * a) / d2;
    d.normalize().multiplyScalar(f); A.vel.add(d); B.vel.sub(d);
  }
  for (const e of gEdges) { d.subVectors(e.b.pos, e.a.pos); const len = Math.max(d.length(), 1e-3), f = (len - e.rest) * e.k * a; d.multiplyScalar(f / len); e.a.vel.add(d); e.b.vel.sub(d); }
  for (const g of gn) {
    if (g.kind === 'task') g.vel.x += (g.tx - g.pos.x) * 0.045;
    g.vel.multiplyScalar(0.8).addScaledVector(g.pos, -0.012 * (g.kind === 'person' ? 1.5 : 1) * (g.kind === 'task' ? 1 : 1));
    g.pos.add(g.vel);
  }
  G.alpha = Math.max(0.03, a * 0.992);
}
function updateGraphGeometry() {
  gn.forEach(g => { g.mesh.position.copy(g.pos); if (g.kind === 'task') g.mesh.rotation.y += 0.01; });
  const wr = (lines, list) => {
    const P = lines.geometry.attributes.position.array;
    list.forEach((e, i) => { P[i * 6] = e.a.pos.x; P[i * 6 + 1] = e.a.pos.y; P[i * 6 + 2] = e.a.pos.z; P[i * 6 + 3] = e.b.pos.x; P[i * 6 + 4] = e.b.pos.y; P[i * 6 + 5] = e.b.pos.z; });
    lines.geometry.attributes.position.needsUpdate = true;
  };
  wr(depLines, depE); wr(asgLines, asgE);
}
const gAlpha = g => g.kind === 'task' ? g.n.a : g.a;
function styleGraph() {
  if (!GB) return;
  const sel = state.selected, f = state.resFilter;
  gPerson.forEach((g, id) => {
    let a = 1; if (sel && !sel.t.resources.includes(id)) a = 0.18; if (f && f !== id) a = Math.min(a, 0.18);
    g.a = a; g.mesh.material.opacity = a; g.mesh.material.emissiveIntensity = (f === id ? 1.1 : 0.55) * (a < 1 ? 0.5 : 1); g.lbl.el.style.opacity = a < 1 ? 0.35 : 1;
  });
  const paint = (lines, list) => {
    const Cc = lines.geometry.attributes.color.array;
    list.forEach((e, i) => {
      let a = Math.min(gAlpha(e.a), gAlpha(e.b));
      if (sel && e.kind === 'dep') a = (e.a.n === sel || e.b.n === sel) ? 1 : 0.06;
      if (sel && e.kind === 'asg') a = (e.a.n === sel) ? 1 : 0.04;
      if (f && e.kind === 'asg') a = e.b.r.id === f ? 1 : 0.03;
      const c = e.kind === 'dep' ? (sel && a === 1 ? C(0xffe08a) : C(0x7fa8ff)) : e.color, k = (e.kind === 'dep' ? 1 : 0.55) * a;
      for (let v = 0; v < 2; v++) { Cc[i * 6 + v * 3] = c.r * k; Cc[i * 6 + v * 3 + 1] = c.g * k; Cc[i * 6 + v * 3 + 2] = c.b * k; }
    });
    lines.geometry.attributes.color.needsUpdate = true;
  };
  paint(depLines, depE); paint(asgLines, asgE);
}

/* ═════════════════════════ status & styling ═════════════════════════ */
function statusOf(n) {
  const a = state.asOf;
  if (state.src === 'plan') {
    if (n.ms) return { state: a > n.s ? 'done' : 'pending', pct: a > n.s ? 1 : 0 };
    const pct = clamp((a - n.s) / (n.f - n.s), 0, 1);
    return { state: pct >= 1 ? 'done' : pct > 0 ? 'progress' : 'pending', pct };
  }
  const pct = clamp((n.t.progress || 0) / 100, 0, 1);
  if (pct >= 1) return { state: 'done', pct };
  const overdue = a >= n.f + (n.ms ? 1 : 0);
  return { state: overdue ? 'delayed' : pct > 0 ? 'progress' : 'pending', pct };
}
const isNeighbor = (a, b) => a.preds.includes(b) || a.succs.includes(b);

function styleNode(n) {
  let a = 1; const sel = state.selected;
  if (sel && sel !== n && !isNeighbor(sel, n)) a = 0.2;
  if (state.resFilter && !n.t.resources.includes(state.resFilter)) a = Math.min(a, 0.12);
  if (state.phaseFocus && n.ph !== state.phaseFocus) a = Math.min(a, 0.3);
  const boost = (n === state.hover || n === sel) ? 1 : 0;
  const st = n.st, sc = STATUS[st.state];
  const key = st.state + '|' + Math.round(st.pct * 300) + '|' + a + '|' + boost;
  n.a = a;
  for (const p of n.parts) {
    if (!p.grp.visible) { p._k = null; continue; }
    if (p._k === key) continue; p._k = key;
    const base = p.res ? p.res.color : sc;
    if (p.kind === 'bar') {
      p.shell.material.color.copy(C(base)); p.shell.material.opacity = (0.13 + boost * 0.14) * (a < 1 ? 0.7 : 1);
      if (p.edges) { p.edges.material.color.copy(C(st.state === 'delayed' ? STATUS.delayed : (p.res ? p.res.color : n.ph.color))); p.edges.material.opacity = (0.55 + boost * 0.45) * a; }
      const f = p.fill; f.visible = st.pct > 0.001; f.scale.x = Math.max(1e-4, p.w * st.pct);
      f.material.color.copy(C(base)); f.material.emissive.copy(C(base)); f.material.emissiveIntensity = 0.35 + boost * 0.5; f.material.opacity = a;
    } else if (p.kind === 'gn') {
      const m = p.shell.material, c = C(st.state === 'pending' ? n.ph.color : sc);
      m.color.copy(c); m.emissive.copy(c); m.emissiveIntensity = (st.state === 'pending' ? 0.3 : 0.8) + boost * 0.6; m.opacity = a;
    } else {
      const m = p.shell.material, c = C(st.state === 'pending' ? (p.res ? p.res.color : n.ph.color) : base);
      m.color.copy(c); m.emissive.copy(c); m.emissiveIntensity = (st.state === 'pending' ? 0.18 : 0.55) + boost * 0.6; m.opacity = a * (st.state === 'pending' ? 0.8 : 1);
      if (p.stem) p.stem.material.opacity = 0.5 * a;
    }
  }
}
function styleLinks() {
  const sel = state.selected;
  if (!BIG) {
    links.forEach(l => { const hot = sel && (l.from === sel || l.to === sel); l.mat.opacity = sel ? (hot ? 1 : 0.07) : 0.55; l.mat.color.set(hot ? 0xffe08a : 0x6fa0ff); });
  } else {
    const Cc = linkLines.geometry.attributes.color.array, blue = C(0x6fa0ff), gold = C(0xffe08a);
    links.forEach((l, i) => {
      const hot = sel && (l.from === sel || l.to === sel), k = sel ? (hot ? 1 : 0.07) : 0.5, c = hot ? gold : blue; l.mat.opacity = sel ? (hot ? 1 : 0.07) : 0.55;
      for (let v = 0; v < LSEG * 2; v++) { const o = (i * LSEG * 2 + v) * 3; Cc[o] = c.r * k; Cc[o + 1] = c.g * k; Cc[o + 2] = c.b * k; }
    });
    linkLines.geometry.attributes.color.needsUpdate = true;
  }
  styleGraph();
}
function refresh() {
  nodes.forEach(n => { n.st = statusOf(n); });
  nodes.forEach(styleNode); if (state.selected || state.resFilter || !refresh._init) { styleLinks(); refresh._init = true; }
  const x = X(state.asOf); nowPlane.position.x = x; nowLabel.o.position.x = x;
  nowLabel.el.textContent = `${state.src === 'plan' ? 'PLANNED POSITION' : 'AS OF'} · ${fmt(state.asOf)}`;
  phases.forEach(ph => {
    const d = ph.nodes.reduce((a, n) => a + n.dur, 0), done = ph.nodes.reduce((a, n) => a + n.dur * n.st.pct, 0);
    ph.lbl.el.querySelector('u').style.width = (d ? done / d * 100 : 0) + '%';
  });
  const counts = { pending: 0, progress: 0, delayed: 0, done: 0 }; nodes.forEach(n => counts[n.st.state]++);
  const pct = nodes.reduce((a, n) => a + n.dur * n.st.pct, 0) / ALLDUR;
  $('#c-pct').textContent = Math.round(pct * 100) + '%';
  $('#c-left').textContent = (LONG ? (Math.max(0, TOTAL - 1 - state.asOf) / 30.4).toFixed(1) + ' mo' : Math.max(0, Math.ceil(TOTAL - 1 - state.asOf)) + 'd');
  $('#stack').innerHTML = ['done', 'progress', 'delayed', 'pending'].map(k => `<i style="width:${counts[k] / nodes.length * 100}%;background:${STATUS[k]}"></i>`).join('');
  $('#legend').innerHTML = ['done', 'progress', 'delayed', 'pending'].map(k => `<em style="--c:${STATUS[k]}">${STATUS_NAME[k]} ${counts[k]}</em>`).join('');
  $('#asof').textContent = (Math.floor(state.asOf) === todayIdx && !state.playing ? 'Today · ' : '') + fmt(state.asOf, { weekday: 'short', year: 'numeric' });
  $('#slider').value = state.asOf;
  if (!state.selected) renderPanel(true);
}

/* ═════════════════════════ panel ═════════════════════════ */
const chipRes = id => { const r = resById.get(id); return `<span class="chip ${state.resFilter === id ? 'on' : ''}" style="--c:${r.color}" data-res="${id}">${esc(r.name)}</span>`; };
const peakParallel = (() => { const ev = []; nodes.filter(n => !n.ms).forEach(n => { ev.push([n.s, 1], [n.f, -1]); }); ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); let c = 0, m = 0; ev.forEach(e => { c += e[1]; m = Math.max(m, c); }); return m; })();
function renderPanel(keepScroll) {
  const el = $('#panel'), top = el.scrollTop, n = state.selected;
  if (!n) {
    const crit = nodes.filter(x => x.t.critical).length, ms = nodes.filter(x => x.ms).length;
    const slackVals = nodes.filter(x => !x.t.critical).map(x => x.t.slackDays || 0), maxSlack = slackVals.length ? Math.max(...slackVals) : 0;
    const insight = PLAN.critKnown === false
      ? `The file has no critical-path data. Open it in Timeline Pro and save it to include slack and the critical path. At peak, <b>${peakParallel}</b> steps run in parallel.`
      : crit === nodes.length
      ? `<b>${crit} of ${nodes.length}</b> steps are on the critical path — zero slack anywhere. Every step is a finish-to-start dependency on the one before, so there is no parallel work: any slip moves the finish date day-for-day.`
      : `<b>${crit} of ${nodes.length}</b> steps are on the critical path (zero slack); the other ${nodes.length - crit} have up to <b>${maxSlack} days</b> of float. At peak, <b>${peakParallel}</b> steps run in parallel.`;
    const heavy = resLoad.filter(l => l.peakW > 1).sort((a, b) => b.peakW - a.peakW)[0];
    const msList = nodes.filter(x => x.ms).sort((a, b) => a.s - b.s);
    el.innerHTML = `
      <h2>Plan overview</h2>
      <div class="meta">${fmt(0, { month: 'long', year: 'numeric' })} → ${fmt(TOTAL - 1, { month: 'long', year: 'numeric' })} · ${TOTAL - 1} calendar days</div>
      <div class="insight">${insight}</div>
      ${heavy ? `<div class="insight" style="border-color:#ff9f43;background:rgba(255,159,67,.07)"><b>${esc(heavy.r.name)}</b> is double-booked up to <b>${heavy.peakW}×</b> at once. Switch to <i>Resources</i>: tall stacks are overloaded people.</div>` : ''}
      <p class="meta">${phases.length} ${phaseMode === 'groups' ? 'phases' : 'stages (split at milestones)'} · ${nodes.length - ms} work steps · ${ms} milestones · ${PLAN.resources.length} resources</p>
      <h3>Who carries the load <span style="text-transform:none;letter-spacing:0">(days of assigned work)</span></h3>
      <div class="reslist">${resLoad.slice().sort((a, b) => b.days - a.days).map(l => `
        <div class="row ${state.resFilter === l.r.id ? 'on' : ''}" data-res="${l.r.id}" style="--c:${l.r.color}">
          <span>${esc(l.r.name)}</span><div class="bar"><i style="width:${l.days / maxLoad * 100}%"></i></div><span class="n">${l.days}d</span></div>`).join('')}</div>
      <p class="meta" style="margin-top:8px">Click a name to spotlight that person's work in any view.</p>
      ${ms && ms <= 24 ? `<h3>Milestones</h3>${msList.map(x => `<a class="link" data-node="${x.t.id}">◆ ${esc(x.t.name)} <span class="meta">· ${fmt(x.s)}</span></a>`).join('')}` : ''}
      ${state.view === 'graph' ? `<h3>Reading the network</h3><p class="meta"><b>Large orbs</b> are people, sized by assigned days. <b>Small shapes</b> are steps (diamonds are milestones), coloured by status. <b style="color:#7fa8ff">Bright lines</b> are dependencies; <b>faint coloured lines</b> connect each step to its people. Time is pinned left → right; people drift toward the work they share. Click a person to isolate them.</p>` : ''}
      ${state.view === 'res' ? `<h3>Reading the lanes</h3><p class="meta">One lane per person. When someone has overlapping work the lane stacks into sub-rows, so <b>height = how many things they are doing at once</b>.</p>` : ''}
      <h3>How to explore</h3>
      <p class="meta">Drag to orbit · scroll to zoom · right-drag to pan · click any bar or diamond for detail · scrub or play the timeline · use the guided tour for a walkthrough.</p>
      <h3>About the progress data</h3>
      <p class="meta">${state.src === 'plan'
        ? 'Showing <b>planned pace</b>: what the plan says should be done by the selected date, as if the project ran perfectly on schedule.'
        : 'Showing <b>the file as saved</b> (recorded % complete). Anything whose planned finish has passed and is not complete is flagged <span style="color:' + STATUS.delayed + '">Delayed</span>.'}</p>`;
  } else {
    const t = n.t, st = n.st;
    const list = arr => arr.length ? arr.slice(0, 14).map(x => `<a class="link" data-node="${x.t.id}">${x.ms ? '◆' : '▸'} ${esc(x.t.name)}</a>`).join('') + (arr.length > 14 ? `<span class="meta">+ ${arr.length - 14} more</span>` : '') : '<span class="meta">none</span>';
    el.innerHTML = `
      <a class="link" id="back" style="margin-bottom:8px">← Plan overview</a>
      <span class="badge" style="--c:${STATUS[st.state]}">${STATUS_NAME[st.state]}${n.ms ? '' : ' · ' + Math.round(st.pct * 100) + '%'}</span>
      <span class="chip" style="--c:${n.ph.color};cursor:default">${esc(n.ph.name)}</span>
      <h2 style="margin-top:8px">${n.ms ? '◆ ' : ''}${esc(t.name)}</h2>
      <dl class="kv" style="margin-top:10px">
        <dt>${n.ms ? 'Date' : 'Start'}</dt><dd>${fmt(n.s, { weekday: 'short', year: 'numeric' })}</dd>
        ${n.ms ? '' : `<dt>Finish</dt><dd>${fmt(n.f - 1, { weekday: 'short', year: 'numeric' })}</dd><dt>Duration</dt><dd>${n.dur} day${n.dur === 1 ? '' : 's'}</dd>`}
        <dt>Slack</dt><dd>${PLAN.critKnown === false ? 'not in file' : (t.slackDays ?? 0) + ' days'} ${t.critical ? '· <b style="color:#ffb84a">critical path</b>' : ''}</dd>
        <dt>Recorded</dt><dd>${t.progress || 0}% progress in file</dd>
      </dl>
      <h3>Assigned</h3>${t.resources.length ? t.resources.map(chipRes).join('') : '<span class="meta">nobody</span>'}
      ${t.notes ? `<h3>Notes</h3><p>${esc(t.notes)}</p>` : ''}
      <h3>Blocked by (${n.preds.length})</h3>${list(n.preds)}
      <h3>Unblocks (${n.succs.length})</h3>${list(n.succs)}
      <p style="margin-top:14px"><button class="btn" id="flyto">Fly to this step</button></p>`;
    $('#back').onclick = () => select(null); $('#flyto').onclick = () => flyToNode(n);
  }
  el.scrollTop = keepScroll ? top : 0;
}
$('#panel').addEventListener('click', e => {
  const r = e.target.closest('[data-res]'); if (r) return toggleResFilter(+r.dataset.res);
  const l = e.target.closest('[data-node]'); if (l) { const n = byId.get(+l.dataset.node); select(n); flyToNode(n); }
});
function toggleResFilter(id) { state.resFilter = state.resFilter === id ? null : id; nodes.forEach(styleNode); styleLinks(); renderPanel(true); }
function select(n) { state.selected = n; nodes.forEach(styleNode); styleLinks(); renderPanel(); nodes.forEach(x => { if (x.lbl) x.lbl.forceShow = (x === n); if (x.glbl) x.glbl.forceShow = (x === n); }); }

/* ═════════════════════════ camera ═════════════════════════ */
const W = X(TOTAL), DEP = ZMAX * 2, SPN = Math.max(W, DEP * 1.3);
const presets = {
  overview: banded ? { p: [CX - 1, SPN * 0.85, SPN * 0.94], t: [CX, 0, 0] } : { p: [CX - 1, SPN * 0.78, SPN * 0.6], t: [CX, 0, 2] },
  top: { p: [CX, SPN * 1.3, 3.5], t: [CX, 0, 0.2] },
  resOverview: { p: [CX - 1, Math.max(SPN * 0.77, RES_DEPTH * 0.9), Math.max(SPN * 0.88, RES_DEPTH * 0.95)], t: [CX - 1, 0, 0.5] },
  resTop: { p: [CX, Math.max(SPN * 1.1, RES_DEPTH * 1.5), 3], t: [CX, 0, 0.3] },
  graph: { p: [0, 15, 31], t: [0, 0, 0] }, graphTop: { p: [0, 40, 2], t: [0, 0, 0] },
};
let fly = null;
function flyTo(p, t, dur = 1.4) { fly = { p0: camera.position.clone(), t0: controls.target.clone(), p1: new THREE.Vector3(...p), t1: new THREE.Vector3(...t), k: 0, dur }; }
const flyToPreset = name => { const key = state.view === 'graph' ? (name === 'top' ? 'graphTop' : 'graph') : state.view === 'res' ? (name === 'top' ? 'resTop' : 'resOverview') : name; const pr = presets[key]; flyTo(pr.p, pr.t); };
function flyToNode(n) {
  if (state.view === 'graph' && n.g2) { const p = n.g2.pos; flyTo([p.x + 2, p.y + 4, p.z + 9], [p.x, p.y, p.z], 1.1); return; }
  if (state.view === 'res') { const l = resLoad.find(x => x.r.id === n.t.resources[0]) || resLoad[0], z = l.zc; flyTo([n.x0 + 3, 5, z + 8], [(n.x0 + n.x1) / 2, 0.3, z], 1.1); return; }
  const dz = banded ? 7.5 : 8, dy = banded ? 4.2 : 5.5;
  flyTo([(n.x0 + n.x1) / 2 + 2.5, dy, n.z + dz], [(n.x0 + n.x1) / 2, 0.6, n.z], 1.1);
}
const flyToPhase = ph => { const w = Math.max(ph.w, 8); flyTo([ph.mid.x - w * 0.1, w * 0.45 + 6, ph.z + w * 0.5 + (banded ? 8 : 14 + ROWS * 0.4)], [ph.mid.x, 0.4, ph.z], 1.6); };
const ease = k => k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;

/* ═════════════════════════ view switching ═════════════════════════ */
function applyViewVis() {
  const v = state.view;
  gJ.visible = v === 'journey'; gR.visible = v === 'res'; gG.visible = v === 'graph';
  timeObjs.forEach(o => o.visible = v !== 'graph');
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === v));
}
function setView(v) {
  state.view = v;
  if (v === 'res' && !resBuilt) buildRes();
  if (v === 'graph' && !GB) buildGraph();
  applyViewVis(); nodes.forEach(styleNode); styleLinks();
  if (v === 'graph') G.alpha = Math.max(G.alpha, 0.5);
  renderPanel(true); flyToPreset('overview');
}
function setSrc(s) { state.src = s; document.querySelectorAll('[data-src]').forEach(b => b.classList.toggle('on', b.dataset.src === s)); refresh(); if (state.selected) renderPanel(true); }
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => setView(b.dataset.view));
document.querySelectorAll('[data-cam]').forEach(b => b.onclick = () => flyToPreset(b.dataset.cam));
document.querySelectorAll('[data-src]').forEach(b => b.onclick = () => setSrc(b.dataset.src));
$('#slider').max = TOTAL; $('#slider').addEventListener('input', e => { state.asOf = +e.target.value; refresh(); if (state.selected) renderPanel(true); });
$('#play').onclick = () => { state.playing = !state.playing; if (state.playing && state.asOf >= TOTAL - 0.05) state.asOf = 0; $('#play').textContent = state.playing ? '❚❚ Pause' : '▶ Play'; };

/* ═════════════════════════ guided tour ═════════════════════════ */
function buildTour() {
  const last = nodes.slice().sort((a, b) => a.f - b.f).pop();
  const noun = phaseMode === 'groups' ? 'phases' : 'stages';
  const steps = [{ title: PLAN.name, sub: `${TOTAL - 1} days, ${phases.length} ${noun}, ${nodes.length} steps.`, meta: `${fmt(0, { month: 'long', year: 'numeric' })} → ${fmt(TOTAL - 1, { month: 'long', year: 'numeric' })}`, go: () => { state.phaseFocus = null; flyToPreset('overview'); } }];
  phases.forEach((ph, i) => {
    const ms = ph.nodes.filter(n => n.ms).map(n => n.t.name), work = ph.nodes.filter(n => !n.ms), days = work.reduce((a, n) => a + n.dur, 0);
    const who = [...new Set(ph.nodes.flatMap(n => n.t.resources))].map(id => resById.get(id).name.split(' ')[0]);
    steps.push({
      title: `${i + 1}. ${ph.name}`, sub: ms.length ? 'Milestones: ' + ms.slice(0, 4).join(' · ') + (ms.length > 4 ? ` · +${ms.length - 4}` : '') : 'No milestones in this ' + noun.slice(0, -1) + '.',
      meta: `${fmt(ph.s)} → ${fmt(ph.f - 1)} · ${work.length} steps · ${days} days of work · ${who.length} teams (${who.slice(0, 4).join(', ')}${who.length > 4 ? '…' : ''})`,
      go: () => { state.phaseFocus = ph; flyToPhase(ph); }
    });
  });
  steps.push({ title: 'Plan complete', sub: last.t.name, meta: 'Back to the full picture — scrub the timeline to watch the plan unfold.', go: () => { state.phaseFocus = null; flyToPreset('overview'); } });
  return steps;
}
function showTourStep() {
  const T = state.tour, s = T.steps[T.i]; s.go(); nodes.forEach(styleNode);
  const cap = $('#tourcap'); cap.style.display = 'block';
  cap.innerHTML = `<h2>${esc(s.title)}</h2><p>${esc(s.sub)}</p><div class="meta">${esc(s.meta)}</div>
    <div style="margin-top:10px;display:flex;gap:8px;justify-content:center;align-items:center">
    <button class="btn" id="tprev" ${T.i === 0 ? 'disabled' : ''}>← Back</button><span class="meta">${T.i + 1} / ${T.steps.length}</span>
    <button class="btn on" id="tnext">${T.i === T.steps.length - 1 ? 'Finish' : 'Next →'}</button><button class="btn" id="tquit">Exit</button></div>`;
  $('#tprev').onclick = () => tourGo(-1); $('#tnext').onclick = () => tourGo(1); $('#tquit').onclick = endTour;
}
function tourGo(d) { const T = state.tour; if (!T) return; const i = T.i + d; if (i >= T.steps.length) return endTour(); if (i < 0) return; T.i = i; showTourStep(); }
function startTour() { select(null); state.resFilter = null; if (state.view !== 'journey') { state.view = 'journey'; applyViewVis(); nodes.forEach(styleNode); } state.tour = { i: 0, steps: buildTour() }; $('#tourbtn').textContent = '■ End tour'; showTourStep(); }
function endTour() { state.tour = null; state.phaseFocus = null; nodes.forEach(styleNode); $('#tourcap').style.display = 'none'; $('#tourbtn').textContent = '▶ Guided tour'; flyToPreset('overview'); }
$('#tourbtn').onclick = () => state.tour ? endTour() : startTour();
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (state.tour) endTour(); else select(null); }
  if (state.tour && (e.key === 'ArrowRight' || e.key === ' ')) { e.preventDefault(); tourGo(1); }
  if (state.tour && e.key === 'ArrowLeft') tourGo(-1);
});

/* ═════════════════════════ picking ═════════════════════════ */
const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let down = null;
function pick(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ptr, camera);
  const hit = ray.intersectObjects(state.view === 'journey' ? pickJ : state.view === 'res' ? pickR : pickG, false)[0]; return hit ? hit.object.userData : null;
}
const tip = $('#tooltip');
renderer.domElement.addEventListener('pointermove', e => {
  if (e.buttons) { tip.style.display = 'none'; return; }
  const h = pick(e), n = h && h.node, pr = h && h.person;
  if (n !== state.hover) { const old = state.hover; state.hover = n; if (old) styleNode(old); if (n) styleNode(n); }
  renderer.domElement.style.cursor = (n || pr) ? 'pointer' : 'grab';
  const place = () => { tip.style.display = 'block'; tip.style.left = Math.min(e.clientX + 14, innerWidth - 300) + 'px'; tip.style.top = e.clientY + 14 + 'px'; };
  if (pr) { place(); tip.innerHTML = `<b>${esc(pr.r.name)}</b><span>${pr.l.tasks} steps · ${pr.l.days} days of assigned work<br>Click to isolate</span>`; }
  else if (n) { place(); tip.innerHTML = `<b>${n.ms ? '◆ ' : ''}${esc(n.t.name)}</b><span>${fmt(n.s)}${n.ms ? '' : ' – ' + fmt(n.f - 1) + ' · ' + n.dur + 'd'} · ${STATUS_NAME[n.st.state]}${h.res ? '<br>' + esc(h.res.name) : ''}</span>`; }
  else tip.style.display = 'none';
});
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  const h = pick(e); if (h && h.person) toggleResFilter(h.person.r.id); else if (h) select(h.node); else if (state.selected) select(null);
});

/* ═════════════════════════ loop ═════════════════════════ */
function onResize() {
  camera.aspect = innerWidth / innerHeight;
  if (innerWidth > 1100) camera.setViewOffset(innerWidth, innerHeight, 173, 0, innerWidth, innerHeight); else camera.clearViewOffset();
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); labelRenderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', onResize);

const clock = new THREE.Clock(), tmpM = new THREE.Object3D(), tmpV = new THREE.Vector3(), wp = new THREE.Vector3(); let frame = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime; frame++;
  if (state.playing) {
    state.asOf = Math.min(TOTAL, state.asOf + dt * Math.max(3.2, TOTAL / 26));
    if (state.asOf >= TOTAL) { state.playing = false; $('#play').textContent = '▶ Play'; }
    refresh();
  }
  if (fly) { fly.k = Math.min(1, fly.k + dt / fly.dur); const e = ease(fly.k); camera.position.lerpVectors(fly.p0, fly.p1, e); controls.target.lerpVectors(fly.t0, fly.t1, e); if (fly.k >= 1) fly = null; }
  controls.update();

  if (state.view !== 'graph') {
    const rx = X(state.asOf), rz = state.view === 'journey' ? zAtX(rx) : 0;
    ringGroup.position.lerp(tmpV.set(rx, 2.9 * ringScale, rz), 0.18);
    ring.rotation.y = t * 1.2; ring.rotation.x = Math.sin(t * 0.7) * 0.4 + 0.5;
    ringGroup.position.y = 2.9 * ringScale + Math.sin(t * 1.6) * 0.12;
    nowLabel.o.position.set(rx, 7.2, 0);
  }
  if (state.view === 'journey') {
    nodes.forEach(n => { if (n.ms) n.parts[0].shell.rotation.y = t * 0.8 + n.s; });
    links.forEach((l, i) => { const k = (t * 0.22 + l.off) % 1; l.curve.getPoint(k, tmpV); tmpM.position.copy(tmpV); tmpM.scale.setScalar(l.mat.opacity > 0.3 ? 1 : 0.01); tmpM.updateMatrix(); pulses.setMatrixAt(i, tmpM.matrix); });
    pulses.instanceMatrix.needsUpdate = true;
  }
  pulses.visible = state.view === 'journey';
  if (state.view === 'res') nodes.forEach(n => n.parts.forEach(p => { if (p.kind === 'ms' && p.grp === gR) p.shell.rotation.y = t * 0.8; }));
  if (state.view === 'graph' && GB) {
    if (G.alpha > 0.031) simStep();
    updateGraphGeometry();
    gn.forEach(g => { if (g.kind === 'task') g.n.glbl.o.position.copy(g.pos).y += 0.55; else g.lbl.o.position.copy(g.pos).y += g.rad + 0.55; });
    depE.forEach((e, i) => { const k = (t * 0.3 + i * 0.37) % 1; tmpV.lerpVectors(e.b.pos, e.a.pos, k); tmpM.position.copy(tmpV); tmpM.scale.setScalar(1); tmpM.updateMatrix(); gPulses.setMatrixAt(i, tmpM.matrix); });
    gPulses.instanceMatrix.needsUpdate = true;
  }

  if (frame % 2 === 0) labels.forEach(L => {
    const showView = L.view === 'both' ? state.view !== 'graph' : L.view === state.view; let op = showView ? 1 : 0;
    if (showView && L.fadeW) { const d = camera.position.distanceTo(L.o.getWorldPosition(wp)); op = clamp((L.fadeW / d - 0.028) / 0.03, 0, 1); }
    if (showView && L.fadeNear) {
      const d = camera.position.distanceTo(L.o.getWorldPosition(wp)); op = clamp((L.fadeNear + 6 - d) / 5, 0, 1);
      if (L.forceShow || (L.node && L.node === state.hover)) op = 1;
    }
    L.o.visible = op > 0.02; if (L.el._op !== op) { L.el.style.opacity = op; L.el._op = op; }
  });
  composer.render(); labelRenderer.render(scene, camera);
});

/* ═════════════════════════ boot ═════════════════════════ */
onResize();
$('#title').textContent = PLAN.name;
$('#subtitle').textContent = `${nodes.length} steps · ${PLAN.resources.length} resources · ${phases.length} ${phaseMode === 'groups' ? 'phases' : 'stages'}`;
gR.visible = false; gG.visible = false;
const p0 = presets.overview; camera.position.set(p0.p[0] + 10, p0.p[1] + 8, p0.p[2] + 14); controls.target.set(...p0.t);
flyToPreset('overview');
refresh();
window.__booted = true;
window.__plan3d = window.__quest = { state, nodes, phases, setView, setSrc, select, startTour, flyToPreset, refresh, info: { banded, phaseMode, ROWS, links: links.length, TOTAL } };
