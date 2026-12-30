// Defenestration Technologies Launcher — one small desktop app that installs,
// updates and starts the studio's games (see games.cjs for the catalog).
//
// Electron 32 on purpose: it is the last Electron that runs on macOS 10.15
// Catalina (a 2012 MacBook Pro tops out there). Do not bump past 32.
//
// Each game is served from its own fixed origin, app://<game id>/, so its
// saves (localStorage) survive game updates. The launcher's own page is a
// local file with no access to Node; it talks to this process through preload.cjs.
const { app, BrowserWindow, protocol, net, shell, Menu, ipcMain } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const games = require('./games.cjs');

if (process.env.DT_USERDATA) app.setPath('userData', process.env.DT_USERDATA);   // dev: a throwaway profile
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
const BASE_UA = app.userAgentFallback.replace(/Electron\/[\d.]+ /, '').replace(/defenestration-launcher\/[\d.]+ /i, '');

let launcher = null;
const gameWindows = new Map();

function createLauncher() {
  launcher = new BrowserWindow({
    width: 980, height: 640, minWidth: 760, minHeight: 520,
    title: 'Defenestration Launcher', backgroundColor: '#0e1116', show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.cjs') },
  });
  launcher.once('ready-to-show', () => launcher.show());
  launcher.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  launcher.webContents.on('will-navigate', (e) => e.preventDefault());
  launcher.loadFile(path.join(__dirname, 'ui', 'index.html'));
  launcher.on('closed', () => { launcher = null; });
}

function play(id, version = null) {
  const game = games.installed(id, version);
  if (!game) return false;
  const key = game.host;                       // one window per installed copy
  const open = gameWindows.get(key);
  if (open) { open.focus(); return true; }
  const win = new BrowserWindow({
    width: game.window?.width ?? 1280, height: game.window?.height ?? 800, minWidth: 900, minHeight: 600,
    title: game.isMain ? game.name : `${game.name} ${game.version}`, backgroundColor: game.window?.background ?? '#0e1116', show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (game.userAgent) win.webContents.setUserAgent(BASE_UA + ' ' + game.userAgent);
  win.once('ready-to-show', () => { win.show(); launcher?.hide(); });
  // Links that leave the game (its website, support) open in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (/^https?:/.test(url)) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && (input.key === 'F11' || (input.key === 'Enter' && input.alt))) { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });
  win.on('closed', () => {
    gameWindows.delete(key);
    if (launcher && gameWindows.size === 0) { launcher.show(); launcher.webContents.send('dt:state', games.list()); } else if (!launcher) createLauncher();
  });
  gameWindows.set(key, win);
  win.loadURL(`app://${game.host}/${game.entry}`);
  return true;
}

app.whenReady().then(() => {
  // app://<game id>/<file> → that game's installed folder, and nowhere else.
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    const game = games.byHost(u.hostname);
    if (!game) return new Response('not installed', { status: 404 });
    let p = decodeURIComponent(u.pathname);
    if (p === '/' || p === '') p = '/' + game.entry;
    const file = path.normalize(path.join(game.dir, p));
    if (!file.startsWith(game.dir + path.sep)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
  ]));
  const fromLauncher = (e) => launcher && e.sender === launcher.webContents;
  ipcMain.handle('dt:refresh', (e) => fromLauncher(e) ? games.fetchCatalog() : null);
  const ver = (v) => v == null ? null : String(v);
  ipcMain.handle('dt:install', async (e, id, version) => {
    if (!fromLauncher(e)) return null;
    try { return await games.install(String(id), (p) => launcher?.webContents.send('dt:progress', p), ver(version)); }
    catch (err) { return { ...games.list(), failed: { id, message: String(err.message || err) } }; }
  });
  ipcMain.handle('dt:uninstall', (e, id, version) => {
    if (!fromLauncher(e)) return null;
    const copy = games.installed(String(id), ver(version));
    if (copy) gameWindows.get(copy.host)?.close();
    return games.uninstall(String(id), ver(version));
  });
  ipcMain.handle('dt:play', (e, id, version) => fromLauncher(e) ? play(String(id), ver(version)) : false);
  ipcMain.handle('dt:open', (e, what, id) => {
    if (!fromLauncher(e)) return;
    const l = games.list();
    const g = l.games.find(x => x.id === id);
    const url = what === 'launcher-update' ? l.launcher.update?.url : what === 'site' ? g?.site : what === 'store' ? g?.appStore : '';
    if (url && /^https:/.test(url)) shell.openExternal(url);
  });
  createLauncher();
  app.on('activate', () => { if (!launcher && gameWindows.size === 0) createLauncher(); else (launcher ?? [...gameWindows.values()][0]).show(); });

  // Dev: DT_AUTO="install:reefbloom,play:reefbloom" runs steps, DT_SHOT=/path.png
  // photographs every open window afterwards and quits.
  if (process.env.DT_SHOT || process.env.DT_AUTO) {
    launcher.webContents.once('did-finish-load', async () => {
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      await games.fetchCatalog();
      for (const step of (process.env.DT_AUTO || '').split(',').filter(Boolean)) {
        const [verb, id, v] = step.split(':');
        try {
          if (verb === 'install') { await games.install(id, () => {}, v || null); console.log('[auto] installed', id, v || 'latest'); }
          if (verb === 'uninstall') { games.uninstall(id, v || null); console.log('[auto] uninstalled', id); }
          if (verb === 'play') { console.log('[auto] play', id, v || 'latest', play(id, v || null)); await wait(Number(process.env.DT_WAIT || 7000)); }
          if (verb === 'list') console.log('[auto] list', JSON.stringify(games.list()));
        } catch (err) { console.log('[auto] FAILED', step, String(err.message || err)); }
      }
      launcher?.webContents.send('dt:state', games.list());
      if (process.env.DT_TAB) await launcher?.webContents.executeJavaScript(`document.querySelector('[data-tab=${JSON.stringify(process.env.DT_TAB)}]')?.click()`);
      await wait(1200);
      const fsx = require('node:fs');
      let n = 0;
      for (const w of BrowserWindow.getAllWindows()) {
        if (process.env.DT_EVAL && w !== launcher) console.log('[eval]', JSON.stringify(await w.webContents.executeJavaScript(process.env.DT_EVAL).catch(e => String(e))));
        if (process.env.DT_SHOT) { if (!w.isVisible()) w.show(); await wait(300); fsx.writeFileSync(process.env.DT_SHOT.replace(/\.png$/, `-${w === launcher ? 'launcher' : 'game' + n++}.png`), (await w.webContents.capturePage()).toPNG()); }
      }
      app.exit(0);
    });
  }
});
app.on('window-all-closed', () => app.quit());
