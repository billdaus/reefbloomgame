// RB-1402 — fish homes in the 1.4 look.
// The Hidey-Hole, the Reef Grotto and the Anemone Haven's footing are built
// from the reference reef's weathered rock (the same boulder and arch shapes
// as the outcrop, at tile size) wearing the scanned rock surface, with small
// stylized coral colonies growing on them. Each home is a rock mesh plus one
// merged coral mesh: two draw calls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rockworkGeometry } from './substrate.js';
import { stylizedCoralMesh } from './stylizedCorals.js';

// One material for every home. Until the scanned surface arrives (or if it
// never does) the baked vertex tint stands alone, darkened to plain rock.
export const homeRockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, color: 0x666666 });
homeRockMat.userData.shared = true;
const homeCoralMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
homeCoralMat.userData.shared = true;
export function setHomeRockSurface(rock) {
  Object.assign(homeRockMat, { map: rock.map, normalMap: rock.normalMap });
  homeRockMat.color.setScalar(1.5);                   // the scan is dark; lift it toward sunlit reef rock
  homeRockMat.needsUpdate = true;
}

const K = 0.27;                                   // reference-reef units → a 2-unit tile
export const HOME_SCALE = 0.72;                   // then the whole home, to sit comfortably inside one tile
// Layouts in reference-reef units. `mouth` is the dark doorway [x, y, z, rx, ry];
// `corals` are [x, z, kind, colour, size].
const HOMES = {
  hideyHole: (seed) => ({
    boulders: [
      { x: -1.25, z: 0.1, r: 1.5, seed: seed + 1.3, squash: 0.95, detail: 5 },
      { x: 1.3, z: 0.0, r: 1.4, seed: seed + 4.1, squash: 1.0, detail: 5 },
      { x: 0.1, z: -0.9, r: 1.7, seed: seed + 7.7, squash: 0.8, detail: 5, lift: 0.9 },
    ],
    mouth: [0.02, 0.2, 0.2, 0.15, 0.2],
    corals: [[-1.3, 0.0, 'coral_cauliflower', 0xe0527a, 0.5], [1.2, -0.5, 'coral_finger', 0x24c6c0, 0.45]],
  }),
  reefCave: (seed) => ({
    boulders: [
      { x: -2.5, z: -1.3, r: 1.5, seed: seed + 2.9, squash: 0.9, detail: 5 },
      { x: 2.3, z: -1.5, r: 1.3, seed: seed + 9.2, squash: 0.85, detail: 5 },
      { x: 0, z: -1.9, r: 2.0, seed: seed + 5.5, squash: 0.95, detail: 6 },
    ],
    arches: [{ x: 0, z: 0, R: 2.2, tube: 0.6, seed: seed + 3.3, yaw: 0, segs: [9, 22] }],
    mouth: [0, 0.3, -0.12, 0.34, 0.36],
    corals: [[-0.5, -0.1, 'coral_staghorn', 0x9b5de5, 0.5], [1.0, -0.2, 'coral_brain', 0xd8d24a, 0.36],
      [-2.4, -1.2, 'coral_lettuce', 0x3fcf5a, 0.42], [2.2, -1.4, 'coral_cup', 0xff7a45, 0.4]],
  }),
  anemoneHome: (seed) => ({
    boulders: [{ x: 0, z: 0, r: 2.0, seed: seed + 6.1, squash: 0.42, detail: 6 }],
    corals: [],
  }),
};
export const isRockHome = (spec) => !!HOMES[spec.id];
// Where the Anemone Haven's column should stand: the top of its footing.
export const HOME_SEAT = { anemoneHome: 0.2 * HOME_SCALE };

// Where a fish sleeps, in the home's own units: `at` is the bed (inside the
// doorway, or down among the anemone's tentacles), `r` how far sleepers
// spread around it, `door` the spot outside the doorway they swim to first.
const bed = (at, r, door) => ({ at: at.map(v => v * HOME_SCALE), r: r * HOME_SCALE, door: door.map(v => v * HOME_SCALE) });
export const HOME_BED = {
  hideyHole: bed([0.02, 0.2, 0.12], 0.07, [0.02, 0.26, 0.85]),
  reefCave: bed([0, 0.26, -0.14], 0.12, [0, 0.3, 0.9]),
  anemoneHome: bed([0, 0.74, 0], 0.13, [0, 1.25, 0]),
};

const mouthMat = new THREE.MeshBasicMaterial({ color: 0x05090d });
mouthMat.userData.shared = true;

export function buildFishHome(spec, rnd) {
  const lay = HOMES[spec.id](rnd() * 40);
  const group = new THREE.Group();
  group.scale.setScalar(HOME_SCALE);
  const geo = rockworkGeometry({ boulders: lay.boulders, arches: lay.arches ?? [], uvScale: 0.55 });
  geo.scale(K, K, K);
  const rock = new THREE.Mesh(geo, homeRockMat);
  rock.receiveShadow = true;
  group.add(rock);
  if (lay.mouth) {
    const [x, y, z, rx, ry] = lay.mouth;
    const mouth = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), mouthMat);
    mouth.scale.set(rx, ry, 0.12); mouth.position.set(x, y, z);
    group.add(mouth);
  }
  if (lay.corals.length) {
    // seat each colony on the highest rock within reach of its spot
    const pos = geo.attributes.position, parts = [];
    for (const [cx, cz, kind, color, size] of lay.corals) {
      const x = cx * K, z = cz * K;
      let top = 0;
      for (let i = 0; i < pos.count; i++) if (Math.hypot(pos.getX(i) - x, pos.getZ(i) - z) < 0.09) top = Math.max(top, pos.getY(i));
      const coral = stylizedCoralMesh(kind, color, { rnd, lvl: 1, emissive: 0 });
      coral.scale.multiplyScalar(size);
      coral.position.set(x, top - 0.03, z);
      coral.updateMatrix();
      parts.push(coral.geometry.applyMatrix4(coral.matrix));
      coral.material.dispose();
    }
    const merged = mergeGeometries(parts, false);
    parts.forEach(g => g.dispose());
    group.add(new THREE.Mesh(merged, homeCoralMat));
  }
  return group;
}
