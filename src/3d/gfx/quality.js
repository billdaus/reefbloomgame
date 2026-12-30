// RB-1402 — scalable quality profiles.
// One table drives every cost that the Visual Revolution adds, so each effect
// reads its budget from here instead of hard-coding it. `low` is deliberately
// the pre-1.4 cost model (straight to the canvas, no post-processing), which
// keeps the oldest supported iPads exactly where they are today.
export const PROFILES = {
  low: {
    label: 'Low',
    post: false,            // render straight to the canvas, tone-map in the materials
    maxPixelRatio: 1.25,
    renderScale: 1,
    msaa: 0,                // (direct path uses the canvas's own antialiasing)
    shadowSize: 1024,
    causticSize: 256, causticRGB: false, causticEvery: 2,
    bloom: 0, shafts: 0, shaftScale: 0.25,
    snow: 350, grass: 0.3, kelp: 0.5, pebbles: 0.4, school: 0.5, farSchool: 0.5,
    env: false, bump: false, aberration: 0, grain: 0,
  },
  medium: {
    label: 'Medium',
    post: true,
    maxPixelRatio: 1.5,
    renderScale: 0.85,
    msaa: 2,
    shadowSize: 1536,
    causticSize: 256, causticRGB: false, causticEvery: 1,
    bloom: 3, shafts: 0, shaftScale: 0.25,
    snow: 700, grass: 0.55, kelp: 0.75, pebbles: 0.7, school: 0.75, farSchool: 1,
    env: true, bump: false, aberration: 0, grain: 0.5,
  },
  high: {
    label: 'High',
    post: true,
    maxPixelRatio: 2,
    renderScale: 1,
    msaa: 4,
    shadowSize: 2048,
    causticSize: 512, causticRGB: true, causticEvery: 1,
    bloom: 5, shafts: 10, shaftScale: 0.25,
    snow: 1100, grass: 0.8, kelp: 1, pebbles: 1, school: 1, farSchool: 1,
    env: true, bump: true, aberration: 0, grain: 1,
  },
  ultra: {
    label: 'Ultra',
    post: true,
    maxPixelRatio: 2,
    renderScale: 1,
    msaa: 4,
    shadowSize: 4096,
    causticSize: 512, causticRGB: true, causticEvery: 1,
    bloom: 5, shafts: 18, shaftScale: 0.5,
    snow: 1600, grass: 1, kelp: 1, pebbles: 1, school: 1, farSchool: 1,
    env: true, bump: true, aberration: 1, grain: 1,
  },
};
export const PROFILE_ORDER = ['low', 'medium', 'high', 'ultra'];

// A first guess from what the browser will admit to. It is only a starting
// point: the governor below corrects it from measured frame times.
export function detectProfile(gl) {
  let gpu = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
  } catch (e) { /* masked */ }
  const ua = navigator.userAgent;
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;   // iPadOS reports as a Mac
  const mobile = /iPhone|iPad|iPod|Android/.test(ua) || touchMac;
  const cores = navigator.hardwareConcurrency ?? 4;
  const mem = navigator.deviceMemory ?? 4;
  const software = /swiftshader|llvmpipe|software|basic render/.test(gpu);
  let id;
  if (software) id = 'low';
  else if (mobile) id = cores >= 6 ? 'medium' : 'low';
  else if (/apple m\d|rtx|radeon rx|arc\b/.test(gpu)) id = 'high';
  else if (cores >= 8 && mem >= 8) id = 'high';
  else id = 'medium';
  return { id, gpu, mobile, software };
}

// HDR post-processing needs a renderable half-float target. Without it the
// only correct option is the direct path, whatever the profile asks for.
export function canPost(renderer) {
  const gl = renderer.getContext();
  return !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
}

// Runtime governor. Pixel count gives first (render scale steps down, and back
// up only after a long comfortable stretch so it cannot oscillate — the same
// rule the shipped game's adaptResolution uses). If the scale is already at
// its floor and frames are still slow, the profile itself steps down, once.
export function createGovernor({ onScale, onDemote, minScale = 0.6 }) {
  const STEPS = [1, 0.85, 0.72, 0.6].filter(s => s >= minScale - 1e-3);
  let idx = 0, avg = 16, slowFor = 0, fastFor = 0, enabled = true;
  return {
    get scaleFactor() { return STEPS[idx]; },
    get avgMs() { return avg; },
    set enabled(v) { enabled = v; },
    reset() { idx = 0; avg = 16; slowFor = fastFor = 0; onScale(STEPS[idx]); },
    tick(dt) {
      if (dt <= 0 || dt > 0.25) return;                 // ignore tab-switch hitches
      avg += (dt * 1000 - avg) * 0.05;
      if (!enabled) return;
      slowFor = avg > 27 ? slowFor + dt : 0;             // under ~37 fps
      fastFor = avg < 15 ? fastFor + dt : 0;             // comfortably at 60
      if (slowFor > 3) {
        slowFor = 0; avg = 18;
        if (idx < STEPS.length - 1) { idx++; onScale(STEPS[idx]); }
        else if (onDemote()) { idx = 0; onScale(STEPS[idx]); }
      } else if (fastFor > 20 && idx > 0) {
        fastFor = 0; avg = 18; idx--; onScale(STEPS[idx]);
      }
    },
  };
}
