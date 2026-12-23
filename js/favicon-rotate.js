// js/favicon-rotate.js
// Rotating favicon: the YH logo redrawn in the nine site themes, one per minute,
// on the same epoch-minute schedule as the GitHub README cards (api/gh-stats.js),
// so the tab and the profile always show the same theme.
//
// If the visitor has picked a theme (or "match system"), the icon follows the
// theme they're actually looking at instead of rotating.
//
// Static /favicon.svg stays in the HTML as the no-JS / crawler fallback.

import { PALETTE, ROTATE_SECONDS, themeById, themeIndexAt } from './theme-palette.js';

const STORE_KEY = 'yh_theme';

function storedChoice() {
  // ui-shell stores JSON ("\"sunset\""); "auto" means rotate like no choice.
  try {
    const v = (localStorage.getItem(STORE_KEY) || '').replace(/^"|"$/g, '');
    return v && v !== 'auto' ? v : null;
  } catch { return null; }
}

// Same drawing as /favicon.svg and the header logo, minus the blinking cursor
// (browsers only ever show a favicon's first frame).
function logoSvg(t) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="64" height="64">
<defs>
<linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.logoTileA}"/><stop offset="0.55" stop-color="${t.bg}"/><stop offset="1" stop-color="${t.logoTileB}"/></linearGradient>
<linearGradient id="i" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.accentLight}"/><stop offset="1" stop-color="${t.accent}"/></linearGradient>
</defs>
<rect x="4" y="4" width="120" height="120" rx="28" fill="url(#t)"/>
<rect x="4" y="4" width="120" height="120" rx="28" fill="none" stroke="${t.accent}" stroke-opacity="0.35" stroke-width="2"/>
<g fill="none" stroke="url(#i)" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"><path d="M28 30 L54 58"/><path d="M80 30 L54 58"/><path d="M54 58 L54 96"/></g>
<g fill="none" stroke="${t.accentLight}" stroke-opacity="0.85" stroke-width="8" stroke-linecap="round"><path d="M96 42 L96 96"/><path d="M58 76 L96 76"/></g>
<circle cx="80" cy="30" r="7" fill="${t.logoDot}"/>
<circle cx="80" cy="30" r="4" fill="${t.accent}"/>
<rect x="44" y="104" width="20" height="5" rx="2" fill="${t.accent}"/>
</svg>`;
}

const cache = new Map();
function iconHref(t) {
  if (!cache.has(t.id)) cache.set(t.id, 'data:image/svg+xml,' + encodeURIComponent(logoSvg(t)));
  return cache.get(t.id);
}

let link = null;
let shown = null;
function setIcon(t) {
  if (!t || t.id === shown) return;
  if (!link) {
    // Browsers pick one icon from several <link rel="icon"> tags and may keep
    // using the PNG, so drop the static ones and own a single SVG link.
    document.querySelectorAll('link[rel~="icon"]').forEach(l => l.remove());
    link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    document.head.appendChild(link);
  }
  link.href = iconHref(t);
  shown = t.id;
}

// The theme the page is showing, when the visitor chose one; null when rotating.
function pinnedTheme() {
  const stored = storedChoice();
  if (!stored) return null;
  return themeById(document.documentElement.getAttribute('data-theme')) || themeById(stored) || PALETTE[0];
}

// While the Christmas or New Year theme is on, the page holds one theme instead
// of rotating (js/ui-shell.js), so the icon follows the page too.
function heldTheme() {
  const html = document.documentElement;
  if (!html.classList.contains('yh-xmas') && !html.classList.contains('yh-newyear')) return null;
  return themeById(html.getAttribute('data-theme'));
}

function update() {
  setIcon(pinnedTheme() || heldTheme() || PALETTE[themeIndexAt()]);
}

// Tick on the minute boundary, not "every 60s from page load", so the switch
// lands at the same moment as the README cards. Background tabs get throttled,
// so re-sync whenever the tab comes back.
let timer = null;
function schedule() {
  clearTimeout(timer);
  const ms = ROTATE_SECONDS * 1000;
  timer = setTimeout(() => { update(); schedule(); }, ms - (Date.now() % ms) + 50);
}

update();
schedule();
window.addEventListener('yh:themechange', update);
window.addEventListener('storage', e => { if (e.key === STORE_KEY) update(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { update(); schedule(); } });
