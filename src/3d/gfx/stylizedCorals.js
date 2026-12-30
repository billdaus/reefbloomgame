// RB-1402 — stylized corals for the game.
// Each shape is a real coral specimen (Smithsonian Open Access scan, CC0)
// reduced by scripts/gfx-assets.mjs to a clean low-poly form: smoothed, no
// textures, with the scan's occlusion kept as a per-vertex shade. The game
// colours it with the species' own colour — shaded body, paler growing tips.
//
// The data is a bundled JS module (268 KB for all eight), so a coral can be
// built synchronously wherever the game builds one today.
import * as THREE from 'three';
import { STYLIZED } from './assets/coralsStylized.js';

// Which specimen stands in for which species. Anything not listed keeps the
// game's own code-built body.
const KIND = {
  staghorn: 'coral_staghorn', elkhorn: 'coral_staghorn', sunfire: 'coral_staghorn', firetip: 'coral_staghorn',
  finger: 'coral_finger', pillar: 'coral_finger', candycane: 'coral_finger',
  brain: 'coral_brain', ghost: 'coral_brain', twilightBrain: 'coral_brain',
  star: 'coral_cauliflower', starter: 'coral_cauliflower',
  lettuce: 'coral_lettuce',
  // Not used yet: coral_bubble and coral_cup. The game's own bubble and toadstool
  // corals are more recognisable as their species than those two specimens.
};
// Size at growth stage 1, relative to a tile, and how far the base sits into
// the rock it grows from (fraction of its own height).
const FIT = {
  coral_staghorn: { size: 1.25, sink: 0.05 }, coral_finger: { size: 1.05, sink: 0.05 }, coral_cauliflower: { size: 0.95, sink: 0.08 },
  coral_brain: { size: 0.9, sink: 0.06 }, coral_lettuce: { size: 1.1, sink: 0.05 }, coral_bubble: { size: 0.8, sink: 0.1 },
  coral_cup: { size: 1.0, sink: 0.05 }, coral_mushroom: { size: 0.7, sink: 0.1 },
};
export const stylizedKindFor = (spec) => KIND[spec.id] ?? null;

const cache = new Map();
function baseGeometry(kind) {
  let geo = cache.get(kind);
  if (geo) return geo;
  const bin = Uint8Array.from(atob(STYLIZED[kind]), ch => ch.charCodeAt(0));
  const dv = new DataView(bin.buffer), nv = dv.getUint32(0, true), ni = dv.getUint32(4, true);
  const pos = new Float32Array(nv * 3), shade = new Float32Array(nv * 2), idx = new Uint16Array(ni);
  for (let i = 0; i < nv * 3; i++) pos[i] = dv.getInt16(8 + i * 2, true) / 32767;
  for (let i = 0; i < nv * 2; i++) shade[i] = bin[8 + nv * 6 + i] / 255;
  for (let i = 0; i < ni; i++) idx[i] = dv.getUint16(8 + nv * 8 + i * 2, true);
  // Stand the colony on its foot, not on the middle of its bounding box: a
  // branching specimen's stem is often well off to one side.
  let top = 0, fx = 0, fz = 0, fn = 0;
  for (let i = 0; i < nv; i++) top = Math.max(top, pos[i * 3 + 1]);
  for (let i = 0; i < nv; i++) if (pos[i * 3 + 1] < top * 0.1) { fx += pos[i * 3]; fz += pos[i * 3 + 2]; fn++; }
  if (fn) for (let i = 0; i < nv; i++) { pos[i * 3] -= fx / fn; pos[i * 3 + 2] -= fz / fn; }
  geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  geo.userData.shade = shade;
  cache.set(kind, geo);
  return geo;
}

const _body = new THREE.Color(), _deep = new THREE.Color(), _tip = new THREE.Color(), _c = new THREE.Color(), _hsl = { h: 0, s: 0, l: 0 };
const PALE = new THREE.Color(0xfff4dc);

// One mesh for one colony. `color` is the species colour; `rnd` the colony's
// own random stream, so two of a species differ in proportion and tone.
// The caller owns the returned geometry and material and may dispose them.
export function stylizedCoralMesh(kind, color, { rnd = Math.random, lvl = 1, emissive = 0.04 } = {}) {
  const base = baseGeometry(kind), fit = FIT[kind], shade = base.userData.shade;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', base.attributes.position.clone());
  geo.setAttribute('normal', base.attributes.normal.clone());
  geo.setIndex(base.index.clone());
  geo.boundingBox = base.boundingBox.clone(); geo.boundingSphere = base.boundingSphere.clone();

  // Saturated body, a deeper and slightly cooler tone in the crevices, and a
  // warm pale tone on the tips — three flat-ish bands rather than a photograph.
  _body.set(color).getHSL(_hsl);
  const hue = (_hsl.h + (rnd() - 0.5) * 0.03 + 1) % 1, sat = Math.max(_hsl.s, 0.62), lit = Math.min(0.6, Math.max(0.44, _hsl.l));
  _body.setHSL(hue, sat, lit);
  _deep.setHSL((hue + 0.96) % 1, Math.min(1, sat * 1.05), lit * 0.5);
  _tip.copy(_body).lerp(PALE, 0.6);
  const n = shade.length / 2, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const s = shade[i * 2], t = shade[i * 2 + 1];
    const band = THREE.MathUtils.smoothstep(s, 0.18, 0.62);          // a firm step between shade and body
    _c.copy(_deep).lerp(_body, band).lerp(_tip, THREE.MathUtils.smoothstep(t, 0.3, 0.75) * 0.85);
    col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, emissive: _body.clone(), emissiveIntensity: emissive });
  const mesh = new THREE.Mesh(geo, mat);
  // Later stages are bulkier; the game's own stage scale handles overall size.
  const k = fit.size * (0.84 + 0.04 * Math.min(lvl, 5));
  mesh.scale.set(k * (0.9 + rnd() * 0.24), k * (0.88 + rnd() * 0.3), k * (0.9 + rnd() * 0.24));
  mesh.position.y = 0.1 - fit.sink * mesh.scale.y * (base.boundingBox.max.y - base.boundingBox.min.y);
  mesh.rotation.y = rnd() * Math.PI * 2;
  return mesh;
}
