// RB-1402 — camera rig.
// Sits on top of the game's existing OrbitControls (same gestures: drag to
// move, right-drag or two fingers to orbit) and adds what a showcase camera
// needs: eased moves instead of cuts, a follow mode that tracks a fish while
// leaving orbit and zoom to the player, a looping cinematic tour, a breath of
// handheld drift, and limits that keep the lens in the water — above the sand
// and below the surface — however the player drags.
import * as THREE from 'three';

const ease = (u) => u * u * u * (u * (u * 6 - 15) + 10);

export function createCameraRig(camera, controls, { floorAt, surfaceY, bounds = 30, tour = [], tourSeconds = 70 }) {
  let mode = 'free', subject = null, tween = null, tourU = 0, idle = 0, autoTour = false;
  const sway = new THREE.Vector3(), want = new THREE.Vector3(), step = new THREE.Vector3(), look = new THREE.Vector3();
  const listeners = new Set();
  const posCurve = tour.length ? new THREE.CatmullRomCurve3(tour.map(k => new THREE.Vector3(...k.p)), true, 'centripetal') : null;
  const lookCurve = tour.length ? new THREE.CatmullRomCurve3(tour.map(k => new THREE.Vector3(...k.l)), true, 'centripetal') : null;
  const free = { pan: controls.enablePan };

  function emit() { listeners.forEach(fn => fn(mode, subject)); }
  function moveTo(pos, target, dur = 1.4, then) {
    tween = { p0: camera.position.clone(), p1: pos.clone(), t0: controls.target.clone(), t1: target.clone(), u: 0, dur, then };
    controls.enabled = false;
  }
  function setMode(next, subj = null, { auto = false } = {}) {
    if (next === 'tour' && !posCurve) return;
    if (mode === 'tour' && next !== 'tour') { controls.target.copy(look); controls.enabled = true; }
    mode = next; subject = next === 'follow' ? subj : null; autoTour = auto; idle = 0; tween = null;
    controls.enabled = mode !== 'tour';
    controls.enablePan = mode === 'follow' ? false : free.pan;
    if (mode === 'follow' && subject) {
      // close in on the fish, keeping the direction the player was already looking from
      const dir = camera.position.clone().sub(controls.target);
      const d = THREE.MathUtils.clamp(dir.length(), 3.2, 6.5);
      const target = subject.pos.clone();
      moveTo(target.clone().addScaledVector(dir.normalize(), d), target, 1.2);
      tween.offset = dir.multiplyScalar(d);          // unit direction × distance: where the lens sits relative to the fish
    }
    if (mode === 'tour') {
      // join the loop at its nearest point rather than jumping to the start
      let best = 0, bd = Infinity;
      for (let i = 0; i < 80; i++) { const d = posCurve.getPointAt(i / 80).distanceToSquared(camera.position); if (d < bd) { bd = d; best = i / 80; } }
      tourU = best;
      const p = posCurve.getPointAt(tourU), l = lookCurve.getPointAt(tourU);
      tween = { p0: camera.position.clone(), p1: p, t0: controls.target.clone(), t1: l, u: 0, dur: 1.6, then: null };
    }
    emit();
  }
  function focusOn(point) {
    if (mode === 'tour') setMode('free');
    const dir = camera.position.clone().sub(controls.target);
    const d = THREE.MathUtils.clamp(dir.length() * 0.6, 3, 12);
    moveTo(point.clone().addScaledVector(dir.normalize(), d), point, 1.1);
  }
  function userInput() { idle = 0; if (mode === 'tour') setMode('free'); }

  function clampView() {
    const t = controls.target, r = Math.hypot(t.x, t.z);
    if (r > bounds) { t.x *= bounds / r; t.z *= bounds / r; }
    t.y = THREE.MathUtils.clamp(t.y, floorAt(t.x, t.z) + 0.2, surfaceY - 1.5);
    const p = camera.position;
    p.y = THREE.MathUtils.clamp(p.y, floorAt(p.x, p.z) + 0.55, surfaceY - 0.7);
  }

  function update(dt, t, { idleTourAfter = 0 } = {}) {
    camera.position.sub(sway);                       // take last frame's drift back out before anything reads the camera
    idle += dt;
    if (tween) {
      tween.u = Math.min(1, tween.u + dt / tween.dur);
      const e = ease(tween.u);
      if (mode === 'follow' && subject) { tween.t1.copy(subject.pos); if (tween.offset) tween.p1.copy(subject.pos).add(tween.offset); }
      camera.position.lerpVectors(tween.p0, tween.p1, e);
      look.lerpVectors(tween.t0, tween.t1, e);
      controls.target.copy(look);
      camera.lookAt(look);
      if (tween.u >= 1) { const fn = tween.then; tween = null; controls.enabled = mode !== 'tour'; fn?.(); }
    } else if (mode === 'tour') {
      tourU = (tourU + dt / tourSeconds) % 1;
      posCurve.getPointAt(tourU, camera.position);
      lookCurve.getPointAt(tourU, look);
      camera.lookAt(look);
    } else {
      if (mode === 'follow' && subject) {
        // lead the fish slightly so it swims INTO the frame, and carry the camera with the target
        want.copy(subject.pos);
        step.subVectors(want, controls.target).multiplyScalar(Math.min(1, dt * 3.5));
        controls.target.add(step); camera.position.add(step);
      }
      controls.update();
      clampView();
      if (idleTourAfter && mode === 'free' && idle > idleTourAfter) setMode('tour', null, { auto: true });
    }
    const k = mode === 'tour' ? 0.5 : 1;
    sway.set(Math.sin(t * 0.31) * 0.05, Math.sin(t * 0.47 + 1.3) * 0.035, Math.cos(t * 0.23) * 0.05).multiplyScalar(k);
    camera.position.add(sway);
    camera.updateMatrixWorld();
  }

  return {
    update, setMode, focusOn, userInput, moveTo,
    get mode() { return mode; }, get subject() { return subject; }, get auto() { return autoTour; },
    onChange(fn) { listeners.add(fn); },
  };
}
