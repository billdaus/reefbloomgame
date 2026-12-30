// Reef Bloom on Steam — the Steamworks side of the desktop shell.
// Loaded only in a Steam build (package.json "steam": true, or RB_STEAM=1).
// Everything here degrades to a no-op when Steam is not running, so the same
// build still starts from a plain double-click during development.
//
// The app ID: a real one arrives when the game is registered with Steamworks.
// Until then the prototype uses 480 (Spacewar), Valve's public test app, which
// lets the Steam client, overlay and API calls be exercised on any account.
const { ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const cfgFile = path.join(__dirname, 'steam', 'steam.json');
const cfg = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : {};
const APP_ID = Number(process.env.RB_STEAM_APPID || cfg.appId || 480);

let client = null, error = null;

// Must run before app 'ready': the overlay needs its GPU switches set early.
function start() {
  let steamworks;
  try { steamworks = require('steamworks.js'); } catch (e) { error = `steamworks.js unavailable: ${e.message}`; return; }
  try {
    client = steamworks.init(APP_ID);
    steamworks.electronEnableSteamOverlay();
  } catch (e) {
    error = String(e.message || e);          // Steam not running, or the app is not in this account's library
  }
}

function status() {
  if (!client) return { steam: true, connected: false, appId: APP_ID, error };
  let name = null;
  try { name = client.localplayer.getName(); } catch (e) { /* name is cosmetic */ }
  return { steam: true, connected: true, appId: APP_ID, player: name };
}

function register() {
  ipcMain.handle('steam:status', () => status());
  // Achievement API names are the game's own achievement ids.
  ipcMain.handle('steam:unlock', (e, ids) => {
    if (!client) return 0;
    let n = 0;
    for (const id of [].concat(ids).slice(0, 200)) {
      if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) continue;
      try { if (!client.achievement.isActivated(id) && client.achievement.activate(id)) n++; } catch (err) { /* not defined in Steamworks yet */ }
    }
    return n;
  });
  // "Level 7 · Coral Reef" under the player's name in the friends list.
  ipcMain.handle('steam:presence', (e, text) => {
    if (!client) return false;
    try { client.localplayer.setRichPresence('steam_display', '#Status'); client.localplayer.setRichPresence('status', String(text).slice(0, 120)); return true; } catch (err) { return false; }
  });
}

module.exports = { start, register, status, APP_ID };
