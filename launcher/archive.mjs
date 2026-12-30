// Builds an older Reef Bloom release from git and records it for the launcher's
// "Older versions" tab.
//   node launcher/archive.mjs <git ref> ["release notes"]
// It checks the ref out into a temporary worktree, installs that release's own
// dependencies, runs its app build, and writes
//   launcher/publish/reefbloom-<version>.tar.gz  +  an entry in launcher/versions.json
// publish.mjs then lists it in the catalog and uploads it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const [ref, notes = ''] = process.argv.slice(2);
if (!ref) throw new Error('usage: node launcher/archive.mjs <git ref> ["notes"]');
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, COPYFILE_DISABLE: '1' } }).toString();

const tree = mkdtempSync(join(tmpdir(), 'reefbloom-archive-'));
run('git', ['worktree', 'add', '--detach', tree, ref], repo);
try {
  const version = JSON.parse(readFileSync(join(tree, 'package.json'), 'utf8')).version;
  const date = run('git', ['log', '-1', '--format=%cs', ref], repo).trim();
  run('npm', ['ci', '--no-audit', '--no-fund'], tree);
  run('npx', ['vite', 'build', '--mode', 'app'], tree);
  const src = join(tree, 'dist-app');
  if (!existsSync(join(src, 'index.html'))) throw new Error(`${ref} has no app build`);
  mkdirSync(join(here, 'publish'), { recursive: true });
  const file = `reefbloom-${version}.tar.gz`;
  run('tar', ['--format', 'ustar', '-czf', join(here, 'publish', file), '-C', src, '.'], repo);
  const data = readFileSync(join(here, 'publish', file));
  const listFile = join(here, 'versions.json');
  const list = existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')) : [];
  const entry = { version, date, notes, file, sha256: createHash('sha256').update(data).digest('hex'), size: statSync(join(here, 'publish', file)).size };
  writeFileSync(listFile, JSON.stringify([...list.filter(v => v.version !== version), entry], null, 2) + '\n');
  console.log(`${file}  ${(data.length / 1048576).toFixed(1)} MB  (${ref}, ${date})`);
} finally {
  run('git', ['worktree', 'remove', '--force', tree], repo);
  rmSync(tree, { recursive: true, force: true });
}
