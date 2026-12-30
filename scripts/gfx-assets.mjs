// RB-1402 — fetch and prepare the art assets for the 1.4 renderer.
//
//   node scripts/gfx-assets.mjs
//
// Downloads photo-scanned PBR textures and models from Poly Haven, and 3D scans
// of real coral specimens from the Smithsonian's Open Access collection (all
// CC0 — public domain, no attribution required, credited anyway in
// CREDITS.md). Re-encodes the images to the sizes below, decimates the meshes,
// packs each model into one self-contained .glb, and writes everything to
// src/3d/gfx/assets/.
//
// Each coral's licence is read from its Open Access record and the script
// stops if it is anything but CC0. That lookup uses api.data.gov's shared
// DEMO_KEY (about 30 requests an hour); set SI_API_KEY to use your own.
//
// The outputs are committed, so a normal build never touches the network;
// re-run this only to change the asset list or the sizes.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { MeshoptSimplifier } from 'meshoptimizer';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'src/3d/gfx/assets');
const CACHE = join(ROOT, 'node_modules/.cache/gfx-assets');
const API = 'https://api.polyhaven.com';
const UA = 'gfx-asset-fetch';

// Tiling surface sets: colour, normal (OpenGL convention), and ARM
// (ambient occlusion / roughness / metalness packed in R / G / B).
const TEXTURES = [
  { id: 'aerial_beach_01', as: 'sand', size: 1024 },
  { id: 'seaside_rock', as: 'rock', size: 1024 },
];
// Models: colour map at `color` px, normal and ARM at `detail` px, mesh
// decimated to about `tris` triangles (the scans arrive at 4k–28k; the normal
// map carries the fine relief, so the silhouette is all the mesh has to hold).
const MODELS = [
  { id: 'rock_07', as: 'rock_a', color: 1024, detail: 512, tris: 2600 },
  { id: 'rock_09', as: 'rock_b', color: 1024, detail: 512, tris: 2200 },
  { id: 'lambis_shell', as: 'shell', color: 512, detail: 512, tris: 1800 },
  { id: 'ceramic_vase_04', as: 'vase', color: 512, detail: 512, tris: 1400 },
  { id: 'bronze_whale_statue', as: 'whale_statue', color: 512, detail: 512, tris: 2400 },
];

// Coral specimens, National Museum of Natural History (Smithsonian). `file` is
// the scan's name in the Smithsonian 3D API; `up` turns the specimen from the
// way it lay on the scanner to the way it grows (Euler XYZ, radians).
const CORALS = [
  { file: 'Acropora_cervicornis', as: 'coral_staghorn', tris: 9000, style: { tris: 2600 } },
  { file: 'Porites_cylindrica', as: 'coral_finger', tris: 6000, style: { tris: 1800 } },
  { file: 'Pocillopora_danae', as: 'coral_cauliflower', tris: 7000, style: { tris: 2600 } },
  { file: 'Favia_danai', as: 'coral_brain', tris: 3000, style: { tris: 1500, cut: 0.27 } },
  { file: 'Agaricia_lamarcki', as: 'coral_lettuce', tris: 4000, style: { tris: 1500, flat: true } },
  { file: 'Physogyra_gravieri', as: 'coral_bubble', tris: 4000, style: { tris: 1400 } },
  { file: 'Turbinaria_heronensis', as: 'coral_cup', tris: 5000, style: { tris: 2000 } },
  { file: 'Fungia_vaughani', as: 'coral_mushroom', tris: 3000, style: { tris: 1200, flat: true } },
];
const SI = 'https://3d-api.si.edu';
const SI_KEY = process.env.SI_API_KEY || 'DEMO_KEY';

async function get(url, binary = true) {
  const key = join(CACHE, url.replace(/[^a-z0-9.]+/gi, '_').slice(-180));
  if (existsSync(key)) return binary ? readFileSync(key) : readFileSync(key, 'utf8');
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(key, buf);
  return binary ? buf : buf.toString('utf8');
}
const json = async (url) => JSON.parse(await get(url, false));
const jpeg = (buf, size, quality) => sharp(buf).resize(size, size, { fit: 'inside', withoutEnlargement: true })
  .jpeg({ quality, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer();

// Pack a .gltf (external .bin + images) into a single binary .glb.
function packGlb(gltf, bin, images) {
  const parts = [bin];
  let offset = bin.length;
  const pad4 = (n) => (4 - (n % 4)) % 4;
  gltf.bufferViews ??= [];
  gltf.images.forEach((img, i) => {
    const p = pad4(offset);
    if (p) { parts.push(Buffer.alloc(p)); offset += p; }
    gltf.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: images[i].length });
    delete img.uri;
    img.bufferView = gltf.bufferViews.length - 1;
    img.mimeType = 'image/jpeg';
    parts.push(images[i]); offset += images[i].length;
  });
  const tail = pad4(offset);
  if (tail) { parts.push(Buffer.alloc(tail)); offset += tail; }
  gltf.buffers = [{ byteLength: offset }];
  let js = Buffer.from(JSON.stringify(gltf), 'utf8');
  if (pad4(js.length)) js = Buffer.concat([js, Buffer.alloc(pad4(js.length), 0x20)]);
  const header = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  header.writeUInt32LE(0x46546C67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + js.length + 8 + offset, 8);
  jh.writeUInt32LE(js.length, 0); jh.writeUInt32LE(0x4E4F534A, 4);
  bh.writeUInt32LE(offset, 0); bh.writeUInt32LE(0x004E4942, 4);
  return Buffer.concat([header, jh, js, bh, ...parts]);
}

// Decimate the model's single primitive and rebuild its buffer from scratch:
// positions, normals and UVs as tightly packed float32, indices as uint32.
// Tangents are dropped (three derives the tangent frame in the shader).
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function readAccessor(gltf, bin, index) {
  const acc = gltf.accessors[index], view = gltf.bufferViews[acc.bufferView], n = COMPONENTS[acc.type];
  const Type = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[acc.componentType];
  const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0), stride = view.byteStride ?? Type.BYTES_PER_ELEMENT * n;
  const out = new Type(acc.count * n), dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const get = { 5126: 'getFloat32', 5125: 'getUint32', 5123: 'getUint16', 5121: 'getUint8' }[acc.componentType];
  for (let i = 0; i < acc.count; i++) for (let c = 0; c < n; c++) out[i * n + c] = dv[get](start + i * stride + c * Type.BYTES_PER_ELEMENT, true);
  return out;
}
async function decimate(gltf, bin, target) {
  await MeshoptSimplifier.ready;
  const prims = gltf.meshes.flatMap(m => m.primitives);
  if (prims.length !== 1) throw new Error(`expected one primitive, found ${prims.length}`);
  const prim = prims[0];
  const pos = readAccessor(gltf, bin, prim.attributes.POSITION), nor = readAccessor(gltf, bin, prim.attributes.NORMAL);
  const uv = readAccessor(gltf, bin, prim.attributes.TEXCOORD_0);
  let idx = Uint32Array.from(readAccessor(gltf, bin, prim.indices));
  const before = idx.length / 3;
  if (before > target) {
    // Weight normals and UVs so the simplifier does not smear texture seams.
    const attrs = new Float32Array(pos.length / 3 * 5);
    for (let i = 0; i < pos.length / 3; i++) attrs.set([nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2], uv[i * 2], uv[i * 2 + 1]], i * 5);
    [idx] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, attrs, 5, [0.5, 0.5, 0.5, 1, 1], null, target * 3, 0.05);
    // Branching scans are full of UV seams, which the pass above will not cross.
    // If it stalled well short of the budget, finish without the attribute guard.
    if (idx.length / 3 > target * 1.5) [idx] = MeshoptSimplifier.simplify(idx, pos, 3, target * 3, 0.08);
  }
  const remap = new Int32Array(pos.length / 3).fill(-1); let count = 0;
  for (let i = 0; i < idx.length; i++) { if (remap[idx[i]] < 0) remap[idx[i]] = count++; idx[i] = remap[idx[i]]; }
  const P = new Float32Array(count * 3), N = new Float32Array(count * 3), U = new Float32Array(count * 2);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  remap.forEach((to, from) => {
    if (to < 0) return;
    for (let c = 0; c < 3; c++) { const v = pos[from * 3 + c]; P[to * 3 + c] = v; N[to * 3 + c] = nor[from * 3 + c]; min[c] = Math.min(min[c], v); max[c] = Math.max(max[c], v); }
    U[to * 2] = uv[from * 2]; U[to * 2 + 1] = uv[from * 2 + 1];
  });
  const chunks = [P, N, U, idx].map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  let off = 0;
  gltf.bufferViews = chunks.map((c, i) => { const v = { buffer: 0, byteOffset: off, byteLength: c.length, target: i === 3 ? 34963 : 34962 }; off += c.length; return v; });
  gltf.accessors = [
    { bufferView: 0, componentType: 5126, count, type: 'VEC3', min, max },
    { bufferView: 1, componentType: 5126, count, type: 'VEC3' },
    { bufferView: 2, componentType: 5126, count, type: 'VEC2' },
    { bufferView: 3, componentType: 5125, count: idx.length, type: 'SCALAR' },
  ];
  prim.attributes = { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }; prim.indices = 3;
  return { bin: Buffer.concat(chunks), before, after: idx.length / 3 };
}

mkdirSync(OUT, { recursive: true });
const credits = [], sizes = [];
const put = (name, buf) => { writeFileSync(join(OUT, name), buf); sizes.push([name, buf.length]); };

for (const t of TEXTURES) {
  const files = await json(`${API}/files/${t.id}`), info = await json(`${API}/info/${t.id}`);
  const src = (k) => files[k]['2k'].jpg.url;                 // downscale from 2k: cleaner than the served 1k
  put(`${t.as}_diff.jpg`, await jpeg(await get(src('Diffuse')), t.size, 82));
  put(`${t.as}_nor.jpg`, await jpeg(await get(src('nor_gl')), t.size, 86));
  put(`${t.as}_arm.jpg`, await jpeg(await get(src('arm')), t.size, 80));
  credits.push([t.as, 'texture', info.name, Object.keys(info.authors).join(', '), t.id]);
}
for (const m of MODELS) {
  const files = await json(`${API}/files/${m.id}`), info = await json(`${API}/info/${m.id}`);
  const entry = files.gltf['1k'].gltf;
  const gltf = JSON.parse(await get(entry.url, false));
  const inc = entry.include;
  const mesh = await decimate(gltf, await get(inc[gltf.buffers[0].uri].url), m.tris);
  const bin = mesh.bin;
  console.log(`  ${m.as}: ${mesh.before} → ${mesh.after} triangles`);
  const images = [];
  for (const img of gltf.images) {
    const raw = await get(inc[img.uri].url);
    const isColor = /_diff_/.test(img.uri);
    images.push(await jpeg(raw, isColor ? m.color : m.detail, isColor ? 82 : 84));
  }
  put(`${m.as}.glb`, packGlb(gltf, bin, images));
  credits.push([m.as, 'model', info.name, Object.keys(info.authors).join(', '), m.id]);
}

// Two separate sharp runs: sharp applies operations in its own fixed order, not
// the order they are chained, so the stretch has to be finished before the lift.
async function pale(buf) {
  const stretched = await sharp(buf).resize(1024, 1024).grayscale().normalise({ lower: 30, upper: 99 }).png().toBuffer();
  return sharp(stretched).linear(0.42, 148).toColourspace('srgb').png().toBuffer();
}

// The stylized version of a coral scan, for the game itself: the same specimen
// reduced to a clean low-poly form. Fine surface noise is smoothed away, there
// are no textures, and the scan's baked occlusion becomes a per-vertex shade the
// game colours with the species' own colour. `flat` lays a plate-shaped specimen
// down (it was scanned on edge); `cut` removes a museum plinth from the bottom.
// Packed as: uint32 vertex count, uint32 index count, int16 xyz per vertex
// (unit box, 1/32767), uint8 shade + uint8 tip per vertex, uint16 indices.
async function stylize(gltf, bin, aoJpeg, { tris, flat = false, cut = 0 }) {
  await MeshoptSimplifier.ready;
  const prim = gltf.meshes[0].primitives[0];
  const src = readAccessor(gltf, bin, prim.attributes.POSITION), uv = readAccessor(gltf, bin, prim.attributes.TEXCOORD_0);
  const n0 = src.length / 3;
  const ao = await sharp(aoJpeg).resize(512, 512).greyscale().raw().toBuffer();
  const pos = new Float32Array(src.length);
  for (let i = 0; i < n0; i++) {
    const x = src[i * 3], y = src[i * 3 + 1], z = src[i * 3 + 2];
    pos.set(flat ? [x, z, -y] : [x, y, z], i * 3);
  }
  let idx = Uint32Array.from(readAccessor(gltf, bin, prim.indices));
  [idx] = MeshoptSimplifier.simplify(idx, pos, 3, tris * 3, 0.12);
  // Weld the survivors by position: the scan splits vertices along UV seams,
  // and a smooth-shaded stylized form wants one vertex per point.
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const i of idx) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], pos[i * 3 + c]); hi[c] = Math.max(hi[c], pos[i * 3 + c]); }
  const span = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const key = (i) => [0, 1, 2].map(c => Math.round((pos[i * 3 + c] - lo[c]) / span * 20000)).join(',');
  const seen = new Map(), P = [], A = [], count = [];
  idx = idx.map(i => {
    const k = key(i);
    let j = seen.get(k);
    if (j === undefined) { j = P.length / 3; seen.set(k, j); P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); A.push(0); count.push(0); }
    const px = Math.min(511, Math.max(0, Math.floor(uv[i * 2] * 512))), py = Math.min(511, Math.max(0, Math.floor(uv[i * 2 + 1] * 512)));
    A[j] += ao[py * 512 + px] / 255; count[j]++;
    return j;
  });
  const n = P.length / 3;
  for (let j = 0; j < n; j++) A[j] /= count[j];
  let tri = [];
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    if (a === b || b === c || a === c) continue;
    if (cut && [a, b, c].every(v => P[v * 3 + 1] < lo[1] + (hi[1] - lo[1]) * cut)) continue;
    tri.push(a, b, c);
  }
  // Two passes of Laplacian smoothing melt scanner noise into chunky forms.
  const near = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < tri.length; t += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { near[tri[t + a]].add(tri[t + b]); near[tri[t + b]].add(tri[t + a]); }
  for (let pass = 0; pass < 2; pass++) {
    const Q = P.slice(), B = A.slice();
    for (let j = 0; j < n; j++) {
      if (!near[j].size) continue;
      let sx = 0, sy = 0, sz = 0, sa = 0;
      for (const k of near[j]) { sx += Q[k * 3]; sy += Q[k * 3 + 1]; sz += Q[k * 3 + 2]; sa += B[k]; }
      const m = near[j].size;
      P[j * 3] = Q[j * 3] * 0.5 + sx / m * 0.5; P[j * 3 + 1] = Q[j * 3 + 1] * 0.5 + sy / m * 0.5; P[j * 3 + 2] = Q[j * 3 + 2] * 0.5 + sz / m * 0.5;
      A[j] = B[j] * 0.5 + sa / m * 0.5;
    }
  }
  // Keep only the vertices still in use; centre, stand on y = 0, longest side 1.
  const remap = new Int32Array(n).fill(-1); let used = 0;
  tri = tri.map(v => (remap[v] < 0 ? (remap[v] = used++) : remap[v]));
  if (used > 65535) throw new Error('stylized coral has too many vertices for 16-bit indices');
  lo = [Infinity, Infinity, Infinity]; hi = [-Infinity, -Infinity, -Infinity];
  remap.forEach((to, from) => { if (to >= 0) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], P[from * 3 + c]); hi[c] = Math.max(hi[c], P[from * 3 + c]); } });
  const k = 1 / Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), height = (hi[1] - lo[1]) * k;
  const shades = []; remap.forEach((to, from) => { if (to >= 0) shades.push(A[from]); });
  const sorted = shades.slice().sort((a, b) => a - b), a0 = sorted[Math.floor(sorted.length * 0.04)], a1 = sorted[Math.floor(sorted.length * 0.9)];
  const out = Buffer.alloc(8 + used * 8 + tri.length * 2);
  out.writeUInt32LE(used, 0); out.writeUInt32LE(tri.length, 4);
  remap.forEach((to, from) => {
    if (to < 0) return;
    const x = (P[from * 3] - (lo[0] + hi[0]) / 2) * k, y = (P[from * 3 + 1] - lo[1]) * k, z = (P[from * 3 + 2] - (lo[2] + hi[2]) / 2) * k;
    const o = 8 + to * 6;
    out.writeInt16LE(Math.round(x * 32767), o); out.writeInt16LE(Math.round(y * 32767), o + 2); out.writeInt16LE(Math.round(z * 32767), o + 4);
    const shade = Math.min(1, Math.max(0, (A[from] - a0) / Math.max(1e-4, a1 - a0)));
    const t = Math.min(1, Math.max(0, (y / height - 0.5) / 0.45));
    out.writeUInt8(Math.round(shade * 255), 8 + used * 6 + to * 2);
    out.writeUInt8(Math.round(t * t * (3 - 2 * t) * shade * 255), 8 + used * 6 + to * 2 + 1);
  });
  tri.forEach((v, i) => out.writeUInt16LE(v, 8 + used * 8 + i * 2));
  return { buf: out, vertices: used, triangles: tri.length / 3 };
}
const stylized = {};

// A .glb is a 12-byte header, a JSON chunk and a binary chunk.
function parseGlb(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen + 8;
  return { gltf, bin: buf.subarray(binStart, binStart + buf.readUInt32LE(20 + jsonLen)) };
}
for (const c of CORALS) {
  const found = await json(`${SI}/api/v1.0/content/file/search?q=${c.file}&file_type=glb&rows=40`);
  // The same specimen can be listed under more than one package; take the first
  // whose scene document is actually published.
  let hit = null, doc = null;
  for (const r of found.rows.filter(r => r.content.uri.endsWith(`/${c.file}-150k-4096_std.glb`))) {
    try { doc = await json(`${SI}/content/document/${r.content.model_url}/document.json`); hit = r; break; } catch { /* next */ }
  }
  if (!hit) throw new Error(`no uncompressed download with a scene document for ${c.file}`);
  const edan = doc.metas.find(m => m.collection?.edanRecordId).collection.edanRecordId;
  const record = (await json(`https://api.si.edu/openaccess/api/v1.0/content/${edan}?api_key=${SI_KEY}`)).response;
  const media = record.content.descriptiveNonRepeating.online_media.media.find(m => m.type === '3d_voyager');
  if (media?.usage?.access !== 'CC0') throw new Error(`${c.file} is not CC0 (${JSON.stringify(media?.usage)})`);

  const { gltf, bin: raw } = parseGlb(await get(hit.content.uri));
  const mat = gltf.materials[0];
  const view = (texIndex) => { const v = gltf.bufferViews[gltf.images[gltf.textures[texIndex].source].bufferView]; return raw.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength); };
  const images = [
    // Museum skeletons are anything from chalk white to stained brown. Keep the
    // scan's shading and pattern but not its colour: a pale, even grey that the
    // game's species colour can tint.
    await jpeg(await pale(view(mat.pbrMetallicRoughness.baseColorTexture.index)), 1024, 82),
    await jpeg(view(mat.normalTexture.index), 1024, 86),
    await jpeg(view(mat.occlusionTexture.index), 512, 80),
  ];
  const st = await stylize(gltf, raw, images[2], c.style);
  stylized[c.as] = st.buf.toString('base64');
  const mesh = await decimate(gltf, raw, c.tris);
  console.log(`  ${c.as}: ${mesh.before} → ${mesh.after} triangles · stylized ${st.triangles} triangles, ${st.vertices} vertices, ${(st.buf.length / 1024).toFixed(0)} KB`);
  gltf.images = images.map(() => ({ uri: '' }));
  gltf.textures = [{ source: 0 }, { source: 1 }, { source: 2 }];
  gltf.materials = [{ name: c.as, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.85 }, normalTexture: { index: 1 }, occlusionTexture: { index: 2 } }];
  put(`${c.as}.glb`, packGlb(gltf, mesh.bin, images));
  credits.push([c.as, 'model', `*${record.title}* — specimen ${record.content.descriptiveNonRepeating.record_ID ?? edan}`, 'Smithsonian National Museum of Natural History', `si:${hit.content.model_url}`]);
}

// The stylized set goes out as one JS module so the game can build corals
// synchronously at boot: no loader, no fetch, nothing to wait for.
writeFileSync(join(OUT, 'coralsStylized.js'), `// Generated by scripts/gfx-assets.mjs — do not edit.
// Stylized low-poly corals derived from Smithsonian Open Access specimen scans
// (CC0; see CREDITS.md). Decoded by ../stylizedCorals.js.
export const STYLIZED = {
${Object.entries(stylized).map(([k, v]) => `  ${k}: '${v}',`).join('\n')}
};
`);
sizes.push(['coralsStylized.js', Object.values(stylized).reduce((a, v) => a + v.length, 0)]);

writeFileSync(join(OUT, 'CREDITS.md'), `# Art assets — src/3d/gfx/assets

Generated by \`scripts/gfx-assets.mjs\`. Do not edit by hand; edit the script and re-run it.

Every file here is **CC0** (public domain): free to use, modify and ship
commercially, no attribution required. The authors are credited here regardless.

- Surfaces, stones and props: [Poly Haven](https://polyhaven.com).
- Corals: 3D scans of real specimens from the Smithsonian's
  [Open Access](https://www.si.edu/openaccess) collection. Each one's CC0 status
  is checked against its Open Access record every time the script runs.

| File | Kind | Asset | Author | Source |
|---|---|---|---|---|
${credits.map(([as, kind, name, by, id]) => `| \`${as}${kind === 'model' ? '.glb' : '_*.jpg'}\` | ${kind} | ${name} | ${by} | ${id.startsWith('si:') ? `https://3d.si.edu/object/3d/${id.slice(14)}` : `https://polyhaven.com/a/${id}`} |`).join('\n')}
`);
let total = 0;
for (const [name, n] of sizes) { total += n; console.log(`${(n / 1024).toFixed(0).padStart(6)} KB  ${name}`); }
console.log(`${(total / 1048576).toFixed(2)} MB total in ${OUT.replace(ROOT + '/', '')}`);
