// RB-1402 — substrate, rockwork, decorations and the far distance.
// Everything here is static, so everything here is merged: the sand is one
// mesh, all the rockwork is one mesh, the pebbles are one instanced mesh, each
// ring of distant reef is one mesh. The whole environment costs a handful of
// draw calls however much is in it.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// ── noise ─────────────────────────────────────────────────────────────────────
function hash3(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const fade = (t) => t * t * (3 - 2 * t);
export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u), l(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u), v),
           l(l(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u), l(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u), v), w);
}
export function fbm(x, y, z, oct = 4) {
  let a = 0.5, f = 1, s = 0;
  for (let i = 0; i < oct; i++) { s += a * noise3(x * f, y * f, z * f); a *= 0.5; f *= 2.03; }
  return s;
}

// The reference seabed: a shallow bowl of rolling sand that climbs toward the
// edges, so the far ridges stand on rising ground instead of a flat horizon.
export function floorHeight(x, z) {
  const r = Math.hypot(x, z);
  const dunes = (fbm(x * 0.06 + 3.1, 0, z * 0.06 - 1.7, 3) - 0.45) * 2.2;
  const rise = Math.pow(Math.max(0, r - 20) / 60, 1.6) * 16;
  return dunes + rise;
}

// ── procedural textures (DataTexture: exact values, no canvas involved) ───────
// Sand ripples as a tangent-space normal map. Integer frequencies → it tiles.
function rippleNormalMap(size = 256) {
  const H = new Float32Array(size * size);
  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const warp = Math.sin(TAU * (u * 2 + v)) * 0.11 + Math.sin(TAU * (u * 5 - v * 3)) * 0.035;
    const ridge = Math.sin(TAU * (v * 7 + warp * 2.2));
    const sharp = Math.sign(ridge) * Math.pow(Math.abs(ridge), 0.7);      // wind-ripple crests are not sinusoids
    const grain = hash3(x, y, 7) - 0.5;
    H[y * size + x] = sharp * 0.5 + Math.sin(TAU * (u * 3 + v * 11 + warp)) * 0.12 + grain * 0.16;
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const hx = H[y * size + (x + 1) % size] - H[y * size + (x + size - 1) % size];
    const hy = H[((y + 1) % size) * size + x] - H[((y + size - 1) % size) * size + x];
    const n = new THREE.Vector3(-hx * 2.2, -hy * 2.2, 1).normalize();
    const i = (y * size + x) * 4;
    data[i] = (n.x * 0.5 + 0.5) * 255; data[i + 1] = (n.y * 0.5 + 0.5) * 255; data[i + 2] = (n.z * 0.5 + 0.5) * 255; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
// Fine grey grain: bump for rock, and for fish scales.
export function grainMap(size = 128, cell = 1) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const a = hash3(Math.floor(x / cell), Math.floor(y / cell), 3), b = hash3(x >> 2, y >> 2, 5);
    const v = Math.round((a * 0.6 + b * 0.4) * 255), i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
// Overlapping scale rows, as height. Tiled along a fish it gives the skin relief.
export function scaleBumpMap(size = 128) {
  const data = new Uint8Array(size * size * 4), N = 8, cell = size / N;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const row = Math.floor(y / cell), ox = (row % 2) * cell * 0.5;
    const cx = (Math.floor((x + ox) / cell) + 0.5) * cell - ox, cy = (row + 0.5) * cell;
    const d = Math.hypot(x - cx, (y - cy) * 1.15) / (cell * 0.62);
    const v = Math.round(THREE.MathUtils.clamp(1 - d * d, 0, 1) * 255), i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.repeat.set(44, 22);
  t.needsUpdate = true;
  return t;
}

// ── rock ──────────────────────────────────────────────────────────────────────
// A noise-displaced icosphere with baked vertex colour: darker in the
// crevices, a film of algae on whatever faces up, paler where it is scoured.
const _c = new THREE.Color(), _white = new THREE.Color(1, 1, 1);
// Polyhedron geometry comes un-indexed (every face its own vertices), which
// shades faceted. Weld it so displaced rock reads as worn stone, not low-poly.
function weld(geo) {
  geo.deleteAttribute('normal'); geo.deleteAttribute('uv');
  const w = mergeVertices(geo, 1e-4);
  geo.dispose();
  return w;
}
function shadeRock(geo, { seed, base = 0x857f72, algae = 0x4f6f3e, sandAt = null }) {
  geo.computeVertexNormals();
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  const cBase = new THREE.Color(base), cAlg = new THREE.Color(algae), cDark = new THREE.Color(0x24221f), cPale = new THREE.Color(0xb3ab97);
  const cWarm = new THREE.Color(0xb08a66), cCoralline = new THREE.Color(0xc48aa0);   // iron staining; pink coralline crust
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n1 = fbm(x * 0.9 + seed, y * 0.9, z * 0.9, 4), n2 = noise3(x * 4.3, y * 4.3 + seed, z * 4.3);
    const pit = noise3(x * 2.1 + seed, y * 2.1, z * 2.1);
    _c.copy(cBase).lerp(cDark, THREE.MathUtils.clamp(0.95 - n1 * 1.7, 0, 0.8)).lerp(cPale, THREE.MathUtils.clamp(n2 - 0.66, 0, 1) * 0.9)
      .lerp(cWarm, THREE.MathUtils.clamp((pit - 0.5) * 2.2, 0, 0.5));
    const up = nor.getY(i);
    // algae is patchy: only on up-facing rock, and only where the noise says so
    _c.lerp(cAlg, THREE.MathUtils.clamp((up - 0.45) * 1.6, 0, 1) * THREE.MathUtils.clamp((n1 - 0.42) * 4, 0, 0.75));
    _c.lerp(cCoralline, THREE.MathUtils.clamp((0.3 - pit) * 4, 0, 0.45) * THREE.MathUtils.clamp(1 - up, 0, 1));
    if (sandAt) {                                                    // sand drifts up against the foot
      const lift = y - sandAt(x, z);
      _c.lerp(cPale, THREE.MathUtils.clamp(1 - lift / 0.55, 0, 0.6));
      _c.multiplyScalar(0.62 + 0.38 * THREE.MathUtils.clamp(lift / 1.6, 0, 1));   // baked contact occlusion
    }
    col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
function boulder({ x, z, r, seed, squash = 0.72, floorAt, detail = null, sx = 1, sz = 1, lift = 0 }) {
  const geo = weld(new THREE.IcosahedronGeometry(1, detail ?? (r > 2 ? 18 : r > 1 ? 11 : 5)));
  const pos = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const big = fbm(v.x * 1.1 + seed, v.y * 1.1 + seed * 0.3, v.z * 1.1, 3);
    const fine = noise3(v.x * 5 + seed, v.y * 5, v.z * 5);
    const ridge = 1 - Math.abs(noise3(v.x * 2.3, v.y * 2.3 + seed, v.z * 2.3) * 2 - 1);
    // strata: horizontal bedding that weathers back in bands
    const strata = Math.sin(v.y * 9.0 + big * 6.0 + seed) * 0.5 + 0.5;
    v.multiplyScalar(r * (0.6 + big * 0.78 + ridge * 0.16 + fine * 0.05 - strata * strata * 0.045));
    v.x *= sx; v.z *= sz; v.y *= squash;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.rotateY(seed * 1.7);
  geo.translate(x, floorAt(x, z) + r * squash * 0.32 + lift, z);
  return geo;
}
function arch({ x, z, R, tube, seed, floorAt, yaw = 0, segs = [18, 44] }) {
  const geo = new THREE.TorusGeometry(R, tube, segs[0], segs[1], Math.PI * 1.16);
  geo.rotateZ(-Math.PI * 0.08);
  const pos = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = 0.7 + fbm(v.x * 0.9 + seed, v.y * 0.9, v.z * 2.2, 3) * 0.75 + noise3(v.x * 4, v.y * 4, v.z * 4 + seed) * 0.07;
    const ang = Math.atan2(v.y, v.x), cx = Math.cos(ang) * R, cy = Math.sin(ang) * R;
    const foot = 1 + Math.pow(Math.max(0, 1 - v.y / (R * 0.6)), 2) * 0.7;   // legs thicken toward the sand
    v.set(cx + (v.x - cx) * k * foot, cy + (v.y - cy) * k, v.z * k * foot * 1.25);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.rotateY(yaw);
  geo.translate(x, floorAt(x, z) - 0.35, z);
  return geo;
}

// ── decorations ───────────────────────────────────────────────────────────────
function amphora(floorAt, x, z) {
  const prof = [[0.0, 0.0], [0.16, 0.02], [0.3, 0.2], [0.46, 0.55], [0.5, 0.9], [0.4, 1.25], [0.2, 1.5], [0.13, 1.62], [0.12, 1.86], [0.2, 1.93], [0.215, 1.99], [0.16, 2.0]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  const body = new THREE.LatheGeometry(new THREE.SplineCurve(prof).getPoints(40), 28);
  const parts = [body.toNonIndexed()];
  for (const s of [-1, 1]) {
    const h = new THREE.TorusGeometry(0.2, 0.038, 8, 16, Math.PI);
    h.rotateZ(-s * Math.PI / 2); h.translate(s * 0.2, 1.66, 0);
    parts.push(h.toNonIndexed());
  }
  const geo = mergeGeometries(parts, false);
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  const clay = new THREE.Color(0xb86a44), crust = new THREE.Color(0x6f8a6a), pale = new THREE.Color(0xd9c9a8);
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
    const n = fbm(px * 3.1, py * 3.1, pz * 3.1, 3);
    _c.copy(clay).lerp(crust, THREE.MathUtils.clamp((n - 0.42) * 3, 0, 0.8)).lerp(pale, THREE.MathUtils.clamp((noise3(px * 9, py * 9, pz * 9) - 0.7) * 3, 0, 0.7));
    if (Math.abs(py - 0.95) < 0.035 || Math.abs(py - 1.05) < 0.02) _c.multiplyScalar(0.55);     // painted bands
    col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 }));
  mesh.rotation.set(1.18, 0.6, 0.25);                              // toppled, half sunk
  mesh.position.set(x, floorAt(x, z) + 0.22, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
function column(floorAt, x, z, len, rot) {
  const geo = new THREE.CylinderGeometry(0.42, 0.46, len, 20, 6).toNonIndexed();
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  const stone = new THREE.Color(0xcfc8b6), moss = new THREE.Color(0x5d7a58), dark = new THREE.Color(0x5a554c);
  for (let i = 0; i < pos.count; i++) {
    let px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
    const a = Math.atan2(pz, px), rr = Math.hypot(px, pz);
    if (rr > 0.2) {                                                  // fluting, and a worn, chipped surface
      const k = 1 - 0.05 * Math.pow(Math.abs(Math.sin(a * 8)), 0.6) - 0.05 * noise3(px * 3, py * 3, pz * 3);
      px *= k; pz *= k; pos.setXYZ(i, px, py, pz);
    }
    const n = fbm(px * 2.2, py * 2.2 + 9, pz * 2.2, 3);
    _c.copy(stone).lerp(dark, THREE.MathUtils.clamp(0.75 - n * 1.5, 0, 0.6)).lerp(moss, THREE.MathUtils.clamp((n - 0.5) * 2.5, 0, 0.6));
    col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  mesh.rotation.set(...rot);
  mesh.position.set(x, floorAt(x, z) + 0.3, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// The same rockwork for the shipped game: boulders and arches merged into one
// mesh wearing the scanned rock surface (box-projected), baked colour as tint.
export function createRockwork({ floorAt, rock, boulders = [], arches = [] }) {
  const mesh = new THREE.Mesh(rockworkGeometry({ floorAt, boulders, arches }),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, map: rock.map, normalMap: rock.normalMap }));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
// Just the geometry (position, normal, colour tint, box-projected uv), so small
// pieces — the game's fish homes — can share one material.
export function rockworkGeometry({ floorAt = () => 0, boulders = [], arches = [], uvScale = 0.2 }) {
  const parts = [
    ...boulders.map(o => shadeRock(boulder({ floorAt, ...o }), { seed: o.seed, sandAt: floorAt })),
    ...arches.map(o => shadeRock(arch({ floorAt, ...o }), { seed: o.seed, sandAt: floorAt })),
  ];
  const geo = mergeGeometries(parts.map(g => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k); return g.index ? g.toNonIndexed() : g; }), false);
  parts.forEach(g => g.dispose());
  const UVS = uvScale;
  const rp = geo.attributes.position, rn = geo.attributes.normal, rc = geo.attributes.color, uv = new Float32Array(rp.count * 2);
  for (let i = 0; i < rp.count; i += 3) {
    const ax = Math.abs(rn.getX(i) + rn.getX(i + 1) + rn.getX(i + 2)), ay = Math.abs(rn.getY(i) + rn.getY(i + 1) + rn.getY(i + 2)), az = Math.abs(rn.getZ(i) + rn.getZ(i + 1) + rn.getZ(i + 2));
    for (let k = i; k < i + 3; k++) {
      const x = rp.getX(k), y = rp.getY(k), z = rp.getZ(k);
      if (ay >= ax && ay >= az) { uv[k * 2] = x * UVS; uv[k * 2 + 1] = z * UVS; }
      else if (ax >= az) { uv[k * 2] = z * UVS; uv[k * 2 + 1] = y * UVS; }
      else { uv[k * 2] = x * UVS; uv[k * 2 + 1] = y * UVS; }
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  for (let i = 0; i < rc.count; i++) { _c.fromBufferAttribute(rc, i).lerp(_white, 0.45).multiplyScalar(2.7); rc.setXYZ(i, _c.r, _c.g, _c.b); }
  return geo;
}

export function createSubstrate({ uw, rnd, quality, assets = null }) {
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
  const group = new THREE.Group();
  const floorAt = floorHeight;

  // Sand
  const SIZE = 190, SEG = 170;
  const sandGeo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  sandGeo.rotateX(-Math.PI / 2);
  const sp = sandGeo.attributes.position, sc = new Float32Array(sp.count * 3);
  // A rich golden sand: deep gold body, brighter yellow on the rises, amber in
  // the hollows. The far field keeps the gold, only slightly cooled.
  const gold = new THREE.Color(0xf0b422), pale = new THREE.Color(0xffd955), damp = new THREE.Color(0xc98a14), silt = new THREE.Color(0xb89a4a);
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i), z = sp.getZ(i), y = floorAt(x, z);
    sp.setY(i, y);
    const n = fbm(x * 0.11, 4, z * 0.11, 3), f = noise3(x * 0.9, 1, z * 0.9);
    _c.copy(gold).lerp(pale, THREE.MathUtils.clamp((n - 0.4) * 2.2, 0, 1)).lerp(damp, THREE.MathUtils.clamp((0.42 - n) * 2.4, 0, 0.8))
      .lerp(silt, THREE.MathUtils.clamp((Math.hypot(x, z) - 34) / 40, 0, 0.55));
    _c.multiplyScalar(0.9 + f * 0.2);
    if (assets) _c.multiplyScalar(3.0);                          // over a photographed (grey-beige) colour map this is a tint, not the albedo
    sc[i * 3] = _c.r; sc[i * 3 + 1] = _c.g; sc[i * 3 + 2] = _c.b;
  }
  sandGeo.setAttribute('color', new THREE.BufferAttribute(sc, 3));
  sandGeo.computeVertexNormals();
  const ripple = rippleNormalMap(256);
  ripple.repeat.set(46, 46);
  const sandMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, normalMap: ripple, normalScale: new THREE.Vector2(0.85, 0.85) });
  if (assets) {
    // Scanned beach sand: its own wind-rippled relief, colour and roughness.
    for (const t of Object.values(assets.sand)) t.repeat.set(15, 15);
    Object.assign(sandMat, { map: assets.sand.map, normalMap: assets.sand.normalMap, roughnessMap: assets.sand.arm, aoMap: assets.sand.arm, roughness: 1 });
    sandMat.normalScale.set(1.5, 1.5);
  }
  const sand = new THREE.Mesh(sandGeo, uw.patch(sandMat));
  sand.receiveShadow = true;
  group.add(sand);

  // Rockwork: a main outcrop with an arch, flanking boulders, scattered stones.
  const rocks = [], footprints = [];
  const add = (o) => { rocks.push(shadeRock(boulder({ floorAt, ...o }), { seed: o.seed, sandAt: floorAt })); footprints.push({ x: o.x, z: o.z, r: o.r * Math.max(o.sx ?? 1, o.sz ?? 1) * 0.9 }); };
  add({ x: -1.5, z: -5.5, r: 3.6, seed: 1.3, squash: 0.78, sx: 1.35 });
  add({ x: 3.6, z: -6.6, r: 2.7, seed: 4.1, squash: 0.95 });
  add({ x: -5.6, z: -4.2, r: 2.2, seed: 7.7, squash: 0.7, sz: 1.2 });
  add({ x: 0.8, z: -8.4, r: 3.0, seed: 2.9, squash: 1.15 });
  add({ x: 7.2, z: -3.4, r: 1.6, seed: 9.2, squash: 0.6 });
  add({ x: -8.6, z: -1.0, r: 1.3, seed: 5.5, squash: 0.62 });
  add({ x: 9.6, z: 2.6, r: 1.9, seed: 11.1, squash: 0.55, sx: 1.4 });
  add({ x: -11.5, z: 4.6, r: 1.5, seed: 13.4, squash: 0.6 });
  rocks.push(shadeRock(arch({ x: 5.4, z: 0.6, R: 2.6, tube: 0.62, seed: 3.3, floorAt, yaw: 0.5 }), { seed: 3.3, sandAt: floorAt }));
  footprints.push({ x: 3.2, z: 1.8, r: 1.1 }, { x: 7.6, z: -0.6, r: 1.1 });
  for (let i = 0; i < (assets ? 6 : 26); i++) {            // with scanned stones to scatter, only a few of these
    const a = rnd() * 6.28, d = 6 + rnd() * 24;
    add({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: 0.25 + rnd() * rnd() * 1.1, seed: 20 + i * 1.37, squash: 0.5 + rnd() * 0.3 });
  }
  const grain = grainMap(128);
  grain.repeat.set(5, 5);
  const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, bumpMap: grain, bumpScale: 0.55 });
  if (assets) Object.assign(rockMat, { bumpMap: null, map: assets.rock.map, normalMap: assets.rock.normalMap, roughnessMap: assets.rock.arm, aoMap: assets.rock.arm, roughness: 1 });
  uw.patch(rockMat);
  // normals were computed per rock while it was still welded; merging keeps them
  const rockGeo = mergeGeometries(rocks.map(g => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k); return g.index ? g.toNonIndexed() : g; }), false);
  rocks.forEach(g => g.dispose());
  // Box-projected UVs for the grain, chosen per triangle from its facing (the
  // merged mesh is un-indexed, so each triangle owns its vertices): no
  // stretching on any slope, which a single planar projection always has.
  const UVS = assets ? 0.27 : 0.4;
  const rp = rockGeo.attributes.position, rn = rockGeo.attributes.normal, ruv = new Float32Array(rp.count * 2);
  for (let i = 0; i < rp.count; i += 3) {
    const ax = Math.abs(rn.getX(i) + rn.getX(i + 1) + rn.getX(i + 2)), ay = Math.abs(rn.getY(i) + rn.getY(i + 1) + rn.getY(i + 2)), az = Math.abs(rn.getZ(i) + rn.getZ(i + 1) + rn.getZ(i + 2));
    for (let k = i; k < i + 3; k++) {
      const x = rp.getX(k), y = rp.getY(k), z = rp.getZ(k);
      if (ay >= ax && ay >= az) { ruv[k * 2] = x * UVS; ruv[k * 2 + 1] = z * UVS; }
      else if (ax >= az) { ruv[k * 2] = z * UVS; ruv[k * 2 + 1] = y * UVS; }
      else { ruv[k * 2] = x * UVS; ruv[k * 2 + 1] = y * UVS; }
    }
  }
  rockGeo.setAttribute('uv', new THREE.BufferAttribute(ruv, 2));
  if (assets) {                                                   // the baked colour becomes a tint over the scanned surface
    const rc = rockGeo.attributes.color;
    for (let i = 0; i < rc.count; i++) { _c.fromBufferAttribute(rc, i).lerp(_white, 0.45).multiplyScalar(2.7); rc.setXYZ(i, _c.r, _c.g, _c.b); }
  }
  const rock = new THREE.Mesh(rockGeo, rockMat);
  rock.castShadow = rock.receiveShadow = true;
  group.add(rock);

  // Pebbles and shell grit: one instanced mesh.
  const PEB = 900;
  const pebGeo = weld(new THREE.IcosahedronGeometry(1, 0)); pebGeo.computeVertexNormals();   // 20 triangles: at this size nothing more is visible
  const pebbles = new THREE.InstancedMesh(pebGeo, uw.patch(new THREE.MeshStandardMaterial({ roughness: 0.8, flatShading: false })), PEB);
  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), e4 = new THREE.Euler(), s4 = new THREE.Vector3(), p4 = new THREE.Vector3();
  for (let i = 0; i < PEB; i++) {
    const nearRock = rnd() < 0.55 && footprints.length;
    let x, z;
    if (nearRock) { const f = footprints[Math.floor(rnd() * footprints.length)]; const a = rnd() * 6.28, d = f.r * (0.9 + rnd() * 1.3); x = f.x + Math.cos(a) * d; z = f.z + Math.sin(a) * d; }
    else { const a = rnd() * 6.28, d = Math.sqrt(rnd()) * 30; x = Math.cos(a) * d; z = Math.sin(a) * d; }
    const s = 0.03 + rnd() * rnd() * 0.16;
    e4.set(rnd() * 3, rnd() * 3, rnd() * 3);
    m4.compose(p4.set(x, floorAt(x, z) + s * 0.25, z), q4.setFromEuler(e4), s4.set(s * (0.8 + rnd() * 0.7), s * (0.4 + rnd() * 0.35), s));
    pebbles.setMatrixAt(i, m4);
    const shell = rnd() < 0.18;
    pebbles.setColorAt(i, shell ? _c.setHSL(0.08 + rnd() * 0.05, 0.3, 0.78 + rnd() * 0.12) : _c.setHSL(0.08 + rnd() * 0.06, 0.08 + rnd() * 0.14, 0.26 + rnd() * 0.3));
  }
  pebbles.userData.full = PEB;
  pebbles.castShadow = false; pebbles.receiveShadow = true; pebbles.frustumCulled = false;
  group.add(pebbles);

  // Scanned stones, shells and props. Each kind is one InstancedMesh, so a
  // dozen boulders cost the draw calls of one.
  const scanned = new THREE.Group();
  const place = (key, list) => {
    const a = assets.models[key];
    const mesh = new THREE.InstancedMesh(a.geometry, uw.patch(a.material), list.length);
    list.forEach((o, i) => {
      _e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
      _m.compose(_p.set(o.x, floorAt(o.x, o.z) + (o.y ?? 0) - (o.sink ?? 0.12) * o.s * a.height, o.z), _q.setFromEuler(_e), _s.setScalar(o.s));
      mesh.setMatrixAt(i, _m);
      if (o.foot !== false) footprints.push({ x: o.x, z: o.z, r: o.s * 0.42 });
    });
    mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
    scanned.add(mesh);
    return mesh;
  };
  if (assets) {
    const stones = { rock_a: [], rock_b: [] };
    for (let i = 0; i < 22; i++) {
      const a = rnd() * 6.28, d = 7 + rnd() * 21, big = rnd() < 0.3;
      stones[i % 2 ? 'rock_a' : 'rock_b'].push({ x: Math.cos(a) * d, z: Math.sin(a) * d, s: big ? 1.8 + rnd() * 1.6 : 0.5 + rnd() * 0.9,
        ry: rnd() * 6.28, rx: (rnd() - 0.5) * 0.5, rz: (rnd() - 0.5) * 0.5, sink: 0.2 });
    }
    // set pieces flanking the outcrop
    stones.rock_a.push({ x: -6.8, z: -8.6, s: 4.2, ry: 0.7, rz: 0.2, sink: 0.22 }, { x: 11.4, z: -6.2, s: 3.4, ry: 2.4, rx: 0.3, sink: 0.25 });
    stones.rock_b.push({ x: -12.2, z: -3.4, s: 3.0, ry: 1.9, rz: -0.25, sink: 0.2 });
    place('rock_a', stones.rock_a); place('rock_b', stones.rock_b);
    place('shell', [{ x: 1.8, z: 7.6, s: 0.5, ry: 0.8 }, { x: -3.4, z: 9.2, s: 0.42, ry: 2.9, rz: 0.2 }, { x: 6.2, z: 9.4, s: 0.36, ry: 4.4 },
      { x: -0.6, z: 3.2, s: 0.4, ry: 5.5, rx: 0.2 }, { x: 10.8, z: 1.2, s: 0.46, ry: 1.7 }].map(o => ({ ...o, sink: 0.1, foot: false })));
    place('vase', [{ x: 8.4, z: 6.4, s: 1.5, ry: 0.6, rx: 1.25, rz: 0.2, y: 0.36, sink: 0 }, { x: 9.9, z: 7.5, s: 1.15, ry: 2.2, rx: -0.18, sink: 0.28 }]);
    place('whale_statue', [{ x: -7.4, z: 9.6, s: 2.3, ry: 2.5, rz: 0.12, sink: 0.08 }]);
    group.add(scanned);
  }

  // Decorations
  const decor = new THREE.Group();
  if (!assets) decor.add(amphora(floorAt, 8.4, 6.4));
  decor.add(column(floorAt, -8.2, 6.6, 4.2, [Math.PI / 2 - 0.12, 0.5, 0.05]));
  decor.add(column(floorAt, -10.9, 3.4, 1.7, [0.16, 0.3, -0.12]));
  uw.patchTree(decor);
  group.add(decor);
  footprints.push({ x: 8.4, z: 6.4, r: 1.4 }, { x: -8.2, z: 6.6, r: 2.3 }, { x: -10.9, z: 3.4, r: 0.8 });

  // The far distance: three rings of reef wall. Their own colour barely
  // matters — the water between here and there does the painting, and three
  // depths of it are what make the scene read as deep rather than as a set.
  const farMat = uw.patch(new THREE.MeshStandardMaterial({ color: 0x4a5148, roughness: 1 }));
  [[44, 9, 1.0], [70, 15, 2.3], [105, 24, 4.9]].forEach(([R, hMax, seed]) => {
    const SEGS = 120, ROWS = 7;
    const g = new THREE.CylinderGeometry(R, R * 1.1, 1, SEGS, ROWS, true);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i), y = pos.getY(i) + 0.5, z = pos.getZ(i);
      const a = Math.atan2(z, x);
      const crest = hMax * (0.12 + 1.5 * Math.pow(fbm(Math.cos(a) * 2.6 + seed, Math.sin(a) * 2.6, seed, 4), 1.6)
        * (0.45 + 0.9 * noise3(Math.cos(a) * 9 + seed, Math.sin(a) * 9, 2.2)));
      const bulge = 1 + (fbm(x * 0.09, y * 3 + seed, z * 0.09, 3) - 0.5) * 0.18 + (1 - y) * 0.1;
      const base = floorAt(x, z) - 2;
      pos.setXYZ(i, x * bulge, base + y * (crest + 2), z * bulge);
    }
    g.computeVertexNormals();
    const ring = new THREE.Mesh(g, farMat);
    ring.material.side = THREE.DoubleSide;
    group.add(ring);
  });

  const keepOut = (x, z, pad = 0) => footprints.some(f => Math.hypot(x - f.x, z - f.z) < f.r + pad);
  // Low keeps the photographed colour but drops the normal and ARM maps: two
  // fewer texture reads on every sand and rock pixel, and it is the cheap GPUs
  // that are short of exactly that.
  function setQuality(q) {
    pebbles.count = Math.max(1, Math.round(PEB * q.pebbles));
    if (assets) {
      for (const [m, set, ns] of [[sandMat, assets.sand, 1.5], [rockMat, assets.rock, 1]]) {
        const full = q.post;
        m.normalMap = full ? set.normalMap : (m === sandMat ? ripple : null);
        m.roughnessMap = m.aoMap = full ? set.arm : null;
        m.roughness = full ? 1 : 0.94;
        m.normalScale.set(full ? ns : 0.85, full ? ns : 0.85);
        m.needsUpdate = true;
      }
    } else { rockMat.bumpMap = q.bump ? grain : null; rockMat.needsUpdate = true; }
  }
  setQuality(quality);
  return { group, floorAt, keepOut, footprints, setQuality, sand, rock };
}
