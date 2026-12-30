# RB-1402 — Reef Bloom 1.4 "Visual Revolution"

Status as of 29 Dec 2026, branch `rb-1402-visual-revolution` (not merged, not pushed).

**What exists:** an inspected codebase, this plan, and a working reference reef
(`/reference.html`, dev server only) that runs every new rendering system on the
existing engines. **What does not exist yet:** any of it inside the shipped game.
`ReefScene3D.js` renders exactly as it does in 1.3.2. Nothing here has run on an
iPad or iPhone.

---

## 1. What the codebase is

| | |
|---|---|
| three.js | 0.185.1 (`^0.185.1`) |
| PixiJS | 8.16.0 (`^8.0.0`) |
| Vite | 5.4.21, target `es2022` |
| Capacitor | 8.4.0 (iOS, Mac Catalyst) · Electron 32 for the unsigned desktop edition |
| Game version | 1.3.2 (44) |

**Two editions, one engine each.** This is the fact the brief's "Three.js + PixiJS
architecture" has to be read against:

- **3D edition** — `threed.html` → `src/3d/ReefScene3D.js` (9,800 lines, one
  `initReefScene3D` closure). three.js for the world; the whole interface is
  **DOM and CSS**. This is the only edition the iOS and Mac apps ship.
- **Classic edition** — `index.html` → `src/main.js`, `src/scenes/ReefScene.js`.
  PixiJS for everything. Website only.

PixiJS and three.js never share a page today.

**The 3D renderer as shipped:** forward rendering straight to an antialiased
canvas; ACES tone mapping at exposure 1.15; one 2048² shadow map stretched over a
132 × 84 unit frustum; `FogExp2`; hemisphere + sun + fill lights and a pooled set
of point lights for bioluminescence; adaptive pixel ratio (`adaptResolution`);
context-loss recovery that steps quality down. No post-processing, no render
targets except the species-thumbnail one.

**Assets:** there are none to speak of, by design. Every model is built in code,
every texture is painted to a canvas or a `DataTexture` at boot. No glTF, no image
textures in the 3D scene. 190 species.

**Platform constraints** (each learned on a device, recorded in project memory):

1. **One WebGL context per page, ever.** WebKit force-loses the oldest context.
2. **Draw calls are the frame budget on iOS**, not triangles. A 109-coral reef went
   from 14,000 to 3,700 draws by merging; new static geometry must merge.
3. **No brightness in a canvas alpha gradient used additively** (iOS dithers it into
   coloured speckle).
4. Pushing `main` deploys the website. This work stays on a branch.

**Found along the way:** three.js r185 has deprecated `PCFSoftShadowMap`; the game
asks for it and silently gets `PCFShadowMap`. `THREE.Clock` is deprecated in favour
of `THREE.Timer`. Neither breaks anything today.

---

## 2. PixiJS and the interface

**Decided 29 Dec 2026: no PixiJS in the 3D editions.** The 3D edition's interface
stays DOM and CSS, as it is today. That also settles constraint 1 with no work:
one canvas, one WebGL context, nothing else drawing.

An earlier build of the prototype ran a PixiJS HUD on three.js's own context. It
worked, and it has been removed; the reference reef's HUD is now DOM, built the
way the game's is. Nothing in the 3D code imports PixiJS.

Two things follow:

- The 3D image renders to an internal target and scales under load; the DOM
  interface above the canvas is laid out by the browser and stays sharp.
- The brief's "PixiJS UI redesign" item is dropped (section 7); interface work in
  1.4 is the DOM/CSS restyle in phase 6.

---

## 3. What was built

All new code is in `src/3d/gfx/` (2,600 lines) plus `reference.html`, and the art
assets are in `src/3d/gfx/assets/` (9.1 MB, section 5). The only
change to existing rendering code is one added line: `export { makeCoral }`.

| Module | Scope item | What it does |
|---|---|---|
| `underwater.js` | Water shaders, underwater effects | One shared uniform block for the whole sea. Extends stock lit materials in place (`onBeforeCompile`), so **existing game corals take the new water unmodified**. Caustics from a small re-rendered tiling texture, projected along the sun so they slide over slopes, applied to direct light only so they vanish in shadow. Wavelength-dependent absorption and in-scatter replace `FogExp2`. Surface with real refraction: Snell's window from below, Fresnel sky from above. Camera-following marine snow. Image-based light baked from the water itself. |
| `post.js` | Selective post-processing | Hand-written pipeline, no `EffectComposer`: HDR scene target (MSAA) → ray-marched light shafts → dual-filter bloom on HDR energy only → one composite pass (grade, ACES, sRGB, dither). The saturation control in the grade is a ready hook for Harmony. |
| `fish.js` | Fish models and animation | A fish is one mesh lofted from three profile curves; body, fins and eyes share one geometry and one painted atlas. Swimming is a travelling wave in the vertex shader. A shoal is a single instanced draw call. Four archetypes, five skins. |
| `flora.js` | Aquatic vegetation | Seagrass, kelp and algae tufts as instanced blades bent per-vertex by a surge that crosses the bed as a wave. |
| `substrate.js` | Substrate, decorations, depth | Sand and rockwork surfaced with scanned PBR sets (colour, normal, roughness/occlusion); welded noise-displaced outcrop and arch; scanned boulders, shells, vases and a bronze whale, one instanced draw call per kind; pebbles, fallen columns, three rings of distant reef. Falls back to code-built surfaces if the files fail to load. |
| `assets.js` | Art assets | Loads the texture sets and `.glb` models, normalises each model (centred, base on the ground, longest side 1 unit). |
| `camera.js` | Camera controls | On top of the game's `OrbitControls` and its existing gestures: eased moves, follow-a-fish, a looping tour, idle drift, and limits that keep the lens between sand and surface. |
| `hud.js` | Interface | DOM/CSS HUD for the reference reef: the five game readouts with vector icons, Harmony as a ring gauge, graphics and camera selectors, a frame readout. No PixiJS. |
| `corals.js` | Corals | Plants the scanned coral specimens as instanced meshes, stands each scan the way it grew, and colours each colony from its game species. |
| `quality.js` | Quality profiles | `low / medium / high / ultra` as one table every system reads, GPU-string detection for the first guess, and a governor that drops render scale and then the profile. `low` bypasses post-processing entirely — the 1.3 cost model. |

Lighting and shadows are set up in `reference.js`: the shadow frustum is fitted to
the scene (54 × 48 units against the game's 132 × 84 — about a quarter of the area),
so the same map has roughly twice the resolution in each direction.

---

## 4. What was measured

Headless Chrome driven over CDP, on this Mac's real GPU (Apple M4, Metal). Frame
cost is measured un-capped: 240 frames rendered back to back, blocking on the GPU
after each. These are the figures with the art assets in and the DOM HUD.

**1400 × 800 at 1×**

| Profile | ms / frame | p95 | Draw calls | Triangles | 3D resolution |
|---|---|---|---|---|---|
| Low | 3.07 | 5.7 | 142 | 590k | 1400 × 800 |
| Medium | 4.36 | 4.8 | 149 | 739k | 1190 × 680 (HDR) |
| High | 6.02 | 6.3 | 155 | 826k | 1400 × 800 (HDR) |
| Ultra | 7.32 | 10.2 | 155 | 860k | 1400 × 800 (HDR) |

- **With the scanned corals in** (measured after the table above): High is 6.3 ms,
  **79 draw calls** (down from 155 — the code-built corals were many small meshes)
  and 942k triangles; Low 3.3 ms, 65 draws, 705k. One profile per run showed a
  one-off stall (9–10 ms) that moved between runs; I have not tracked it down.
- **Cost of the art assets:** about +0.7 ms per frame at High, +8 draw calls and
  +96k triangles, against the same scene with code-built surfaces (5.29 ms, 147
  draws, 730k). As first downloaded the scanned models added 800k triangles; the
  asset script now decimates them (rocks 14,844 → 2,600 and 12,416 → 2,200).
- The iPad-sized run (1180 × 820 at 2×) was last taken **before** the assets went
  in: 4.98 / 5.07 / 9.48 / 10.93 ms. It has not been repeated.
- The scene holds 18 game corals, 180 fish (10 individual, 170 shoaling), 8,000
  blades and 33 scanned props in **142–155 draw calls**. For scale, the project's
  own record for a populated 1.3 reef is ~3,700.

**Checks that passed** (all re-run after PixiJS was removed and the assets added)

| Check | Result |
|---|---|
| WebGL contexts created by the page | 1 |
| PixiJS loaded by the reference page | no |
| Real pointer clicks on HUD buttons (Low, High, Tour, Follow) | each took effect |
| Drag starting on a HUD panel | reef did not move (0.000 units) |
| Drag on the reef | reef moved (4.77 units) |
| 40 profile switches | textures 65, geometries 77, programs 62 — flat |
| Assets disabled (`?art=0`) | boots on code-built surfaces |
| `npm run build` and `npm run build:app` | both succeed; no prototype code or asset files in either bundle |
| Shipped game (`threed.html`) on this branch | boots to a loaded reef, one context, no errors |

Passed before the assets went in and not repeated since: the full 80 s camera
tour (lens stays between sand and surface, no NaN) and the software-renderer
boot (auto-selects Low).

**One bug found and fixed by those checks:** a render-target leak — the post chain
left an internal target bound at end of frame, so the environment-map bake
re-created targets that had just been disposed (+1 texture per profile switch).

**Not measured, and it matters:**

- **No iOS device, no iPad, no iPhone, no Safari/WebKit at all.** Everything ran in
  Chrome on desktop Apple silicon. Every iOS constraint in section 1 was found on a
  device and none reproduced on desktop, so this is the largest open risk, not a
  formality. Specifically untested on WebKit: the half-float MSAA scene target, the
  depth-texture resolve the light shafts need, and the JPEG-in-`.glb` models.
- No baseline for the shipped game under the same harness, so there is no
  like-for-like "1.3 vs 1.4" number.
- 590k triangles on Low is high for the oldest supported iPads even at 142 draws.
- Texture memory: the asset set is 9.1 MB on disk but on the order of 100 MB on the GPU
  once decoded with mipmaps (my estimate). Not measured on a device.
- No long soak, no thermal behaviour, no memory ceiling.

---

## 5. Art and assets

**The 3D edition now has an art pipeline.** Until this branch it shipped no art
files at all: every surface was a flat colour or a texture painted in code.

`node scripts/gfx-assets.mjs` downloads, re-encodes, decimates and packs the set
below into `src/3d/gfx/assets/`. The outputs are meant to be committed, so builds
never touch the network. Surfaces, stones and props are from Poly Haven; the corals
are 3D scans of real specimens from the Smithsonian's Open Access collection.
Everything is **CC0** (public domain, commercial use allowed, no attribution
required), and the script reads each coral's licence from its Open Access record
and stops if it is not CC0. Sources are credited in `src/3d/gfx/assets/CREDITS.md`.
The set is 9.1 MB, of which the corals are 6.2 MB.

| Asset | Used for | Shipped as |
|---|---|---|
| Aerial Beach 01 (scanned sand) | the sea floor | colour + normal + ARM, 1024² |
| Seaside Rock (scanned rock) | outcrop, arch, boulders | colour + normal + ARM, 1024² |
| Rock 07, Rock 09 (scanned stones) | 25 scattered and set-piece boulders | 2,600 / 2,200 triangles |
| Lambis Shell | five shells on the sand | 1,800 triangles |
| Ceramic Vase 04 | two sunken vases | 1,400 triangles |
| Bronze Whale Statue | one sunken statue | 2,400 triangles |
| **Eight coral specimens** (Smithsonian NMNH scans): *Acropora cervicornis* (staghorn), *Porites cylindrica* (finger), *Pocillopora danae* (cauliflower), *Favia danai* (brain), *Agaricia lamarcki* (lettuce), *Physogyra gravieri* (bubble), *Turbinaria heronensis* (cup), *Fungia vaughani* (mushroom) | **every coral in the reference reef** | 3,000–9,000 triangles each, from 150,000 |

Low keeps the photographed colour and drops the normal and ARM maps.

**Honest read of where the picture is.** Sand and rock are now a real step up:
photographed grain, relief that catches the caustics. The rest is not yet
"high-end, detailed stylised realism":

- **Corals are now asset-based** (`corals.js`): the game's code-built corals are
  gone from the reference reef, replaced by the scans, one instanced draw call per
  kind. The scans are of cleaned skeletons, so the script strips their colour to a
  pale grey and each colony is tinted from its species' colour in the game, pushed
  to full saturation, with paler tips taken from the scan's occlusion map. What is
  left to do: eight scans stand in for ~40 species, so several species share a
  shape; there are no soft corals, anemones or sea fans (a skeleton scan cannot
  give those); polyps do not move; and growth stages are only scale.
- **The game's own corals now use the same specimens, stylized** — the first
  1.4 change to the shipped game's look. The asset script bakes each scan to a
  smoothed low-poly form with no textures and its shading in vertex colours
  (`assets/coralsStylized.js`, 268 KB for all eight, bundled so corals still build
  synchronously). `buildCoralInto` in `ReefScene3D.js` uses them for thirteen hard
  corals — staghorn, elkhorn, sunfire, firetip, finger, pillar, candycane, brain,
  ghost, twilightBrain, star, starter, lettuce — coloured from each species'
  colour. Every other species, and the bubble and toadstool corals, keep their
  code-built bodies. `?corals=classic` on `threed.html` shows the old ones.
  Measured: 2 meshes per coral (was 2–3); triangles per coral 1,500–4,000 (was
  110–4,100, so lettuce and the staghorn family went up). Checked: all fifteen
  portraits render, the game boots to a reef with one context, both builds pass.
  Not checked: growing a coral through its stages in play, or any device.
  Lost in the swap: candycane's stripes and the growth stages' added branches.
- **Fish are still code-built** (lofted meshes, painted atlases): 4 of ~30 body
  types. Same sourcing problem — there is no free library of these species.
- Kelp reads as very tall grass — it needs stipes, bladders and broad fronds.
- The scanned stones are land rocks: right shape, but no algae, coralline crust or
  sediment. A tinting pass in the shader would seat them.
- The vase and whale statue are stand-ins to prove the model path works, not art
  direction. Swap freely.
- The far reef rings are plain silhouettes.

---

## 6. Plan: moving it into the game

Each phase ends at a gate. A phase is not done until its gate has been run on a
physical iPad, because that is where every past rendering regression appeared.

**Phase 0 — device truth (before anything else).**
Put `reference.html` on an iPad and an iPhone. Record frame time per profile, check
for context loss, speckle and the three WebKit unknowns above. Add the same
un-capped bench hook to `ReefScene3D` to get a 1.3 baseline.
*Gate: a profile table measured on device. If the HDR target or the depth-texture
resolve fails on WebKit, section 3 changes before any integration.*

**Phase 1 — water and light, behind a flag.** `?gfx=1` only.
Create `underwater` in `initReefScene3D`; `patchTree(scene)`; drop `FogExp2`; swap
the two surface meshes for the new surface; fit the shadow frustum to the camera
target. Day/night, Bioluminescence Night and the above-water beach view all drive
the new uniforms (`uRbDay`, `uRbUnder`) instead of fog colour and density.
*Gate: flag off is pixel-identical to 1.3.2; flag on holds 1.3's frame time on Low.*

**Phase 2 — post-processing and profiles.**
Route `renderer.render` through `post.render`. Fold `adaptResolution` and the
context-loss step-down into the governor. Add Graphics quality to Settings next to
the existing night-lighting option. Photo mode and the species-thumbnail target
must keep working (both call `renderer.render` directly).
*Gate: photo mode output correct; thumbnails correct; context-loss recovery still
lands on a working picture.*

**Phase 3 — substrate and vegetation.**
Replace the floor material and the weed tufts. The three biomes need their own
sand, and seagrass has to respect the build grid and expansion plots.
*Gate: draw calls do not rise; placement and expansion unaffected.*

**Phase 4 — fish, one body type at a time.**
The generic body first (most species), then tang, then the rest. Old and new
builders coexist behind `fishBodyOf`; hatchling scale, biolum glow, petting, bed
homes and shadows all hang off the fish group and need re-pointing.
*Gate per body type: side-by-side capture, and a 189-fish reef at 1.3's frame time.*

**Phase 5 — camera.**
Follow and tour as additions. The existing pan/orbit mapping, keyboard pan and
photo mode stay exactly as they are.

**Phase 6 — interface.** DOM and CSS only (section 2). Restyle the existing HUD and
panels to sit over the new picture — contrast against a brighter, busier scene,
the graphics-quality selector in Settings. No new engine, no canvas UI.

**Phase 7 — art passes** on section 5, then TestFlight betas (patch versions),
then 1.4.0.

---

## 7. Decisions

**Settled**

- **No PixiJS in the 3D editions** (29 Dec 2026). Section 2.
- **The brief's "PixiJS UI redesign" is dropped.** The brief was drafted by another
  tool that assumed PixiJS was part of the 3D stack; it was not a requirement.
  Classic is untouched.

**Open**

1. **Fish, soft corals and the remaining coral shapes: buy, commission, or build in
   code?** Free scans now cover sand, rock, props and eight hard corals. There is
   no free library for the fish species or for soft corals.
2. **Is the reference reef's look the target,** or should the art direction be set
   first (a few painted targets) before the art passes in phase 7?
3. **Commit the 9.1 MB of assets to the repo?** They are sized for it, and it is
   what the pipeline assumes. The alternative is fetching at build time.

---

## Running it

```
npm run dev      →  http://localhost:5173/reference.html
```

`?q=low|medium|high|ultra|auto` · `?hud=0` · `?still=1` (no idle tour)
Keys: `1`–`4` profile · `0` auto · `F` follow · `T` tour · `Esc` free · `N` night ·
`H` interface · double-click to focus.
Dev hooks: `__ref.bench()`, `__ref.stats()`, `__ref.setProfile(id)`.
