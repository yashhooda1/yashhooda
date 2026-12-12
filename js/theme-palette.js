// js/theme-palette.js
// The nine yashhooda.ai themes as plain colour values, for places that can't
// read the CSS variables in css/themes.css: the self-hosted GitHub README cards
// (api/gh-stats.js) and the rotating favicon (js/favicon-rotate.js).
//
// Keep these in step with css/themes.css (and the THEMES list in js/ui-shell.js).
// Order matters: it is the rotation order, and the README cards and the favicon
// both pick the theme for the current minute with themeIndexAt(), so every
// surface shows the same theme at the same time.

export const ROTATE_SECONDS = 60;

export const PALETTE = [
  { id: 'terminal', name: 'Terminal', scheme: 'dark',
    bg: '#0d1117', card: '#1e293b', elevated: '#2d3748',
    accent: '#4caf50', accentLight: '#81c784', accentDark: '#2e7d32',
    // README cards keep their original GitHub-dark text/border tones here.
    text: '#c9d1d9', muted: '#8b949e', border: '#1f2933',
    header: ['#0b3d91', '#0d1117', '#1a4a1d'], headerFg: '#ffffff', h1b: '#81c784',
    logoTileA: '#0b3d91', logoTileB: '#1a4a1d', logoDot: '#ffffff' },
  { id: 'midnight', name: 'Midnight', scheme: 'dark',
    bg: '#050b17', card: '#0b1526', elevated: '#132038',
    accent: '#22d3ee', accentLight: '#67e8f9', accentDark: '#0e7490',
    text: '#e2e8f0', muted: '#94a3b8',
    header: ['#0c1f4a', '#050b17', '#06313a'], headerFg: '#ffffff', h1b: '#67e8f9' },
  { id: 'aurora', name: 'Aurora', scheme: 'dark',
    bg: '#0e0a1f', card: '#171130', elevated: '#241a45',
    accent: '#a78bfa', accentLight: '#c4b5fd', accentDark: '#6d28d9',
    text: '#ede9fe', muted: '#a9a0c9',
    header: ['#2e1065', '#0e0a1f', '#3b0a4a'], headerFg: '#ffffff', h1b: '#f0abfc' },
  { id: 'ember', name: 'Ember', scheme: 'dark',
    bg: '#120d09', card: '#1e1611', elevated: '#2b211a',
    accent: '#f59e0b', accentLight: '#fcd34d', accentDark: '#b45309',
    text: '#f5efe6', muted: '#b8a994',
    header: ['#4a1d08', '#120d09', '#3d2a05'], headerFg: '#ffffff', h1b: '#fcd34d' },
  { id: 'cockpit', name: 'Cockpit', scheme: 'dark',
    bg: '#000000', card: '#0a0a0a', elevated: '#161616',
    accent: '#ffb000', accentLight: '#ffd166', accentDark: '#a36f00',
    text: '#e8e8e8', muted: '#8f8f8f',
    header: ['#1a1200', '#000000', '#0d0d0d'], headerFg: '#ffffff', h1b: '#ffb000' },
  { id: 'rose', name: 'Rose', scheme: 'dark',
    bg: '#140b12', card: '#1f1320', elevated: '#2c1c2e',
    accent: '#f472b6', accentLight: '#f9a8d4', accentDark: '#be185d',
    text: '#fdf2f8', muted: '#bda3b3',
    header: ['#4a0d2b', '#140b12', '#3b0a2e'], headerFg: '#ffffff', h1b: '#f9a8d4' },
  { id: 'daylight', name: 'Daylight', scheme: 'light',
    bg: '#f4f6f4', card: '#ffffff', elevated: '#eef2ee',
    accent: '#2e7d32', accentLight: '#43a047', accentDark: '#1b5e20',
    text: '#1a2420', muted: '#5b6b63',
    header: ['#dbeafe', '#f4f6f4', '#dcfce7'], headerFg: '#0f172a', h1b: '#2e7d32' },
  { id: 'paper', name: 'Paper', scheme: 'light',
    bg: '#faf6ee', card: '#fffdf8', elevated: '#f1ebdf',
    accent: '#0f766e', accentLight: '#14b8a6', accentDark: '#115e59',
    text: '#2a2419', muted: '#6b6253',
    header: ['#fbefcf', '#faf6ee', '#ccfbf1'], headerFg: '#1c1917', h1b: '#0f766e' },
  { id: 'sunset', name: 'Sunset', scheme: 'dark',
    bg: '#1a0f24', card: '#251633', elevated: '#33204a',
    accent: '#ff6fa8', accentLight: '#ffb38a', accentDark: '#c2417a',
    text: '#fff1f6', muted: '#c9abc6',
    header: ['#3b1f5c', '#a64e8e', '#ffae7a'], headerFg: '#ffffff', h1b: '#ffd3ae' },
].map(fillDerived);

// Solid colours for what the site does with rgba() — SVG attribute colours and
// favicons are safest as plain hex.
function fillDerived(t) {
  return {
    ...t,
    border:    t.border    || mix(t.accent, t.bg, 0.22),
    dot:       t.scheme === 'light' ? t.text : '#ffffff',
    logoTileA: t.logoTileA || t.elevated,
    logoTileB: t.logoTileB || t.card,
    logoDot:   t.logoDot   || t.text,
  };
}

export function mix(fg, bg, a) {
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [f, b] = [p(fg), p(bg)];
  return '#' + f.map((c, i) => Math.round(c * a + b[i] * (1 - a)).toString(16).padStart(2, '0')).join('');
}

export function themeById(id) {
  return PALETTE.find(t => t.id === id) || null;
}

// Theme for a moment in time: one per ROTATE_SECONDS, cycling through all nine
// on epoch-minute boundaries.
export function themeIndexAt(ms = Date.now()) {
  return Math.floor(ms / (ROTATE_SECONDS * 1000)) % PALETTE.length;
}

// Seconds into the current full rotation (0 … 9×60). An SVG animation started
// this many seconds in the past shows the same theme as themeIndexAt().
export function cycleOffsetSeconds(ms = Date.now()) {
  return (ms / 1000) % (ROTATE_SECONDS * PALETTE.length);
}
