// Catalog, installs and updates for the Defenestration Technologies Launcher.
//
// The catalog is one small JSON file published as an asset of the GitHub
// release tagged `launcher`; each game version is a gzipped tar of its files,
// published the same way, with its SHA-256 in the catalog. A bundle is only
// unpacked after its hash matches, and only into the launcher's own folder.
const { app, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const CATALOG_URL = process.env.DT_CATALOG
  || 'https://github.com/billdaus/reefbloomgame/releases/download/launcher/catalog.json';
const DEV = !!process.env.DT_CATALOG;              // dev: a local catalog may point at local bundles
// Apple-silicon Macs get the App Store editions instead: on those the launcher
// installs and starts nothing, and each game shows only its App Store link.
// (The launcher is an Intel build, so there it runs translated under Rosetta.)
const STORE_ONLY = process.env.DT_STORE_ONLY ? process.env.DT_STORE_ONLY === '1'
  : process.platform === 'darwin' && (process.arch === 'arm64' || !!app.runningUnderARM64Translation);
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,40}$/;

const root = () => path.join(app.getPath('userData'), 'games');
const stateFile = () => path.join(root(), 'installed.json');
const gameDir = (id, version) => path.join(root(), id, version);

// installed.json: { [game id]: { main: <the up-to-date copy, or null>, extra: { [version]: <an older copy> } } }
function readState() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch (e) { return {}; }
  for (const [id, v] of Object.entries(s)) s[id] = { main: v.main ?? null, extra: v.extra ?? {} };
  return s;
}
// An older version runs from its own origin (app://<id>--<version>/), so it has
// its own saves and can never rewrite the current version's reefs in an old format.
const slug = (version) => String(version).toLowerCase().replace(/[^0-9a-z]+/g, '-');
const hostFor = (id, version, isMain) => isMain ? id : `${id}--${slug(version)}`;
function writeState(s) {
  fs.mkdirSync(root(), { recursive: true });
  fs.writeFileSync(stateFile() + '.tmp', JSON.stringify(s, null, 2));
  fs.renameSync(stateFile() + '.tmp', stateFile());
}

const okUrl = (u) => { try { const p = new URL(u).protocol; return p === 'https:' || (DEV && (p === 'http:' || p === 'file:')); } catch (e) { return false; } };

// Only the fields the launcher understands, each checked, survive from the network.
const cleanBundle = (b) => (b && okUrl(b.url) && /^[0-9a-f]{64}$/.test(b.sha256)) ? { url: b.url, sha256: b.sha256, size: Number(b.size) || 0 } : null;
function cleanGame(g) {
  if (!g || !ID.test(g.id) || !VERSION.test(String(g.version)) || g.type !== 'web') return null;
  if (!cleanBundle(g.bundle)) return null;
  const older = (Array.isArray(g.older) ? g.older : []).slice(0, 40)
    .filter(o => o && VERSION.test(String(o.version)) && String(o.version) !== String(g.version) && cleanBundle(o.bundle))
    .map(o => ({ version: String(o.version), date: /^\d{4}-\d{2}-\d{2}$/.test(o.date || '') ? o.date : '', notes: String(o.notes || '').slice(0, 400), bundle: cleanBundle(o.bundle) }));
  const entry = String(g.entry || 'index.html');
  if (!/^[\w./-]+$/.test(entry) || entry.includes('..')) return null;
  const w = g.window || {};
  return {
    id: g.id, name: String(g.name || g.id).slice(0, 60), tagline: String(g.tagline || '').slice(0, 160),
    notes: String(g.notes || '').slice(0, 400), version: String(g.version), type: 'web', entry,
    bundle: cleanBundle(g.bundle), older,
    window: { width: Math.min(3840, Math.max(640, Number(w.width) || 1280)), height: Math.min(2160, Math.max(480, Number(w.height) || 800)),
      background: /^#[0-9a-fA-F]{6}$/.test(w.background) ? w.background : '#0e1116' },
    userAgent: /^[\w.-]{1,40}$/.test(g.userAgent || '') ? g.userAgent : '',
    site: okUrl(g.site) ? g.site : '',
    appStore: /^https:\/\/apps\.apple\.com\//.test(g.appStore || '') ? g.appStore : '',
  };
}

let catalog = null, catalogError = '';
async function fetchCatalog() {
  try {
    const res = await net.fetch(CATALOG_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const raw = await res.json();
    catalog = {
      launcher: { version: VERSION.test(String(raw.launcher?.version)) ? String(raw.launcher.version) : '', url: okUrl(raw.launcher?.url) ? raw.launcher.url : '' },
      games: (Array.isArray(raw.games) ? raw.games : []).map(cleanGame).filter(Boolean),
    };
    catalogError = '';
  } catch (e) { catalogError = String(e.message || e); }
  return list();
}

const newer = (a, b) => {          // is version a newer than b? numeric per dot-part
  const pa = String(a).split('.'), pb = String(b).split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = parseInt(pa[i] ?? '0', 10) || 0, y = parseInt(pb[i] ?? '0', 10) || 0;
    if (x !== y) return x > y;
  }
  return false;
};

// What the window shows: every catalog game plus anything installed that the
// catalog no longer lists (or cannot be reached), so offline play still works.
function list() {
  const state = readState();
  const byId = new Map();
  for (const g of catalog?.games ?? []) byId.set(g.id, { ...g, installed: null });
  const there = (id, m) => !!m && fs.existsSync(path.join(gameDir(id, m.version), m.entry));
  for (const [id, inst] of Object.entries(state)) {
    const extra = Object.values(inst.extra).filter(m => there(id, m));
    if (!there(id, inst.main) && !extra.length) continue;
    const g = byId.get(id) ?? { ...(inst.main ?? extra[0]), bundle: null, older: [] };
    g.installed = there(id, inst.main) ? inst.main.version : null;
    g.extraInstalled = extra.map(m => m.version);
    byId.set(id, g);
  }
  const games = [...byId.values()].map(g => ({
    id: g.id, name: g.name, tagline: g.tagline, notes: g.notes, version: g.version, installed: g.installed,
    // every older version on offer, plus any still installed that the catalog has dropped
    older: [...(g.older ?? []).map(o => ({ version: o.version, date: o.date, notes: o.notes, size: o.bundle.size, installed: (g.extraInstalled ?? []).includes(o.version), listed: true })),
      ...(g.extraInstalled ?? []).filter(v => !(g.older ?? []).some(o => o.version === v)).map(v => ({ version: v, date: '', notes: '', size: 0, installed: true, listed: false }))],
    size: g.bundle?.size ?? 0, site: g.site, appStore: g.appStore || '',
    status: STORE_ONLY ? 'store' : !g.installed ? 'available' : (g.bundle && newer(g.version, g.installed)) ? 'update' : 'ready',
  }));
  const mine = app.getVersion();
  return { games, storeOnly: STORE_ONLY, offline: !catalog, error: catalogError, launcher: { version: mine,
    update: catalog?.launcher.version && newer(catalog.launcher.version, mine) ? catalog.launcher : null } };
}

// A plain ustar reader: regular files and folders only, nothing that climbs
// out of the destination. Links and other entry types are skipped.
function untar(buf, dest) {
  const str = (b) => { const z = b.indexOf(0); return b.toString('utf8', 0, z < 0 ? b.length : z); };
  let off = 0, files = 0;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every(v => v === 0)) break;
    const name = (str(h.subarray(345, 500)) ? str(h.subarray(345, 500)) + '/' : '') + str(h.subarray(0, 100));
    const size = parseInt(str(h.subarray(124, 136)).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    off += 512;
    const rel = path.normalize(name).replace(/^(\.[\\/])+/, '');
    const out = path.join(dest, rel);
    const safe = rel && !path.isAbsolute(rel) && !rel.split(/[\\/]/).includes('..') && (out + path.sep).startsWith(dest + path.sep);
    if (safe && type === '5') fs.mkdirSync(out, { recursive: true });
    else if (safe && (type === '0' || type === '\0')) {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, buf.subarray(off, off + size));
      files++;
    }
    off += Math.ceil(size / 512) * 512;
  }
  return files;
}

const busy = new Set();
async function install(id, onProgress = () => {}, version = null) {
  if (STORE_ONLY) throw new Error('On this Mac, get the game from the App Store.');
  const latest = catalog?.games.find(g => g.id === id);
  if (!latest) throw new Error('That game is not in the catalog right now.');
  // an older version borrows the game's settings and swaps in its own files
  const old = version && version !== latest.version ? latest.older.find(o => o.version === version) : null;
  if (version && version !== latest.version && !old) throw new Error('That version is not on offer any more.');
  const game = old ? { ...latest, version: old.version, notes: old.notes, bundle: old.bundle } : latest;
  if (busy.has(id)) throw new Error('Already installing.');
  busy.add(id);
  try {
    const res = await net.fetch(game.bundle.url, { cache: 'no-store' });
    if (!res.ok) throw new Error('Download failed (HTTP ' + res.status + ').');
    const total = Number(res.headers.get('content-length')) || game.bundle.size || 0;
    const chunks = []; let got = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value)); got += value.length;
      if (got > 2 * 1024 ** 3) throw new Error('Download is larger than expected.');
      onProgress({ id, version: game.version, got, total });
    }
    const data = Buffer.concat(chunks);
    const sum = crypto.createHash('sha256').update(data).digest('hex');
    if (sum !== game.bundle.sha256) throw new Error('The download did not match its checksum, so it was not installed.');
    const dest = gameDir(id, game.version), tmp = dest + '.part';
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    untar(zlib.gunzipSync(data), tmp);
    if (!fs.existsSync(path.join(tmp, game.entry))) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('The download is missing the game\'s start page.'); }
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(tmp, dest);
    const state = readState();
    const { bundle, older, ...meta } = game;
    const mine = state[id] ?? { main: null, extra: {} };
    if (old) mine.extra[game.version] = meta; else { mine.main = meta; delete mine.extra[game.version]; }
    state[id] = mine;
    writeState(state);
    // files of versions nobody asked to keep (the copy an update just replaced) can go
    const keep = new Set([mine.main?.version, ...Object.keys(mine.extra)]);
    for (const v of fs.readdirSync(path.join(root(), id))) if (!keep.has(v)) fs.rmSync(path.join(root(), id, v), { recursive: true, force: true });
  } finally { busy.delete(id); }
  return list();
}

// Removes game files only; saves live in the browser store and stay. With a
// version, removes just that older copy; without, the up-to-date copy.
function uninstall(id, version = null) {
  if (!ID.test(id)) return list();
  const state = readState(), mine = state[id];
  if (!mine) return list();
  const gone = version && mine.extra[version] ? version : (!version || version === mine.main?.version) ? mine.main?.version : null;
  if (!gone) return list();
  if (mine.extra[gone]) delete mine.extra[gone]; else mine.main = null;
  if (!mine.main && !Object.keys(mine.extra).length) delete state[id];
  writeState(state);
  if (VERSION.test(gone)) fs.rmSync(gameDir(id, gone), { recursive: true, force: true });
  return list();
}

// The installed copy of a game, for starting it and for serving its files.
function installed(id, version = null) {
  if (STORE_ONLY || !ID.test(id)) return null;
  const mine = readState()[id];
  if (!mine) return null;
  const isMain = !version || version === mine.main?.version;
  const inst = isMain ? mine.main : mine.extra[version];
  if (!inst) return null;
  const dir = gameDir(id, inst.version);
  return fs.existsSync(path.join(dir, inst.entry)) ? { ...inst, dir, isMain, host: hostFor(id, inst.version, isMain) } : null;
}
// app://<host>/ back to the installed copy it serves.
function byHost(host) {
  const [id, vslug] = String(host).split('--');
  if (!vslug) return installed(id);
  const mine = ID.test(id) ? readState()[id] : null;
  const version = Object.keys(mine?.extra ?? {}).find(v => slug(v) === vslug);
  return version ? installed(id, version) : null;
}

module.exports = { fetchCatalog, list, install, uninstall, installed, byHost };
