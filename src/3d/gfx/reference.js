// RB-1402 — the reference reef.
// A working scene that composes every Visual Revolution system on the 3D
// edition's existing stack (three.js for the world, DOM for the interface — no
// PixiJS in the 3D editions) so each can be judged, measured and tuned before
// it is moved into ReefScene3D.
// It plants the game's OWN corals (makeCoral, unmodified) under the new water
// and light, next to the redesigned fish, plants, substrate and rockwork.
//
// Dev only: reference.html is not a build input, so none of this ships.
//
//   ?q=auto|low|medium|high|ultra   graphics profile (default: saved, else auto)
//   ?hud=0                          no interface (clean captures)
//   ?still=1                        no idle tour
//   ?art=0                          code-built surfaces only, no asset files (for comparison)
//   ?corals=game                    the game's own code-built corals instead of the scanned ones
//   ?corals=lineup                  one of each scanned coral in a row (for checking orientation)
//
// Keys: 1–4 profile · 0 auto · F follow next fish · T tour · Esc free
//       N day/night · H interface · double-click to focus
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PROFILES, PROFILE_ORDER, detectProfile, canPost, createGovernor } from './quality.js';
import { createUnderwater } from './underwater.js';
import { createPost } from './post.js';
import { createSubstrate, scaleBumpMap } from './substrate.js';
import { createFlora } from './flora.js';
import { buildFishGeometry, fishMaterial, Swimmer, Shoal } from './fish.js';
import { createCameraRig } from './camera.js';
import { createHud } from './hud.js';
import { loadAssets } from './assets.js';
import { createCorals, kindFor, CORAL_KINDS } from './corals.js';
import { makeCoral } from '../ReefScene3D.js';
import { CORAL_SPECIES } from '../../constants.js';

const SURFACE_Y = 13;       // same water level as the game
const PREF_KEY = 'rb3d_gfx';

function mulberry(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export async function initReference(canvas) {
  const url = new URLSearchParams(location.search);
  // Which profile? An explicit choice wins; otherwise guess, then let the governor correct it.
  let pref = url.get('q') ?? localStorage.getItem(PREF_KEY) ?? 'auto';
  if (pref !== 'auto' && !PROFILES[pref]) pref = 'auto';
  // The canvas only needs its own antialiasing when the scene is drawn straight
  // to it (the low profile). That has to be decided before the context exists,
  // and probing with a throwaway context is not an option — one WebGL context
  // per page, ever — so an unstated preference is settled without GL.
  const likelyLow = pref === 'low' || (pref === 'auto' && (navigator.hardwareConcurrency ?? 4) < 6
    && (/iPhone|iPad|iPod|Android/.test(navigator.userAgent) || navigator.maxTouchPoints > 1));
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: likelyLow, powerPreference: 'high-performance' });
  const detected = detectProfile(renderer.getContext());
  let profileId = pref === 'auto' ? detected.id : pref;
  let q = PROFILES[profileId];
  const postOK = canPost(renderer);
  if (!postOK) { profileId = 'low'; q = PROFILES.low; }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.info.autoReset = false;
  let contextLost = false;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); contextLost = true; });
  canvas.addEventListener('webglcontextrestored', () => { contextLost = false; setProfile('low', { save: false }); });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 400);
  camera.position.set(3.5, 3.6, 17.5);

  // ── light ───────────────────────────────────────────────────────────────────
  const sunPos = new THREE.Vector3(9, 24, 10);
  const uw = createUnderwater(renderer, { surfaceY: SURFACE_Y, sunPosition: sunPos, quality: q });
  const hemi = new THREE.HemisphereLight(0xbfe9f7, 0x4a4636, 0.6);
  const sun = new THREE.DirectionalLight(0xe6f7ff, 2.6);
  sun.position.copy(sunPos);
  sun.castShadow = true;
  // A shadow frustum fitted to the scene, not to the whole sea: the same map
  // covers about a quarter of the area the game's does, so it is twice as sharp.
  Object.assign(sun.shadow.camera, { left: -27, right: 27, top: 24, bottom: -24, near: 2, far: 70 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05; sun.shadow.radius = 2.2;
  sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
  const fill = new THREE.DirectionalLight(0x3f93c4, 0.35);
  fill.position.set(-10, 6, -6);
  scene.add(hemi, sun, sun.target, fill);

  // ── world ───────────────────────────────────────────────────────────────────
  const rnd = mulberry(1402);
  let assets = null;
  if (url.get('art') !== '0') {
    try { assets = await loadAssets(renderer); } catch (e) { console.error('art assets failed to load; using code-built surfaces:', e); }
  }
  const land = createSubstrate({ uw, rnd, quality: q, assets });
  const floorAt = land.floorAt;
  scene.add(land.group, uw.sky, uw.surface, uw.snow);

  // The game's corals, exactly as the game builds them, standing on whatever
  // is under them (rock or sand) by a ray cast straight down.
  const corals = [];
  const ray = new THREE.Raycaster();
  land.group.updateMatrixWorld(true);
  const groundAt = (x, z) => {
    ray.set(new THREE.Vector3(x, 30, z), new THREE.Vector3(0, -1, 0));
    const hit = ray.intersectObjects([land.rock, land.sand], false)[0];
    return hit ? hit.point.y : floorAt(x, z);
  };
  const species = Object.values(CORAL_SPECIES).filter(s => (s.unlockLevel ?? 1) <= 6 && (!s.biome || s.biome === 'coral'));
  const spots = [[-3.4, -2.2], [-0.6, -1.6], [2.2, -2.9], [4.6, -3.6], [-6.4, -1.4], [6.4, 3.4], [1.2, 1.4], [-2.6, 2.6],
    [-1.8, -5.2], [1.6, -6.0], [3.4, 4.8], [-5.2, 3.2], [8.6, -1.6], [-9.2, 0.8], [0.2, 4.6], [5.0, -7.2], [-4.2, -7.0], [10.6, 4.6]];
  // Asset-based corals: scans of real specimens, tinted with each species' colour.
  const coralMode = url.get('corals') ?? 'scan';
  let scanned = null;
  if (assets && coralMode !== 'game') {
    const lineup = coralMode === 'lineup', kinds = Object.keys(CORAL_KINDS);
    const colonies = lineup
      ? kinds.map((kind, i) => ({ kind, x: (i - 3.5) * 2.6, z: 17, y: floorAt((i - 3.5) * 2.6, 17), scale: 1, yaw: 0, color: 0xe8e2d4 }))
      : spots.map(([x, z], i) => {
        const spec = species[i % Math.max(1, species.length)];
        land.footprints.push({ x, z, r: 0.9 });
        return { kind: kindFor(spec, i), x, z, y: groundAt(x, z), scale: 0.75 + rnd() * 0.5, yaw: rnd() * 6.28, color: spec.color ?? 0xff8d7a };
      });
    scanned = createCorals({ assets, uw, colonies });
    scene.add(scanned.group);
  }
  if (!scanned) spots.forEach(([x, z], i) => {
    const spec = species[i % Math.max(1, species.length)];
    if (!spec) return;
    const g = makeCoral(spec, 3 + (i % 3));
    g.userData.grow = 1;
    g.scale.setScalar(1.15 + rnd() * 0.75);
    g.position.set(x, groundAt(x, z) - 0.05, z);
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    uw.patchTree(g);
    scene.add(g); corals.push(g);
    land.footprints.push({ x, z, r: 0.9 });
  });

  const flora = createFlora({ uw, floorAt, rnd, keepOut: land.keepOut });
  flora.setQuality(q);
  scene.add(flora.group);

  // ── fish ────────────────────────────────────────────────────────────────────
  const bump = scaleBumpMap(128);
  const geos = { clown: buildFishGeometry('clown'), tang: buildFishGeometry('tang'), idol: buildFishGeometry('idol'), chromis: buildFishGeometry('chromis', 0.5) };
  const swimmers = [], fishMats = [];
  const cast = [
    ['clownfish', 'clown', 0.62, 0.75, { cx: -2.2, cz: 0.8, rx: 3.6, rz: 3, y0: 0.7, y1: 2.4 }],
    ['clownfish', 'clown', 0.55, 0.7, { cx: -2.2, cz: 0.8, rx: 3.6, rz: 3, y0: 0.7, y1: 2.4 }],
    ['clownfish', 'clown', 0.5, 0.8, { cx: 4.8, cz: 2.2, rx: 3, rz: 3, y0: 0.6, y1: 2.2 }],
    ['royalTang', 'tang', 1.05, 1.25, { cx: 1, cz: -1, rx: 10, rz: 7.5, y0: 1.8, y1: 6 }],
    ['royalTang', 'tang', 0.92, 1.2, { cx: 1, cz: -1, rx: 10, rz: 7.5, y0: 1.8, y1: 6 }],
    ['yellowTang', 'tang', 0.9, 1.15, { cx: -1, cz: -2, rx: 9, rz: 7, y0: 1.5, y1: 5 }],
    ['yellowTang', 'tang', 0.82, 1.1, { cx: -1, cz: -2, rx: 9, rz: 7, y0: 1.5, y1: 5 }],
    ['yellowTang', 'tang', 0.78, 1.2, { cx: 3, cz: 1, rx: 8, rz: 6, y0: 1.5, y1: 4.5 }],
    ['moorishIdol', 'idol', 0.98, 0.95, { cx: 2, cz: 1, rx: 8, rz: 6, y0: 1.6, y1: 5 }],
    ['moorishIdol', 'idol', 0.9, 0.95, { cx: 2, cz: 1, rx: 8, rz: 6, y0: 1.6, y1: 5 }],
  ];
  cast.forEach(([skin, arch, length, speed, volume], i) => {
    const mat = uw.patch(fishMaterial(skin, { renderer, bump: q.bump ? bump : null }));
    const mesh = new THREE.Mesh(geos[arch], mat);
    mesh.castShadow = true; mesh.frustumCulled = false;
    scene.add(mesh); fishMats.push(mat);
    const sw = new Swimmer(mesh, { length, speed, volume, floorAt, seed: i + 3 });
    sw.name = skin;
    swimmers.push(sw);
  });
  const shoalMat = uw.patch(fishMaterial('chromis', { renderer, instanced: true }));
  const shoal = new Shoal(geos.chromis, shoalMat, { count: 80, length: 0.36, speed: 1.5, floorAt,
    volume: { cx: 0, cz: -2, rx: 11, rz: 8, y0: 3.2, y1: 7.5 } });
  shoal.mesh.castShadow = true;
  // A second, distant shoal: it is never seen as fish, only as movement in the
  // blue — which is exactly what makes the water look like it goes on.
  const farShoal = new Shoal(geos.chromis, shoalMat, { count: 90, length: 0.6, speed: 1.1, floorAt, seed: 31, spread: [9, 3, 6],
    volume: { cx: -6, cz: -34, rx: 26, rz: 10, y0: 5, y1: 10 } });
  scene.add(shoal.mesh, farShoal.mesh);

  // ── camera ──────────────────────────────────────────────────────────────────
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0.4, 2.3, -1.5);
  controls.enableDamping = true; controls.dampingFactor = 0.06;
  controls.minDistance = 2.4; controls.maxDistance = 46;
  controls.maxPolarAngle = Math.PI * 0.74;        // low enough to look UP at Snell's window
  controls.enablePan = true; controls.screenSpacePanning = false;
  // the game's own mapping: drag moves, right-drag / two fingers orbit
  controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
  const rig = createCameraRig(camera, controls, {
    floorAt, surfaceY: SURFACE_Y, bounds: 26, tourSeconds: 80,
    tour: [
      { p: [3.5, 3.6, 17.5], l: [0.4, 2.3, -1.5] },
      { p: [12.5, 2.2, 9.5], l: [5.4, 2.2, 0.6] },      // through the arch
      { p: [15.5, 4.4, -3.5], l: [1.0, 2.6, -5.5] },
      { p: [7.5, 8.2, -15.5], l: [0, 2.0, -4.0] },      // over the back of the outcrop
      { p: [-9.5, 5.2, -12.0], l: [0, 3.4, -3.0] },
      { p: [-14.5, 1.5, 2.5], l: [-2.0, 3.2, 0.5] },    // low in the grass, looking up
      { p: [-7.5, 1.3, 11.5], l: [-1.0, 6.5, 0] },      // Snell's window
    ],
  });

  // ── post + HUD ──────────────────────────────────────────────────────────────
  const post = createPost(renderer, uw, q);
  const hud = url.get('hud') === '0' ? null : createHud({
    onQuality: (id) => setProfile(id),
    onCamera: (id) => { if (id === 'follow') followNext(); else rig.setMode(id); },
  });
  // HUD panels are DOM above the canvas, so a press on one never reaches the
  // canvas: anything that does arrive here is the player touching the reef.
  canvas.addEventListener('pointerdown', () => rig.userInput(), true);
  canvas.addEventListener('wheel', () => rig.userInput(), { passive: true });
  rig.onChange((mode) => hud?.setCamera(mode));

  let followIdx = -1;
  function followNext() { followIdx = (followIdx + 1) % swimmers.length; rig.setMode('follow', swimmers[followIdx]); }

  // ── quality ─────────────────────────────────────────────────────────────────
  const governor = createGovernor({
    onScale: () => applyScale(),
    onDemote: () => {
      const i = PROFILE_ORDER.indexOf(profileId);
      if (pref !== 'auto' || i <= 0) return false;
      setProfile(PROFILE_ORDER[i - 1], { save: false, keepAuto: true });
      return true;
    },
  });
  function applyScale() {
    if (q.post) post.setScale(q.renderScale * governor.scaleFactor);
    resize();
  }
  function setProfile(id, { save = true, keepAuto = false } = {}) {
    if (id === 'auto') { pref = 'auto'; id = detected.id; } else if (!keepAuto) pref = id;
    if (!postOK) id = 'low';
    if (save) { try { localStorage.setItem(PREF_KEY, pref); } catch (e) { /* private mode */ } }
    profileId = id; q = PROFILES[id];
    uw.setQuality(q); post.setQuality(q); land.setQuality(q); flora.setQuality(q);
    shoal.setCount(Math.round(shoal.max * q.school)); farShoal.setCount(Math.round(farShoal.max * q.farSchool));
    shoal.mesh.castShadow = q.shadowSize > 1024;      // shadow casters are drawn twice; the shoal's is the first to go
    if (sun.shadow.mapSize.x !== q.shadowSize) { sun.shadow.mapSize.set(q.shadowSize, q.shadowSize); sun.shadow.map?.dispose(); sun.shadow.map = null; }
    for (const m of fishMats) { const b = q.bump ? bump : null; if (m.bumpMap !== b) { m.bumpMap = b; m.needsUpdate = true; } }
    scene.environment = q.env ? uw.buildEnvironment() : null;
    scene.environmentIntensity = 0.5;
    hemi.intensity = (q.env ? 0.6 : 1.0) * dayLight;
    if (!keepAuto) governor.reset(); else applyScale();
    hud?.setQuality(pref === 'auto' ? 'auto' : id);
  }

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    // direct path has no internal target to scale, so the governor scales the canvas itself there
    const pr = Math.min(window.devicePixelRatio || 1, q.maxPixelRatio) * (q.post ? 1 : governor.scaleFactor);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    post.setSize(canvas.width, canvas.height);
  }
  window.addEventListener('resize', resize);

  // ── day / night ─────────────────────────────────────────────────────────────
  let night = 0, nightTarget = 0, dayLight = 1;
  function applyDay() {
    dayLight = 1 - night * 0.7;
    uw.uniforms.uRbDay.value = dayLight;
    sun.intensity = 2.6 * (1 - night * 0.74);      // moonlight: dim and blue, but the reef stays readable
    sun.color.setRGB(0.90, 0.97, 1.0).lerp(new THREE.Color(0.55, 0.68, 1.0), night);
    fill.intensity = 0.35 * (1 - night * 0.5);
    hemi.intensity = (q.env ? 0.6 : 1.0) * dayLight;
    scene.environmentIntensity = 0.5 * dayLight;
    for (const g of corals) for (const m of g.userData.glowMats ?? []) m.emissiveIntensity = 0.5 + night * 1.6;
  }

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey) return;
    const k = e.key.toLowerCase();
    if (k >= '1' && k <= '4') setProfile(PROFILE_ORDER[+k - 1]);
    else if (k === '0') setProfile('auto');
    else if (k === 'f') followNext();
    else if (k === 't') rig.setMode('tour');
    else if (k === 'escape' || k === ' ') rig.setMode('free');
    else if (k === 'n') nightTarget = nightTarget ? 0 : 1;
    else if (k === 'h' && hud) hud.visible = !hud.visible;
  });
  const pick = new THREE.Raycaster();
  canvas.addEventListener('dblclick', (e) => {
    pick.setFromCamera(new THREE.Vector2(e.clientX / window.innerWidth * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1), camera);
    const hit = pick.intersectObjects([land.rock, land.sand, ...corals], true)[0];
    if (hit) rig.focusOn(hit.point.clone().add(new THREE.Vector3(0, 0.6, 0)));
  });

  // ── frame ───────────────────────────────────────────────────────────────────
  const idleTour = url.get('still') === '1' ? 0 : 25;
  let t = 0, last = performance.now(), frames = 0, fpsT = 0, fps = 60, statT = 0;
  const frameStats = { calls: 0, triangles: 0 };
  // stand-in numbers for the game's economy, so the HUD has something live to show
  const econ = { be: 1284, rate: 3.2, polyps: 46, pearls: 120, level: 7, harmony: 72 };

  function sim(dt) {
    t += dt;
    for (const s of swimmers) s.update(dt, t);
    shoal.update(dt, t); farShoal.update(dt, t);
    for (const g of corals) g.rotation.z = Math.sin(t * 0.8 + g.userData.seed) * 0.03;   // the game's coral sway
    if (night !== nightTarget) { night += Math.sign(nightTarget - night) * Math.min(Math.abs(nightTarget - night), dt / 2.5); applyDay(); }
    econ.be += econ.rate * dt;
    econ.harmony = 72 + Math.sin(t * 0.05) * 6;
    rig.update(dt, t, { idleTourAfter: idleTour });
  }
  function draw() {
    renderer.info.reset();
    uw.update(t, camera);
    post.render(scene, camera, t);
    frameStats.calls = renderer.info.render.calls; frameStats.triangles = renderer.info.render.triangles;
  }
  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    if (contextLost) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    governor.tick(dt);
    sim(dt);
    draw();
    frames++; fpsT += dt; statT += dt;
    if (fpsT >= 0.5) { fps = Math.round(frames / fpsT); frames = 0; fpsT = 0; }
    if (hud && statT >= 0.25) {
      statT = 0;
      const [rw, rh] = post.size;
      hud.setStats(econ);
      hud.setPerf(fps, `${governor.avgMs.toFixed(1)} ms · ${frameStats.calls} draws · ${(frameStats.triangles / 1000).toFixed(0)}k tris\n`
        + `${rw}×${rh}${post.active ? ' HDR' : ''} · ${PROFILES[profileId].label}${pref === 'auto' ? ' (auto)' : ''}\n`
        + `${flora.blades.toLocaleString('en-US')} blades · ${swimmers.length + shoal.count + farShoal.count} fish`);
    }
  }
  let running = true;

  setProfile(pref === 'auto' ? 'auto' : profileId, { save: false });
  applyDay();
  hud?.setCamera('free');
  hud?.setHint('Drag to move · right-drag to orbit · double-click to focus · F follow · T tour · N night · 1–4 graphics');
  resize();
  requestAnimationFrame((now) => { last = now; frame(now); });

  // ── dev hooks: measurement and scripted checks ──────────────────────────────
  const api = {
    renderer, scene, camera, controls, rig, uw, post, hud, assets, swimmers, shoal, corals, land, flora, detected, postOK,
    canvasAA: renderer.getContext().getContextAttributes().antialias,
    get profile() { return profileId; }, get pref() { return pref; },
    setProfile, setNight(v) { nightTarget = v ? 1 : 0; night = nightTarget; applyDay(); },
    stats: () => ({ profile: profileId, fps, avgMs: +governor.avgMs.toFixed(2), ...frameStats, size: post.size, post: post.active,
      canvas: [canvas.width, canvas.height], blades: flora.blades, fish: swimmers.length + shoal.count + farShoal.count,
      programs: renderer.info.programs?.length, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries }),
    // Real cost per frame, not vsync-capped: render N frames back to back and
    // block on the GPU after each one.
    bench(n = 120, warm = 20) {
      const gl = renderer.getContext();
      const was = running; running = false;
      const px = new Uint8Array(4);
      const one = () => { sim(1 / 60); draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
      for (let i = 0; i < warm; i++) one();
      const samples = [];
      for (let i = 0; i < n; i++) { const a = performance.now(); one(); samples.push(performance.now() - a); }
      samples.sort((a, b) => a - b);
      running = was; if (was) requestAnimationFrame((now) => { last = now; frame(now); });
      const avg = samples.reduce((a, b) => a + b, 0) / n;
      return { profile: profileId, ms: +avg.toFixed(2), p95: +samples[Math.floor(n * 0.95)].toFixed(2), ...frameStats, size: post.size, canvas: [canvas.width, canvas.height] };
    },
    stop() { running = false; }, start() { if (!running) { running = true; requestAnimationFrame((now) => { last = now; frame(now); }); } },
    // advance the world without the clock, for deterministic captures
    advance(seconds, step = 1 / 30) { for (let s = 0; s < seconds; s += step) sim(step); draw(); },
  };
  window.__ref = api;
  return api;
}
