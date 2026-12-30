// RB-1402 — the reference reef's HUD.
// DOM and CSS, like the rest of the 3D edition's interface: the 3D editions do
// not use PixiJS (decided 29 Dec 2026). The page keeps exactly one canvas and
// one WebGL context, and the HUD is laid out and hit-tested by the browser.
//
// The 3D image is rendered to an internal target and scaled under load; this
// HUD is ordinary DOM on top of the canvas, so it stays sharp regardless.
//
// No backdrop-filter: blurring live WebGL behind a panel is a per-frame cost
// on iOS that the game's own HUD has never paid.

const CSS = `
.rbh { position: fixed; inset: 0; pointer-events: none; z-index: 5; color: #eaf8ff;
  font: 600 13px/1.2 ui-rounded, "SF Pro Rounded", "Nunito", system-ui, -apple-system, "Segoe UI", sans-serif;
  -webkit-user-select: none; user-select: none; }
.rbh.hidden { display: none; }
.rbh-panel { position: absolute; pointer-events: auto; background: rgba(4, 32, 47, 0.62);
  border: 1px solid rgba(143, 227, 255, 0.24); border-radius: 16px;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 6px 22px rgba(0, 12, 22, 0.28); }
.rbh-title { position: absolute; left: calc(18px + env(safe-area-inset-left, 0px)); top: calc(16px + env(safe-area-inset-top, 0px)); }
.rbh-title b { display: block; font-weight: 800; letter-spacing: 0.18em; }
.rbh-title span { display: block; margin-top: 5px; font-size: 11px; font-weight: 500; color: #9cc7dc; }
.rbh-bar { top: calc(14px + env(safe-area-inset-top, 0px)); left: 50%; transform: translateX(-50%); height: 44px; border-radius: 22px;
  display: flex; align-items: center; gap: 18px; padding: 0 18px; white-space: nowrap; }
.rbh-chip { display: flex; align-items: center; gap: 7px; font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; }
.rbh-chip svg { width: 20px; height: 20px; flex: none; }
.rbh-chip small { font-size: 11px; font-weight: 600; color: #8df0c4; }
.rbh-chip .lab { font-size: 11px; font-weight: 600; color: #9cc7dc; }
.rbh-ring { position: relative; width: 28px; height: 28px; }
.rbh-ring svg { width: 28px; height: 28px; transform: rotate(-90deg); }
.rbh-ring i { position: absolute; inset: 0; display: grid; place-items: center; font: 700 11px/1 inherit; font-style: normal; }
.rbh-seg { padding: 7px 6px 6px; }
.rbh-seg h4 { margin: 0 6px 6px; font-size: 10px; font-weight: 700; letter-spacing: 0.14em; color: #9cc7dc; }
.rbh-seg div { display: flex; gap: 2px; }
.rbh-seg button { all: unset; cursor: pointer; min-width: 46px; height: 30px; padding: 0 11px; box-sizing: border-box; text-align: center;
  border-radius: 11px; font: 600 12.5px/30px inherit; color: #eaf8ff; transition: background 0.15s; }
.rbh-seg button:hover { background: rgba(255, 255, 255, 0.08); }
.rbh-seg button.on { background: rgba(63, 208, 236, 0.92); color: #03202c; }
.rbh-seg button:focus-visible { outline: 2px solid #8fe3ff; outline-offset: 1px; }
.rbh-quality { right: calc(14px + env(safe-area-inset-right, 0px)); top: calc(14px + env(safe-area-inset-top, 0px)); }
.rbh-camera { left: calc(14px + env(safe-area-inset-left, 0px)); bottom: calc(14px + env(safe-area-inset-bottom, 0px)); }
.rbh-perf { right: calc(14px + env(safe-area-inset-right, 0px)); bottom: calc(14px + env(safe-area-inset-bottom, 0px));
  display: flex; gap: 14px; padding: 8px 14px 9px 12px; pointer-events: none; }
.rbh-perf h4 { margin: 0 0 3px; font-size: 10px; font-weight: 700; letter-spacing: 0.14em; color: #9cc7dc; }
.rbh-perf .big { font-size: 24px; font-weight: 700; font-variant-numeric: tabular-nums; }
.rbh-perf .big small { margin-left: 4px; font-size: 11px; font-weight: 600; color: #9cc7dc; }
.rbh-perf pre { margin: 1px 0 0; font: 500 11px/15px inherit; color: #c5e6f5; font-variant-numeric: tabular-nums; }
.rbh-hint { position: absolute; left: 0; right: 0; bottom: calc(22px + env(safe-area-inset-bottom, 0px)); text-align: center;
  font-size: 11.5px; font-weight: 500; color: rgba(191, 226, 242, 0.85); text-shadow: 0 1px 3px rgba(0, 20, 34, 0.7); }
@media (max-width: 1180px) { .rbh-quality { top: calc(66px + env(safe-area-inset-top, 0px)); } }
@media (max-width: 1040px) { .rbh-hint { display: none; } }
@media (max-width: 760px) { .rbh-title { display: none; } .rbh-bar { gap: 11px; padding: 0 12px; } .rbh-chip { font-size: 13px; } .rbh-chip .lab { display: none; } }
@media (max-width: 560px) { .rbh-perf { display: none; } }
@media (prefers-reduced-motion: reduce) { .rbh-seg button { transition: none; } }
`;

// Vector icons (no emoji: identical on every platform, crisp at any scale).
const ICON = {
  bubble: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="8" fill="rgba(127,227,255,.22)" stroke="#bff2ff" stroke-width="1.6"/><circle cx="7.2" cy="7.2" r="2.1" fill="#fff" opacity=".9"/></svg>',
  polyp: '<svg viewBox="0 0 20 20">' + [0, 1, 2, 3, 4, 5].map(i => { const a = i / 6 * Math.PI * 2; return `<circle cx="${(10 + Math.cos(a) * 5.4).toFixed(2)}" cy="${(10 + Math.sin(a) * 5.4).toFixed(2)}" r="3.1" fill="#ff8d7a"/>`; }).join('') + '<circle cx="10" cy="10" r="3.2" fill="#ffd9a8"/></svg>',
  pearl: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7.5" fill="#e9eef7"/><circle cx="11.5" cy="11.8" r="5.4" fill="#c9d4ea" opacity=".6"/><circle cx="7.4" cy="7.2" r="2" fill="#fff"/></svg>',
  star: '<svg viewBox="0 0 20 20"><path fill="#ffd45c" d="M10 1.2l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L1.3 7.5l6.1-.7z"/></svg>',
};
const RING_C = 2 * Math.PI * 11;

export function createHud({ onQuality, onCamera } = {}) {
  if (!document.getElementById('rbh-style')) {
    const st = document.createElement('style'); st.id = 'rbh-style'; st.textContent = CSS;
    document.head.appendChild(st);
  }
  const root = document.createElement('div');
  root.className = 'rbh';
  const seg = (cls, label, items) => `<div class="rbh-panel rbh-seg ${cls}" role="group" aria-label="${label}"><h4>${label.toUpperCase()}</h4><div>`
    + items.map(([id, name]) => `<button type="button" data-id="${id}" aria-pressed="false">${name}</button>`).join('') + '</div></div>';
  root.innerHTML = `
    <div class="rbh-title"><b>REEF BLOOM</b><span>1.4 Visual Revolution · reference reef</span></div>
    <div class="rbh-panel rbh-bar">
      <span class="rbh-chip" title="Bubble Energy">${ICON.bubble}<span data-k="be">0</span><small data-k="rate">+0.0/s</small></span>
      <span class="rbh-chip" title="Polyps">${ICON.polyp}<span data-k="polyps">0</span></span>
      <span class="rbh-chip" title="Pearls">${ICON.pearl}<span data-k="pearls">0</span></span>
      <span class="rbh-chip" title="Level">${ICON.star}<span data-k="level">Lv 1</span></span>
      <span class="rbh-chip" title="Harmony"><span class="rbh-ring"><svg viewBox="0 0 28 28">
        <circle cx="14" cy="14" r="11" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="3"/>
        <circle data-k="ring" cx="14" cy="14" r="11" fill="none" stroke="#6fe3a1" stroke-width="3" stroke-linecap="round" stroke-dasharray="${RING_C}" stroke-dashoffset="0"/>
      </svg><i data-k="harmony">0</i></span><span class="lab">Harmony</span></span>
    </div>
    ${seg('rbh-quality', 'Graphics', [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']])}
    ${seg('rbh-camera', 'Camera', [['free', 'Free'], ['follow', 'Follow'], ['tour', 'Tour']])}
    <div class="rbh-panel rbh-perf" aria-hidden="true"><div><h4>FRAME</h4><div class="big"><span data-k="fps">60</span><small>fps</small></div></div><pre data-k="lines"></pre></div>
    <div class="rbh-hint" data-k="hint"></div>`;
  document.body.appendChild(root);

  const el = {};
  root.querySelectorAll('[data-k]').forEach(n => { el[n.dataset.k] = n; });
  const set = (node, v) => { if (node.textContent !== v) node.textContent = v; };   // touch the DOM only on change
  const wire = (cls, fn) => {
    const box = root.querySelector(cls);
    box.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) fn?.(b.dataset.id); });
    return (id) => box.querySelectorAll('button').forEach(b => {
      const on = b.dataset.id === id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
  };
  const pickQuality = wire('.rbh-quality', onQuality), pickCamera = wire('.rbh-camera', onCamera);
  let visible = true;

  return {
    root,
    setStats({ be, rate, polyps, pearls, level, harmony }) {
      set(el.be, Math.floor(be).toLocaleString('en-US')); set(el.rate, `+${rate.toFixed(1)}/s`);
      set(el.polyps, String(polyps)); set(el.pearls, String(pearls)); set(el.level, `Lv ${level}`);
      const h = Math.round(harmony);
      if (el.harmony.textContent !== String(h)) {
        el.harmony.textContent = String(h);
        el.ring.setAttribute('stroke-dashoffset', (RING_C * (1 - h / 100)).toFixed(2));
        el.ring.setAttribute('stroke', h >= 60 ? '#6fe3a1' : h >= 35 ? '#ffd45c' : '#ff7a6b');
      }
    },
    setPerf(fps, lines) { set(el.fps, String(fps)); set(el.lines, lines); },
    setQuality(id) { pickQuality(id); },
    setCamera(id) { pickCamera(id); },
    setHint(s) { set(el.hint, s); },
    set visible(v) { visible = v; root.classList.toggle('hidden', !v); }, get visible() { return visible; },
    destroy() { root.remove(); },
  };
}
