// Packs a game for the launcher and writes the catalog.
//   node launcher/publish.mjs            → launcher/publish/{catalog.json, reefbloom-<version>.tar.gz}
//   node launcher/publish.mjs --upload   → also uploads both to the GitHub release tagged `launcher`
// Run `npm run build:app` first: Reef Bloom's bundle is the app build (../dist-app).
// DT_BASE (dev) overrides where the catalog says the bundles live, e.g. http://localhost:5190
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const out = join(here, 'publish');
const REPO = 'billdaus/reefbloomgame', TAG = 'launcher';
const base = process.env.DT_BASE || `https://github.com/${REPO}/releases/download/${TAG}`;
mkdirSync(out, { recursive: true });

const version = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version;
const src = join(repo, 'dist-app');
if (!existsSync(join(src, 'index.html'))) throw new Error('dist-app is missing — run `npm run build:app` first');
const built = readFileSync(join(src, 'index.html'), 'utf8').match(/APP_VERSION\s*=\s*'([^']+)'/)?.[1];
if (built && built !== version) throw new Error(`dist-app is ${built} but package.json is ${version} — rebuild`);
const file = `reefbloom-${version}.tar.gz`;
// ustar, no macOS resource forks: the launcher's reader takes plain files and folders only
execFileSync('tar', ['--format', 'ustar', '-czf', join(out, file), '-C', src, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
const data = readFileSync(join(out, file));
const sha256 = createHash('sha256').update(data).digest('hex'), size = statSync(join(out, file)).size;
const notes = process.env.DT_NOTES || 'Lighter graphics on older laptops and tablets, a Graphics choice in Settings, and event quests that start fresh every day.';

// versions.json remembers every published version (archive.mjs adds past ones);
// all but the current one are offered in the launcher's "Older versions" tab.
const listFile = join(here, 'versions.json');
const newerFirst = (a, b) => { const x = a.version.split('.').map(Number), y = b.version.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0); return 0; };
const known = existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')) : [];
const mine = { version, date: new Date().toISOString().slice(0, 10), ...known.find(v => v.version === version), notes, file, sha256, size };
const versions = [...known.filter(v => v.version !== version), mine].sort(newerFirst);
writeFileSync(listFile, JSON.stringify(versions, null, 2) + '\n');

const catalog = {
  launcher: { version: JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).version, url: 'https://www.reefbloomgame.com/downloads.html' },
  games: [{
    id: 'reefbloom', name: 'Reef Bloom', type: 'web', entry: 'index.html', version,
    tagline: 'Place coral. Hatch fish. Watch life flourish. A coral reef, yours to grow.',
    notes,
    bundle: { url: `${base}/${file}`, sha256, size },
    older: versions.filter(v => v.version !== version).map(v => ({ version: v.version, date: v.date, notes: v.notes, bundle: { url: `${base}/${v.file}`, sha256: v.sha256, size: v.size } })),
    window: { width: 1280, height: 800, background: '#0a3550' },
    userAgent: 'ReefBloomDesktop',
    site: 'https://www.reefbloomgame.com',
    appStore: 'https://apps.apple.com/app/id6809200807',
  }],
};
writeFileSync(join(out, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
console.log(`${file}  ${(data.length / 1048576).toFixed(1)} MB  sha256 ${sha256.slice(0, 12)}…  + ${versions.length - 1} older`);

if (process.argv.includes('--upload')) {
  if (process.env.DT_BASE) throw new Error('DT_BASE is a dev override — unset it to upload');
  const gh = (...a) => execFileSync('gh', a, { stdio: 'inherit' });
  try { execFileSync('gh', ['release', 'view', TAG, '-R', REPO], { stdio: 'ignore' }); }
  catch (e) { gh('release', 'create', TAG, '-R', REPO, '--title', 'Launcher catalog', '--notes', 'Game bundles and the catalog read by the Defenestration Technologies Launcher. Not a download for people — get the launcher from https://www.reefbloomgame.com/downloads.html', '--latest=false'); }
  // bundles first, so the catalog never points at nothing; an older bundle that
  // is not on this machine was uploaded when it was archived and is left alone
  for (const v of versions) if (existsSync(join(out, v.file))) gh('release', 'upload', TAG, join(out, v.file), '-R', REPO, '--clobber');
  gh('release', 'upload', TAG, join(out, 'catalog.json'), '-R', REPO, '--clobber');
  console.log('uploaded');
}
