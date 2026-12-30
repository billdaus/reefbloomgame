// RB-1402 — aquatic vegetation.
// 1.3 seagrass is a handful of rigid cylinders per tuft, each its own mesh and
// material, rocked as a group. Here a whole meadow is one InstancedMesh of
// tapered blades whose bending is computed per vertex in the shader: a slow
// surge that travels across the bed as a wave, so neighbouring blades lean
// together the way a current actually moves them. Thousands of blades, one
// draw call, zero per-frame CPU.
//
// Kelp and red turf algae are the same system with different blade shapes and
// sway parameters.
import * as THREE from 'three';
import { extendMaterial } from './underwater.js';

// A blade: a tapered ribbon, slightly cupped, root at the origin, tip at +y.
function bladeGeometry({ segs = 6, width = 0.09, taper = 0.85, cup = 0.25, wavy = 0 }) {
  const P = [], N = [], UV = [], C = [], IDX = [];
  for (let i = 0; i <= segs; i++) {
    const h = i / segs;
    const w = width * (1 - taper * Math.pow(h, 1.6)) * (1 + wavy * Math.sin(h * 19.0));
    for (const side of [-1, 0, 1]) {
      P.push(side * w, h, side === 0 ? 0 : -cup * w);       // centre vein sits proud
      N.push(side * 0.45, 0.1, 1);
      UV.push(side * 0.5 + 0.5, h);
      const sh = 0.5 + 0.5 * h - (side === 0 ? 0.06 : 0);     // dark at the root, lit at the tip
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
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(IDX);
  g.normalizeNormals();
  return g;
}

// sway = (amplitude in blade-lengths, speed, spatial wave number, travelling-wave factor up the blade)
function swayMaterial(timeUniform, { color, sway, roughness = 0.75 }) {
  const m = new THREE.MeshStandardMaterial({ color, roughness, side: THREE.DoubleSide, vertexColors: true });
  m.userData.uSway = { value: new THREE.Vector4(...sway) };
  extendMaterial(m, 'rb-sway', (shader) => {
    shader.uniforms.uSway = m.userData.uSway;
    shader.uniforms.uRbTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uSway;\nuniform float uRbTime;')
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
            vec3 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
            float len = length(instanceMatrix[1].xyz);
          #else
            vec3 root = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
            float len = 1.0;
          #endif
          float h = position.y;
          // the surge crosses the bed as a wave; a second, faster one keeps it from looking mechanical
          float ph = uRbTime * uSway.y - (root.x * 0.8 + root.z * 0.6) * uSway.z - h * uSway.w;
          float lean = sin(ph) + 0.35 * sin(ph * 2.3 + root.z * 1.3) + 0.25;
          float flex = h * h * uSway.x * len;
          rbWorldOffset = vec3(0.8, 0.0, 0.6) * (lean * flex);
          rbWorldOffset.y = -abs(lean) * flex * 0.35 * h;    // a bent blade is shorter, not longer
        }`);
  });
  return m;
}

function scatter(mesh, count, place) {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  let n = 0;
  for (let i = 0; i < count; i++) {
    const r = place(i);
    if (!r) continue;
    e.set(r.tiltX ?? 0, r.yaw ?? 0, r.tiltZ ?? 0);
    m.compose(p.set(r.x, r.y, r.z), q.setFromEuler(e), s.set(r.w ?? 1, r.h, r.w ?? 1));
    mesh.setMatrixAt(n, m);
    mesh.setColorAt(n, c.setHSL(r.hue, r.sat, r.lum));
    n++;
  }
  mesh.count = n;
  mesh.userData.full = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}

export function createFlora({ uw, floorAt, rnd, keepOut = () => false }) {
  const group = new THREE.Group();
  const time = uw.uniforms.uRbTime;

  // Seagrass meadows — clumped, not uniform: blades gather round patch centres.
  const GRASS = 9000;
  const grassMat = uw.patch(swayMaterial(time, { color: 0xffffff, sway: [0.34, 1.15, 0.33, 1.1] }));
  const grass = new THREE.InstancedMesh(bladeGeometry({ segs: 5, width: 0.05, taper: 0.8, cup: 0.3 }), grassMat, GRASS);
  const patches = [];
  for (let i = 0; i < 26; i++) {
    const a = rnd() * 6.28, d = 5 + rnd() * 21;
    patches.push({ x: Math.cos(a) * d - 3, z: Math.sin(a) * d + 3, r: 1.6 + rnd() * 3.4 });
  }
  scatter(grass, GRASS, () => {
    const pt = patches[Math.floor(rnd() * patches.length)];
    const a = rnd() * 6.28, d = Math.pow(rnd(), 0.7) * pt.r;
    const x = pt.x + Math.cos(a) * d, z = pt.z + Math.sin(a) * d;
    if (keepOut(x, z, 0.4)) return null;
    const edge = 1 - d / pt.r;                               // taller in the heart of a patch
    return { x, y: floorAt(x, z) - 0.03, z, yaw: rnd() * 6.28, tiltX: (rnd() - 0.5) * 0.25, tiltZ: (rnd() - 0.5) * 0.25,
      h: 0.55 + edge * 1.1 + rnd() * 0.5, w: 0.8 + rnd() * 0.7,
      hue: 0.27 + rnd() * 0.07, sat: 0.5 + rnd() * 0.2, lum: 0.3 + rnd() * 0.16 };
  });
  group.add(grass);

  // Kelp — long fronds in a grove; the wave runs up each one.
  const KELP = 760;
  const kelpMat = uw.patch(swayMaterial(time, { color: 0xffffff, sway: [0.12, 0.7, 0.16, 3.4], roughness: 0.55 }));
  const kelp = new THREE.InstancedMesh(bladeGeometry({ segs: 14, width: 0.045, taper: 0.5, cup: 0.35, wavy: 0.3 }), kelpMat, KELP);
  const groves = [{ x: 15, z: -11, r: 5 }, { x: -18, z: -13, r: 4.2 }, { x: 22, z: 6, r: 3.2 }];
  scatter(kelp, KELP, (i) => {
    const gv = groves[i % groves.length];
    const a = rnd() * 6.28, d = Math.sqrt(rnd()) * gv.r;
    const x = gv.x + Math.cos(a) * d, z = gv.z + Math.sin(a) * d;
    if (keepOut(x, z, 0.3)) return null;
    return { x, y: floorAt(x, z) - 0.05, z, yaw: rnd() * 6.28, tiltX: (rnd() - 0.5) * 0.3, tiltZ: (rnd() - 0.5) * 0.3,
      h: 4.5 + rnd() * 6.5, w: 1.6 + rnd() * 2.6,
      hue: 0.115 + rnd() * 0.075, sat: 0.5 + rnd() * 0.25, lum: 0.2 + rnd() * 0.16 };
  });
  kelp.castShadow = false;
  group.add(kelp);

  // Red and brown algae — tufts of fine filaments crowding the bases of the rocks.
  const TURF = 2600, PER_TUFT = 9;
  let tuft = null;
  const turfMat = uw.patch(swayMaterial(time, { color: 0xffffff, sway: [0.2, 1.6, 0.5, 0.6] }));
  const turf = new THREE.InstancedMesh(bladeGeometry({ segs: 4, width: 0.028, taper: 0.75, cup: 0.3 }), turfMat, TURF);
  scatter(turf, TURF, (i) => {
    if (i % PER_TUFT === 0) {
      const a = rnd() * 6.28, d = 2.5 + Math.pow(rnd(), 1.4) * 9;
      tuft = { x: Math.cos(a) * d * 1.15, z: Math.sin(a) * d * 0.8 - 2.5, red: rnd() < 0.6, h: 0.22 + rnd() * 0.3 };
      tuft.skip = keepOut(tuft.x, tuft.z, -0.2);
    }
    if (tuft.skip) return null;
    const x = tuft.x + (rnd() - 0.5) * 0.14, z = tuft.z + (rnd() - 0.5) * 0.14;
    return { x, y: floorAt(x, z) - 0.02, z, yaw: rnd() * 6.28, tiltX: (rnd() - 0.5) * 0.9, tiltZ: (rnd() - 0.5) * 0.9,
      h: tuft.h * (0.6 + rnd() * 0.7), w: 0.8 + rnd() * 0.8,
      hue: tuft.red ? 0.96 + rnd() * 0.05 : 0.07 + rnd() * 0.06, sat: 0.45 + rnd() * 0.25, lum: 0.3 + rnd() * 0.16 };
  });
  group.add(turf);

  const sets = { grass, kelp, turf };
  function setQuality(q) {
    grass.count = Math.max(1, Math.round(grass.userData.full * q.grass));
    turf.count = Math.max(1, Math.round(turf.userData.full * q.grass));
    kelp.count = Math.max(1, Math.round(kelp.userData.full * q.kelp));
  }
  return { group, sets, setQuality, get blades() { return grass.count + kelp.count + turf.count; } };
}
