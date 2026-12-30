// RB-1402 — the art files the shipped game's scenery uses: the scanned rock
// surface, two scanned boulders and the scanned sand relief (all CC0, see
// assets/CREDITS.md). Kept apart from assets.js so the game bundle carries
// these ~2 MB and not the reference reef's full 9 MB set.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import sandNor from './assets/sand_nor.jpg?url';
import rockDiff from './assets/rock_diff.jpg?url';
import rockNor from './assets/rock_nor.jpg?url';
import rockA from './assets/rock_a.glb?url';
import rockB from './assets/rock_b.glb?url';

export async function loadSceneryAssets(renderer) {
  const aniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const tl = new THREE.TextureLoader(), gl = new GLTFLoader();
  const tex = async (url, srgb) => {
    const t = await tl.loadAsync(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = aniso;
    return t;
  };
  // One geometry + its PBR material, normalised: centred, base on y = 0, longest side 1.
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
    mesh.material.color.setScalar(1.7);        // scanned dry and dark; lift them toward reef rock
    return { geometry: geo, material: mesh.material, height: size.y * k };
  };
  const [sandNormal, map, normalMap, rock_a, rock_b] = await Promise.all([
    tex(sandNor, false), tex(rockDiff, true), tex(rockNor, false), model(rockA), model(rockB)]);
  return { sandNormal, rock: { map, normalMap }, models: { rock_a, rock_b } };
}
