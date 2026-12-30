// RB-1402 — asset-based corals.
// Each coral is a 3D scan of a real specimen (Smithsonian Open Access, CC0; see
// assets/CREDITS.md). The scans are of cleaned skeletons, so they arrive
// bone-white: the living colour is put back per colony, from the game's own
// species colour, as an instance tint.
//
// One InstancedMesh per kind of coral, so a reef of any size costs eight draw
// calls for its corals, plus eight in the shadow pass.
import * as THREE from 'three';

// How each scan has to be turned to stand the way it grew (the specimens were
// scanned lying however they sat on the turntable), and how big it reads next
// to the others at scale 1.
export const CORAL_KINDS = {
  coral_staghorn:    { up: [0, 0, 0], size: 2.6, sink: 0.08 },
  coral_finger:      { up: [0, 0, 0], size: 2.0, sink: 0.05 },
  coral_cauliflower: { up: [0, 0, 0], size: 1.7, sink: 0.08 },
  coral_brain:       { up: [0, 0, 0], size: 2.0, sink: 0.31 },      // the scan includes its museum plinth: bury it
  coral_lettuce:     { up: [-Math.PI / 2, 0, 0], size: 2.1, sink: 0.06 },
  coral_bubble:      { up: [0, 0, 0], size: 1.6, sink: 0.10 },
  coral_cup:         { up: [0, 0, 0], size: 2.0, sink: 0.05 },
  coral_mushroom:    { up: [-Math.PI / 2, 0, 0], size: 1.1, sink: 0.12 },
};
// Which scan stands in for which of the game's species. Anything not listed
// falls back on the species' own shape flags.
const BY_SPECIES = {
  staghorn: 'coral_staghorn', elkhorn: 'coral_staghorn', finger: 'coral_finger', pillar: 'coral_finger', candycane: 'coral_finger',
  brain: 'coral_brain', star: 'coral_brain', lettuce: 'coral_lettuce', bubble: 'coral_bubble', toadstool: 'coral_cup',
  mushroom: 'coral_mushroom', cauliflower: 'coral_cauliflower',
};
const SHORT = ['coral_cauliflower', 'coral_brain', 'coral_lettuce', 'coral_bubble', 'coral_cup', 'coral_mushroom'];
const TALL = ['coral_staghorn', 'coral_finger', 'coral_cauliflower'];
export function kindFor(spec, i = 0) {
  return BY_SPECIES[spec.id] ?? (spec.tall ? TALL[i % TALL.length] : SHORT[i % SHORT.length]);
}

// Living coral is saturated; the game's flat-shaded palette is softer, and a few
// species are near grey. Keep each species' hue but push it to a reef colour:
// full saturation, mid lightness, and a small hue drift per colony so two of a
// kind are not identical. A species with no real hue gets one from PALETTE.
// The result is over 1 on purpose: it multiplies a pale grey scan (about 0.65),
// and the HDR pipeline carries the headroom into the bloom.
const PALETTE = [0xff4f7b, 0xff8a1f, 0xffd21f, 0x7be33a, 0x19d3c5, 0x3f8cff, 0xa45cff, 0xff5fd0];
const _hsl = { h: 0, s: 0, l: 0 };
function vivid(color, i) {
  color.getHSL(_hsl);
  if (_hsl.s < 0.25) color.set(PALETTE[i % PALETTE.length]).getHSL(_hsl);
  const drift = (((i * 2654435761) >>> 0) / 4294967296 - 0.5) * 0.05;
  return color.setHSL((_hsl.h + drift + 1) % 1, Math.max(_hsl.s, 0.88), Math.min(0.6, Math.max(0.5, _hsl.l))).multiplyScalar(1.75);
}

// colonies: [{ kind, x, y, z, scale, yaw, color }]
export function createCorals({ assets, uw, colonies }) {
  const group = new THREE.Group();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), qUp = new THREE.Quaternion(), e = new THREE.Euler();
  const p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
  const Y = new THREE.Vector3(0, 1, 0);
  let triangles = 0;
  for (const [kind, def] of Object.entries(CORAL_KINDS)) {
    const list = colonies.filter(o => o.kind === kind), asset = assets.models[kind];
    if (!list.length || !asset) continue;
    // Stand the scan up once, in the geometry, and put its base back on y = 0.
    const geo = asset.geometry.clone().applyQuaternion(qUp.setFromEuler(e.set(...def.up)));
    geo.computeBoundingBox();
    const b = geo.boundingBox;
    geo.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
    const height = b.max.y - b.min.y;
    const mat = asset.material.clone();
    mat.color.set(0xffffff); mat.roughness = 0.7; mat.metalness = 0;
    // Branch tips and ridges grow paler than the shaded body, as on live coral;
    // crevices keep the full colour. Driven by the scan's own occlusion map.
    const patched = uw.patch(mat), chained = patched.onBeforeCompile;
    patched.onBeforeCompile = (shader, renderer) => {
      chained?.(shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>',
        `#include <aomap_fragment>
        #ifdef USE_AOMAP
          float rbTip = smoothstep(0.72, 1.0, texture2D( aoMap, vAoMapUv ).r);
          reflectedLight.directDiffuse *= mix(vec3(1.0), vec3(1.0) + 0.55 * (vec3(1.0) - diffuseColor.rgb / max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 1e-3))), rbTip);
          reflectedLight.indirectDiffuse *= 1.0 + 0.25 * rbTip;
        #endif`);
    };
    const key = patched.customProgramCacheKey?.bind(patched);
    patched.customProgramCacheKey = () => (key ? key() : '') + '|coral-tips';
    const mesh = new THREE.InstancedMesh(geo, patched, list.length);
    list.forEach((o, i) => {
      const k = o.scale * def.size;
      m.compose(p.set(o.x, o.y - def.sink * k * height, o.z), q.setFromAxisAngle(Y, o.yaw), s.setScalar(k));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, vivid(c.set(o.color), i));
    });
    mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
    mesh.name = kind;
    group.add(mesh);
    triangles += asset.triangles * list.length;
  }
  return { group, triangles, dispose() { group.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); } };
}
