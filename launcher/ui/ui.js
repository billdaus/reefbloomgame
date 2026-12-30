// The launcher window. Everything it knows comes from window.dt (preload.cjs).
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const BUNDLED_ART = new Set(['reefbloom']);          // games whose icon ships inside the launcher
const art = (g, cls) => {
  if (BUNDLED_ART.has(g.id)) { const i = el('img', cls); i.src = g.id + '.png'; i.alt = ''; return i; }
  return el('div', 'letter ' + (cls || ''), g.name.slice(0, 1).toUpperCase());
};
const mb = (n) => n >= 1048576 ? (n / 1048576).toFixed(n > 20 * 1048576 ? 0 : 1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';

let state = { games: [], launcher: {} }, selected = null, busy = null, busyVersion = null, progress = 0, failed = null, tab = 'play';

function render() {
  const games = document.getElementById('games');
  games.replaceChildren();
  if (!state.games.find(g => g.id === selected)) selected = state.games[0]?.id ?? null;
  for (const g of state.games) {
    const b = el('button', 'game' + (g.id === selected ? ' active' : ''));
    const text = el('div');
    text.append(el('b', '', g.name), el('small', g.status === 'update' ? 'update' : '',
      g.status === 'store' ? (g.appStore ? 'On the App Store' : 'Not on the App Store yet') : g.status === 'ready' ? 'Ready to play' : g.status === 'update' ? 'Update available' : 'Not installed'));
    b.append(art(g), text);
    b.onclick = () => { selected = g.id; failed = null; tab = 'play'; render(); };
    games.append(b);
  }
  document.getElementById('launcher-version').textContent = 'Launcher ' + (state.launcher.version ?? '');

  const banner = document.getElementById('banner');
  banner.replaceChildren();
  if (state.launcher.update) {
    banner.hidden = false;
    banner.append(`Launcher ${state.launcher.update.version} is available.`);
    const b = el('button', 'ghost', 'Get it'); b.onclick = () => dt.open('launcher-update'); banner.append(b);
  } else if (state.offline && !state.storeOnly) {
    banner.hidden = false;
    banner.append('Could not reach the game list, so updates are not being checked. Installed games still play.');
  } else banner.hidden = true;

  const detail = document.getElementById('detail');
  detail.replaceChildren();
  const g = state.games.find(x => x.id === selected);
  if (!g) { detail.append(el('p', 'empty', state.offline ? 'No games installed yet. Connect to the internet and check for updates.' : 'No games to show yet.')); return; }
  const hero = el('div', 'hero'), words = el('div');
  words.append(el('h1', '', g.name), el('p', 'tagline', g.tagline));
  hero.append(art(g), words);
  const actions = el('div', 'actions');
  if (g.status === 'store') {
    // Apple-silicon Macs: the App Store edition is the one to use, so that link is all there is.
    if (g.appStore) { const b = el('button', 'primary', 'Get on the App Store'); b.onclick = () => dt.open('store', g.id); actions.append(b); }
    detail.append(hero, actions, el('p', 'meta', g.appStore
      ? 'On Macs with Apple silicon, this game comes from the App Store.'
      : 'This game is not on the App Store yet.'));
    return;
  }
  detail.append(hero);
  if (g.older.length) {
    const tabs = el('div', 'tabs');
    for (const [key, label] of [['play', 'Play'], ['older', 'Older versions']]) {
      const t = el('button', 'tab' + (tab === key ? ' active' : ''), label);
      t.dataset.tab = key;
      t.onclick = () => { tab = key; failed = null; render(); };
      tabs.append(t);
    }
    detail.append(tabs);
  } else tab = 'play';
  if (tab === 'older') { renderOlder(detail, g); return; }
  const working = busy === g.id && !busyVersion;
  const main = el('button', 'primary', working ? (g.installed ? 'Updating…' : 'Installing…')
    : g.status === 'available' ? 'Install' : g.status === 'update' ? 'Update' : 'Play');
  main.disabled = working;
  main.onclick = () => g.status === 'ready' ? dt.play(g.id) : install(g.id);
  actions.append(main);
  if (g.status === 'update' && !working) { const p = el('button', 'ghost', `Play ${g.installed}`); p.onclick = () => dt.play(g.id); actions.append(p); }
  if (g.site) { const s = el('button', 'link', 'Website'); s.onclick = () => dt.open('site', g.id); actions.append(s); }
  if (g.installed && !working) { const u = el('button', 'link', 'Uninstall'); u.onclick = async () => { state = await dt.uninstall(g.id); render(); }; actions.append(u); }
  const meta = el('p', 'meta');
  if (g.installed) { meta.append('Installed: '); meta.append(el('b', '', g.installed)); if (g.status === 'update') { meta.append('  ·  New: '); meta.append(el('b', '', g.version)); } }
  else { meta.append('Version '); meta.append(el('b', '', g.version)); if (g.size) meta.append('  ·  ' + mb(g.size) + ' download'); }
  detail.append(actions, meta);
  if (working) { const bar = el('div', 'bar'), fill = el('i'); fill.id = 'fill'; fill.style.width = Math.round(progress * 100) + '%'; bar.append(fill); detail.append(bar); }
  if (failed?.id === g.id) detail.append(el('p', 'error', failed.message));
  if (g.notes) { const n = el('div', 'notes'); n.append(el('b', '', `What's new in ${g.version}`), g.notes); detail.append(n); }
}

// The older-versions tab: every past version on offer, each installed, played
// and removed on its own, next to the up-to-date copy.
function renderOlder(detail, g) {
  detail.append(el('p', 'meta', 'Older versions keep their own separate reefs, so playing one never changes the reefs in the current version.'));
  const rows = el('div', 'versions');
  for (const o of g.older) {
    const row = el('div', 'version'), words = el('div', 'words');
    const working = busy === g.id && busyVersion === o.version;
    words.append(el('b', '', g.name + ' ' + o.version));
    const sub = [o.date, o.installed ? 'Installed' : o.size ? mb(o.size) + ' download' : '', o.listed ? '' : 'No longer on offer'].filter(Boolean).join('  ·  ');
    if (sub) words.append(el('small', '', sub));
    if (o.notes) words.append(el('p', '', o.notes));
    const btns = el('div', 'btns');
    const main = el('button', 'ghost strong', working ? 'Installing…' : o.installed ? 'Play' : 'Install');
    main.disabled = working || (busy === g.id);
    main.onclick = () => o.installed ? dt.play(g.id, o.version) : install(g.id, o.version);
    btns.append(main);
    if (o.installed && !working) { const r = el('button', 'link', 'Remove'); r.onclick = async () => { state = await dt.uninstall(g.id, o.version); render(); }; btns.append(r); }
    row.append(words, btns);
    if (working) { const bar = el('div', 'bar'), fill = el('i'); fill.id = 'fill'; fill.style.width = Math.round(progress * 100) + '%'; bar.append(fill); words.append(bar); }
    rows.append(row);
  }
  detail.append(rows);
  if (failed?.id === g.id) detail.append(el('p', 'error', failed.message));
}

async function install(id, version = null) {
  busy = id; busyVersion = version; progress = 0; failed = null; render();
  const next = await dt.install(id, version);
  busy = null; busyVersion = null;
  if (next) { failed = next.failed ?? null; state = next; }
  render();
}

dt.onProgress((p) => { if (p.id !== busy) return; progress = p.total ? Math.min(1, p.got / p.total) : 0; const f = document.getElementById('fill'); if (f) f.style.width = Math.round(progress * 100) + '%'; });
dt.onState((s) => { state = s; render(); });
document.getElementById('refresh').onclick = async (e) => {
  e.target.disabled = true; e.target.textContent = 'Checking…';
  state = await dt.refresh();
  e.target.disabled = false; e.target.textContent = 'Check for updates';
  render();
};
dt.refresh().then((s) => { state = s; render(); });
