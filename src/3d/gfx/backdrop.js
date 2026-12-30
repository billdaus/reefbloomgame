// RB-1402 — the reference reef's backdrop, for the shipped game scene.
// The prototype gets its look from an HDR post chain the game does not run.
// This is the same picture built from things the game can afford on an iPad:
// the prototype's water colours, sun shafts as one additive mesh, and stands
// of tall kelp along the far rim of the reef as one instanced mesh. Two draw
// calls, no render targets, no extra WebGL context.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRockwork } from './substrate.js';
import { stylizedCoralMesh } from './stylizedCorals.js';

// Water colours sampled from the reference reef at its default view.
export const WATER = {
  sky: [[0.0, '#4fa9c4'], [0.42, '#3f97b0'], [0.62, '#34879f'], [1.0, '#1b627d']],
  fogDay: 0x2f8aa6,
  fogDensity: 0.014,
};

// ── sun shafts ────────────────────────────────────────────────────────────────
// Each shaft is a ribbon hung from the surface along the sun's direction and
// turned about its own axis to face the lens, so it holds up from any orbit
// angle. Brightness is computed in the shader — no gradient textures.
const SHAFT_VERT = /* glsl */`
attribute float aSide;
attribute float aWidth;
attribute float aSeed;
uniform vec3 uAxis;
varying float vU; varying float vV; varying float vSeed; varying float vDist;
void main() {
  vec3 p = position;
  vec3 toCam = cameraPosition - p;
  vec3 side = normalize(cross(uAxis, toCam));
  p += side * aSide * aWidth * (1.0 + uv.y * 0.9);      // beams spread as they sink
  vU = aSide; vV = uv.y; vSeed = aSeed; vDist = length(toCam);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const SHAFT_FRAG = /* glsl */`
uniform float uTime; uniform float uStrength; uniform vec3 uTint;
varying float vU; varying float vV; varying float vSeed; varying float vDist;
void main() {
  float a = 1.0 - vU * vU; a *= a;
  a = a * a * (3.0 - 2.0 * a);
  a *= smoothstep(0.0, 0.35, vV) * (1.0 - vV) * 1.6;
  a *= 0.62 + 0.38 * sin(uTime * (0.35 + vSeed * 0.4) + vSeed * 40.0);
  a *= smoothstep(5.0, 16.0, vDist) * (1.0 - smoothstep(75.0, 130.0, vDist));
  gl_FragColor = vec4(uTint * (a * uStrength), 1.0);
  #include <colorspace_fragment>
}`;

function createShafts({ surfaceY, sunDir, rnd, count = 44 }) {
  const P = [], UV = [], SIDE = [], W = [], SEED = [], IDX = [];
  const len = (surfaceY + 1) / sunDir.y;
  for (let i = 0; i < count; i++) {
    const x = -52 + rnd() * 96, z = -52 + rnd() * 78;
    if (Math.abs(x) < 13 && Math.abs(z) < 13) continue;      // never over the starting grid
    const w = 0.6 + rnd() * 1.5, seed = rnd(), l = len * (0.7 + rnd() * 0.3);
    const b = P.length / 3;
    for (const v of [0, 1]) for (const s of [-1, 1]) {
      P.push(x - sunDir.x * l * v, surfaceY - sunDir.y * l * v, z - sunDir.z * l * v);
      UV.push(s * 0.5 + 0.5, v); SIDE.push(s); W.push(w); SEED.push(seed);
    }
    IDX.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(SIDE, 1));
  g.setAttribute('aWidth', new THREE.Float32BufferAttribute(W, 1));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(SEED, 1));
  g.setIndex(IDX);
  const uniforms = {
    uTime: { value: 0 }, uStrength: { value: 0 },
    uTint: { value: new THREE.Color(0.62, 0.9, 1.0) },
    uAxis: { value: sunDir.clone().negate() },
  };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    vertexShader: SHAFT_VERT, fragmentShader: SHAFT_FRAG, uniforms,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return { mesh, uniforms };
}

// ── kelp stands ───────────────────────────────────────────────────────────────
// The prototype's kelp blade (a tapered, cupped, wavy ribbon) and its sway: a
// surge that crosses the stand as a travelling wave, bent per vertex.
function bladeGeometry({ segs = 12, width = 0.045, taper = 0.5, cup = 0.35, wavy = 0.3 }) {
  const P = [], N = [], C = [], IDX = [];
  for (let i = 0; i <= segs; i++) {
    const h = i / segs;
    const w = width * (1 - taper * Math.pow(h, 1.6)) * (1 + wavy * Math.sin(h * 19.0));
    for (const side of [-1, 0, 1]) {
      P.push(side * w, h, side === 0 ? 0 : -cup * w);
      N.push(side * 0.45, 0.1, 1);
      const sh = 0.5 + 0.5 * h - (side === 0 ? 0.06 : 0);
      C.push(sh, sh, sh);
    }
  }
  for (let i = 0; i < segs; i++) for (let k = 0; k < 2; k++) {
    const a = i * 3 + k;
    IDX.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(IDX);
  g.normalizeNormals();
  return g;
}

// sway = [amplitude in blade-lengths, speed, spatial wave number, wave factor up the blade]
function swayMaterial(time, sway) {
  // Lambert, not PBR: thousands of overlapping blades are mostly fill rate.
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide, vertexColors: true });
  const uSway = { value: new THREE.Vector4(...sway) };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRbTime = time;
    shader.uniforms.uSway = uSway;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uRbTime;\nuniform vec4 uSway;\nvec3 rbOff = vec3(0.0);')
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
        {
          vec3 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float len = length(instanceMatrix[1].xyz);
          float h = position.y;
          float ph = uRbTime * uSway.y - (root.x * 0.8 + root.z * 0.6) * uSway.z - h * uSway.w;
          float lean = sin(ph) + 0.35 * sin(ph * 2.3 + root.z * 1.3) + 0.25;
          float flex = h * h * uSway.x * len;
          rbOff = vec3(0.8, 0.0, 0.6) * (lean * flex);
          rbOff.y = -abs(lean) * flex * 0.35 * h;
        }`)
      .replace('#include <project_vertex>', /* glsl */`
        vec4 rbW = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        rbW.xyz += rbOff;
        vec4 mvPosition = viewMatrix * rbW;
        gl_Position = projectionMatrix * mvPosition;`);
  };
  mat.customProgramCacheKey = () => 'rb-backdrop-sway';
  return mat;
}

function scatter(mesh, count, place) {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  let n = 0;
  for (let i = 0; i < count; i++) {
    const r = place(i);
    if (!r) continue;
    e.set(r.tiltX ?? 0, r.yaw ?? 0, r.tiltZ ?? 0);
    m.compose(p.set(r.x, r.y, r.z), q.setFromEuler(e), s.set(r.w, r.h, r.w));
    mesh.setMatrixAt(n, m);
    mesh.setColorAt(n, c.setHSL(r.hue, r.sat, r.lum));
    n++;
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.castShadow = false; mesh.receiveShadow = false;
  return mesh;
}

// Stands along the far (north) rim, past the last ring of reef expansions,
// with open water left between them the way the reference frames its reef.
function createKelp({ floorAt, rnd, time, count = 560 }) {
  const mesh = new THREE.InstancedMesh(bladeGeometry({ segs: 8, width: 0.055 }), swayMaterial(time, [0.12, 0.7, 0.16, 3.4]), count);
  const groves = [
    { x: -44, z: -41, r: 5.5 }, { x: -30, z: -44, r: 6.5 }, { x: -17, z: -42, r: 5 },
    { x: -52, z: -30, r: 4 }, { x: 15, z: -43, r: 4.5 }, { x: 20, z: -38, r: 5 },
  ];
  return scatter(mesh, count, (i) => {
    const gv = groves[i % groves.length];
    const a = rnd() * 6.28, d = Math.sqrt(rnd()) * gv.r;
    const x = gv.x + Math.cos(a) * d, z = gv.z + Math.sin(a) * d;
    return { x, y: floorAt(x, z) - 0.05, z, yaw: rnd() * 6.28, tiltX: (rnd() - 0.5) * 0.3, tiltZ: (rnd() - 0.5) * 0.3,
      h: 5 + rnd() * 6, w: 1.8 + rnd() * 2.8, hue: 0.2 + rnd() * 0.1, sat: 0.65 + rnd() * 0.25, lum: 0.16 + rnd() * 0.12 };
  });
}

// Seagrass meadows: clumped round patch centres, taller in the heart of a patch.
function createMeadow({ floorAt, rnd, time, keepOut, count = 9600 }) {
  const mesh = new THREE.InstancedMesh(bladeGeometry({ segs: 5, width: 0.05, taper: 0.8, cup: 0.3, wavy: 0 }),
    swayMaterial(time, [0.34, 1.15, 0.33, 1.1]), count);
  const patches = [];
  for (let i = 0; i < 30; i++) {
    const south = i % 4 === 3;
    patches.push({ x: -26 + rnd() * 50, z: south ? 34 + rnd() * 6 : -34 - rnd() * 8, r: 1.8 + rnd() * 3.6 });
  }
  // The seagrass basin (west of the reef) is carpeted: fields over all of its
  // open sand, stopping at the buildable grid and its expansion aprons.
  const fields = [];
  for (let i = 0; i < 70; i++) fields.push({ x: -50 + rnd() * 39, z: -40 + rnd() * 80, r: 3 + rnd() * 4 });
  const RIM = Math.round(count * 0.375);
  return scatter(mesh, count, (i) => {
    const pt = i < RIM ? patches[Math.floor(rnd() * patches.length)] : fields[Math.floor(rnd() * fields.length)];
    const a = rnd() * 6.28, d = Math.pow(rnd(), 0.7) * pt.r;
    const x = pt.x + Math.cos(a) * d, z = pt.z + Math.sin(a) * d;
    if (keepOut(x, z) || x < -51) return null;
    const edge = 1 - d / pt.r;
    return { x, y: floorAt(x, z) - 0.03, z, yaw: rnd() * 6.28, tiltX: (rnd() - 0.5) * 0.25, tiltZ: (rnd() - 0.5) * 0.25,
      h: 0.7 + edge * 1.4 + rnd() * 0.6, w: 1 + rnd() * 0.9, hue: 0.27 + rnd() * 0.07, sat: 0.5 + rnd() * 0.2, lum: 0.3 + rnd() * 0.16 };
  });
}

// Short, thinner grass over one unbought expansion plot. It is its own mesh so
// the game can clear it the moment the plot is bought.
function createPlotGrass({ floorAt, rnd, material, geometry, plot, count = 420 }) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  return scatter(mesh, count, () => {
    const x = plot.x0 + rnd() * (plot.x1 - plot.x0), z = plot.z0 + rnd() * (plot.z1 - plot.z0);
    return { x, y: floorAt(x, z) - 0.03, z, yaw: rnd() * 6.28, tiltX: (rnd() - 0.5) * 0.25, tiltZ: (rnd() - 0.5) * 0.25,
      h: 0.6 + rnd() * 1.1, w: 1 + rnd() * 0.9, hue: 0.27 + rnd() * 0.07, sat: 0.5 + rnd() * 0.2, lum: 0.3 + rnd() * 0.16 };
  });
}

// ── corals on the rock ────────────────────────────────────────────────────────
// Colonies of the game's stylized corals seated on the outcrop and the arch,
// as on the reference reef. Each is dropped onto the rock by a ray from above,
// then all of them are baked into one mesh: one draw call for the lot.
const ROCK_CORALS = [
  ['coral_staghorn', 0xe0527a], ['coral_finger', 0x24c6c0], ['coral_cauliflower', 0x9b5de5], ['coral_brain', 0xd8d24a],
  ['coral_lettuce', 0x3fcf5a], ['coral_cup', 0xff7a45], ['coral_staghorn', 0x4f8cff], ['coral_finger', 0xe24fa8],
  ['coral_cauliflower', 0x2ec4b6], ['coral_brain', 0xe23d5f], ['coral_lettuce', 0xb06bf0], ['coral_staghorn', 0xf2a03d],
];
function createRockCorals({ rockwork, floorAt, rnd, boulders, arch }) {
  rockwork.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), from = new THREE.Vector3();
  const spots = [];
  boulders.forEach((b) => { for (let k = 0; k < 4; k++) { const a = rnd() * 6.28, d = Math.sqrt(rnd()) * b.r * 0.75; spots.push([b.x + Math.cos(a) * d, b.z + Math.sin(a) * d]); } });
  for (const t of [-0.5, 0, 0.5]) spots.push([arch.x + Math.cos(arch.yaw) * arch.R * t, arch.z - Math.sin(arch.yaw) * arch.R * t]);
  const parts = [], placed = [];
  spots.forEach(([x, z], i) => {
    if (placed.some(p => Math.hypot(p[0] - x, p[1] - z) < 1.9)) return;      // colonies do not grow through each other
    ray.set(from.set(x, 60, z), down);
    const hit = ray.intersectObject(rockwork, false)[0];
    if (!hit || hit.face.normal.y < 0.62) return;                             // only where there is a ledge to sit on
    placed.push([x, z]);
    const [kind, color] = ROCK_CORALS[placed.length % ROCK_CORALS.length];
    const coral = stylizedCoralMesh(kind, color, { rnd, lvl: 3, emissive: 0 });
    coral.scale.multiplyScalar(1.9 + rnd() * 1.3);
    coral.position.set(x, hit.point.y - 0.12, z);
    coral.updateMatrix();
    parts.push(coral.geometry.applyMatrix4(coral.matrix));
    coral.material.dispose();
  });
  const geo = mergeGeometries(parts, false);
  parts.forEach(g => g.dispose());
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 }));
  mesh.castShadow = true; mesh.receiveShadow = false;
  mesh.userData.colonies = placed.length;
  return mesh;
}

// ── rockwork ──────────────────────────────────────────────────────────────────
// The reference reef's outcrop and arch, enlarged and set on the far rim as
// the reef's backdrop, with scanned boulders flanking it and standing in for
// the game's old flat-shaded scatter rocks (`stones`: [{ x, z, s }]).
function createRocks({ floorAt, rnd, assets, stones = [] }) {
  const group = new THREE.Group();
  const K = 1.7, ox = -1, oz = -43;
  const at = (x, z, r, o) => ({ x: ox + x * K, z: oz + z * K, r: r * K, detail: 11, ...o });
  const boulders = [
    at(-1.5, 0, 3.6, { seed: 1.3, squash: 0.78, sx: 1.35 }), at(3.6, -1.1, 2.7, { seed: 4.1, squash: 0.95 }),
    at(-5.6, 1.3, 2.2, { seed: 7.7, squash: 0.7, sz: 1.2 }), at(0.8, -2.9, 3.0, { seed: 2.9, squash: 1.15 }),
    at(7.2, 2.1, 1.6, { seed: 9.2, squash: 0.6 }),
  ];
  const arches = [{ x: ox + 6.2 * K, z: oz + 3.4 * K, R: 2.6 * K, tube: 0.62 * K, seed: 3.3, yaw: 0.5 }];
  const rockwork = createRockwork({ floorAt, rock: assets.rock, boulders, arches });
  group.add(rockwork, createRockCorals({ rockwork, floorAt, rnd, boulders, arch: arches[0] }));
  const footprints = boulders.map(b => ({ x: b.x, z: b.z, r: b.r * 1.2 }));

  const lists = { rock_a: [], rock_b: [] };
  const push = (o, i) => { lists[i % 2 ? 'rock_a' : 'rock_b'].push(o); footprints.push({ x: o.x, z: o.z, r: o.s * 0.45 }); };
  stones.forEach((o, i) => push({ ...o, ry: i * 1.9, rx: ((i * 7) % 5 - 2) * 0.1, rz: ((i * 3) % 5 - 2) * 0.1 }, i));
  // set pieces flanking the outcrop, then a loose scatter along both rims
  [{ x: -14, z: -39, s: 6.2, ry: 0.7, rz: 0.2 }, { x: 15, z: -40, s: 5.2, ry: 2.4, rx: 0.3 }, { x: -23, z: -41, s: 4.4, ry: 1.9, rz: -0.25 }]
    .forEach((o, i) => push(o, i));
  for (let i = 0; i < 16; i++) {
    const south = i % 4 === 3, big = rnd() < 0.3;
    push({ x: -40 + rnd() * 58, z: south ? 34 + rnd() * 7 : -33.5 - rnd() * 9, s: big ? 2 + rnd() * 1.8 : 0.6 + rnd() * 1.0,
      ry: rnd() * 6.28, rx: (rnd() - 0.5) * 0.5, rz: (rnd() - 0.5) * 0.5 }, i);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
  for (const [key, list] of Object.entries(lists)) {
    const a = assets.models[key];
    const mesh = new THREE.InstancedMesh(a.geometry, a.material, list.length);
    list.forEach((o, i) => {
      e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
      m.compose(p.set(o.x, floorAt(o.x, o.z) - 0.2 * o.s * a.height, o.z), q.setFromEuler(e), s.setScalar(o.s));
      mesh.setMatrixAt(i, m);
    });
    mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
    group.add(mesh);
  }
  const keepOut = (x, z) => footprints.some(f => Math.hypot(x - f.x, z - f.z) < f.r);
  return { group, keepOut };
}

// createBackdrop({ floorAt, surfaceY, sunPosition, assets, stones }) → { group, update(t, day, clear, cameraY) }
//   assets   from loadSceneryAssets(); without them the rockwork is left out
//   day   1 at noon … 0 at night        clear  1 when the camera is out of the water
//   plots    [{ key, x0, x1, z0, z1 }] unbought expansion plots to grass over; clearPlot(key) removes one
export function createBackdrop({ floorAt, surfaceY, sunPosition, assets = null, stones = [], buildArea = () => false, plots = [], lite = false }) {
  // `lite` (phones and tablets): about half the blades and shafts. Their screens
  // have three to five times a laptop's pixels, and shafts cost per pixel.
  let seed = 20261230;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const time = { value: 0 };
  const group = new THREE.Group();
  const shafts = createShafts({ surfaceY, sunDir: sunPosition.clone().normalize(), rnd, count: lite ? 20 : 44 });
  const kelp = createKelp({ floorAt, rnd, time, count: lite ? 300 : 560 });
  const rocks = assets ? createRocks({ floorAt, rnd, assets, stones }) : null;
  const meadow = createMeadow({ floorAt, rnd, time, keepOut: (x, z) => buildArea(x, z, 0.6) || !!rocks?.keepOut(x, z), count: lite ? 4800 : 9600 });
  if (rocks) group.add(rocks.group);
  group.add(meadow, kelp, shafts.mesh);
  const plotGrass = new Map();
  for (const plot of plots) {
    const g = createPlotGrass({ floorAt, rnd, material: meadow.material, geometry: meadow.geometry, plot, count: lite ? 220 : 420 });
    plotGrass.set(plot.key, g); group.add(g);
  }
  function clearPlot(key) {
    const g = plotGrass.get(key);
    if (!g) return;
    group.remove(g); g.dispose(); plotGrass.delete(key);      // geometry and material are the meadow's, and stay
  }
  // Shafts are for the low, cinematic angles; from the high planning view they
  // would only smear light across the tiles, so they fade out as the camera climbs.
  function update(t, day, clear, camY = 0) {
    time.value = t;
    shafts.uniforms.uTime.value = t;
    const high = Math.min(1, Math.max(0, (camY - 6) / 7));
    const k = 0.03 * day * (1 - clear) * (1 - high);
    shafts.uniforms.uStrength.value = k;
    shafts.mesh.visible = k > 0.002;
  }
  return { group, update, clearPlot };
}
