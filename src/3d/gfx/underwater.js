// RB-1402 — the water itself.
// Everything here hangs off one shared uniform block so that the sea is one
// consistent medium: the same sun direction lights the caustics, the surface,
// the light shafts and the fog, and the same water-colour function shades the
// far distance, the fog on every object and the reflections under the surface.
//
//   createUnderwater(renderer, opts) → {
//     uniforms, patch(material), patchTree(object3d), update(t, camera),
//     surface, sky, snow, causticTexture, buildEnvironment(), setQuality(q), dispose()
//   }
//
// patch() extends a stock three.js lit material in place (onBeforeCompile), so
// the game's existing corals, fish and terrain take the new water without
// being rewritten.
import * as THREE from 'three';

// ── material extension plumbing ───────────────────────────────────────────────
// Several systems (water, swim deformation, plant sway) each add a little GLSL
// to the same stock material. Hooks chain, and each contributes to the program
// cache key so three.js never reuses a program built without one of them.
export function extendMaterial(material, key, hook) {
  const ud = material.userData;
  if (!ud.rbHooks) {
    ud.rbHooks = [];
    const prev = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      prev?.call(material, shader, renderer);
      for (const h of ud.rbHooks) h.hook(shader, renderer);
    };
    material.customProgramCacheKey = () => ud.rbHooks.map(h => h.key).join('|');
  }
  if (ud.rbHooks.some(h => h.key === key)) return material;
  ud.rbHooks.push({ key, hook });
  material.needsUpdate = true;
  return material;
}

// ── shared GLSL ───────────────────────────────────────────────────────────────
export const WATER_PARS = /* glsl */`
uniform float uRbTime;
uniform float uRbSurfaceY;
uniform vec3  uRbSunDir;      // unit vector pointing AT the sun
uniform vec3  uRbSunTint;
uniform vec3  uRbDeep;        // water colour looking down / far
uniform vec3  uRbShallow;     // water colour looking up toward the light
uniform vec3  uRbAbsorb;      // per-unit extinction, red fastest
uniform float uRbDensity;     // in-scatter density
uniform float uRbDay;         // 1 day … ~0.12 night
uniform float uRbUnder;       // 1 camera under water, 0 above it
uniform sampler2D uRbCaust;
uniform float uRbCaustScale;
uniform float uRbCaustStrength;

// The colour of open water in a given direction. Used for the far distance,
// for fog in-scatter and for what the underside of the surface reflects.
vec3 rbWaterColor(vec3 dir) {
  vec3 col = mix(uRbDeep, uRbShallow, smoothstep(-0.4, 0.8, dir.y));
  float s = max(dot(dir, uRbSunDir), 0.0);
  col += uRbSunTint * (pow(s, 5.0) * 0.22 + pow(s, 28.0) * 0.25);
  return col * uRbDay;
}
// Light on its way from a surface to the eye: absorbed by colour, replaced by
// the water's own glow.
vec3 rbApplyWater(vec3 col, vec3 wpos) {
  vec3 v = wpos - cameraPosition;
  float dist = length(v);
  vec3 dir = v / max(dist, 1e-4);
  vec3 trans = exp(-uRbAbsorb * dist);
  float scat = 1.0 - exp(-uRbDensity * dist);
  vec3 wet = col * trans * (1.0 - scat) + rbWaterColor(dir) * scat;
  return mix(col, wet, uRbUnder);
}
// Caustic light at a world position: the pattern is projected down the sun's
// own direction, so it slides correctly across slopes and up the sides of
// rocks, and it softens with depth.
vec3 rbCaustics(vec3 wpos) {
  float depth = max(uRbSurfaceY - wpos.y, 0.0);
  vec2 uv = (wpos.xz + uRbSunDir.xz * (depth / max(uRbSunDir.y, 0.25))) * uRbCaustScale;
  #ifdef RB_CAUST_RGB
    vec3 c = vec3(texture2D(uRbCaust, uv + vec2(0.006, 0.002)).r,
                  texture2D(uRbCaust, uv).r,
                  texture2D(uRbCaust, uv - vec2(0.006, 0.002)).r);
  #else
    vec3 c = vec3(texture2D(uRbCaust, uv).r);
  #endif
  float broad = texture2D(uRbCaust, uv * 0.31 + vec2(0.37, 0.11)).r;   // slow large-scale breakup
  c *= 0.55 + 1.6 * broad;
  return c * exp(-depth * 0.05) * uRbDay;
}
`;

const VERT_PARS = /* glsl */`
varying vec3 vRbWorld;
vec3 rbWorldOffset = vec3(0.0);   // world-space displacement added by sway/swim hooks
`;
// three's own projection chunk, with the world-space offset added after the
// instance transform so every instance of a plant leans the same way.
const PROJECT_VERTEX = THREE.ShaderChunk.project_vertex
  .replace('mvPosition = instanceMatrix * mvPosition;', 'mvPosition = instanceMatrix * mvPosition;\n\t#define RB_INST_DONE')
  .replace('mvPosition = modelViewMatrix * mvPosition;', /* glsl */`
  vec4 rbW = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    rbW = batchingMatrix * rbW;
  #endif
  #ifdef USE_INSTANCING
    rbW = instanceMatrix * rbW;
  #endif
  rbW = modelMatrix * rbW;
  rbW.xyz += rbWorldOffset;
  vRbWorld = rbW.xyz;
  mvPosition = viewMatrix * rbW;`);

function waterHook(uniforms) {
  return (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_PARS)
      .replace('#include <project_vertex>', PROJECT_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRbWorld;\n' + WATER_PARS)
      // caustics modulate DIRECT light only, so they vanish inside shadows
      .replace('#include <lights_fragment_end>', /* glsl */`#include <lights_fragment_end>
        {
          vec3 rbC = rbCaustics(vRbWorld);
          reflectedLight.directDiffuse *= mix(vec3(1.0), 0.62 + rbC * 2.6, uRbCaustStrength * uRbUnder);
        }`)
      // water fog goes on in linear light, before tone mapping
      .replace('#include <tonemapping_fragment>', /* glsl */`
        gl_FragColor.rgb = rbApplyWater(gl_FragColor.rgb, vRbWorld);
        #include <tonemapping_fragment>`);
  };
}

// ── caustic pattern ───────────────────────────────────────────────────────────
// A small tiling texture re-rendered each frame (or every other frame on low).
// One cheap fullscreen pass here replaces per-pixel pattern maths in every lit
// material in the scene. R = G = B: brightness never rides in alpha.
const CAUSTIC_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform float uTime;
#define TAU 6.28318530718
void main() {
  vec2 p = mod(vUv * TAU, TAU) - 250.0;
  vec2 i = p;
  float c = 1.0;
  const float inten = 0.005;
  for (int n = 0; n < 5; n++) {
    float t = uTime * (1.0 - (3.5 / float(n + 1)));
    i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + t) / inten), p.y / (cos(i.y + t) / inten)));
  }
  c /= 5.0;
  c = 1.17 - pow(c, 1.4);
  float v = pow(abs(c), 8.0);
  gl_FragColor = vec4(vec3(clamp(v, 0.0, 1.0)), 1.0);
}`;
export const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// One oversized triangle: a fullscreen pass with no diagonal seam.
export function fullscreenPass(material) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene(); scene.add(mesh);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  return {
    mesh,
    // Leaves `target` bound. It must NOT restore the previous target: the
    // renderer would then end each frame still pointing at an internal target,
    // and anything that later saves-and-restores "the current target" (PMREM
    // does) would re-create one that had since been disposed — a silent leak.
    render(renderer, target) {
      renderer.setRenderTarget(target ?? null);
      renderer.render(scene, cam);
    },
    dispose() { geo.dispose(); },
  };
}

// ── surface waves (shared by the vertex displacement and the pixel normals) ───
const WAVE_GLSL = /* glsl */`
#define RBW(dx, dz, f, a, s) { vec2 dir = vec2(dx, dz); float ph = dot(p, dir) * f + t * s; h += a * sin(ph); d += dir * (f * a * cos(ph)); }
float rbSwell(vec2 p, float t, out vec2 d) {
  float h = 0.0; d = vec2(0.0);
  RBW( 0.80,  0.60, 0.21, 0.200, 0.90)
  RBW(-0.55,  0.83, 0.33, 0.130, 1.10)
  RBW( 0.25, -0.97, 0.52, 0.080, 1.40)
  RBW(-0.92, -0.38, 0.87, 0.045, 1.90)
  return h;
}
float rbRipple(vec2 p, float t, out vec2 d) {
  float h = 0.0; d = vec2(0.0);
  RBW( 0.62, -0.78, 1.70, 0.0240, 2.60)
  RBW(-0.31,  0.95, 2.90, 0.0130, 3.30)
  RBW( 0.97,  0.24, 4.70, 0.0075, 4.10)
  RBW(-0.71, -0.70, 7.30, 0.0042, 5.20)
  RBW( 0.12,  0.99, 11.3, 0.0024, 6.40)
  return h;
}`;

const SURFACE_VERT = /* glsl */`
uniform float uRbTime;
varying vec3 vW;
${WAVE_GLSL}
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vec2 d;
  w.y += rbSwell(w.xz, uRbTime, d);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const SKY_GLSL = /* glsl */`
vec3 rbSky(vec3 dir) {
  float up = max(dir.y, 0.0);
  vec3 col = mix(vec3(0.74, 0.90, 1.0), vec3(0.16, 0.42, 0.92), pow(up, 0.5)) * 1.15;
  // soft cloud banks: cheap, and they give the refracted window something to tear
  vec2 p = dir.xz / (up + 0.25) * 1.6 + vec2(uRbTime * 0.006, 0.0);
  float cl = sin(p.x * 2.1 + sin(p.y * 1.7) * 1.3) * sin(p.y * 2.4 + sin(p.x * 1.3) * 1.1) * 0.5 + 0.5;
  cl *= 0.6 + 0.4 * sin(p.x * 5.3 + p.y * 4.1);
  col = mix(col, vec3(1.25, 1.28, 1.3), smoothstep(0.38, 0.85, cl) * 0.75);
  float s = max(dot(dir, uRbSunDir), 0.0);
  col += uRbSunTint * (pow(s, 900.0) * 70.0 + pow(s, 90.0) * 2.2 + pow(s, 12.0) * 0.35);
  return col * uRbDay;
}`;
const SURFACE_FRAG = /* glsl */`
varying vec3 vW;
${WATER_PARS}
${WAVE_GLSL}
${SKY_GLSL}
void main() {
  vec3 V = normalize(vW - cameraPosition);
  vec2 d1, d2;
  rbSwell(vW.xz, uRbTime, d1);
  rbRipple(vW.xz, uRbTime, d2);
  vec2 d = d1 + d2;
  vec3 N = normalize(vec3(-d.x, 1.0, -d.y));
  vec3 col; float alpha = 1.0;
  if (cameraPosition.y < uRbSurfaceY) {
    // From below. Inside the critical angle the ray escapes and we see sky —
    // Snell's window, which the wave normals tear into a shimmering rim.
    // Outside it the surface is a mirror of the water beneath.
    vec3 Nd = -N;
    vec3 T = refract(V, Nd, 1.333);
    float tir = step(dot(T, T), 1e-6);
    float cosT = clamp(dot(T, N), 0.0, 1.0);
    float F = mix(0.02 + 0.98 * pow(1.0 - cosT, 5.0), 1.0, tir);
    vec3 refl = rbWaterColor(reflect(V, Nd)) * 0.8;
    col = mix(rbSky(T), refl, F);
    col = rbApplyWater(col, vW);
  } else {
    // From above: sky reflection over the water's own colour.
    float cosI = clamp(dot(-V, N), 0.0, 1.0);
    float F = 0.02 + 0.98 * pow(1.0 - cosI, 5.0);
    col = mix(uRbDeep * 1.6 + uRbShallow * 0.5, rbSky(reflect(V, N)), F);
    alpha = mix(0.62, 0.97, F);
  }
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const DOME_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 mv = viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = projectionMatrix * mv;
}`;
const DOME_FRAG = /* glsl */`
varying vec3 vDir;
${WATER_PARS}
${SKY_GLSL}
uniform float uEnvWindow;   // >0 only when baking the environment map
void main() {
  vec3 dir = normalize(vDir);
  vec3 col = rbWaterColor(dir);
  // For image-based light the bright disc of sky overhead matters more than
  // anything: it is what glints off wet scales.
  col = mix(col, rbSky(vec3(0.0, 1.0, 0.0)) * 0.55, uEnvWindow * smoothstep(0.62, 0.8, dir.y));
  col = mix(rbSky(dir), col, max(uRbUnder, uEnvWindow));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const SNOW_VERT = /* glsl */`
uniform float uRbTime;
uniform float uRbSurfaceY;
uniform vec3 uBox;
uniform float uPx;
attribute float aSeed;
varying float vA;
void main() {
  vec3 p = position * uBox;
  p += vec3(sin(uRbTime * 0.31 + aSeed * 17.0) * 0.35 + uRbTime * 0.10,
            -uRbTime * 0.07 * (0.4 + aSeed),
            cos(uRbTime * 0.23 + aSeed * 9.0) * 0.35);
  p = mod(p - cameraPosition + uBox * 0.5, uBox) - uBox * 0.5 + cameraPosition;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  gl_PointSize = min(uPx * (0.35 + aSeed * 0.9) / max(dist, 0.25), 22.0);
  vA = smoothstep(uBox.x * 0.5, uBox.x * 0.28, dist) * smoothstep(0.25, 1.6, dist) * (0.25 + 0.75 * aSeed);
  vA *= step(p.y, uRbSurfaceY - 0.3);
}`;
const SNOW_FRAG = /* glsl */`
uniform float uRbDay;
uniform vec3 uTint;
varying float vA;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.12, length(q)) * vA;
  gl_FragColor = vec4(uTint * (0.35 + 0.65 * uRbDay), a * 0.55);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createUnderwater(renderer, {
  surfaceY = 13,
  sunPosition = new THREE.Vector3(6, 22, 8),
  quality,
  surfaceSize = 420,
} = {}) {
  let q = quality;
  const patched = new Set();

  let causticRT = makeCausticRT(q.causticSize);
  function makeCausticRT(size) {
    const rt = new THREE.WebGLRenderTarget(size, size, {
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      generateMipmaps: true, depthBuffer: false,
    });
    rt.texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    return rt;
  }
  const causticMat = new THREE.ShaderMaterial({
    vertexShader: FS_VERT, fragmentShader: CAUSTIC_FRAG,
    uniforms: { uTime: { value: 0 } }, depthTest: false, depthWrite: false, toneMapped: false,
  });
  const causticPass = fullscreenPass(causticMat);

  const uniforms = {
    uRbTime: { value: 0 },
    uRbSurfaceY: { value: surfaceY },
    uRbSunDir: { value: sunPosition.clone().normalize() },
    uRbSunTint: { value: new THREE.Color(1.0, 0.96, 0.84) },
    uRbDeep: { value: new THREE.Color(0x05314e) },
    uRbShallow: { value: new THREE.Color(0x2c9cc0) },
    uRbAbsorb: { value: new THREE.Vector3(0.034, 0.012, 0.0085) },
    uRbDensity: { value: 0.021 },
    uRbDay: { value: 1 },
    uRbUnder: { value: 1 },
    uRbCaust: { value: causticRT.texture },
    uRbCaustScale: { value: 1 / 7.5 },
    uRbCaustStrength: { value: 1 },
  };

  const hook = waterHook(uniforms);
  function patch(material) {
    if (!material || material.isShaderMaterial || material.isMeshBasicMaterial || material.isPointsMaterial
      || material.isLineBasicMaterial || material.isSpriteMaterial) return material;
    if (patched.has(material)) return material;
    material.defines = { ...(material.defines ?? {}) };
    if (q.causticRGB) material.defines.RB_CAUST_RGB = ''; else delete material.defines.RB_CAUST_RGB;
    extendMaterial(material, 'rb-water', hook);
    patched.add(material);
    return material;
  }
  function patchTree(root) {
    root.traverse(o => {
      if (!o.material) return;
      for (const m of [].concat(o.material)) patch(m);
    });
    return root;
  }

  // Surface
  const surfGeo = new THREE.PlaneGeometry(surfaceSize, surfaceSize, 96, 96);
  surfGeo.rotateX(-Math.PI / 2);
  const surface = new THREE.Mesh(surfGeo, new THREE.ShaderMaterial({
    vertexShader: SURFACE_VERT, fragmentShader: SURFACE_FRAG, uniforms,
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
  }));
  surface.position.y = surfaceY;
  surface.frustumCulled = false;
  surface.renderOrder = 2;

  // Far water / sky
  const domeUniforms = { ...uniforms, uEnvWindow: { value: 0 } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 20), new THREE.ShaderMaterial({
    vertexShader: DOME_VERT, fragmentShader: DOME_FRAG, uniforms: domeUniforms,
    side: THREE.BackSide, depthWrite: false,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = -1000;

  // Marine snow — a wrapped field that follows the camera, so there is always
  // drifting particulate near the lens and none is ever simulated off-screen.
  const SNOW_MAX = 1600;
  const sp = new Float32Array(SNOW_MAX * 3), ss = new Float32Array(SNOW_MAX);
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < SNOW_MAX; i++) { sp[i * 3] = rnd(); sp[i * 3 + 1] = rnd(); sp[i * 3 + 2] = rnd(); ss[i] = rnd(); }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  snowGeo.setAttribute('aSeed', new THREE.BufferAttribute(ss, 1));
  const snowUniforms = {
    uRbTime: uniforms.uRbTime, uRbSurfaceY: uniforms.uRbSurfaceY, uRbDay: uniforms.uRbDay,
    uBox: { value: new THREE.Vector3(34, 22, 34) }, uPx: { value: 40 },
    uTint: { value: new THREE.Color(0.80, 0.93, 1.0) },
  };
  const snow = new THREE.Points(snowGeo, new THREE.ShaderMaterial({
    vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, uniforms: snowUniforms,
    transparent: true, depthWrite: false,
  }));
  snow.frustumCulled = false;
  snow.renderOrder = 3;
  snowGeo.setDrawRange(0, q.snow);

  let frameNo = 0;
  function update(t, camera) {
    uniforms.uRbTime.value = t;
    const under = camera.position.y < surfaceY ? 1 : 0;
    uniforms.uRbUnder.value += (under - uniforms.uRbUnder.value) * 0.2;
    snowUniforms.uPx.value = renderer.getDrawingBufferSize(_v2).y * 0.022;
    if (frameNo++ % q.causticEvery === 0) {
      causticMat.uniforms.uTime.value = t * 0.55;
      causticPass.render(renderer, causticRT);
      renderer.setRenderTarget(null);
    }
  }
  const _v2 = new THREE.Vector2();

  // A small pre-filtered environment from the water itself, so glossy things
  // (scales, wet rock, shell) reflect the bright window overhead.
  let envRT = null;
  function buildEnvironment() {
    envRT?.dispose();
    const pm = new THREE.PMREMGenerator(renderer);
    const s = new THREE.Scene();
    const m = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), new THREE.ShaderMaterial({
      vertexShader: DOME_VERT, fragmentShader: DOME_FRAG,
      uniforms: { ...uniforms, uEnvWindow: { value: 1 } }, side: THREE.BackSide, depthWrite: false, toneMapped: false,
    }));
    m.frustumCulled = false;
    s.add(m);
    envRT = pm.fromScene(s, 0, 0.1, 50);
    pm.dispose(); m.geometry.dispose(); m.material.dispose();
    return envRT.texture;
  }

  function setQuality(next) {
    const rgbChanged = next.causticRGB !== q.causticRGB;
    if (next.causticSize !== q.causticSize) {
      causticRT.dispose();
      causticRT = makeCausticRT(next.causticSize);
      uniforms.uRbCaust.value = causticRT.texture;
    }
    q = next;
    snowGeo.setDrawRange(0, Math.min(SNOW_MAX, q.snow));
    if (rgbChanged) {
      for (const m of patched) {
        if (q.causticRGB) m.defines.RB_CAUST_RGB = ''; else delete m.defines.RB_CAUST_RGB;
        m.needsUpdate = true;
      }
    }
  }

  function dispose() {
    causticRT.dispose(); causticMat.dispose(); causticPass.dispose(); envRT?.dispose();
    surfGeo.dispose(); surface.material.dispose(); sky.geometry.dispose(); sky.material.dispose();
    snowGeo.dispose(); snow.material.dispose();
  }

  return {
    uniforms, patch, patchTree, update, surface, sky, snow, buildEnvironment, setQuality, dispose,
    get causticTexture() { return causticRT.texture; },
    get patchedCount() { return patched.size; },
  };
}
