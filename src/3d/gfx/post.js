// RB-1402 — selective post-processing.
// A deliberately small pipeline, written against the stock WebGLRenderer rather
// than EffectComposer so every pass and every render target is accounted for:
//
//   scene → HDR target (MSAA)      the only full-resolution geometry pass
//     ├─ light shafts              quarter/half res, ray-marched against scene depth   [high, ultra]
//     ├─ bloom                     half res, dual-filter mip chain, HDR threshold      [medium+]
//     └─ composite → canvas        shafts + bloom + grade + ACES + sRGB + dither
//
// "Selective" means two things. Bloom is driven by HDR energy, not by a blur
// of the whole frame: only what is genuinely brighter than white — the sky
// through Snell's window, sun glints, bioluminescence — spills. And every
// stage is individually switched by the quality profile; on `low` the whole
// pipeline is bypassed and the scene renders straight to the canvas as it
// does in 1.3.
//
// The scene target is also where dynamic resolution happens: the 3D image
// scales, while the canvas stays native and the DOM interface above it sharp.
import * as THREE from 'three';
import { FS_VERT, fullscreenPass, WATER_PARS } from './underwater.js';

const PREFILTER_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tMap; uniform vec2 uTexel; uniform float uThreshold; uniform float uKnee;
void main() {
  vec3 c = (texture2D(tMap, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tMap, vUv + uTexel * vec2(1.0, -1.0)).rgb
          + texture2D(tMap, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tMap, vUv + uTexel * vec2(1.0, 1.0)).rgb) * 0.25;
  c = min(c, vec3(24.0));                       // one hot texel must not become a firefly
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  c *= max(soft, br - uThreshold) / max(br, 1e-4);
  gl_FragColor = vec4(c, 1.0);
}`;
const DOWN_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tMap; uniform vec2 uTexel;
void main() {
  vec3 c = texture2D(tMap, vUv).rgb * 4.0;
  c += texture2D(tMap, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  c += texture2D(tMap, vUv + uTexel * vec2( 1.0, -1.0)).rgb;
  c += texture2D(tMap, vUv + uTexel * vec2(-1.0,  1.0)).rgb;
  c += texture2D(tMap, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
  gl_FragColor = vec4(c / 8.0, 1.0);
}`;
const UP_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tMap; uniform sampler2D tAdd; uniform vec2 uTexel;
void main() {
  vec3 c = texture2D(tMap, vUv + uTexel * vec2(-2.0, 0.0)).rgb + texture2D(tMap, vUv + uTexel * vec2(2.0, 0.0)).rgb
         + texture2D(tMap, vUv + uTexel * vec2(0.0, -2.0)).rgb + texture2D(tMap, vUv + uTexel * vec2(0.0, 2.0)).rgb;
  c += (texture2D(tMap, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tMap, vUv + uTexel * vec2(1.0, -1.0)).rgb
      + texture2D(tMap, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tMap, vUv + uTexel * vec2(1.0, 1.0)).rgb) * 2.0;
  gl_FragColor = vec4(c / 12.0 + texture2D(tAdd, vUv).rgb, 1.0);
}`;

// Volumetric light. Each pixel walks its view ray from the lens to whatever
// the scene depth says is there, asking at every step how much caustic light
// reaches that point in the water — the same projection the lit materials use,
// so the shafts in the water line up with the light patches on the sand.
const SHAFT_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tDepth;
uniform mat4 uInvProj; uniform mat4 uCamWorld; uniform vec3 uCamPos;
${WATER_PARS}
void main() {
  float z = texture2D(tDepth, vUv).x;
  vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  v /= v.w;
  vec3 ray = (uCamWorld * vec4(v.xyz, 1.0)).xyz - uCamPos;
  float len = min(length(ray), 48.0);
  vec3 dir = normalize(ray);
  if (dir.y > 1e-4) len = min(len, max((uRbSurfaceY - uCamPos.y) / dir.y, 0.0));
  float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float stepLen = len / float(SHAFT_STEPS);
  float acc = 0.0;
  for (int i = 0; i < SHAFT_STEPS; i++) {
    float t = (float(i) + jit) * stepLen;
    vec3 p = uCamPos + dir * t;
    float depth = max(uRbSurfaceY - p.y, 0.0);
    vec2 uv = (p.xz + uRbSunDir.xz * (depth / max(uRbSunDir.y, 0.25))) * uRbCaustScale * 0.16
            + vec2(uRbTime * 0.004, 0.0);
    float c = texture2D(uRbCaust, uv, 1.5).r;
    acc += smoothstep(0.05, 0.6, c) * exp(-depth * 0.085) * exp(-t * 0.045);
  }
  acc *= stepLen;
  float toSun = max(dot(dir, uRbSunDir), 0.0);
  float phase = 0.30 + 0.70 * toSun * toSun;      // forward scattering: brightest looking up the beam
  gl_FragColor = vec4(vec3(clamp(acc * phase * 0.16, 0.0, 1.0)), 1.0);
}`;
const BLUR_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tMap; uniform vec2 uTexel;
void main() {
  float c = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
    c += texture2D(tMap, vUv + uTexel * vec2(float(x), float(y)) * 1.5).r;
  gl_FragColor = vec4(vec3(c / 9.0), 1.0);
}`;

const COMPOSITE_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene; uniform sampler2D tBloom; uniform sampler2D tShafts;
uniform float uBloom; uniform float uShafts; uniform vec3 uShaftTint;
uniform float uExposure; uniform float uVignette; uniform float uSaturation; uniform float uContrast;
uniform float uGrain; uniform float uTime; uniform float uDay;
vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
// identical to three.js ACESFilmicToneMapping, so the low profile (in-material tone
// mapping) and the post path land on the same picture
vec3 aces(vec3 color) {
  const mat3 inM = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 outM = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color *= uExposure / 0.6;
  color = inM * color;
  color = RRTAndODTFit(color);
  color = outM * color;
  return clamp(color, 0.0, 1.0);
}
vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
void main() {
  vec2 uv = vUv;
  #ifdef RB_ABERRATION
    vec2 off = (uv - 0.5) * dot(uv - 0.5, uv - 0.5) * 0.012;
    vec3 col = vec3(texture2D(tScene, uv + off).r, texture2D(tScene, uv).g, texture2D(tScene, uv - off).b);
  #else
    vec3 col = texture2D(tScene, uv).rgb;
  #endif
  #ifdef RB_SHAFTS
    col += uShaftTint * texture2D(tShafts, uv).r * uShafts * uDay;
  #endif
  #ifdef RB_BLOOM
    col += texture2D(tBloom, uv).rgb * uBloom;
  #endif
  col = aces(col);
  // The grade. Saturation is the hook for Harmony: the reef's health can
  // drain or restore colour here for the whole frame at no extra cost.
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, uSaturation);
  col = (col - 0.5) * uContrast + 0.5;
  float r = length(uv - 0.5);
  col *= mix(1.0, smoothstep(0.92, 0.28, r), uVignette);
  col = toSRGB(clamp(col, 0.0, 1.0));
  // a hair of noise: water is all smooth gradient, and 8 bits band without it
  float n = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  col += n * (1.0 / 255.0) * (1.0 + 2.0 * uGrain);
  gl_FragColor = vec4(col, 1.0);
}`;

const quad = (frag, uniforms, defines = {}) => fullscreenPass(new THREE.ShaderMaterial({
  vertexShader: FS_VERT, fragmentShader: frag, uniforms, defines,
  depthTest: false, depthWrite: false, toneMapped: false,
}));

export function createPost(renderer, uw, quality) {
  let q = quality;
  let bufW = 1, bufH = 1, scale = 1;            // canvas size in device px; internal 3D scale
  let sceneRT = null, shaftA = null, shaftB = null, downs = [], ups = [];
  const params = { exposure: 1.15, bloom: 0.55, threshold: 1.0, knee: 0.5, shafts: 1.0, vignette: 0.55, saturation: 1.06, contrast: 1.04 };

  const prefilter = quad(PREFILTER_FRAG, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1 }, uKnee: { value: 0.5 } });
  const down = quad(DOWN_FRAG, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() } });
  const up = quad(UP_FRAG, { tMap: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() } });
  const blur = quad(BLUR_FRAG, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() } });
  let shaft = null, composite = null;
  const shaftUniforms = {
    ...uw.uniforms, tDepth: { value: null },
    uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
  };
  const compUniforms = {
    tScene: { value: null }, tBloom: { value: null }, tShafts: { value: null },
    uBloom: { value: 0 }, uShafts: { value: 0 }, uShaftTint: { value: new THREE.Color(0.62, 0.90, 1.0) },
    uExposure: { value: 1.15 }, uVignette: { value: 0.5 }, uSaturation: { value: 1 }, uContrast: { value: 1 },
    uGrain: { value: 0 }, uTime: { value: 0 }, uDay: uw.uniforms.uRbDay,
  };

  const hdr = (w, h, opts = {}) => new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: false, ...opts });

  function disposeTargets() {
    sceneRT?.depthTexture?.dispose();
    [sceneRT, shaftA, shaftB, ...downs, ...ups].forEach(t => t?.dispose());
    sceneRT = shaftA = shaftB = null; downs = []; ups = [];
  }
  function build() {
    renderer.setRenderTarget(null);        // never dispose a target the renderer still has bound
    disposeTargets();
    for (const p of [shaft, composite]) { p?.mesh.material.dispose(); p?.dispose(); }
    shaft = composite = null;
    if (!q.post) return;
    const w = Math.round(bufW * scale), h = Math.round(bufH * scale);
    sceneRT = hdr(w, h, { depthBuffer: true, samples: q.msaa });
    if (q.shafts > 0) {
      sceneRT.depthTexture = new THREE.DepthTexture(w, h);
      const sw = Math.round(w * q.shaftScale), sh = Math.round(h * q.shaftScale);
      const ldr = { type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
      shaftA = new THREE.WebGLRenderTarget(sw, sh, ldr);
      shaftB = new THREE.WebGLRenderTarget(sw, sh, ldr);
      shaft = quad(SHAFT_FRAG, shaftUniforms, { SHAFT_STEPS: q.shafts });
    }
    let bw = w >> 1, bh = h >> 1;
    for (let i = 0; i < q.bloom && bw >= 8 && bh >= 8; i++) {
      downs.push(hdr(bw, bh));
      if (i < q.bloom - 1) ups.push(hdr(bw, bh));
      bw >>= 1; bh >>= 1;
    }
    const defs = {};
    if (downs.length) defs.RB_BLOOM = '';
    if (q.shafts > 0) defs.RB_SHAFTS = '';
    if (q.aberration) defs.RB_ABERRATION = '';
    composite = quad(COMPOSITE_FRAG, compUniforms, defs);
  }

  function render(scene, camera, t = 0) {
    if (!q.post || !sceneRT) {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = params.exposure;
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      return;
    }
    renderer.setRenderTarget(sceneRT);
    renderer.render(scene, camera);

    if (shaft) {
      shaftUniforms.tDepth.value = sceneRT.depthTexture;
      shaftUniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
      shaftUniforms.uCamWorld.value.copy(camera.matrixWorld);
      shaftUniforms.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
      shaft.render(renderer, shaftA);
      blur.mesh.material.uniforms.tMap.value = shaftA.texture;
      blur.mesh.material.uniforms.uTexel.value.set(1 / shaftA.width, 1 / shaftA.height);
      blur.render(renderer, shaftB);
    }
    if (downs.length) {
      const pu = prefilter.mesh.material.uniforms;
      pu.tMap.value = sceneRT.texture; pu.uTexel.value.set(1 / sceneRT.width, 1 / sceneRT.height);
      pu.uThreshold.value = params.threshold; pu.uKnee.value = params.knee;
      prefilter.render(renderer, downs[0]);
      const du = down.mesh.material.uniforms;
      for (let i = 1; i < downs.length; i++) {
        du.tMap.value = downs[i - 1].texture; du.uTexel.value.set(1 / downs[i - 1].width, 1 / downs[i - 1].height);
        down.render(renderer, downs[i]);
      }
      const uu = up.mesh.material.uniforms;
      let low = downs[downs.length - 1];
      for (let i = downs.length - 2; i >= 0; i--) {
        uu.tMap.value = low.texture; uu.tAdd.value = downs[i].texture; uu.uTexel.value.set(1 / low.width, 1 / low.height);
        up.render(renderer, ups[i]);
        low = ups[i];
      }
      compUniforms.tBloom.value = low.texture;
    }
    compUniforms.tScene.value = sceneRT.texture;
    compUniforms.tShafts.value = shaftB?.texture ?? null;
    // the mip chain sums its levels, so normalise by how many there are
    compUniforms.uBloom.value = params.bloom / Math.max(1, downs.length);
    compUniforms.uShafts.value = params.shafts;
    compUniforms.uExposure.value = params.exposure;
    compUniforms.uVignette.value = params.vignette;
    compUniforms.uSaturation.value = params.saturation;
    compUniforms.uContrast.value = params.contrast;
    compUniforms.uGrain.value = q.grain;
    compUniforms.uTime.value = t;
    composite.render(renderer, null);
  }

  return {
    params, render,
    setSize(w, h) { if (w === bufW && h === bufH) return; bufW = w; bufH = h; build(); },
    setScale(s) { if (s === scale) return; scale = s; build(); },
    setQuality(next) { q = next; build(); },
    get scale() { return scale; },
    get active() { return !!(q.post && sceneRT); },
    get size() { return sceneRT ? [sceneRT.width, sceneRT.height] : [bufW, bufH]; },
    dispose() { disposeTargets(); [prefilter, down, up, blur, shaft, composite].forEach(p => { p?.mesh.material.dispose(); p?.dispose(); }); },
  };
}
