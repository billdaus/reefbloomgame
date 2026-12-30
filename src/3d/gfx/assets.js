// RB-1402 — art assets.
// The first real files in the 3D edition's art pipeline: photo-scanned PBR
// surface sets and scanned models (all CC0, see assets/CREDITS.md), prepared by
// scripts/gfx-assets.mjs. They are imported by URL so Vite fingerprints and
// bundles them for both the website and the app build — no public/ folder,
// which the app build does not ship.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import sandDiff from './assets/sand_diff.jpg?url';
import sandNor from './assets/sand_nor.jpg?url';
import sandArm from './assets/sand_arm.jpg?url';
import rockDiff from './assets/rock_diff.jpg?url';
import rockNor from './assets/rock_nor.jpg?url';
import rockArm from './assets/rock_arm.jpg?url';
import rockA from './assets/rock_a.glb?url';
import rockB from './assets/rock_b.glb?url';
import shell from './assets/shell.glb?url';
import vase from './assets/vase.glb?url';
import whale from './assets/whale_statue.glb?url';
import coralStaghorn from './assets/coral_staghorn.glb?url';
import coralFinger from './assets/coral_finger.glb?url';
import coralCauliflower from './assets/coral_cauliflower.glb?url';
import coralBrain from './assets/coral_brain.glb?url';
import coralLettuce from './assets/coral_lettuce.glb?url';
import coralBubble from './assets/coral_bubble.glb?url';
import coralCup from './assets/coral_cup.glb?url';
import coralMushroom from './assets/coral_mushroom.glb?url';

const SURFACES = { sand: [sandDiff, sandNor, sandArm], rock: [rockDiff, rockNor, rockArm] };
const MODELS = { rock_a: rockA, rock_b: rockB, shell, vase, whale_statue: whale,
  coral_staghorn: coralStaghorn, coral_finger: coralFinger, coral_cauliflower: coralCauliflower, coral_brain: coralBrain, coral_lettuce: coralLettuce, coral_bubble: coralBubble, coral_cup: coralCup, coral_mushroom: coralMushroom };

export async function loadAssets(renderer) {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const tl = new THREE.TextureLoader(), gl = new GLTFLoader();
  const tex = async (url, srgb) => {
    const t = await tl.loadAsync(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = aniso;
    return t;
  };
  const surface = async ([d, n, a]) => {
    const [map, normalMap, arm] = await Promise.all([tex(d, true), tex(n, false), tex(a, false)]);
    return { map, normalMap, arm };
  };
  // A model comes back as one geometry + its PBR material, normalised so the
  // scene can place it without knowing how its author scaled it: centred, base
  // on y = 0, longest side 1 unit.
  const model = async (url) => {
    const g = await gl.loadAsync(url);
    g.scene.updateMatrixWorld(true);
    let mesh = null;
    g.scene.traverse(o => { if (o.isMesh && !mesh) mesh = o; });
    const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    geo.computeBoundingBox();
    const b = geo.boundingBox, size = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
    const k = 1 / Math.max(size.x, size.y, size.z);
    geo.translate(-c.x, -b.min.y, -c.z).scale(k, k, k);
    geo.computeBoundingBox(); geo.computeBoundingSphere();
    for (const t of [mesh.material.map, mesh.material.normalMap, mesh.material.roughnessMap]) if (t) t.anisotropy = aniso;
    if (/rock_[ab]/.test(url)) mesh.material.color.setScalar(1.7);      // scanned dry and dark; lift them toward the reef's rock
    return { geometry: geo, material: mesh.material, height: size.y * k, triangles: (geo.index ? geo.index.count : geo.attributes.position.count) / 3 };
  };
  const [sand, rock, ...models] = await Promise.all([surface(SURFACES.sand), surface(SURFACES.rock), ...Object.values(MODELS).map(model)]);
  return { sand, rock, models: Object.fromEntries(Object.keys(MODELS).map((k, i) => [k, models[i]])) };
}
