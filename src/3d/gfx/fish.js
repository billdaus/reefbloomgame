// RB-1402 — redesigned fish.
// The 1.3 fish are assemblies: a sculpted sphere, separate fin meshes, an eye
// pair and a rigid tail group that swings on a hinge — eight or more draw
// calls each, and a body that never bends. Here a fish is ONE mesh:
//
//   • the body is lofted from three profile curves (back, belly, girth), so a
//     species is a small table of numbers, and fins seat on the body by
//     construction rather than by ray-casting against it;
//   • body, every fin and both eyes share one geometry and one painted atlas;
//   • swimming is a travelling wave run in the vertex shader — the spine
//     flexes from head to tail, the caudal fin trails it, fin membranes
//     flutter, and the whole body curls into a turn. No per-frame CPU work
//     touches a vertex;
//   • a shoal is a single InstancedMesh: one draw call for the lot, each fish
//     carrying its own phase, tail-beat and bend as an instanced attribute.
import * as THREE from 'three';
import { extendMaterial } from './underwater.js';

// ── profile helpers ───────────────────────────────────────────────────────────
// Smooth interpolation through [s, value] control points.
function curve(pts) {
  return (s) => {
    if (s <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      if (s <= pts[i][0]) {
        const [s0, v0] = pts[i - 1], [s1, v1] = pts[i];
        const u = (s - s0) / (s1 - s0);
        const e = u * u * (3 - 2 * u);
        return v0 + (v1 - v0) * e;
      }
    }
    return pts[pts.length - 1][1];
  };
}

// Atlas layout (u right, v up):  body 0–0.75 · fin strip A 0.76–0.87 ·
// caudal strip B 0.88–0.99 (both v 0–0.70) · eye patch 0.80–0.96 × 0.74–0.98.
const ATLAS = { bodyU: 0.74, halfH: 0.5, finA: [0.762, 0.868], finB: [0.882, 0.988], finV: [0.02, 0.68], eye: [0.80, 0.74, 0.16, 0.24] };

// s runs 0 at the snout → 1 at the tail root; the fish is 1 unit long and
// swims toward +z. Heights and widths are in body lengths.
export const ARCHETYPES = {
  clown: {
    top: [[0, 0.0], [0.05, 0.085], [0.2, 0.185], [0.45, 0.215], [0.75, 0.15], [1, 0.07]],
    bot: [[0, 0.0], [0.05, 0.075], [0.2, 0.165], [0.45, 0.195], [0.75, 0.13], [1, 0.065]],
    wid: [[0, 0.0], [0.06, 0.06], [0.25, 0.115], [0.5, 0.105], [0.8, 0.05], [1, 0.022]],
    caudal: { len: 0.27, h: 0.17, fork: 0.0 },
    dorsal: { s0: 0.2, s1: 0.9, sweep: 0.06, h: [[0, 0.03], [0.2, 0.12], [0.5, 0.085], [0.75, 0.13], [1, 0.02]] },
    anal: { s0: 0.6, s1: 0.9, sweep: 0.05, h: [[0, 0.02], [0.45, 0.11], [1, 0.02]] },
    pect: { s: 0.27, y: -0.03, len: 0.2 }, pelvic: { s: 0.36, len: 0.14 },
    eye: { s: 0.085, y: 0.045, r: 0.034 },
  },
  tang: {
    top: [[0, 0.0], [0.04, 0.05], [0.14, 0.2], [0.32, 0.33], [0.55, 0.34], [0.82, 0.19], [1, 0.045]],
    bot: [[0, 0.0], [0.04, 0.05], [0.14, 0.17], [0.32, 0.29], [0.55, 0.31], [0.82, 0.17], [1, 0.045]],
    wid: [[0, 0.0], [0.06, 0.038], [0.25, 0.078], [0.5, 0.082], [0.8, 0.04], [1, 0.016]],
    caudal: { len: 0.25, h: 0.21, fork: 0.42 },
    dorsal: { s0: 0.2, s1: 0.93, sweep: 0.1, h: [[0, 0.02], [0.18, 0.1], [0.7, 0.13], [0.9, 0.17], [1, 0.03]] },
    anal: { s0: 0.45, s1: 0.93, sweep: 0.1, h: [[0, 0.02], [0.3, 0.09], [0.85, 0.15], [1, 0.03]] },
    pect: { s: 0.25, y: -0.02, len: 0.2 }, pelvic: { s: 0.34, len: 0.13 },
    eye: { s: 0.115, y: 0.1, r: 0.03 },
  },
  idol: {
    top: [[0, 0.0], [0.07, 0.035], [0.16, 0.13], [0.34, 0.34], [0.55, 0.36], [0.82, 0.18], [1, 0.04]],
    bot: [[0, 0.0], [0.07, 0.03], [0.16, 0.12], [0.34, 0.31], [0.55, 0.33], [0.82, 0.17], [1, 0.04]],
    wid: [[0, 0.0], [0.08, 0.026], [0.28, 0.07], [0.52, 0.075], [0.8, 0.036], [1, 0.014]],
    caudal: { len: 0.22, h: 0.19, fork: 0.25 },
    // the long trailing banner is just a tall, strongly swept dorsal fin
    dorsal: { s0: 0.26, s1: 0.92, sweep: 0.75, h: [[0, 0.04], [0.14, 0.78], [0.3, 0.2], [0.7, 0.13], [1, 0.02]] },
    anal: { s0: 0.48, s1: 0.92, sweep: 0.12, h: [[0, 0.02], [0.25, 0.2], [0.8, 0.1], [1, 0.02]] },
    pect: { s: 0.3, y: -0.03, len: 0.18 }, pelvic: { s: 0.38, len: 0.15 },
    eye: { s: 0.17, y: 0.11, r: 0.028 },
  },
  chromis: {
    top: [[0, 0.0], [0.05, 0.07], [0.22, 0.16], [0.45, 0.18], [0.78, 0.1], [1, 0.045]],
    bot: [[0, 0.0], [0.05, 0.065], [0.22, 0.15], [0.45, 0.165], [0.78, 0.09], [1, 0.045]],
    wid: [[0, 0.0], [0.06, 0.05], [0.25, 0.09], [0.5, 0.085], [0.8, 0.04], [1, 0.018]],
    caudal: { len: 0.3, h: 0.2, fork: 0.62 },
    dorsal: { s0: 0.24, s1: 0.86, sweep: 0.08, h: [[0, 0.02], [0.2, 0.1], [0.7, 0.085], [1, 0.02]] },
    anal: { s0: 0.58, s1: 0.86, sweep: 0.06, h: [[0, 0.02], [0.4, 0.09], [1, 0.02]] },
    pect: { s: 0.27, y: -0.02, len: 0.19 }, pelvic: { s: 0.35, len: 0.12 },
    eye: { s: 0.09, y: 0.04, r: 0.033 },
  },
};

// detail: 1 = hero (≈1.9k tris), 0.5 = shoal member (≈0.6k)
export function buildFishGeometry(arch, detail = 1) {
  const A = typeof arch === 'string' ? ARCHETYPES[arch] : arch;
  const top = curve(A.top), bot = curve(A.bot), wid = curve(A.wid);
  const P = [], UV = [], SW = [], IDX = [];
  const vert = (x, y, z, u, v, s, flut, side) => { P.push(x, y, z); UV.push(u, v); SW.push(s, flut, side); return P.length / 3 - 1; };
  const bodyUV = (s, y) => [(1 - s) * ATLAS.bodyU + 0.004, 0.5 + y / (2 * ATLAS.halfH)];

  // Body loft
  const NS = Math.round(26 * detail) + 6, NR = Math.round(14 * detail) + 6;
  const ring0 = P.length / 3;
  for (let i = 0; i <= NS; i++) {
    const s = Math.pow(i / NS, 1.2);
    const t = top(s), b = bot(s), w = wid(s);
    for (let j = 0; j < NR; j++) {
      const a = (j / NR) * Math.PI * 2;
      const sn = Math.sin(a), cs = Math.cos(a);
      const x = w * Math.sign(sn) * Math.pow(Math.abs(sn), 0.82);
      const y = cs >= 0 ? t * cs : b * cs;
      const [u, v] = bodyUV(s, y);
      vert(x, y, 0.5 - s, u, v, s, 0, 0);
    }
  }
  for (let i = 0; i < NS; i++) for (let j = 0; j < NR; j++) {
    const a = ring0 + i * NR + j, b = ring0 + i * NR + (j + 1) % NR;
    const c = a + NR, d = b + NR;
    IDX.push(a, b, c, b, d, c);
  }

  // A fin is a small grid; fn(u, v) → { p:[x,y,z], s, flut }.
  function fin(nu, nv, fn, strip, side = 0) {
    const base = P.length / 3;
    const [u0, u1] = strip, [v0, v1] = ATLAS.finV;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv;
      const r = fn(u, v);
      vert(r.p[0], r.p[1], r.p[2], u0 + (u1 - u0) * u, v0 + (v1 - v0) * v, r.s, r.flut, side);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i;
      IDX.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
    }
  }
  const fd = detail >= 1 ? 1 : 0.6;
  const n = (k) => Math.max(2, Math.round(k * fd));

  // Caudal: fans out behind the tail root. s keeps counting past 1 so the swim
  // wave carries through it with growing amplitude.
  const C = A.caudal, pt = top(1), pb = bot(1);
  fin(n(10), n(6), (u, v) => {
    const e = 2 * u - 1;                                   // −1 lower lobe … +1 upper
    const len = C.len * (1 - C.fork * (1 - Math.pow(Math.abs(e), 1.4)));
    const baseY = e >= 0 ? pt * e : pb * e;
    const y = baseY + (C.h * e - baseY) * Math.pow(v, 0.85);
    return { p: [0, y, -0.5 - v * len], s: 1 + v * len, flut: v };
  }, ATLAS.finB);
  // Dorsal and anal: seated on the profile curves themselves.
  for (const [F, edge, sign] of [[A.dorsal, top, 1], [A.anal, bot, -1]]) {
    const h = curve(F.h);
    fin(n(14), n(4), (u, v) => {
      const s = F.s0 + (F.s1 - F.s0) * u;
      const hv = h(u) * v;
      const back = v * (0.4 + 0.6 * v) * F.sweep * h(u);   // taller rays rake further back
      return { p: [0, sign * (edge(s) * 0.93 + hv), 0.5 - s - back], s: s + back, flut: v * 0.55 };
    }, ATLAS.finA);
  }
  // Paired fins.
  for (const side of [-1, 1]) {
    const pc = A.pect, pw = wid(pc.s) * 0.9;
    fin(n(5), n(4), (u, v) => {
      const spread = (u - 0.5) * pc.len * 0.7 * Math.pow(v, 0.6);
      return { p: [side * (pw + 0.55 * pc.len * v), pc.y - 0.25 * pc.len * v + spread, 0.5 - pc.s - 0.8 * pc.len * v + spread * 0.3],
        s: pc.s, flut: v * 1.4 };
    }, ATLAS.finA, side);
    const pv = A.pelvic;
    fin(n(3), n(3), (u, v) => {
      const spread = (u - 0.5) * pv.len * 0.5 * v;
      return { p: [side * (wid(pv.s) * 0.35 + 0.22 * pv.len * v), -bot(pv.s) * 0.9 - 0.75 * pv.len * v, 0.5 - pv.s - 0.6 * pv.len * v + spread],
        s: pv.s, flut: v * 0.8 };
    }, ATLAS.finA, side);
  }
  // Eyes: shallow domes seated on the head, mapped to the painted eye patch.
  const E = A.eye, [eu, ev, ew, eh] = ATLAS.eye;
  for (const side of [-1, 1]) {
    const base = P.length / 3, ex = wid(E.s) * 0.9, NA = detail >= 1 ? 12 : 8, NB = detail >= 1 ? 5 : 3;
    for (let j = 0; j <= NB; j++) {
      const lat = (j / NB) * Math.PI * 0.5;                 // 0 rim → 90° pole
      for (let i = 0; i < NA; i++) {
        const a = (i / NA) * Math.PI * 2;
        const rr = Math.cos(lat) * E.r;
        const dz = Math.cos(a) * rr, dy = Math.sin(a) * rr;
        vert(side * (ex + Math.sin(lat) * E.r * 0.5 - E.r * 0.12), E.y + dy, 0.5 - E.s + dz,
          eu + ew * (0.5 + dz / E.r * 0.5), ev + eh * (0.5 + dy / E.r * 0.5), E.s, 0, 0);
      }
    }
    for (let j = 0; j < NB; j++) for (let i = 0; i < NA; i++) {
      const a = base + j * NA + i, b = base + j * NA + (i + 1) % NA;
      if (side > 0) IDX.push(a, b, a + NA, b, b + NA, a + NA); else IDX.push(a, a + NA, b, b, a + NA, b + NA);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  geo.setAttribute('aSwim', new THREE.Float32BufferAttribute(SW, 3));
  // Wind the body outward (checked, not assumed): signed volume of the loft.
  let vol = 0;
  const bodyTris = NS * NR * 2;
  for (let k = 0; k < bodyTris; k++) {
    const [a, b, c] = [IDX[k * 3] * 3, IDX[k * 3 + 1] * 3, IDX[k * 3 + 2] * 3];
    vol += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1])
         - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c])
         + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  if (vol < 0) for (let k = 0; k < bodyTris; k++) { const t = IDX[k * 3 + 1]; IDX[k * 3 + 1] = IDX[k * 3 + 2]; IDX[k * 3 + 2] = t; }
  geo.setIndex(IDX);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  geo.boundingSphere.radius *= 1.35;             // room for the swim wave
  geo.userData.triangles = IDX.length / 3;
  return geo;
}

// ── painted skins ─────────────────────────────────────────────────────────────
// One 512×256 atlas per species. Opaque colour only — nothing here is used
// additively or carries brightness in alpha.
const SKINS = {
  clownfish(p) {
    p.base('#e8650f', '#ff8c1f', '#ffab45');
    for (const [s, w] of [[0.2, 0.075], [0.52, 0.085], [0.9, 0.06]]) p.band(s, w, '#fbfbf6', '#15110f', 0.016);
    p.fins('#f47a16', '#18120f', '#ffd9b0', '#f47a16', '#18120f');
    p.eye('#2a1a10', '#f0a040');
  },
  royalTang(p) {
    p.base('#1238c9', '#1c58ee', '#3f7fff');
    p.palette('#0a0a1c');
    p.blob(0.985, 0.5, 0.07, 0.3, '#f6d21c');
    p.fins('#1846dc', '#0a0a1c', '#5d8cff', '#f6d21c', '#0a0a1c');
    p.eye('#080814', '#2c2c50');
  },
  yellowTang(p) {
    p.base('#f2c500', '#ffdf1a', '#fff06a');
    p.blob(0.93, 0.5, 0.022, 0.035, '#fffbe6');
    p.fins('#ffd90f', '#d9a800', '#fff7b0', '#ffd90f', '#d9a800');
    p.eye('#16100a', '#b33a12');
  },
  moorishIdol(p) {
    p.base('#f3efe2', '#fbf8ee', '#ffffff');
    p.blob(0.5, 0.5, 0.2, 0.6, '#f7d544');
    p.band(0.2, 0.13, '#0d0d12', null, 0);
    p.band(0.68, 0.17, '#0d0d12', null, 0);
    p.blob(0.045, 0.6, 0.035, 0.07, '#f08a1c');
    p.blob(0.97, 0.5, 0.05, 0.5, '#0d0d12');
    p.fins('#f4f1e4', '#0d0d12', '#ffffff', '#0d0d12', '#e9e6da');
    p.eye('#0b0b10', '#3a3a44');
  },
  chromis(p) {
    p.base('#1f8fa6', '#44c2c8', '#a6f0d6');
    p.fins('#3fb9c2', '#1b7d92', '#c9fff0', '#3fb9c2', '#1b7d92');
    p.eye('#0a1418', '#59b6c2');
  },
};

const skinCache = new Map();
export function fishSkin(id, renderer) {
  if (skinCache.has(id)) return skinCache.get(id);
  const W = 512, H = 256;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const BX = ATLAS.bodyU * W;                         // body region width in px
  const sx = (s) => (1 - s) * BX + 0.004 * W;         // snout at the right, tail at the left
  const p = {
    base(back, flank, belly) {
      const gr = g.createLinearGradient(0, 0, 0, H);
      gr.addColorStop(0, back); gr.addColorStop(0.22, back); gr.addColorStop(0.5, flank); gr.addColorStop(0.78, belly); gr.addColorStop(1, belly);
      g.fillStyle = gr; g.fillRect(0, 0, BX + 4, H);
    },
    band(s, w, color, edge, wobble) {
      const draw = (hw, col) => {
        g.fillStyle = col; g.beginPath();
        for (let y = 0; y <= H; y += 8) g.lineTo(sx(s) - hw * BX + Math.sin(y * 0.045 + s * 9) * wobble * BX, y);
        for (let y = H; y >= 0; y -= 8) g.lineTo(sx(s) + hw * BX + Math.sin(y * 0.05 + s * 5) * wobble * BX, y);
        g.closePath(); g.fill();
      };
      if (edge) draw(w / 2 + 0.014, edge);
      draw(w / 2, color);
    },
    blob(s, v, rs, rv, color) {
      g.fillStyle = color; g.beginPath();
      g.ellipse(sx(s), (1 - v) * H, rs * BX, rv * H, 0, 0, Math.PI * 2); g.fill();
    },
    palette(color) {            // the royal tang's dark "painter's palette" along the back
      g.strokeStyle = color; g.lineCap = 'round'; g.lineWidth = H * 0.1;
      g.beginPath(); g.moveTo(sx(0.12), H * 0.4); g.bezierCurveTo(sx(0.3), H * 0.18, sx(0.7), H * 0.22, sx(0.99), H * 0.5); g.stroke();
      g.lineWidth = H * 0.07;
      g.beginPath(); g.moveTo(sx(0.36), H * 0.3); g.bezierCurveTo(sx(0.5), H * 0.66, sx(0.78), H * 0.6, sx(0.86), H * 0.42); g.stroke();
    },
    fins(colA, edgeA, rayA, colB, edgeB) {
      const strip = ([u0, u1], col, edge, ray) => {
        const x0 = u0 * W - 3, x1 = u1 * W + 3;
        const y0 = (1 - ATLAS.finV[1]) * H - 3, y1 = (1 - ATLAS.finV[0]) * H + 3;   // tip at the top
        const gr = g.createLinearGradient(0, y1, 0, y0);
        gr.addColorStop(0, col); gr.addColorStop(0.8, col); gr.addColorStop(0.93, edge); gr.addColorStop(1, edge);
        g.fillStyle = gr; g.fillRect(x0, y0, x1 - x0, y1 - y0);
        g.strokeStyle = ray; g.globalAlpha = 0.33; g.lineWidth = 1;        // fin rays
        for (let k = 0; k <= 9; k++) { const x = x0 + 3 + (x1 - x0 - 6) * (k / 9); g.beginPath(); g.moveTo(x, y1); g.lineTo(x, y0 + 8); g.stroke(); }
        g.globalAlpha = 1;
      };
      strip(ATLAS.finA, colA, edgeA, rayA);
      strip(ATLAS.finB, colB, edgeB, rayA);
    },
    eye(pupil, iris) {
      const [eu, ev, ew, eh] = ATLAS.eye;
      const cx = (eu + ew / 2) * W, cy = (1 - (ev + eh / 2)) * H, rx = ew * W / 2, ry = eh * H / 2;
      g.fillStyle = iris; g.fillRect(cx - rx - 3, cy - ry - 3, rx * 2 + 6, ry * 2 + 6);
      g.fillStyle = '#f4efe4'; g.beginPath(); g.ellipse(cx, cy, rx * 0.86, ry * 0.86, 0, 0, 7); g.fill();
      g.fillStyle = iris; g.beginPath(); g.ellipse(cx, cy, rx * 0.74, ry * 0.74, 0, 0, 7); g.fill();
      g.fillStyle = pupil; g.beginPath(); g.ellipse(cx, cy, rx * 0.5, ry * 0.5, 0, 0, 7); g.fill();
      g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(cx + rx * 0.22, cy - ry * 0.26, rx * 0.14, ry * 0.14, 0, 0, 7); g.fill();
    },
  };
  g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
  SKINS[id](p);
  // Scales: rows of overlapping arcs, faint, body region only. Then
  // countershading — every reef fish is darker on the back than the belly.
  g.save(); g.beginPath(); g.rect(0, 0, BX, H); g.clip();
  g.strokeStyle = '#000'; g.globalAlpha = 0.085; g.lineWidth = 1;
  for (let row = 0; row < 20; row++) for (let col = 0; col < 34; col++) {
    const x = col * 11.5 + (row % 2) * 5.75, y = row * 13;
    g.beginPath(); g.arc(x, y, 7.5, -Math.PI * 0.42, Math.PI * 0.42); g.stroke();
  }
  g.globalAlpha = 1;
  const cs = g.createLinearGradient(0, 0, 0, H);
  cs.addColorStop(0.1, 'rgba(0,10,30,0.30)'); cs.addColorStop(0.5, 'rgba(0,0,0,0)'); cs.addColorStop(0.9, 'rgba(255,255,255,0.16)');
  g.fillStyle = cs; g.fillRect(0, 0, BX, H);
  g.restore();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;
  skinCache.set(id, tex);
  return tex;
}

// ── swim deformation ──────────────────────────────────────────────────────────
// uSw / aSw = (phase, amplitude, bend, wave number)
function swimHook(material, instanced) {
  material.userData.uSw = { value: new THREE.Vector4(0, 0.06, 0, 5.2) };
  material.userData.uSheen = { value: new THREE.Color(0.55, 0.8, 1.0) };
  extendMaterial(material, instanced ? 'rb-swim-inst' : 'rb-swim', (shader) => {
    shader.uniforms.uSw = material.userData.uSw;
    shader.uniforms.uSheen = material.userData.uSheen;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */`#include <common>
        attribute vec3 aSwim;
        uniform vec4 uSw;
        ${instanced ? 'attribute vec4 aSw;' : ''}
        float rbSwimX; float rbSwimSlope;`)
      .replace('#include <beginnormal_vertex>', /* glsl */`#include <beginnormal_vertex>
        {
          vec4 sw = ${instanced ? 'aSw' : 'uSw'};
          float s = aSwim.x;
          float env = sw.y * (0.03 + 0.97 * s * s);
          float ph = sw.x - s * sw.w;
          rbSwimX = sin(ph) * env + sw.z * s * s;
          rbSwimSlope = -sw.w * cos(ph) * env + sin(ph) * sw.y * 1.94 * s + 2.0 * sw.z * s;
          // fin membranes ripple a little on their own; paired fins beat out of phase
          rbSwimX += aSwim.y * sin(sw.x * 1.7 + s * 9.0 + position.y * 12.0 + aSwim.z * 1.6) * (0.006 + sw.y * 0.22);
          objectNormal.z += rbSwimSlope * objectNormal.x;
          objectNormal = normalize(objectNormal);
        }`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed.x += rbSwimX;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSheen;')
      // wet-scale sheen: a cool rim that scales with the light actually arriving
      .replace('#include <opaque_fragment>', /* glsl */`
        {
          float rbRim = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 3.0);
          outgoingLight += rbRim * uSheen * (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * 0.5;
        }
        #include <opaque_fragment>`);
  });
}

export function fishMaterial(id, { renderer, instanced = false, bump = null } = {}) {
  const m = new THREE.MeshStandardMaterial({
    map: fishSkin(id, renderer), roughness: 0.34, metalness: 0.0, side: THREE.DoubleSide, envMapIntensity: 1.0,
  });
  if (bump) { m.bumpMap = bump; m.bumpScale = 0.22; }
  swimHook(m, instanced);
  return m;
}

// ── behaviour ─────────────────────────────────────────────────────────────────
const _dir = new THREE.Vector3(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _m = new THREE.Matrix4();
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// A single fish with a mind of its own: wanders between points in a roaming
// volume, turns at a limited rate, banks into the turn, and beats its tail in
// proportion to how fast it is actually going (burst, then glide).
export class Swimmer {
  constructor(mesh, { length = 0.8, speed = 1.1, volume, floorAt, seed = 1 }) {
    this.mesh = mesh; this.length = length; this.cruise = speed; this.volume = volume; this.floorAt = floorAt;
    this.seed = seed; this.rand = mulberry(seed * 9973 + 17);
    this.pos = new THREE.Vector3(); this.target = new THREE.Vector3();
    this.yaw = this.rand() * 6.28; this.pitch = 0; this.roll = 0; this.yawRate = 0;
    this.speed = speed; this.phase = this.rand() * 6.28; this.bend = 0; this.until = 0;
    this.pickTarget(this.pos); this.pickTarget(this.target);
    mesh.scale.setScalar(length);
    mesh.rotation.order = 'YXZ';
  }
  pickTarget(out) {
    const v = this.volume, r = this.rand;
    const a = r() * 6.28, d = Math.sqrt(r());
    out.set(v.cx + Math.cos(a) * d * v.rx, 0, v.cz + Math.sin(a) * d * v.rz);
    out.y = this.floorAt(out.x, out.z) + v.y0 + r() * (v.y1 - v.y0);
    return out;
  }
  update(dt, t) {
    if (t > this.until || this.pos.distanceToSquared(this.target) < 1.2) {
      this.pickTarget(this.target);
      this.until = t + 5 + this.rand() * 7;
    }
    _dir.subVectors(this.target, this.pos).normalize();
    const wantYaw = Math.atan2(_dir.x, _dir.z), wantPitch = Math.asin(THREE.MathUtils.clamp(_dir.y, -0.45, 0.45));
    const dy = wrapPi(wantYaw - this.yaw);
    const rate = THREE.MathUtils.clamp(dy * 2.2, -1.9, 1.9);
    this.yawRate += (rate - this.yawRate) * Math.min(1, dt * 4);
    this.yaw += this.yawRate * dt;
    this.pitch += (wantPitch - this.pitch) * Math.min(1, dt * 1.8);
    // burst-and-glide: a slow pulse on the cruise speed, sharper when turning hard
    const pulse = 0.78 + 0.32 * Math.sin(t * 0.9 + this.seed * 2.1) + Math.min(0.35, Math.abs(this.yawRate) * 0.2);
    this.speed += (this.cruise * pulse - this.speed) * Math.min(1, dt * 1.5);
    const cp = Math.cos(this.pitch);
    this.pos.x += Math.sin(this.yaw) * cp * this.speed * dt;
    this.pos.z += Math.cos(this.yaw) * cp * this.speed * dt;
    this.pos.y += Math.sin(this.pitch) * this.speed * dt;
    const minY = this.floorAt(this.pos.x, this.pos.z) + 0.35;
    if (this.pos.y < minY) this.pos.y += (minY - this.pos.y) * Math.min(1, dt * 6);
    const rel = this.speed / this.length;                    // body lengths per second
    this.phase += dt * (3.2 + rel * 5.5);
    this.bend += (THREE.MathUtils.clamp(-this.yawRate * 0.085, -0.16, 0.16) - this.bend) * Math.min(1, dt * 5);
    this.roll += (-this.yawRate * 0.22 - this.roll) * Math.min(1, dt * 3);
    const m = this.mesh;
    m.position.copy(this.pos);
    m.rotation.set(-this.pitch, this.yaw, this.roll);
    m.material.userData.uSw.value.set(this.phase, 0.028 + 0.03 * Math.min(2, rel), this.bend, 5.2);
  }
}

function mulberry(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// A shoal: one InstancedMesh. Every member holds a slot in a slowly turning
// formation around a centre that wanders the volume; a little separation
// keeps them from passing through each other.
export class Shoal {
  constructor(geometry, material, { count, length = 0.34, speed = 1.5, volume, floorAt, spread = [3.2, 1.3, 2.2], seed = 7 }) {
    this.max = count; this.count = count; this.length = length; this.cruise = speed; this.volume = volume; this.floorAt = floorAt;
    this.rand = mulberry(seed);
    const geo = geometry.clone();
    this.sw = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.sw.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSw', this.sw);
    this.mesh = new THREE.InstancedMesh(geo, material, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.center = new THREE.Vector3(volume.cx, floorAt(volume.cx, volume.cz) + (volume.y0 + volume.y1) / 2, volume.cz);
    this.goal = this.center.clone(); this.vel = new THREE.Vector3(speed, 0, 0); this.until = 0;
    this.f = [];
    for (let i = 0; i < count; i++) {
      const r = this.rand;
      const slot = new THREE.Vector3((r() - 0.5) * 2 * spread[0], (r() - 0.5) * 2 * spread[1], (r() - 0.5) * 2 * spread[2]);
      this.f.push({ slot, pos: this.center.clone().add(slot), vel: new THREE.Vector3(), yaw: 0, pitch: 0, yawRate: 0,
        phase: r() * 6.28, size: 0.8 + r() * 0.45, jit: r() * 6.28 });
    }
  }
  setCount(n) { this.count = Math.max(1, Math.min(this.max, n)); this.mesh.count = this.count; }
  update(dt, t) {
    const v = this.volume;
    if (t > this.until || this.center.distanceToSquared(this.goal) < 4) {
      const a = this.rand() * 6.28, d = 0.35 + 0.65 * Math.sqrt(this.rand());
      this.goal.set(v.cx + Math.cos(a) * d * v.rx, 0, v.cz + Math.sin(a) * d * v.rz);
      this.goal.y = this.floorAt(this.goal.x, this.goal.z) + v.y0 + this.rand() * (v.y1 - v.y0);
      this.until = t + 7 + this.rand() * 6;
    }
    // the centre steers smoothly toward its goal
    _dir.subVectors(this.goal, this.center).normalize().multiplyScalar(this.cruise);
    this.vel.lerp(_dir, Math.min(1, dt * 0.7));
    this.center.addScaledVector(this.vel, dt);
    const head = Math.atan2(this.vel.x, this.vel.z), ch = Math.cos(head), sh = Math.sin(head);
    const n = this.count, f = this.f;
    for (let i = 0; i < n; i++) {
      const a = f[i];
      // slot offset expressed in the shoal's own heading, plus a slow breathing drift
      const sx = a.slot.x + Math.sin(t * 0.5 + a.jit) * 0.35, sz = a.slot.z + Math.cos(t * 0.37 + a.jit) * 0.35;
      const tx = this.center.x + sx * ch + sz * sh, tz = this.center.z - sx * sh + sz * ch;
      const ty = this.center.y + a.slot.y + Math.sin(t * 0.6 + a.jit * 1.7) * 0.2;
      let ax = (tx - a.pos.x) * 2.4, ay = (ty - a.pos.y) * 2.4, az = (tz - a.pos.z) * 2.4;
      for (let j = 0; j < n; j++) {                           // separation
        if (j === i) continue;
        const b = f[j], dx = a.pos.x - b.pos.x, dyv = a.pos.y - b.pos.y, dz = a.pos.z - b.pos.z;
        const d2 = dx * dx + dyv * dyv + dz * dz;
        if (d2 < 0.2 && d2 > 1e-6) { const k = (0.2 - d2) / d2 * 1.6; ax += dx * k; ay += dyv * k; az += dz * k; }
      }
      a.vel.x += (this.vel.x + ax - a.vel.x) * Math.min(1, dt * 2.2);
      a.vel.y += (this.vel.y + ay - a.vel.y) * Math.min(1, dt * 2.2);
      a.vel.z += (this.vel.z + az - a.vel.z) * Math.min(1, dt * 2.2);
      a.pos.addScaledVector(a.vel, dt);
      const minY = this.floorAt(a.pos.x, a.pos.z) + 0.3;
      if (a.pos.y < minY) a.pos.y = minY;
      const sp = Math.hypot(a.vel.x, a.vel.y, a.vel.z);
      const wantYaw = Math.atan2(a.vel.x, a.vel.z);
      const dyaw = wrapPi(wantYaw - a.yaw);
      const rate = THREE.MathUtils.clamp(dyaw * 5, -4, 4);
      a.yawRate += (rate - a.yawRate) * Math.min(1, dt * 6);
      a.yaw += a.yawRate * dt;
      a.pitch += (Math.asin(THREE.MathUtils.clamp(a.vel.y / Math.max(sp, 0.01), -0.5, 0.5)) - a.pitch) * Math.min(1, dt * 3);
      const L = this.length * a.size, rel = sp / L;
      a.phase += dt * (3.5 + rel * 4.2);
      _e.set(-a.pitch, a.yaw, -a.yawRate * 0.12);
      _m.compose(a.pos, _q.setFromEuler(_e), _s.setScalar(L));
      this.mesh.setMatrixAt(i, _m);
      this.sw.setXYZW(i, a.phase, 0.03 + 0.022 * Math.min(2.5, rel), THREE.MathUtils.clamp(-a.yawRate * 0.05, -0.14, 0.14), 5.6);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.sw.needsUpdate = true;
  }
}
