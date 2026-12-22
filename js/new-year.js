/* ═══════════════════════════════════════════════════════════════════════════
   yashhooda.ai — HAPPY NEW YEAR 2027  (js/new-year.js + css/new-year.css)
   ───────────────────────────────────────────────────────────────────────────
   Turns on a New Year look (gold banner, sparkle, confetti) and a one-time
   pop-up for exactly 24 hours: 12:00 AM US Eastern on Jan 1, 2027 until
   12:00 AM US Eastern on Jan 2, 2027. Eastern is on standard time (UTC-5)
   in January, so the window is 05:00 UTC Jan 1 → 05:00 UTC Jan 2.

   The decision is made in the browser from the current UTC time, so it does
   not depend on a deploy at midnight or on what Vercel cached: a page built
   or cached earlier still switches on, and a tab left open across midnight
   switches on (and later off) by itself within a few seconds.

   An inline snippet in index.html's <head> sets html.yh-newyear before first
   paint (no flash); this file adds the banner, confetti and pop-up, and keeps
   checking the clock so the theme turns off on time.

   Preview before Jan 1 (nothing is saved, the pop-up shows every time):
     ?newyear=1                         force on
     ?newyear=0                         force off
     ?ny_now=2027-01-01T00:00:00-05:00  pretend it is that time (the pretend
                                        clock keeps ticking from there)
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  const START = Date.UTC(2027, 0, 1, 5, 0, 0); // Jan 1 2027 00:00 America/New_York
  const END   = Date.UTC(2027, 0, 2, 5, 0, 0); // Jan 2 2027 00:00 America/New_York
  const SEEN_KEY = 'yh_ny2027_popup';

  /** Read the preview parameters from a query string. */
  function parsePreview(search) {
    const p = new URLSearchParams(search || '');
    const force = p.get('newyear');
    const at = p.get('ny_now');
    const atMs = at ? Date.parse(at) : NaN;
    return {
      force: force === '1' || force === 'on' ? 'on' : force === '0' || force === 'off' ? 'off' : null,
      offset: Number.isFinite(atMs) ? atMs - Date.now() : 0,
      preview: force != null || Number.isFinite(atMs),
    };
  }

  /** Is the celebration on at this moment (ms since epoch)? */
  function isActive(nowMs, force) {
    if (force === 'on') return true;
    if (force === 'off') return false;
    return nowMs >= START && nowMs < END;
  }

  const api = { START, END, isActive, parsePreview };
  root.YHNewYear = api;
  if (typeof document === 'undefined') return; // loaded by tests

  /* ── Browser part ─────────────────────────────────────────────────────── */
  const html = document.documentElement;
  const opts = parsePreview(location.search);
  const now = () => Date.now() + opts.offset;
  const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const seen = {
    get() { if (opts.preview) return false; try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return false; } },
    set() { if (opts.preview) return; try { localStorage.setItem(SEEN_KEY, '1'); } catch {} },
  };

  let banner = null, modal = null, lastFocus = null, confettiStop = null;

  function addBanner() {
    if (banner) return;
    const header = document.querySelector('header');
    if (!header) return;
    banner = document.createElement('div');
    banner.className = 'ny-banner';
    banner.setAttribute('role', 'note');
    banner.innerHTML = '<span class="ny-spark" aria-hidden="true">✦</span>' +
      '<span class="ny-banner-text">Happy New Year <b>2027</b></span>' +
      '<span class="ny-spark" aria-hidden="true">✦</span>';
    header.insertBefore(banner, header.firstChild);
  }

  function openModal() {
    if (modal) return;
    lastFocus = document.activeElement;
    modal = document.createElement('div');
    modal.className = 'ny-modal';
    modal.innerHTML =
      '<div class="ny-card" role="dialog" aria-modal="true" aria-labelledby="ny-title" aria-describedby="ny-body">' +
        '<button type="button" class="ny-close" aria-label="Close">×</button>' +
        '<div class="ny-year" aria-hidden="true">2027</div>' +
        '<h2 id="ny-title">Happy New Year!</h2>' +
        '<p id="ny-body">Thanks for stopping by on the first day of 2027. Wishing you a healthy, happy year ahead.</p>' +
        '<p class="ny-sign">— Yash</p>' +
        '<button type="button" class="ny-go">Explore the site</button>' +
      '</div>';
    document.body.appendChild(modal);
    const close = () => closeModal(true);
    modal.querySelector('.ny-close').addEventListener('click', close);
    modal.querySelector('.ny-go').addEventListener('click', close);
    modal.addEventListener('click', e => { if (e.target === modal) close(); });
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => { if (modal) { modal.classList.add('is-open'); modal.querySelector('.ny-go').focus(); } });
    seen.set();
    burst();
  }

  function onKey(e) {
    if (!modal) return;
    if (e.key === 'Escape') { e.stopPropagation(); closeModal(true); return; }
    if (e.key === 'Tab') { // keep focus inside the dialog
      const f = Array.from(modal.querySelectorAll('button'));
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  }

  function closeModal(restoreFocus) {
    if (!modal) return;
    document.removeEventListener('keydown', onKey, true);
    const m = modal; modal = null;
    m.classList.remove('is-open');
    setTimeout(() => m.remove(), 250);
    if (restoreFocus && lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch {} }
  }

  /* Confetti: one short burst (~6 s) when the pop-up opens, then the canvas
     is removed so nothing keeps running. Skipped for reduced motion. */
  function burst() {
    if (reduceMotion() || confettiStop) return;
    const c = document.createElement('canvas');
    c.className = 'ny-confetti'; c.setAttribute('aria-hidden', 'true');
    document.body.appendChild(c);
    const ctx = c.getContext('2d');
    if (!ctx) { c.remove(); return; }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = () => { c.width = innerWidth * dpr; c.height = innerHeight * dpr; };
    size(); addEventListener('resize', size);
    const css = getComputedStyle(html);
    const accent = (css.getPropertyValue('--green') || '').trim() || '#4caf50';
    const colors = ['#f5c542', '#ffd977', '#fff4c2', '#e6a817', accent, '#ffffff'];
    const W = () => c.width, H = () => c.height;
    const bits = Array.from({ length: 140 }, () => ({
      x: Math.random() * W(), y: -Math.random() * H() * 0.6,
      w: (4 + Math.random() * 5) * dpr, h: (7 + Math.random() * 8) * dpr,
      vx: (Math.random() - 0.5) * 1.6 * dpr, vy: (1.8 + Math.random() * 2.6) * dpr,
      r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.2,
      col: colors[Math.floor(Math.random() * colors.length)],
    }));
    const t0 = performance.now();
    let raf = 0, alive = true;
    function frame(t) {
      if (!alive) return;
      const age = t - t0;
      ctx.clearRect(0, 0, W(), H());
      ctx.globalAlpha = age > 4500 ? Math.max(0, 1 - (age - 4500) / 1500) : 1;
      for (const b of bits) {
        b.x += b.vx; b.y += b.vy; b.r += b.vr;
        if (b.y > H() + 20 && age < 3500) { b.y = -20; b.x = Math.random() * W(); }
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.r);
        ctx.fillStyle = b.col; ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
        ctx.restore();
      }
      if (age < 6000) raf = requestAnimationFrame(frame); else stop();
    }
    function stop() {
      alive = false; cancelAnimationFrame(raf);
      removeEventListener('resize', size); c.remove(); confettiStop = null;
    }
    confettiStop = stop;
    raf = requestAnimationFrame(frame);
  }

  let on = null;
  function sync() {
    const active = isActive(now(), opts.force);
    if (active === on) return;
    on = active;
    html.classList.toggle('yh-newyear', active);
    if (active) {
      addBanner();
      if (!seen.get()) openModal();
    } else {
      if (banner) { banner.remove(); banner = null; }
      closeModal(false);
      if (confettiStop) confettiStop();
    }
  }

  function start() {
    sync();
    setInterval(sync, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(typeof window !== 'undefined' ? window : globalThis);
